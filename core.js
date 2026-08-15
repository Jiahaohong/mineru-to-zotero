var MinerUToZoteroCore = (() => {
  "use strict";

  const SUPPORTED_EXTENSIONS = [
    "pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx",
    "png", "jpg", "jpeg", "jp2", "webp", "gif", "bmp", "html"
  ];
  const VISION_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
  const BACKEND_CONCURRENCY = {
    mineru: 2,
    markitdown: 2,
    docling: 1,
    vision: 2,
    baidu: 2,
    textin: 3,
    doc2x: 1
  };
  const HIGHLIGHT_SECTION_START = "<!-- mineru-to-zotero:pdf-highlights:start -->";
  const HIGHLIGHT_SECTION_END = "<!-- mineru-to-zotero:pdf-highlights:end -->";
  const HIGHLIGHT_NOTES_START = "<!-- mineru-to-zotero:highlight-notes:start -->";
  const HIGHLIGHT_NOTES_END = "<!-- mineru-to-zotero:highlight-notes:end -->";

  function fileNameFromPath(value) {
    return String(value || "").replace(/\\/g, "/").split("/").pop() || "document";
  }

  function fileStem(value) {
    return fileNameFromPath(value).replace(/\.[^.]+$/, "") || "document";
  }

  function extensionOf(value) {
    let match = fileNameFromPath(value).toLowerCase().match(/\.([^.]+)$/);
    return match ? match[1] : "";
  }

  function sanitizeFileName(value) {
    let cleaned = String(value || "document")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/[. ]+$/g, "")
      .trim();
    return cleaned || "document";
  }

  function sanitizeHighlightColor(value) {
    let color = String(value || "").trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : "#ffd400";
  }

  function escapeHighlightHTML(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function renderHighlightMarkdown(highlight) {
    let color = sanitizeHighlightColor(highlight?.color);
    let opening = `<mark data-zotero-highlight="true" style="background-color: ${color};">`;
    let marked = String(highlight?.text || "").trim().split(/\r?\n/).map(line =>
      line ? `${opening}${escapeHighlightHTML(line)}</mark>` : ""
    ).join("\n");
    let comment = String(highlight?.comment || "").trim();
    if (!comment) return marked;
    let renderedComment = comment.split(/\r?\n/).map(escapeHighlightHTML).join("\n");
    return `${marked}\n\n**注释：** ${renderedComment}`;
  }

  function todayStamp(date = new Date()) {
    let year = date.getFullYear();
    let month = String(date.getMonth() + 1).padStart(2, "0");
    let day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function resolveTemplate(template, tokens) {
    return String(template || "").replace(/\{(filename|date|noteName|index|ext)\}/g,
      (all, name) => tokens?.[name] === undefined ? all : String(tokens[name]));
  }

  function sanitizeRelativePath(value) {
    let raw = String(value || "").trim().replace(/\\/g, "/");
    if (!raw) return "";
    if (raw.startsWith("/") || /^[a-z]:\//i.test(raw)) {
      throw new Error("保存文件夹必须是相对于导出根目录的路径 / Save folder must be relative.");
    }
    let output = [];
    for (let part of raw.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        throw new Error("保存文件夹不能包含 .. / Save folder cannot contain ...");
      }
      output.push(sanitizeFileName(part));
    }
    return output.join("/");
  }

  function relativePath(fromFolder, toFolder, fileName) {
    let from = sanitizeRelativePath(fromFolder).split("/").filter(Boolean);
    let to = sanitizeRelativePath(toFolder).split("/").filter(Boolean);
    let common = 0;
    while (common < from.length && common < to.length && from[common] === to[common]) common++;
    let parts = Array(from.length - common).fill("..").concat(to.slice(common));
    parts.push(sanitizeFileName(fileName));
    return parts.join("/") || sanitizeFileName(fileName);
  }

  function buildAttachmentName(settings, context) {
    let originalBase = fileNameFromPath(context.originalRef);
    let ext = extensionOf(originalBase) || "png";
    let mode = settings?.attachmentRename || "note-index";
    if (mode === "keep") return sanitizeFileName(originalBase);
    if (mode === "date-index") return `${context.date}-${context.index}.${ext}`;
    if (mode === "custom") {
      let template = settings?.attachmentRenameTemplate || "{noteName}-{index}.{ext}";
      return sanitizeFileName(resolveTemplate(template, {
        noteName: context.noteName,
        index: context.index,
        date: context.date,
        ext
      }));
    }
    return `${sanitizeFileName(context.noteName)}-${context.index}.${ext}`;
  }

  function buildHighlightOutlineMarkdown(outline, highlights) {
    let cloneNode = node => ({
      title: String(node?.title || "未命名章节").replace(/[\r\n]+/g, " ").trim() || "未命名章节",
      pageIndex: Number.isInteger(node?.pageIndex) ? node.pageIndex : null,
      items: (node?.items || []).map(cloneNode),
      highlights: []
    });
    let roots = (outline || []).map(cloneNode);
    let flat = [];
    let flatten = (nodes, depth) => {
      for (let node of nodes) {
        flat.push({ node, depth });
        flatten(node.items, depth + 1);
      }
    };
    flatten(roots, 1);
    let unassigned = [];
    let ordered = (highlights || []).slice().sort((a, b) =>
      String(a.sortIndex || "").localeCompare(String(b.sortIndex || "")));
    for (let highlight of ordered) {
      let pageIndex = Number.isInteger(highlight.pageIndex) ? highlight.pageIndex : null;
      let candidates = pageIndex === null ? [] : flat.filter(entry =>
        Number.isInteger(entry.node.pageIndex) && entry.node.pageIndex <= pageIndex);
      candidates.sort((a, b) =>
        b.node.pageIndex - a.node.pageIndex || b.depth - a.depth);
      if (candidates.length) candidates[0].node.highlights.push(highlight);
      else unassigned.push(highlight);
    }
    let lines = [];
    let render = (nodes, depth) => {
      for (let node of nodes) {
        lines.push(`${"#".repeat(Math.min(6, depth))} ${node.title}`, "");
        for (let highlight of node.highlights) lines.push(renderHighlightMarkdown(highlight), "");
        render(node.items, depth + 1);
      }
    };
    if (roots.length) render(roots, 1);
    if (unassigned.length || !roots.length) {
      lines.push("# 未归类高亮", "");
      for (let highlight of unassigned.length ? unassigned : ordered) {
        lines.push(renderHighlightMarkdown(highlight), "");
      }
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  function normalizeHighlightMatchText(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/<!--[^]*?-->/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function ngramDiceSimilarity(left, right) {
    if (!left || !right) return 0;
    if (left === right || right.includes(left)) return 1;
    let size = Math.min(left.length, right.length) < 8 ? 2 : 3;
    if (Math.min(left.length, right.length) < size) return left === right ? 1 : 0;
    let counts = value => {
      let output = new Map();
      for (let index = 0; index <= value.length - size; index++) {
        let gram = value.slice(index, index + size);
        output.set(gram, (output.get(gram) || 0) + 1);
      }
      return output;
    };
    let leftCounts = counts(left);
    let rightCounts = counts(right);
    let overlap = 0;
    for (let [gram, count] of leftCounts) {
      overlap += Math.min(count, rightCounts.get(gram) || 0);
    }
    let leftTotal = left.length - size + 1;
    let rightTotal = right.length - size + 1;
    return 2 * overlap / (leftTotal + rightTotal);
  }

  function bestHighlightTextSimilarity(highlightText, bodyText) {
    let query = normalizeHighlightMatchText(highlightText);
    let body = normalizeHighlightMatchText(bodyText);
    if (!query || !body) return 0;
    if (body.includes(query)) return 1;
    if (query.includes(body)) return body.length / query.length;
    if (body.length <= query.length * 1.35) return ngramDiceSimilarity(query, body);

    let best = 0;
    let lengths = [...new Set([
      Math.max(1, Math.round(query.length * 0.75)),
      query.length,
      Math.round(query.length * 1.25)
    ])];
    for (let length of lengths) {
      length = Math.min(length, body.length);
      let step = Math.max(1, Math.floor(query.length / 6));
      let bestStart = 0;
      for (let start = 0; start <= body.length - length; start += step) {
        let score = ngramDiceSimilarity(query, body.slice(start, start + length));
        if (score > best) {
          best = score;
          bestStart = start;
        }
      }
      let finalStart = body.length - length;
      best = Math.max(best,
        ngramDiceSimilarity(query, body.slice(finalStart, finalStart + length)));
      let refineFrom = Math.max(0, bestStart - step);
      let refineTo = Math.min(body.length - length, bestStart + step);
      for (let start = refineFrom; start <= refineTo; start++) {
        best = Math.max(best,
          ngramDiceSimilarity(query, body.slice(start, start + length)));
      }
    }
    return best;
  }

  function buildFuzzyHighlightOutlineMarkdown(markdown, highlights, pageMap = []) {
    let source = String(markdown || "");
    let managedStart = source.indexOf(HIGHLIGHT_SECTION_START);
    let managedEnd = managedStart >= 0
      ? source.indexOf(HIGHLIGHT_SECTION_END, managedStart)
      : -1;
    if (managedStart >= 0 && managedEnd >= 0) {
      source = source.slice(0, managedStart) +
        source.slice(managedEnd + HIGHLIGHT_SECTION_END.length);
    }

    let roots = [];
    let stack = [];
    let current = null;
    let inFence = false;
    for (let line of source.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        if (current) current.body.push(line);
        continue;
      }
      let match = !inFence && line.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (!match) {
        if (current) current.body.push(line);
        continue;
      }
      let level = match[1].length;
      let node = {
        title: match[2].replace(/\s+#+\s*$/, "").trim() || "未命名章节",
        level,
        body: [],
        items: [],
        highlights: []
      };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length) stack[stack.length - 1].items.push(node);
      else roots.push(node);
      stack.push(node);
      current = node;
    }
    let candidates = [];
    let allNodes = [];
    let flatten = nodes => {
      for (let node of nodes) {
        node.normalizedTitle = normalizeHighlightMatchText(node.title);
        node.normalizedBody = normalizeHighlightMatchText(node.body.join("\n"));
        allNodes.push(node);
        if (node.normalizedBody) candidates.push(node);
        flatten(node.items);
      }
    };
    flatten(roots);
    if (!roots.length || !candidates.length) return null;

    let unmatched = [];
    let pages = Array.isArray(pageMap) ? pageMap.slice().sort((a, b) =>
      Number(a?.pageIndex) - Number(b?.pageIndex)) : [];
    let nodeForPageBlock = (pageIndex, blockIndex, blockText) => {
      let headingStack = [];
      for (let page of pages) {
        if (!Number.isInteger(page?.pageIndex) || page.pageIndex > pageIndex) break;
        let blocks = Array.isArray(page.blocks) ? page.blocks : [];
        let limit = page.pageIndex === pageIndex ? blockIndex : blocks.length - 1;
        for (let index = 0; index <= limit && index < blocks.length; index++) {
          let block = blocks[index];
          let level = parseInt(block?.level, 10);
          if (!Number.isFinite(level) || level <= 0 || !String(block?.text || "").trim()) continue;
          headingStack[level - 1] = String(block.text).trim();
          headingStack.length = level;
        }
      }
      for (let index = headingStack.length - 1; index >= 0; index--) {
        let normalizedTitle = normalizeHighlightMatchText(headingStack[index]);
        if (!normalizedTitle) continue;
        let exact = allNodes.filter(node => node.normalizedTitle === normalizedTitle);
        if (exact.length === 1) return exact[0];
        if (exact.length > 1) {
          let normalizedBlock = normalizeHighlightMatchText(blockText);
          return exact.find(node => node.normalizedBody.includes(normalizedBlock)) || exact[0];
        }
        let bestTitleNode = null;
        let bestTitleScore = 0;
        for (let node of allNodes) {
          let score = ngramDiceSimilarity(normalizedTitle, node.normalizedTitle);
          if (score > bestTitleScore) {
            bestTitleScore = score;
            bestTitleNode = node;
          }
        }
        if (bestTitleNode && bestTitleScore >= 0.55) return bestTitleNode;
      }
      let normalizedBlock = normalizeHighlightMatchText(blockText);
      if (normalizedBlock) {
        let exactBody = candidates.find(node =>
          node.normalizedBody.includes(normalizedBlock)
          || normalizedBlock.includes(node.normalizedBody));
        if (exactBody) return exactBody;
      }
      return null;
    };
    let ordered = (highlights || []).slice().sort((a, b) =>
      String(a.sortIndex || "").localeCompare(String(b.sortIndex || "")));
    for (let highlight of ordered) {
      let normalizedHighlight = normalizeHighlightMatchText(highlight.text);
      let exactNode = normalizedHighlight
        ? candidates.find(node => node.normalizedBody.includes(normalizedHighlight))
        : null;
      if (exactNode) {
        exactNode.highlights.push({ ...highlight, matchScore: 1, matchMethod: "exact-body" });
        continue;
      }

      let page = Number.isInteger(highlight.pageIndex)
        ? pages.find(entry => entry?.pageIndex === highlight.pageIndex)
        : null;
      let pageBlocks = Array.isArray(page?.blocks) ? page.blocks.filter(block =>
        normalizeHighlightMatchText(block?.text)) : [];
      if (pageBlocks.length) {
        let bestBlock = null;
        let bestBlockIndex = -1;
        let bestPageScore = -1;
        for (let block of pageBlocks) {
          let originalIndex = page.blocks.indexOf(block);
          let score = bestHighlightTextSimilarity(highlight.text, block.text);
          if (score > bestPageScore) {
            bestPageScore = score;
            bestBlock = block;
            bestBlockIndex = originalIndex;
          }
        }
        let pageNode = bestBlock
          ? nodeForPageBlock(highlight.pageIndex, bestBlockIndex, bestBlock.text)
          : null;
        if (pageNode) {
          pageNode.highlights.push({
            ...highlight,
            matchScore: Math.max(0, bestPageScore),
            matchMethod: "fuzzy-page"
          });
          continue;
        }
      }

      let bestNode = null;
      let bestScore = -1;
      for (let node of candidates) {
        let score = bestHighlightTextSimilarity(highlight.text, node.body.join("\n"));
        if (score > bestScore) {
          bestScore = score;
          bestNode = node;
        }
      }
      if (bestNode && bestScore > 0) bestNode.highlights.push({
        ...highlight,
        matchScore: bestScore,
        matchMethod: "fuzzy-body"
      });
      else unmatched.push(highlight);
    }
    let lines = [];
    let render = nodes => {
      for (let node of nodes) {
        lines.push(`${"#".repeat(node.level)} ${node.title}`, "");
        for (let highlight of node.highlights) lines.push(renderHighlightMarkdown(highlight), "");
        render(node.items);
      }
    };
    render(roots);
    if (unmatched.length) {
      lines.push("# 未匹配高亮", "");
      for (let highlight of unmatched) lines.push(renderHighlightMarkdown(highlight), "");
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  function stripLegacyHighlightSection(markdown) {
    let source = String(markdown || "");
    let start = source.indexOf(HIGHLIGHT_SECTION_START);
    let end = start >= 0 ? source.indexOf(HIGHLIGHT_SECTION_END, start) : -1;
    if (start < 0 || end < 0) return source;
    let output = source.slice(0, start).trimEnd() + "\n" +
      source.slice(end + HIGHLIGHT_SECTION_END.length).trimStart();
    return output.trimEnd() + (output.trim() ? "\n" : "");
  }

  function stripGeneratedPDFHighlights(markdown) {
    let output = stripLegacyHighlightSection(markdown);
    let notesStart = output.indexOf(HIGHLIGHT_NOTES_START);
    let notesEnd = notesStart >= 0 ? output.indexOf(HIGHLIGHT_NOTES_END, notesStart) : -1;
    if (notesStart >= 0 && notesEnd >= 0) {
      output = output.slice(0, notesStart).trimEnd() + "\n" +
        output.slice(notesEnd + HIGHLIGHT_NOTES_END.length).trimStart();
    }
    output = output.replace(/\[\^zotero-highlight-[a-z0-9_-]+\]/gi, "");
    let generatedPair = /<mark\b(?=[^>]*\bdata-zotero-highlight=["']true["'])[^>]*>([\s\S]*?)<\/mark>/gi;
    let previous = "";
    do {
      previous = output;
      output = output.replace(generatedPair, "$1");
    } while (output !== previous);
    return output.replace(
      /<mark\b(?=[^>]*\bdata-zotero-highlight=["']true["'])[^>]*>/gi, "");
  }

  function highlightNoteIdentifier(highlight, index, usedIdentifiers) {
    let raw = String(highlight?.key || highlight?.id || highlight?.sortIndex || index + 1)
      .normalize("NFKC").toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || String(index + 1);
    let base = `zotero-highlight-${raw}`;
    let identifier = base;
    let suffix = 2;
    while (usedIdentifiers.has(identifier)) identifier = `${base}-${suffix++}`;
    usedIdentifiers.add(identifier);
    return identifier;
  }

  function renderHighlightFootnote(identifier, comment) {
    let lines = String(comment || "").trim().split(/\r?\n/).map(escapeHighlightHTML);
    if (!lines[0]) return "";
    return `[^${identifier}]: ${lines[0]}` +
      lines.slice(1).map(line => `\n    ${line}`).join("");
  }

  function highlightNoteReferenceIndex(markdown, range) {
    let index = range.end;
    let closingMarkup = String(markdown || "").slice(index).match(/^(?:(?:\*\*|__|~~|[*_]))+/);
    if (closingMarkup) index += closingMarkup[0].length;
    let linkTarget = String(markdown || "").slice(index).match(/^\]\([^\n)]*\)/);
    if (linkTarget) index += linkTarget[0].length;
    return index;
  }

  function buildMarkdownHighlightProtection(markdown) {
    let source = String(markdown || "");
    let protectedChars = new Uint8Array(source.length);
    let protectMatches = regex => {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(source)) !== null) {
        protectedChars.fill(1, match.index, match.index + match[0].length);
        if (!match[0].length) regex.lastIndex++;
      }
    };
    protectMatches(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm);
    protectMatches(/`+[^`\n]*`+/g);
    protectMatches(/\$\$[\s\S]*?\$\$/g);
    protectMatches(/\$(?!\$)[^$\n]+\$/g);
    protectMatches(/!\[[^\]]*\]\([^\n)]*\)/g);
    protectMatches(/\]\([^\n)]*\)/g);
    protectMatches(/<[^>\n]+>/g);
    return protectedChars;
  }

  function buildHighlightSearchIndex(text, { markdown = false, relaxed = false } = {}) {
    let source = String(text || "");
    let protectedChars = markdown
      ? buildMarkdownHighlightProtection(source)
      : new Uint8Array(source.length);
    let normalizedText = "";
    let rawIndexes = [];
    let rawEnds = [];
    let inProtectedRange = false;
    let appendSeparator = () => {
      if (normalizedText && !normalizedText.endsWith("\u0000")) {
        normalizedText += "\u0000";
        rawIndexes.push(-1);
        rawEnds.push(-1);
      }
    };
    let canonicalize = value => value.normalize("NFKC").toLowerCase()
      .replace(/[\u2018\u2019\u201b]/g, "'")
      .replace(/[\u201c\u201d\u201f]/g, "\"")
      .replace(/[\u2010-\u2015\u2212]/g, "-");
    for (let index = 0; index < source.length;) {
      let rawCharacter = String.fromCodePoint(source.codePointAt(index));
      let rawLength = rawCharacter.length;
      if (protectedChars[index]) {
        if (!inProtectedRange) appendSeparator();
        inProtectedRange = true;
        index += rawLength;
        continue;
      }
      inProtectedRange = false;
      if (/[-\u2010\u2011]/u.test(rawCharacter)) {
        let following = source.slice(index + rawLength).match(/^\s+([\p{Ll}])/u);
        let previous = source.slice(0, index).match(/([\p{L}\p{N}])\s*$/u);
        if (following && previous) {
          index += rawLength;
          continue;
        }
      }
      for (let character of canonicalize(rawCharacter)) {
        if (/\s/u.test(character)) continue;
        if (relaxed) {
          if (!/[\p{L}\p{N}]/u.test(character)) continue;
        } else if (markdown && /[*_~\\]/.test(character)) continue;
        normalizedText += character;
        for (let unit = 0; unit < character.length; unit++) {
          rawIndexes.push(index);
          rawEnds.push(index + rawLength);
        }
      }
      index += rawLength;
    }
    if (normalizedText.endsWith("\u0000")) {
      normalizedText = normalizedText.slice(0, -1);
      rawIndexes.pop();
      rawEnds.pop();
    }
    return { source, text: normalizedText, rawIndexes, rawEnds };
  }

  function rangeOverlaps(range, occupiedRanges) {
    return occupiedRanges.some(occupied => range.start < occupied.end && range.end > occupied.start);
  }

  function findHighlightMatchRange(documentIndex, highlightIndex, occupiedRanges = []) {
    let needle = highlightIndex.text;
    if (!needle || !documentIndex.text) return null;
    let searchFrom = 0;
    while (searchFrom <= documentIndex.text.length - needle.length) {
      let foundAt = documentIndex.text.indexOf(needle, searchFrom);
      if (foundAt < 0) return null;
      let start = documentIndex.rawIndexes[foundAt];
      let end = documentIndex.rawEnds[foundAt + needle.length - 1];
      if (start >= 0 && end > start) {
        let before = documentIndex.source.slice(0, start).match(/([\p{L}\p{N}])$/u);
        let after = documentIndex.source.slice(end).match(/^([\p{L}\p{N}])/u);
        let startsWithWord = /^[\p{L}\p{N}]/u.test(needle);
        let endsWithWord = /[\p{L}\p{N}]$/u.test(needle);
        let range = { start, end };
        if (!(startsWithWord && before) && !(endsWithWord && after)
          && !rangeOverlaps(range, occupiedRanges)) return range;
      }
      searchFrom = foundAt + 1;
    }
    return null;
  }

  function findBestFuzzyMatchRange(documentIndex, highlightText, occupiedRanges = [], bounds = null) {
    let query = buildHighlightSearchIndex(highlightText, { relaxed: true }).text;
    if (query.length < 6 || !documentIndex.text) return null;
    let from = 0;
    let to = documentIndex.text.length;
    if (bounds) {
      while (from < to && (documentIndex.rawIndexes[from] < bounds.start
        || documentIndex.rawIndexes[from] < 0)) from++;
      while (to > from && (documentIndex.rawEnds[to - 1] > bounds.end
        || documentIndex.rawEnds[to - 1] < 0)) to--;
    }
    let lengths = [...new Set([
      Math.max(1, Math.round(query.length * 0.82)),
      query.length,
      Math.max(1, Math.round(query.length * 1.18))
    ])];
    let best = null;
    for (let length of lengths) {
      if (length > to - from) continue;
      let step = Math.max(1, Math.floor(query.length / 5));
      let bestStart = from;
      let evaluate = startIndex => {
        let window = documentIndex.text.slice(startIndex, startIndex + length);
        if (!window || window.includes("\u0000")) return;
        let start = documentIndex.rawIndexes[startIndex];
        let end = documentIndex.rawEnds[startIndex + length - 1];
        let range = { start, end };
        if (start < 0 || end <= start || rangeOverlaps(range, occupiedRanges)) return;
        let score = ngramDiceSimilarity(query, window);
        if (!best || score > best.score) {
          best = { start, end, score };
          bestStart = startIndex;
        }
      };
      for (let start = from; start <= to - length; start += step) evaluate(start);
      evaluate(to - length);
      for (let start = Math.max(from, bestStart - step);
        start <= Math.min(to - length, bestStart + step); start++) evaluate(start);
    }
    return best && best.score >= 0.45 ? best : null;
  }

  function splitHighlightRangeAtMarkdownBoundaries(markdown, range) {
    let source = String(markdown || "");
    let segments = [];
    let cursor = range.start;
    let boundary = /\n[ \t]*\n|\*\*|__|~~|[*_~]/g;
    boundary.lastIndex = range.start;
    let match;
    while ((match = boundary.exec(source)) && match.index < range.end) {
      let segmentEnd = Math.min(match.index, range.end);
      if (segmentEnd > cursor && source.slice(cursor, segmentEnd).trim()) {
        segments.push({ start: cursor, end: segmentEnd });
      }
      cursor = Math.min(match.index + match[0].length, range.end);
    }
    if (range.end > cursor && source.slice(cursor, range.end).trim()) {
      segments.push({ start: cursor, end: range.end });
    }
    return segments;
  }

  function applyPDFHighlightsToMarkdown(markdown, highlights, pageMap = []) {
    let source = stripGeneratedPDFHighlights(markdown);
    let items = Array.isArray(highlights) ? highlights : [];
    let stats = { total: items.length, matched: 0, unmatched: [] };
    if (!source || !items.length) return { markdown: source, stats };
    let exactDocument = buildHighlightSearchIndex(source, { markdown: true });
    let relaxedDocument = null;
    let occupiedRanges = [];
    let insertions = [];
    let footnotes = [];
    let usedNoteIdentifiers = new Set();
    let pages = Array.isArray(pageMap) ? pageMap : [];
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      let highlight = items[itemIndex];
      let range = findHighlightMatchRange(
        exactDocument, buildHighlightSearchIndex(highlight.text), occupiedRanges);
      let method = range ? "exact" : "";
      if (!range) {
        relaxedDocument ||= buildHighlightSearchIndex(source, { markdown: true, relaxed: true });
        range = findHighlightMatchRange(
          relaxedDocument, buildHighlightSearchIndex(highlight.text, { relaxed: true }), occupiedRanges);
        if (range) method = "relaxed";
      }
      if (!range && Number.isInteger(highlight.pageIndex)) {
        let page = pages.find(entry => entry?.pageIndex === highlight.pageIndex);
        let blocks = Array.isArray(page?.blocks) ? page.blocks.filter(block =>
          normalizeHighlightMatchText(block?.text)) : [];
        let bestBlock = null;
        let bestScore = -1;
        for (let block of blocks) {
          let score = bestHighlightTextSimilarity(highlight.text, block.text);
          if (score > bestScore) {
            bestScore = score;
            bestBlock = block;
          }
        }
        if (bestBlock) {
          relaxedDocument ||= buildHighlightSearchIndex(source, { markdown: true, relaxed: true });
          let blockRange = findHighlightMatchRange(relaxedDocument,
            buildHighlightSearchIndex(bestBlock.text, { relaxed: true }), []);
          if (blockRange) {
            range = findBestFuzzyMatchRange(
              relaxedDocument, highlight.text, occupiedRanges, blockRange);
            if (range) method = "fuzzy-page";
          }
        }
      }
      if (!range) {
        relaxedDocument ||= buildHighlightSearchIndex(source, { markdown: true, relaxed: true });
        range = findBestFuzzyMatchRange(relaxedDocument, highlight.text, occupiedRanges);
        if (range) method = "fuzzy-body";
      }
      if (!range) {
        stats.unmatched.push({ text: highlight.text, pageIndex: highlight.pageIndex });
        continue;
      }
      occupiedRanges.push(range);
      let opening = `<mark data-zotero-highlight="true" style="background-color: ${sanitizeHighlightColor(highlight.color)};">`;
      for (let segment of splitHighlightRangeAtMarkdownBoundaries(source, range)) {
        insertions.push({ index: segment.end, text: "</mark>", order: 1 });
        insertions.push({ index: segment.start, text: opening, order: 0 });
      }
      let comment = String(highlight?.comment || "").trim();
      if (comment) {
        let identifier = highlightNoteIdentifier(highlight, itemIndex, usedNoteIdentifiers);
        insertions.push({
          index: highlightNoteReferenceIndex(source, range),
          text: `[^${identifier}]`,
          order: 0
        });
        footnotes.push(renderHighlightFootnote(identifier, comment));
      }
      stats.matched++;
      highlight.inlineMatchMethod = method;
    }
    insertions.sort((left, right) => right.index - left.index || left.order - right.order);
    let output = source;
    for (let insertion of insertions) {
      output = output.slice(0, insertion.index) + insertion.text + output.slice(insertion.index);
    }
    if (footnotes.length) {
      output = output.trimEnd() + `\n\n${HIGHLIGHT_NOTES_START}\n` +
        footnotes.join("\n\n") + `\n${HIGHLIGHT_NOTES_END}\n`;
    }
    return { markdown: output, stats };
  }

  function normalizeArchivePath(value) {
    let output = [];
    for (let part of String(value || "").replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") output.pop();
      else output.push(part);
    }
    return output.join("/");
  }

  function normalizeArchiveReference(value) {
    let ref = String(value || "").trim();
    if (ref.startsWith("<") && ref.endsWith(">")) ref = ref.slice(1, -1);
    ref = ref.split("#")[0].split("?")[0].replace(/\\/g, "/");
    try { ref = decodeURIComponent(ref); } catch (_error) {}
    return ref.trim();
  }

  function resolveArchiveReference(markdownEntry, resourceURL) {
    let ref = normalizeArchiveReference(resourceURL);
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return "";
    let slash = String(markdownEntry || "").lastIndexOf("/");
    let base = slash >= 0 ? markdownEntry.slice(0, slash + 1) : "";
    return normalizeArchivePath(ref.startsWith("/") ? ref.slice(1) : base + ref);
  }

  function parseMarkdownImageTarget(rawTarget) {
    let target = String(rawTarget || "").trim();
    if (target.startsWith("<")) {
      let close = target.indexOf(">");
      if (close > 0) return { url: target.slice(1, close), suffix: target.slice(close + 1) };
    }
    let whitespace = target.search(/\s/);
    return whitespace < 0
      ? { url: target, suffix: "" }
      : { url: target.slice(0, whitespace), suffix: target.slice(whitespace) };
  }

  function rewriteImageLinks(markdown, markdownEntry, imageNamesByEntry) {
    let rewrite = (url) => {
      let resolved = resolveArchiveReference(markdownEntry, url).toLowerCase();
      let name = imageNamesByEntry.get(resolved);
      return name ? `images/${name}` : url;
    };
    let output = String(markdown || "").replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_all, alt, raw) => {
      let target = parseMarkdownImageTarget(raw);
      return `![${alt}](${rewrite(target.url)}${target.suffix})`;
    });
    return output.replace(/<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>/gi,
      (all, before, quote, src, after) => {
        let rewritten = rewrite(src);
        return rewritten === src ? all : `<img${before}src=${quote}${rewritten}${quote}${after}>`;
      });
  }

  function rewriteSavedImageLinks(markdown, replacements) {
    let lookup = url => {
      let normalized = normalizeArchiveReference(url);
      return replacements.get(normalized)
        || replacements.get(normalized.replace(/^\.\//, ""))
        || url;
    };
    let output = String(markdown || "").replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_all, alt, raw) => {
      let target = parseMarkdownImageTarget(raw);
      return `![${alt}](${lookup(target.url)}${target.suffix})`;
    });
    return output.replace(/<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>/gi,
      (all, before, quote, src, after) => {
        let rewritten = lookup(src);
        return rewritten === src ? all : `<img${before}src=${quote}${rewritten}${quote}${after}>`;
      });
  }

  function collectLocalImageReferences(markdown) {
    let references = [];
    let seen = new Set();
    let add = value => {
      let normalized = normalizeArchiveReference(value).replace(/^\.\//, "");
      if (!normalized || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(normalized)) return;
      let key = normalized.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        references.push(normalized);
      }
    };
    String(markdown || "").replace(/!\[[^\]]*\]\(([^)]+)\)/g, (_all, raw) => {
      add(parseMarkdownImageTarget(raw).url);
      return _all;
    }).replace(/<img\b[^>]*?\bsrc=(["'])([^"']+)\1[^>]*>/gi, (_all, _quote, src) => {
      add(src);
      return _all;
    });
    return references;
  }

  function uniqueImageName(desiredName, usedNames) {
    let safe = sanitizeFileName(desiredName);
    let dot = safe.lastIndexOf(".");
    let stem = dot > 0 ? safe.slice(0, dot) : safe;
    let ext = dot > 0 ? safe.slice(dot) : "";
    let candidate = safe;
    let index = 2;
    while (usedNames.has(candidate.toLowerCase())) candidate = `${stem}-${index++}${ext}`;
    usedNames.add(candidate.toLowerCase());
    return candidate;
  }

  function normalizeDoc2xMarkdown(markdown) {
    let output = String(markdown || "")
      .replace(/<!--\s*Meanless:[^>]*-->/gi, "")
      .replace(/```(?:latex|math)[ \t]*\r?\n([\s\S]*?)```/gi,
        (_all, body) => `$$\n${String(body).trim()}\n$$`)
      .replace(/\\\[([\s\S]*?)\\\]/g, (_all, body) => `$$${String(body).trim()}$$`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_all, body) => `$${String(body).trim()}$`);
    return output.replace(/\\text\{([^{}]*)\}/g, (_all, body) =>
      `\\text{${String(body).replace(/\\?_/g, token => token === "\\_" ? token : "\\_")}}`);
  }

  function assertNotCidGarbage(markdown) {
    let matches = String(markdown || "").match(/\(cid:\d+\)/g);
    if (!matches) return;
    if (matches.length > 20 && matches.join("").length / markdown.length > 0.2) {
      throw new Error("该 PDF 的字体无法被本地解析器解码（结果为 (cid:NN) 乱码），请改用 MinerU / This PDF requires OCR; use MinerU.");
    }
  }

  return {
    SUPPORTED_EXTENSIONS,
    VISION_EXTENSIONS,
    BACKEND_CONCURRENCY,
    fileNameFromPath,
    fileStem,
    extensionOf,
    sanitizeFileName,
    sanitizeHighlightColor,
    renderHighlightMarkdown,
    todayStamp,
    resolveTemplate,
    sanitizeRelativePath,
    relativePath,
    buildAttachmentName,
    buildHighlightOutlineMarkdown,
    normalizeHighlightMatchText,
    ngramDiceSimilarity,
    bestHighlightTextSimilarity,
    buildFuzzyHighlightOutlineMarkdown,
    stripLegacyHighlightSection,
    stripGeneratedPDFHighlights,
    buildHighlightSearchIndex,
    findHighlightMatchRange,
    findBestFuzzyMatchRange,
    applyPDFHighlightsToMarkdown,
    normalizeArchivePath,
    resolveArchiveReference,
    rewriteImageLinks,
    rewriteSavedImageLinks,
    collectLocalImageReferences,
    uniqueImageName,
    normalizeDoc2xMarkdown,
    assertNotCidGarbage
  };
})();

if (typeof module !== "undefined") module.exports = MinerUToZoteroCore;
