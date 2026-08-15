var MinerUToZotero = {
  id: null,
  version: null,
  rootURI: null,
  initialized: false,
  menuRegistered: false,
  popupListeners: new WeakMap(),

  PREF_BRANCH: "extensions.mineru-to-zotero.",
  ROOT_MENU_ID: "mineru-to-zotero-menu",
  PARSE_MENU_ID: "mineru-to-zotero-parse",
  RESULT_TAG: "#Document-Parse",
  PARENT_TAG: "#Document-Parsed",
  HIGHLIGHT_RESULT_TAG: "#Highlight-Export",
  MENU_LABEL: "将PDF解析为Markdown文件",
  IMAGE_EXTENSIONS: new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "tif", "tiff", "jp2"]),

  PARSER_LABELS: {
    mineru: "MinerU",
    markitdown: "markitdown",
    docling: "docling",
    vision: "Vision LLM OCR",
    baidu: "Baidu OCR",
    textin: "TextIn",
    doc2x: "Doc2X"
  },

  init({ id, version, rootURI }) {
    if (this.initialized) return;
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.initialized = true;
  },

  log(message) {
    Zotero.debug("Document Parser: " + message);
  },

  getPref(name, fallback) {
    let value = Zotero.Prefs.get(this.PREF_BRANCH + name, true);
    return value === undefined || value === null ? fallback : value;
  },

  getSettings() {
    let parser = String(this.getPref("parser", "mineru"));
    if (!this.PARSER_LABELS[parser]) parser = "mineru";
    let pollIntervalSec = Math.max(1, parseInt(this.getPref("pollIntervalSec", 3), 10) || 3);
    let timeoutSec = Math.max(10, parseInt(this.getPref("timeoutSec", 300), 10) || 300);
    return {
      parser,
      mineruApiBaseURL: String(this.getPref("mineruApiBaseURL", "https://mineru.net/api/v4")).trim().replace(/\/+$/, ""),
      mineruToken: String(this.getPref("mineruToken", "")).trim().replace(/^Bearer\s+/i, ""),
      useFreeWhenNoToken: !!this.getPref("useFreeWhenNoToken", true),
      mineruEnableOCR: !!this.getPref("mineruEnableOCR", true),
      mineruEnableFormula: !!this.getPref("mineruEnableFormula", true),
      mineruEnableTable: !!this.getPref("mineruEnableTable", true),
      mineruLanguage: String(this.getPref("mineruLanguage", "ch")).trim() || "ch",
      markitdownCommand: String(this.getPref("markitdownCommand", "markitdown")).trim() || "markitdown",
      doclingCommand: String(this.getPref("doclingCommand", "docling")).trim() || "docling",
      visionBaseURL: String(this.getPref("visionBaseURL", "https://api.openai.com/v1")).trim().replace(/\/+$/, ""),
      visionApiKey: String(this.getPref("visionApiKey", "")).trim().replace(/^Bearer\s+/i, ""),
      visionModel: String(this.getPref("visionModel", "gpt-4o-mini")).trim(),
      visionPrompt: String(this.getPref("visionPrompt", "Convert this image to Markdown.")).trim(),
      baiduApiKey: String(this.getPref("baiduApiKey", "")).trim(),
      baiduSecretKey: String(this.getPref("baiduSecretKey", "")).trim(),
      baiduRecognizeFormula: !!this.getPref("baiduRecognizeFormula", true),
      textinAppId: String(this.getPref("textinAppId", "")).trim(),
      textinSecretCode: String(this.getPref("textinSecretCode", "")).trim(),
      doc2xApiKey: String(this.getPref("doc2xApiKey", "")).trim().replace(/^Bearer\s+/i, ""),
      exportRootDirectory: String(this.getPref("exportRootDirectory", "")).trim(),
      markdownSavePath: String(this.getPref("markdownSavePath", "MinerU/{filename}")).trim(),
      parsedMarkdownPrefix: String(this.getPref("parsedMarkdownPrefix", "Parsed - ")),
      highlightMarkdownPrefix: String(this.getPref(
        "highlightMarkdownPrefix", "Highlight - ")),
      attachmentSavePath: String(this.getPref("attachmentSavePath", "MinerU/{filename}/images")).trim(),
      attachmentRename: String(this.getPref("attachmentRename", "note-index")).trim(),
      attachmentRenameTemplate: String(this.getPref(
        "attachmentRenameTemplate", "{noteName}-{index}.{ext}")).trim(),
      exportHighlightsOnly: !!this.getPref("exportHighlightsOnly", false),
      pollIntervalMS: pollIntervalSec * 1000,
      timeoutMS: timeoutSec * 1000,
      replaceExisting: !!this.getPref("replaceExisting", true)
    };
  },

  getMenuIconURL() {
    return this.rootURI ? this.rootURI + "icon16.svg" : "icon16.svg";
  },

  supportsMenuManager() {
    return !!Zotero.MenuManager?.registerMenu;
  },

  registerMenuForZotero8() {
    if (!this.supportsMenuManager() || this.menuRegistered) return false;
    try {
      let iconURL = this.getMenuIconURL();
      Zotero.MenuManager.registerMenu({
        menuID: this.ROOT_MENU_ID,
        pluginID: this.id,
        target: "main/library/item",
        menus: [{
          menuType: "menuitem",
          label: this.MENU_LABEL,
          icon: iconURL,
          onShowing: (event, context) => {
            let menuElem = context?.menuElem
              || event?.currentTarget?.querySelector?.(`.${this.ROOT_MENU_ID}`);
            menuElem?.setAttribute?.("label", this.MENU_LABEL);
            context?.setEnabled?.(
              this.collectPDFAttachments(Array.isArray(context?.items) ? context.items : []).length > 0
            );
          },
          onCommand: (_event, context) => {
            let window = context?.menuElem?.ownerGlobal || Zotero.getMainWindows?.()[0];
            let items = Array.isArray(context?.items) ? context.items : null;
            this.handleParseCommand(window, items).catch(error => this.reportFatal(window, error));
          }
        }]
      });
      this.menuRegistered = true;
      return true;
    } catch (error) {
      this.log("MenuManager registration failed: " + error);
      Zotero.logError(error);
      return false;
    }
  },

  addToWindow(window) {
    if (!window?.document) return;
    window.MinerUToZotero = this;
    window.MozXULElement?.insertFTLIfNeeded?.("mineru-to-zotero.ftl");
    if (this.menuRegistered) return;
    let document = window.document;
    let popup = document.getElementById("zotero-itemmenu")
      || document.getElementById("item-tree-context-menu")
      || document.getElementById("zotero-item-tree-menu");
    if (!popup || document.getElementById(this.ROOT_MENU_ID)) return;

    let item = document.createXULElement("menuitem");
    item.id = this.ROOT_MENU_ID;
    item.setAttribute("label", this.MENU_LABEL);
    item.setAttribute("class", "menuitem-iconic");
    item.setAttribute("image", this.getMenuIconURL());
    item.addEventListener("command", () =>
      this.handleParseCommand(window, null).catch(error => this.reportFatal(window, error)));
    popup.appendChild(item);
    let onShowing = () => {
      let selected = window.ZoteroPane?.getSelectedItems?.() || [];
      item.disabled = this.collectPDFAttachments(selected).length === 0;
    };
    popup.addEventListener("popupshowing", onShowing);
    this.popupListeners.set(window, { popup, onShowing });
  },

  addToAllWindows() {
    // Use a direct XUL menuitem on every supported Zotero version. MenuManager
    // only accepts Fluent IDs and drops literal labels, which can leave a
    // plugin menu blank when its localization resource is unavailable.
    for (let window of Zotero.getMainWindows()) this.addToWindow(window);
  },

  removeFromWindow(window) {
    if (!window?.document) return;
    window.document.getElementById(this.ROOT_MENU_ID)?.remove();
    let listener = this.popupListeners.get(window);
    if (listener) {
      listener.popup.removeEventListener("popupshowing", listener.onShowing);
      this.popupListeners.delete(window);
    }
    try { delete window.MinerUToZotero; } catch (_error) {}
  },

  removeFromAllWindows() {
    if (this.menuRegistered) {
      try { Zotero.MenuManager.unregisterMenu(this.ROOT_MENU_ID); } catch (error) { Zotero.logError(error); }
      this.menuRegistered = false;
    }
    for (let window of Zotero.getMainWindows()) this.removeFromWindow(window);
  },

  collectPDFAttachments(items) {
    let found = new Map();
    let add = attachment => {
      if (!attachment?.isAttachment?.()) return;
      let name = attachment.getFilename?.() || attachment.getField?.("title") || "";
      if (MinerUToZoteroCore.extensionOf(name) === "pdf") {
        found.set(attachment.id, attachment);
      }
    };
    for (let item of items || []) {
      if (item?.isAttachment?.()) {
        add(item);
      } else if (item?.isRegularItem?.()) {
        for (let attachmentID of item.getAttachments?.() || []) add(Zotero.Items.get(attachmentID));
      }
    }
    return [...found.values()];
  },

  async handleParseCommand(window, selectedItems) {
    let items = selectedItems || window?.ZoteroPane?.getSelectedItems?.() || [];
    let attachments = this.collectPDFAttachments(items);
    if (!attachments.length) {
      throw new Error("所选条目中没有可用的 PDF 附件 / No PDF attachment was found in the selected item.");
    }
    await this.parseBatch(window, attachments, this.getSettings());
  },

  createProgressWindow(total, parserLabel) {
    let progress = new Zotero.ProgressWindow({ closeOnClick: false });
    progress.changeHeadline(`Document Parser · ${parserLabel}`);
    let row = new progress.ItemProgress("chrome://zotero/skin/tick.png", `0 / ${total}`);
    row.setProgress(0);
    progress.show();
    return { progress, row };
  },

  updateProgress(ui, done, total, name, error) {
    ui.row.setText(`${done} / ${total}${name ? ` · ${name}` : ""}`);
    ui.row.setProgress(Math.round(done / total * 100));
    if (error) ui.row.setError();
  },

  showNotification(title, message, error = false) {
    this.lastNotification = { title, message, error };
    let progress = new Zotero.ProgressWindow({ closeOnClick: true });
    progress.changeHeadline(title);
    if (typeof progress.addDescription === "function") {
      progress.addDescription(message);
    } else {
      let row = new progress.ItemProgress(
        error ? "chrome://zotero/skin/cross.png" : "chrome://zotero/skin/tick.png",
        message
      );
      if (error) row.setError();
    }
    progress.show();
    progress.startCloseTimer(error ? 10000 : 6000);
    return progress;
  },

  async parseBatch(window, attachments, settings) {
    let pending = [];
    let skipped = [];
    let preflightFailures = [];
    for (let attachment of attachments) {
      let existingExternal = settings.exportRootDirectory
        ? await this.findExistingExternalResult(attachment, settings)
        : null;
      let existingInternal = existingExternal
        ? null
        : await this.findExistingParsedMarkdown(attachment);
      if (existingExternal || existingInternal) {
        try {
          let payload;
          if (existingExternal) {
            payload = await this.syncHighlightsToExternalMarkdown(
              attachment, existingExternal, settings);
          } else if (settings.exportRootDirectory) {
            payload = await this.migrateInternalResultToExternal(
              attachment, existingInternal, settings);
          } else {
            payload = await this.syncHighlightsToParsedMarkdown(
              attachment, existingInternal, settings);
          }
          if (settings.exportHighlightsOnly) {
            await this.saveHighlightOnlyResult(attachment, settings, payload);
          }
        } catch (error) {
          preflightFailures.push({
            name: attachment.getFilename?.() || attachment.getField?.("title") || "PDF",
            error: error?.message || String(error)
          });
          Zotero.logError(error);
        }
        skipped.push(attachment.getFilename?.() || attachment.getField?.("title") || "PDF");
      } else {
        pending.push(attachment);
      }
    }
    attachments = pending;
    if (!attachments.length) {
      let message = preflightFailures.length
        ? `检测到已有 Markdown，未重复解析；PDF 高亮同步失败 ${preflightFailures.length} 个。\n` +
          preflightFailures.map(item => `${item.name}: ${item.error}`).join("\n")
        : `检测到已有 Markdown，未重复解析；已同步 ${skipped.length} 个 PDF 的高亮。` +
          (settings.exportHighlightsOnly ? "\n独立 Highlight Markdown 也已更新。" : "") +
          (settings.exportRootDirectory ? "\n外部唯一存储中的 Markdown 和图片已更新。" : "");
      this.showNotification("MinerU to Zotero", message, preflightFailures.length > 0);
      return { processed: 0, skipped: skipped.length, failures: preflightFailures };
    }
    let parserLabel = this.PARSER_LABELS[settings.parser];
    let ui = this.createProgressWindow(attachments.length, parserLabel);
    let concurrency = Math.min(
      attachments.length,
      MinerUToZoteroCore.BACKEND_CONCURRENCY[settings.parser] || 1
    );
    let next = 0;
    let done = 0;
    let parseFailures = [];
    let worker = async () => {
      while (next < attachments.length) {
        let attachment = attachments[next++];
        let name = attachment.getFilename?.() || attachment.getField("title");
        try {
          let parsed = await this.parseAttachment(attachment, settings);
          await this.saveResult(attachment, parsed, settings);
        } catch (error) {
          parseFailures.push({ name, error: error?.message || String(error) });
          Zotero.logError(error);
        } finally {
          done++;
          this.updateProgress(ui, done, attachments.length, name,
            parseFailures.some(item => item.name === name));
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    let failures = preflightFailures.concat(parseFailures);
    ui.progress.startCloseTimer(failures.length ? 12000 : 5000);
    if (failures.length || skipped.length) {
      this.showNotification("Document Parser",
        `完成 ${attachments.length - parseFailures.length}，跳过 ${skipped.length}，失败 ${failures.length}` +
        (skipped.length ? "\n已有 Markdown 的 PDF 高亮已同步。" : "") +
        (failures.length ? `\n\n${failures.slice(0, 8).map(item => `${item.name}: ${item.error}`).join("\n")}` : ""),
        failures.length > 0);
    }
    return { processed: attachments.length - parseFailures.length, skipped: skipped.length, failures };
  },

  async getAttachmentFile(attachment) {
    let path = attachment.getFilePathAsync
      ? await attachment.getFilePathAsync()
      : attachment.getFilePath?.();
    if (!path || !(await IOUtils.exists(path))) {
      throw new Error("附件文件不存在或尚未下载 / Attachment file is unavailable locally.");
    }
    return {
      path,
      name: MinerUToZoteroCore.fileNameFromPath(path),
      extension: MinerUToZoteroCore.extensionOf(path),
      bytes: new Uint8Array(await IOUtils.read(path))
    };
  },

  async parseAttachment(attachment, settings) {
    let file = await this.getAttachmentFile(attachment);
    switch (settings.parser) {
      case "markitdown": return this.parseWithMarkitdown(file, settings);
      case "docling": return this.parseWithDocling(file, settings);
      case "vision": return this.parseWithVision(file, settings);
      case "baidu": return this.parseWithBaidu(file, settings);
      case "textin": return this.parseWithTextin(file, settings);
      case "doc2x": return this.parseWithDoc2x(file, settings);
      case "mineru": return this.parseWithMineru(file, settings);
      default: throw new Error(`未知解析器 / Unknown parser: ${settings.parser}`);
    }
  },

  async fetchWithTimeout(url, options, timeoutMS) {
    if (Zotero.HTTP?.request) {
      try {
        let requestOptions = options || {};
        let headers = { ...(requestOptions.headers || {}) };
        if (requestOptions.omitContentType) {
          // Zotero.HTTP removes this sentinel before sending so XHR can choose no
          // Content-Type. MinerU/Doc2X signed upload URLs require that exact request.
          headers["Content-Type"] = "multipart/form-data";
        }
        let xhr = await Zotero.HTTP.request(requestOptions.method || "GET", url, {
          headers,
          body: requestOptions.body,
          timeout: timeoutMS,
          responseType: "arraybuffer",
          successCodes: false,
          errorDelayMax: 0
        });
        let buffer = xhr.response && typeof xhr.response.byteLength === "number"
          ? xhr.response
          : new ArrayBuffer(0);
        return {
          status: xhr.status,
          ok: xhr.status >= 200 && xhr.status < 300,
          text: async () => new TextDecoder("utf-8").decode(new Uint8Array(buffer)),
          arrayBuffer: async () => buffer,
          headers: { get: name => xhr.getResponseHeader(name) }
        };
      } catch (error) {
        let detail = error?.message || String(error);
        if (/timeout|timed out/i.test(detail)) throw new Error(`请求超时 / Request timed out: ${url}`);
        throw new Error(`网络请求失败 / Network request failed: ${detail}`);
      }
    }
    let controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), timeoutMS);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (error?.name === "AbortError") throw new Error(`请求超时 / Request timed out: ${url}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },

  async requestJSON(url, options, timeoutMS) {
    let response = await this.fetchWithTimeout(url, options, timeoutMS);
    let text = await response.text();
    let json;
    try { json = text ? JSON.parse(text) : {}; }
    catch (_error) { throw new Error(`响应不是 JSON / Invalid JSON (HTTP ${response.status}): ${text.slice(0, 200)}`); }
    if (!response.ok) {
      let detail = json?.error?.message || json?.error_msg || json?.message || json?.msg || text.slice(0, 200);
      throw new Error(`HTTP ${response.status}: ${detail}`);
    }
    return json;
  },

  unwrapMineru(json) {
    if (json?.code !== 0) throw new Error(`MinerU ${json?.code ?? "?"}: ${json?.msg || "unknown error"}`);
    return json.data;
  },

  async parseWithMineru(file, settings) {
    if (!settings.mineruToken) {
      if (!settings.useFreeWhenNoToken) throw new Error("未配置 MinerU Token / Missing MinerU token.");
      return this.parseWithMineruFree(file, settings);
    }
    let headers = {
      Authorization: `Bearer ${settings.mineruToken}`,
      "Content-Type": "application/json"
    };
    let apply = this.unwrapMineru(await this.requestJSON(
      `${settings.mineruApiBaseURL}/file-urls/batch`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          enable_formula: settings.mineruEnableFormula,
          enable_table: settings.mineruEnableTable,
          language: settings.mineruLanguage,
          files: [{ name: file.name, is_ocr: settings.mineruEnableOCR }]
        })
      },
      settings.timeoutMS
    ));
    let uploadURL = apply?.file_urls?.[0];
    if (!apply?.batch_id || !uploadURL) throw new Error("MinerU 未返回上传链接 / No upload URL.");
    let upload = await this.fetchWithTimeout(uploadURL, {
      method: "PUT",
      omitContentType: true,
      body: file.bytes
    }, settings.timeoutMS);
    if (!upload.ok) throw new Error(`文件上传失败 / Upload failed (HTTP ${upload.status}): ${(await upload.text()).slice(0, 200)}`);

    let deadline = Date.now() + settings.timeoutMS;
    let zipURL = "";
    while (Date.now() < deadline) {
      let data = this.unwrapMineru(await this.requestJSON(
        `${settings.mineruApiBaseURL}/extract-results/batch/${encodeURIComponent(apply.batch_id)}`,
        { headers },
        settings.timeoutMS
      ));
      let result = data?.extract_result?.find(item => item.file_name === file.name) || data?.extract_result?.[0];
      if (result?.state === "done" && result.full_zip_url) { zipURL = result.full_zip_url; break; }
      if (result?.state === "failed") throw new Error(`MinerU 解析失败 / Failed: ${result.err_msg || ""}`);
      await Zotero.Promise.delay(settings.pollIntervalMS);
    }
    if (!zipURL) throw new Error("MinerU 解析超时 / Timed out.");
    let zipResponse = await this.fetchWithTimeout(zipURL, {}, settings.timeoutMS);
    if (!zipResponse.ok) throw new Error(`结果下载失败 / Download failed (HTTP ${zipResponse.status})`);
    return this.extractMineruZip(new Uint8Array(await zipResponse.arrayBuffer()), file.name);
  },

  async parseWithMineruFree(file, settings) {
    let base = "https://mineru.net";
    let apply = this.unwrapMineru(await this.requestJSON(`${base}/api/v1/agent/parse/file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        file_name: file.name,
        language: settings.mineruLanguage,
        is_ocr: settings.mineruEnableOCR,
        enable_formula: settings.mineruEnableFormula,
        enable_table: settings.mineruEnableTable
      })
    }, settings.timeoutMS));
    if (!apply?.task_id || !apply?.file_url) throw new Error("MinerU 免费接口未返回任务信息 / Invalid free API response.");
    let upload = await this.fetchWithTimeout(apply.file_url, {
      method: "PUT",
      omitContentType: true,
      body: file.bytes
    }, settings.timeoutMS);
    if (!upload.ok) throw new Error(`文件上传失败 / Upload failed (HTTP ${upload.status}): ${(await upload.text()).slice(0, 200)}`);
    let deadline = Date.now() + settings.timeoutMS;
    while (Date.now() < deadline) {
      let data = this.unwrapMineru(await this.requestJSON(
        `${base}/api/v1/agent/parse/${encodeURIComponent(apply.task_id)}`, {}, settings.timeoutMS));
      if (data?.state === "done" && data.markdown_url) {
        let response = await this.fetchWithTimeout(data.markdown_url, {}, settings.timeoutMS);
        if (!response.ok) throw new Error(`Markdown 下载失败 / Download failed (HTTP ${response.status})`);
        return { markdown: await response.text(), images: [] };
      }
      if (data?.state === "failed") throw new Error(`MinerU 解析失败 / Failed: ${data.err_msg || ""}`);
      await Zotero.Promise.delay(settings.pollIntervalMS);
    }
    throw new Error("MinerU 解析超时 / Timed out.");
  },

  pathToNSIFile(path, create = false) {
    let file = Components.classes["@mozilla.org/file/local;1"]
      .createInstance(Components.interfaces.nsIFile);
    file.initWithPath(path);
    if (create && !file.exists()) file.create(Components.interfaces.nsIFile.NORMAL_FILE_TYPE, 0o600);
    return file;
  },

  pickMarkdownEntry(zipReader, originalName) {
    let entries = [];
    let enumerator = zipReader.findEntries(null);
    while (enumerator.hasMore()) {
      let name = enumerator.getNext();
      if (/\.md$/i.test(name)) entries.push(name);
    }
    let stem = MinerUToZoteroCore.fileStem(originalName).toLowerCase();
    return entries.find(name => /(^|\/)full\.md$/i.test(name))
      || entries.find(name => MinerUToZoteroCore.fileStem(name).toLowerCase() === stem)
      || entries[0]
      || "";
  },

  pickContentListEntry(entryMap) {
    let entries = [...entryMap.values()];
    return entries.find(name => /(?:^|\/)content_list_v2\.json$/i.test(name))
      || entries.find(name => /_content_list_v2\.json$/i.test(name))
      || entries.find(name => /(?:^|\/)content_list\.json$/i.test(name))
      || entries.find(name => /_content_list\.json$/i.test(name))
      || "";
  },

  mineruStructuredText(value) {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(item => this.mineruStructuredText(item))
      .filter(Boolean).join(" ");
    if (!value || typeof value !== "object") return "";
    if (typeof value.text === "string") return value.text;
    if (typeof value.content === "string") return value.content;
    let preferred = [
      "content", "title_content", "paragraph_content", "math_content",
      "list_items", "table_body", "table_caption", "table_footnote",
      "image_caption", "image_footnote", "chart_caption", "chart_footnote",
      "code_content", "code_caption", "code_footnote", "algorithm_content"
    ];
    return preferred.filter(key => value[key] !== undefined)
      .map(key => this.mineruStructuredText(value[key]))
      .filter(Boolean).join(" ");
  },

  normalizeMineruContentList(data) {
    let pages = new Map();
    let addBlock = (pageIndex, block) => {
      pageIndex = parseInt(pageIndex, 10);
      if (!Number.isFinite(pageIndex) || pageIndex < 0 || !block) return;
      let text = this.mineruStructuredText(block).replace(/\s+/g, " ").trim();
      if (!text) return;
      let level = parseInt(block.text_level ?? block.content?.level ?? 0, 10);
      if (!Number.isFinite(level) || level < 0) level = 0;
      if (String(block.type || "").toLowerCase() === "title" && level === 0) level = 1;
      if (!pages.has(pageIndex)) pages.set(pageIndex, []);
      pages.get(pageIndex).push({
        type: String(block.type || "text"),
        text,
        level,
        bbox: Array.isArray(block.bbox) ? block.bbox.slice(0, 4) : null
      });
    };
    if (Array.isArray(data) && (data.length === 0 || Array.isArray(data[0]))) {
      data.forEach((blocks, pageIndex) => {
        for (let block of blocks || []) addBlock(pageIndex, block);
      });
    } else if (Array.isArray(data)) {
      for (let block of data) addBlock(block?.page_idx ?? block?.pageIndex, block);
    } else if (Array.isArray(data?.pages)) {
      data.pages.forEach((page, index) => {
        let pageIndex = page?.page_idx ?? page?.pageIndex ?? index;
        for (let block of page?.blocks || page?.content || []) addBlock(pageIndex, block);
      });
    }
    return [...pages].sort((a, b) => a[0] - b[0]).map(([pageIndex, blocks]) => ({
      pageIndex,
      blocks
    }));
  },

  buildZipEntryMap(zipReader) {
    let map = new Map();
    let enumerator = zipReader.findEntries(null);
    while (enumerator.hasMore()) {
      let name = enumerator.getNext();
      if (!name.endsWith("/")) map.set(MinerUToZoteroCore.normalizeArchivePath(name).toLowerCase(), name);
    }
    return map;
  },

  async readZipEntry(zipReader, tempDir, entryName) {
    let output = PathUtils.join(tempDir,
      `entry-${Date.now()}-${Math.random().toString(36).slice(2)}-${MinerUToZoteroCore.sanitizeFileName(MinerUToZoteroCore.fileNameFromPath(entryName))}`);
    zipReader.extract(entryName, this.pathToNSIFile(output, true));
    try { return new Uint8Array(await IOUtils.read(output)); }
    finally { await IOUtils.remove(output).catch(() => {}); }
  },

  collectReferencedImageEntries(markdown, markdownEntry, entryMap) {
    let entries = new Set();
    let add = target => {
      let resolved = MinerUToZoteroCore.resolveArchiveReference(markdownEntry, target).toLowerCase();
      let actual = entryMap.get(resolved);
      if (actual && /\.(png|jpe?g|gif|webp|bmp|jp2|svg|tiff?)$/i.test(actual)) entries.add(actual);
    };
    for (let match of String(markdown).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      let target = String(match[1]).trim();
      if (target.startsWith("<")) target = target.slice(1, target.indexOf(">"));
      else target = target.split(/\s/)[0];
      add(target);
    }
    for (let match of String(markdown).matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi)) add(match[1]);
    return [...entries];
  },

  async extractMineruZip(zipBytes, originalName) {
    let tempDir = PathUtils.join(PathUtils.tempDir,
      `mineru-to-zotero-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    let zipPath = PathUtils.join(tempDir, "result.zip");
    await IOUtils.makeDirectory(tempDir, { createAncestors: true });
    await IOUtils.write(zipPath, zipBytes);
    let zipReader = Components.classes["@mozilla.org/libjar/zip-reader;1"]
      .createInstance(Components.interfaces.nsIZipReader);
    try {
      zipReader.open(this.pathToNSIFile(zipPath));
      let markdownEntry = this.pickMarkdownEntry(zipReader, originalName);
      if (!markdownEntry) throw new Error("结果 ZIP 中没有 Markdown / No Markdown in ZIP.");
      let markdown = new TextDecoder("utf-8").decode(await this.readZipEntry(zipReader, tempDir, markdownEntry));
      let entryMap = this.buildZipEntryMap(zipReader);
      let pages = [];
      let contentListEntry = this.pickContentListEntry(entryMap);
      if (contentListEntry) {
        try {
          let contentListText = new TextDecoder("utf-8").decode(
            await this.readZipEntry(zipReader, tempDir, contentListEntry));
          pages = this.normalizeMineruContentList(JSON.parse(contentListText));
        } catch (error) {
          this.log(`Cannot read MinerU page content list: ${error}`);
          Zotero.logError(error);
        }
      }
      let usedNames = new Set();
      let namesByEntry = new Map();
      let images = [];
      for (let entryName of this.collectReferencedImageEntries(markdown, markdownEntry, entryMap)) {
        let fileName = MinerUToZoteroCore.uniqueImageName(
          MinerUToZoteroCore.fileNameFromPath(entryName), usedNames);
        namesByEntry.set(MinerUToZoteroCore.normalizeArchivePath(entryName).toLowerCase(), fileName);
        images.push({ fileName, bytes: await this.readZipEntry(zipReader, tempDir, entryName) });
      }
      return {
        markdown: MinerUToZoteroCore.rewriteImageLinks(markdown, markdownEntry, namesByEntry),
        images,
        pages
      };
    } finally {
      try { zipReader.close(); } catch (_error) {}
      await IOUtils.remove(tempDir, { recursive: true }).catch(() => {});
    }
  },

  async resolveExecutable(command) {
    let { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
    let executable = command;
    if (!/[\\/]/.test(command)) {
      executable = await Subprocess.pathSearch(command);
      if (!executable) throw new Error(`找不到命令 "${command}" / Command not found.`);
    }
    return { Subprocess, executable };
  },

  decodeProcessOutput(value) {
    if (typeof value === "string") return value;
    if (value instanceof Uint8Array) return new TextDecoder("utf-8").decode(value);
    if (value?.buffer) return new TextDecoder("utf-8").decode(value);
    return String(value || "");
  },

  async runCommand(command, args) {
    let { Subprocess, executable } = await this.resolveExecutable(command);
    let process = await Subprocess.call({
      command: executable,
      arguments: args,
      stderr: "pipe",
      environment: { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      environmentAppend: true
    });
    let [stdoutValue, stderrValue, result] = await Promise.all([
      process.stdout.readString(),
      process.stderr.readString(),
      process.wait()
    ]);
    let stdout = this.decodeProcessOutput(stdoutValue);
    let stderr = this.decodeProcessOutput(stderrValue);
    if (result.exitCode !== 0) throw new Error(stderr.trim() || `命令退出码 / Exit code ${result.exitCode}`);
    return stdout;
  },

  async parseWithMarkitdown(file, settings) {
    let markdown = await this.runCommand(settings.markitdownCommand, [file.path]);
    if (!markdown.trim()) throw new Error("markitdown 返回空内容 / Empty output.");
    MinerUToZoteroCore.assertNotCidGarbage(markdown);
    return { markdown, images: [] };
  },

  async parseWithDocling(file, settings) {
    let run = async backend => {
      let outputDir = PathUtils.join(PathUtils.tempDir,
        `docling-zotero-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      await IOUtils.makeDirectory(outputDir, { createAncestors: true });
      try {
        let args = ["convert", file.path, "--to", "md", "--output", outputDir];
        if (backend) args.push("--pdf-backend", backend);
        await this.runCommand(settings.doclingCommand, args);
        let children = await IOUtils.getChildren(outputDir);
        let mdPath = children.find(path => MinerUToZoteroCore.extensionOf(path) === "md");
        if (!mdPath) throw new Error("docling 未生成 Markdown / No Markdown output.");
        let markdown = await IOUtils.readUTF8(mdPath);
        if (!markdown.trim()) throw new Error("docling 返回空内容 / Empty output.");
        return { markdown, images: [] };
      } finally {
        await IOUtils.remove(outputDir, { recursive: true }).catch(() => {});
      }
    };
    try { return await run(null); }
    catch (error) {
      if (/找不到命令|Command not found/.test(error?.message || "")) throw error;
      return run("pypdfium2");
    }
  },

  bytesToBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  },

  imageMime(extension) {
    return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
      gif: "image/gif", bmp: "image/bmp" })[extension] || "";
  },

  async parseWithVision(file, settings) {
    let mime = this.imageMime(file.extension);
    if (!mime) throw new Error("视觉 OCR 仅支持图片 / Vision OCR only supports images.");
    if (!settings.visionBaseURL || !settings.visionApiKey || !settings.visionModel) {
      throw new Error("视觉 OCR 配置不完整 / Incomplete Vision OCR settings.");
    }
    let endpoint = settings.visionBaseURL.endsWith("/chat/completions")
      ? settings.visionBaseURL : settings.visionBaseURL + "/chat/completions";
    let json = await this.requestJSON(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.visionApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: settings.visionModel,
        temperature: 0,
        max_tokens: 4096,
        messages: [{ role: "user", content: [
          { type: "text", text: settings.visionPrompt },
          { type: "image_url", image_url: { url: `data:${mime};base64,${this.bytesToBase64(file.bytes)}` } }
        ] }]
      })
    }, settings.timeoutMS);
    let markdown = json?.choices?.[0]?.message?.content;
    if (typeof markdown !== "string" || !markdown.trim()) throw new Error("视觉模型返回空内容 / Empty model output.");
    return { markdown, images: [] };
  },

  async getBaiduAccessToken(settings) {
    if (!settings.baiduApiKey || !settings.baiduSecretKey) throw new Error("未配置百度 API Key / Secret Key.");
    let url = "https://aip.baidubce.com/oauth/2.0/token?grant_type=client_credentials"
      + `&client_id=${encodeURIComponent(settings.baiduApiKey)}`
      + `&client_secret=${encodeURIComponent(settings.baiduSecretKey)}`;
    let json = await this.requestJSON(url, { method: "POST" }, settings.timeoutMS);
    if (!json.access_token) throw new Error(`百度鉴权失败 / Auth failed: ${json.error_description || json.error || "unknown"}`);
    return json.access_token;
  },

  async postBaiduForm(url, values, settings) {
    let json = await this.requestJSON(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(values).toString()
    }, settings.timeoutMS);
    if (json.error_code !== undefined && json.error_code !== 0) {
      throw new Error(`百度 OCR ${json.error_code}: ${json.error_msg || "unknown"}`);
    }
    return json;
  },

  async parseWithBaidu(file, settings) {
    let token = await this.getBaiduAccessToken(settings);
    let submitURL = `https://aip.baidubce.com/rest/2.0/brain/online/v2/parser/task?access_token=${encodeURIComponent(token)}`;
    let submit = await this.postBaiduForm(submitURL, {
      file_data: this.bytesToBase64(file.bytes),
      file_name: file.name,
      recognize_formula: settings.baiduRecognizeFormula ? "1" : "0"
    }, settings);
    let taskID = submit?.result?.task_id;
    if (!taskID) throw new Error("百度未返回 task_id / No task ID.");
    let queryURL = `https://aip.baidubce.com/rest/2.0/brain/online/v2/parser/task/query?access_token=${encodeURIComponent(token)}`;
    let deadline = Date.now() + settings.timeoutMS;
    while (Date.now() < deadline) {
      let query = await this.postBaiduForm(queryURL, { task_id: taskID }, settings);
      if (query?.result?.status === "success" && query.result.markdown_url) {
        let response = await this.fetchWithTimeout(query.result.markdown_url, {}, settings.timeoutMS);
        if (!response.ok) throw new Error(`Markdown 下载失败 / Download failed (HTTP ${response.status})`);
        return { markdown: await response.text(), images: [] };
      }
      if (query?.result?.status === "failed") {
        throw new Error(`百度解析失败 / Failed: ${query.result?.task_error?.error_msg || ""}`);
      }
      await Zotero.Promise.delay(settings.pollIntervalMS);
    }
    throw new Error("百度解析超时 / Timed out.");
  },

  async parseWithTextin(file, settings) {
    if (!settings.textinAppId || !settings.textinSecretCode) {
      throw new Error("未配置 TextIn App ID / Secret Code.");
    }
    let json = await this.requestJSON(
      "https://api.textin.com/ai/service/v1/pdf_to_markdown?get_image=none&markdown_details=0&table_flavor=md",
      {
        method: "POST",
        headers: {
          "x-ti-app-id": settings.textinAppId,
          "x-ti-secret-code": settings.textinSecretCode,
          "Content-Type": "application/octet-stream"
        },
        body: file.bytes
      },
      settings.timeoutMS
    );
    if (json.code !== undefined && json.code !== 200) throw new Error(`TextIn ${json.code}: ${json.message || "unknown"}`);
    let markdown = json?.result?.markdown;
    if (typeof markdown !== "string" || !markdown.trim()) throw new Error("TextIn 返回空内容 / Empty output.");
    return { markdown, images: [] };
  },

  unwrapDoc2x(json) {
    if (json?.code !== "success") throw new Error(`Doc2X ${json?.code ?? "?"}: ${json?.msg || "unknown"}`);
    return json.data;
  },

  async parseWithDoc2x(file, settings) {
    if (!settings.doc2xApiKey) throw new Error("未配置 Doc2X API Key.");
    let headers = { Authorization: `Bearer ${settings.doc2xApiKey}` };
    let pre = this.unwrapDoc2x(await this.requestJSON(
      "https://v2.doc2x.noedgeai.com/api/v2/parse/preupload",
      { method: "POST", headers }, settings.timeoutMS));
    if (!pre?.uid || !pre?.url) throw new Error("Doc2X 未返回上传信息 / Invalid preupload response.");
    let upload = await this.fetchWithTimeout(pre.url, {
      method: "PUT",
      omitContentType: true,
      body: file.bytes
    }, settings.timeoutMS);
    if (!upload.ok) throw new Error(`文件上传失败 / Upload failed (HTTP ${upload.status}): ${(await upload.text()).slice(0, 200)}`);
    let deadline = Date.now() + settings.timeoutMS;
    while (Date.now() < deadline) {
      let data = this.unwrapDoc2x(await this.requestJSON(
        `https://v2.doc2x.noedgeai.com/api/v2/parse/status?uid=${encodeURIComponent(pre.uid)}`,
        { headers }, settings.timeoutMS));
      if (data?.status === "success") {
        let markdown = (data?.result?.pages || [])
          .slice().sort((a, b) => a.page_idx - b.page_idx)
          .map(page => page.md || "").join("\n\n");
        markdown = MinerUToZoteroCore.normalizeDoc2xMarkdown(markdown);
        if (!markdown.trim()) throw new Error("Doc2X 返回空内容 / Empty output.");
        return { markdown, images: [] };
      }
      if (data?.status === "failed") throw new Error(`Doc2X 解析失败 / Failed: ${data.detail || ""}`);
      await Zotero.Promise.delay(settings.pollIntervalMS);
    }
    throw new Error("Doc2X 解析超时 / Timed out.");
  },

  async parentItemFor(attachment) {
    return attachment.parentItemID ? await Zotero.Items.getAsync(attachment.parentItemID) : null;
  },

  collectPDFHighlights(attachment) {
    let highlights = [];
    for (let annotation of attachment?.getAnnotations?.(false, false) || []) {
      if (annotation?.annotationType !== "highlight") continue;
      let text = String(annotation.annotationText || "").trim();
      if (!text) continue;
      let position = annotation.annotationPosition;
      if (typeof position === "string") {
        try { position = JSON.parse(position); } catch (_error) { position = null; }
      }
      let pageIndex = Number.isInteger(position?.pageIndex) ? position.pageIndex : null;
      let sortIndex = String(annotation.annotationSortIndex || "");
      if (pageIndex === null) {
        let match = sortIndex.match(/^(\d+)\|/);
        if (match) pageIndex = parseInt(match[1], 10);
      }
      let color = MinerUToZoteroCore.sanitizeHighlightColor(annotation.annotationColor);
      let highlight = { text, color, pageIndex, sortIndex };
      let comment = String(annotation.annotationComment || "").trim();
      let key = String(annotation.key || "").trim();
      if (comment) highlight.comment = comment;
      if (key) highlight.key = key;
      highlights.push(highlight);
    }
    return highlights.sort((a, b) => a.sortIndex.localeCompare(b.sortIndex));
  },

  async resolvePDFOutlineItems(pdfDocument, items) {
    let output = [];
    for (let item of items || []) {
      let pageIndex = null;
      try {
        let destination = item.dest;
        if (typeof destination === "string") destination = await pdfDocument.getDestination(destination);
        if (Array.isArray(destination) && destination.length) {
          pageIndex = Number.isInteger(destination[0])
            ? destination[0]
            : await pdfDocument.getPageIndex(destination[0]);
        }
      } catch (error) {
        this.log(`Cannot resolve outline destination "${item?.title || ""}": ${error}`);
      }
      let children = await this.resolvePDFOutlineItems(pdfDocument, item.items || []);
      if (pageIndex === null) {
        let firstChildPage = children.find(child => Number.isInteger(child.pageIndex));
        if (firstChildPage) pageIndex = firstChildPage.pageIndex;
      }
      output.push({
        title: String(item.title || "未命名章节").trim() || "未命名章节",
        pageIndex,
        items: children
      });
    }
    return output;
  },

  async getPDFOutline(attachment) {
    let loadingTask;
    this.lastPDFOutlineError = null;
    try {
      let PDFJS = ChromeUtils.importESModule("resource://zotero/reader/pdf/build/pdf.mjs");
      if (PDFJS.GlobalWorkerOptions && !PDFJS.GlobalWorkerOptions.workerSrc) {
        PDFJS.GlobalWorkerOptions.workerSrc = "resource://zotero/reader/pdf/build/pdf.worker.mjs";
      }
      let file = await this.getAttachmentFile(attachment);
      loadingTask = PDFJS.getDocument({
        data: file.bytes,
        // Bootstrap add-ons run without a DOM window/navigator. These flags
        // keep PDF.js on its data-only path, which is sufficient for outline
        // and destination parsing and avoids probing browser-only globals.
        isImageDecoderSupported: false,
        useWorkerFetch: false,
        cMapUrl: "resource://zotero/reader/pdf/web/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "resource://zotero/reader/pdf/web/standard_fonts/",
        wasmUrl: "resource://zotero/reader/pdf/web/wasm/"
      });
      let pdfDocument = await loadingTask.promise;
      return await this.resolvePDFOutlineItems(pdfDocument, await pdfDocument.getOutline() || []);
    } catch (error) {
      this.lastPDFOutlineError = error?.stack || error?.message || String(error);
      this.log("PDF outline unavailable: " + error);
      Zotero.logError(error);
      return [];
    } finally {
      if (loadingTask) await Promise.resolve(loadingTask.destroy()).catch(() => {});
    }
  },

  resultTitle(attachment, settings = this.getSettings()) {
    let source = attachment.getFilename?.() || attachment.getField?.("title") || "document";
    let prefix = settings && typeof settings === "object"
      ? settings.parsedMarkdownPrefix ?? "Parsed - "
      : this.getSettings().parsedMarkdownPrefix;
    return MinerUToZoteroCore.sanitizeFileName(`${prefix}${MinerUToZoteroCore.fileStem(source)}`);
  },

  async findExistingResult(attachment, title) {
    let parent = await this.parentItemFor(attachment);
    if (!parent) return null;
    let legacyMatch = null;
    for (let id of parent.getAttachments?.() || []) {
      let item = Zotero.Items.get(id);
      if (!item || item.id === attachment.id || !item.isAttachment?.()) continue;
      if (item.getField("title") !== title || !this.itemHasTag(item, this.RESULT_TAG)) continue;
      if ((item.relatedItems || []).includes(attachment.key)) return item;
      if (!legacyMatch && !(item.relatedItems || []).length) legacyMatch = item;
    }
    return legacyMatch;
  },

  isMarkdownAttachment(item) {
    if (!item?.isAttachment?.()) return false;
    let name = item.getFilename?.() || item.getField?.("title") || "";
    return MinerUToZoteroCore.extensionOf(name) === "md"
      || String(item.attachmentContentType || "").toLowerCase() === "text/markdown";
  },

  async findExistingParsedMarkdown(attachment) {
    let parent = await this.parentItemFor(attachment);
    if (!parent) return null;
    let source = attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf";
    let sourceStem = MinerUToZoteroCore.fileStem(source).toLowerCase();
    let legacyMatch = null;
    for (let id of parent.getAttachments?.() || []) {
      let item = Zotero.Items.get(id);
      if (!item || item.id === attachment.id || !this.isMarkdownAttachment(item)) continue;
      if (this.itemHasTag(item, this.HIGHLIGHT_RESULT_TAG)
        || String(item.getField?.("title") || "").startsWith("Highlight - ")) continue;
      let related = item.relatedItems || [];
      if (related.includes(attachment.key)) return item;
      if (!this.itemHasTag(item, this.RESULT_TAG)) continue;
      let title = String(item.getField?.("title") || "").toLowerCase();
      if (title.endsWith(` - ${sourceStem}`) || title.includes(sourceStem)) return item;
      if (!legacyMatch) legacyMatch = item;
    }
    return legacyMatch;
  },

  prepareStorageResult(attachment, parsed, settings) {
    let source = attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf";
    let noteName = MinerUToZoteroCore.fileStem(source);
    let date = MinerUToZoteroCore.todayStamp();
    let usedNames = new Set();
    let replacements = new Map();
    let images = (parsed.images || []).map((image, index) => {
      let oldName = MinerUToZoteroCore.sanitizeFileName(image.fileName);
      let desired = MinerUToZoteroCore.buildAttachmentName(settings, {
        noteName,
        index: index + 1,
        date,
        originalRef: oldName
      });
      let fileName = MinerUToZoteroCore.uniqueImageName(desired, usedNames);
      replacements.set(oldName, fileName);
      replacements.set(`images/${oldName}`, fileName);
      return { ...image, fileName };
    });
    return {
      markdown: MinerUToZoteroCore.rewriteSavedImageLinks(parsed.markdown, replacements),
      images
    };
  },

  async saveImages(storagePath, images) {
    if (!images?.length) return;
    for (let image of images) {
      let name = MinerUToZoteroCore.sanitizeFileName(image.fileName);
      await IOUtils.write(PathUtils.join(storagePath, name), image.bytes);
    }
  },

  itemHasTag(item, tag) {
    return (item?.getTags?.() || []).some(entry => entry.tag === tag);
  },

  joinRelative(root, relative) {
    let parts = String(relative || "").split("/").filter(Boolean);
    return parts.length ? PathUtils.join(root, ...parts) : root;
  },

  profileDirectory() {
    if (PathUtils.profileDir) return PathUtils.profileDir;
    return Services.dirsvc.get("ProfD", Components.interfaces.nsIFile).path;
  },

  externalStateDirectory(attachment) {
    let libraryID = Number.isInteger(attachment?.libraryID) ? attachment.libraryID : 0;
    let key = MinerUToZoteroCore.sanitizeFileName(
      String(attachment?.key || attachment?.id || "unknown"));
    return PathUtils.join(
      this.profileDirectory(), "mineru-to-zotero", "state", `${libraryID}-${key}`);
  },

  externalStatePath(attachment) {
    return PathUtils.join(this.externalStateDirectory(attachment), "state.json");
  },

  externalPageMapPath(attachment) {
    return PathUtils.join(this.externalStateDirectory(attachment), "mineru-pages.json");
  },

  async loadExternalState(attachment) {
    let path = this.externalStatePath(attachment);
    if (!(await IOUtils.exists(path))) return null;
    try {
      let state = JSON.parse(await IOUtils.readUTF8(path));
      return state && typeof state === "object" ? state : null;
    } catch (error) {
      this.log(`Cannot load external-only state: ${error}`);
      Zotero.logError(error);
      return null;
    }
  },

  async writeExternalState(attachment, state) {
    let directory = this.externalStateDirectory(attachment);
    await IOUtils.makeDirectory(directory, { createAncestors: true });
    let record = {
      version: 1,
      libraryID: Number.isInteger(attachment?.libraryID) ? attachment.libraryID : 0,
      attachmentKey: String(attachment?.key || ""),
      sourceFileName: attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf",
      ...state,
      updatedAt: new Date().toISOString()
    };
    await IOUtils.writeUTF8(this.externalStatePath(attachment), JSON.stringify(record, null, 2));
    return record;
  },

  async saveExternalPageMap(attachment, pages) {
    let path = this.externalPageMapPath(attachment);
    if (!Array.isArray(pages) || !pages.length) {
      if (await IOUtils.exists(path)) await IOUtils.remove(path).catch(() => {});
      return null;
    }
    await IOUtils.makeDirectory(this.externalStateDirectory(attachment), { createAncestors: true });
    await IOUtils.writeUTF8(path, JSON.stringify({ version: 1, pages }));
    return path;
  },

  async loadExternalPageMap(attachment) {
    let path = this.externalPageMapPath(attachment);
    if (!(await IOUtils.exists(path))) return [];
    try {
      let parsed = JSON.parse(await IOUtils.readUTF8(path));
      return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.pages) ? parsed.pages : [];
    } catch (error) {
      this.log(`Cannot load external-only MinerU page map: ${error}`);
      Zotero.logError(error);
      return [];
    }
  },

  externalResultPaths(attachment, settings) {
    this.validateSaveSettings(settings);
    let sourceName = MinerUToZoteroCore.fileStem(
      attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf");
    let date = MinerUToZoteroCore.todayStamp();
    let tokens = { filename: sourceName, noteName: sourceName, date };
    let markdownFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.markdownSavePath, tokens));
    let imageFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.attachmentSavePath, tokens));
    let markdownDirectory = this.joinRelative(settings.exportRootDirectory, markdownFolder);
    return {
      sourceName,
      date,
      markdownDirectory,
      parsedMarkdownPath: PathUtils.join(
        markdownDirectory, this.resultTitle(attachment, settings) + ".md"),
      highlightMarkdownPath: PathUtils.join(
        markdownDirectory, this.highlightResultTitle(attachment, settings) + ".md"),
      imageDirectory: this.joinRelative(settings.exportRootDirectory, imageFolder)
    };
  },

  async findImageDirectoryForMarkdown(markdown, candidates) {
    let references = MinerUToZoteroCore.collectLocalImageReferences(markdown);
    let directories = [...new Set((candidates || []).filter(Boolean))];
    if (!references.length) return directories[0] || null;
    for (let directory of directories) {
      let complete = true;
      for (let reference of references) {
        let fileName = MinerUToZoteroCore.fileNameFromPath(reference);
        if (!(await IOUtils.exists(PathUtils.join(directory, fileName)))) {
          complete = false;
          break;
        }
      }
      if (complete) return directory;
    }
    return null;
  },

  async findExistingExternalResult(attachment, settings) {
    if (!settings.exportRootDirectory) return null;
    let current = this.externalResultPaths(attachment, settings);
    let state = await this.loadExternalState(attachment);
    let candidates = [...new Set([
      state?.parsedMarkdownPath,
      current.parsedMarkdownPath
    ].filter(Boolean))];
    for (let path of candidates) {
      if (!(await IOUtils.exists(path))) continue;
      let markdown = await IOUtils.readUTF8(path);
      let imageDirectory = await this.findImageDirectoryForMarkdown(markdown, [
        state?.imageDirectory,
        current.imageDirectory,
        PathUtils.parent(path)
      ]);
      let references = MinerUToZoteroCore.collectLocalImageReferences(markdown);
      if (references.length && !imageDirectory) continue;
      return { kind: "external", path, markdown, imageDirectory, state, current };
    }
    return null;
  },

  async copyExternalImages(markdown, sourceDirectory, paths, settings) {
    let references = MinerUToZoteroCore.collectLocalImageReferences(markdown);
    if (!references.length) return { markdown, imageCount: 0 };
    if (!sourceDirectory) {
      throw new Error("外部 Markdown 引用的图片已丢失，需要重新解析 PDF。");
    }
    await IOUtils.makeDirectory(paths.imageDirectory, { createAncestors: true });
    let replacements = new Map();
    let usedNames = new Set();
    let index = 0;
    for (let reference of references) {
      let oldName = MinerUToZoteroCore.fileNameFromPath(reference);
      let sourcePath = PathUtils.join(sourceDirectory, oldName);
      if (!(await IOUtils.exists(sourcePath))) {
        throw new Error(`外部图片已丢失 / Missing external image: ${oldName}`);
      }
      let finalName = MinerUToZoteroCore.uniqueImageName(
        MinerUToZoteroCore.buildAttachmentName(settings, {
          noteName: paths.sourceName,
          index: ++index,
          date: paths.date,
          originalRef: oldName
        }),
        usedNames
      );
      let targetPath = PathUtils.join(paths.imageDirectory, finalName);
      if (sourcePath !== targetPath) {
        await IOUtils.write(targetPath, new Uint8Array(await IOUtils.read(sourcePath)));
      }
      replacements.set(reference, finalName);
      replacements.set(oldName, finalName);
    }
    return {
      markdown: MinerUToZoteroCore.rewriteSavedImageLinks(markdown, replacements),
      imageCount: references.length
    };
  },

  async markParentParsed(attachment) {
    let parent = await this.parentItemFor(attachment);
    if (parent && !this.itemHasTag(parent, this.PARENT_TAG)) {
      parent.addTag(this.PARENT_TAG, 0);
      await parent.saveTx();
    }
  },

  async uniqueFilePath(folder, desiredName) {
    let safe = MinerUToZoteroCore.sanitizeFileName(desiredName);
    let dot = safe.lastIndexOf(".");
    let stem = dot > 0 ? safe.slice(0, dot) : safe;
    let ext = dot > 0 ? safe.slice(dot) : "";
    let candidate = PathUtils.join(folder, safe);
    let index = 1;
    while (await IOUtils.exists(candidate)) {
      candidate = PathUtils.join(folder, `${stem} ${index++}${ext}`);
    }
    return candidate;
  },

  async ensureMarkdownAttachmentName(item, title) {
    let safeTitle = MinerUToZoteroCore.sanitizeFileName(title);
    let desiredFileName = safeTitle + ".md";
    let currentFileName = item.getFilename?.() || "";
    if (currentFileName !== desiredFileName && typeof item.renameAttachmentFile === "function") {
      let renamed = await item.renameAttachmentFile(desiredFileName);
      if (renamed === false) {
        throw new Error(`无法将 Markdown 附件重命名为 ${desiredFileName}`);
      }
    }
    if (item.getField?.("title") !== safeTitle) {
      item.setField?.("title", safeTitle);
      await item.saveTx?.();
    }
    return item.getFilePathAsync
      ? await item.getFilePathAsync()
      : item.getFilePath?.();
  },

  validateSaveSettings(settings) {
    if (!settings.markdownSavePath) {
      throw new Error("Markdown 保存文件夹不能为空 / Markdown folder cannot be empty.");
    }
    if (!settings.attachmentSavePath) {
      throw new Error("图片附件保存文件夹不能为空 / Attachment folder cannot be empty.");
    }
    if (settings.attachmentRename === "custom" && !settings.attachmentRenameTemplate) {
      throw new Error("自定义重命名模板不能为空 / Rename template cannot be empty.");
    }
    let sample = { filename: "document", noteName: "document", date: "2026-01-01" };
    MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.markdownSavePath, sample));
    MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.attachmentSavePath, sample));
    if (settings.exportRootDirectory) {
      let absolute = PathUtils.isAbsolute
        ? PathUtils.isAbsolute(settings.exportRootDirectory)
        : /^(?:\/|[a-z]:[\\/])/i.test(settings.exportRootDirectory);
      if (!absolute) {
        throw new Error("导出根目录必须是绝对路径 / Export root must be an absolute path.");
      }
    }
  },

  async exportResult(attachment, parsed, settings, highlightPayload = null) {
    if (!settings.exportRootDirectory) return null;
    this.validateSaveSettings(settings);
    let source = attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf";
    let sourceName = MinerUToZoteroCore.fileStem(source);
    let date = MinerUToZoteroCore.todayStamp();
    let mdFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.markdownSavePath, {
        filename: sourceName,
        noteName: sourceName,
        date
      }));
    let mdDirectory = this.joinRelative(settings.exportRootDirectory, mdFolder);
    await IOUtils.makeDirectory(mdDirectory, { createAncestors: true });
    let notePath = await this.uniqueFilePath(mdDirectory,
      `${this.resultTitle(attachment, settings)}.md`);
    let noteName = MinerUToZoteroCore.fileStem(notePath);
    let attachmentFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.attachmentSavePath, {
        filename: sourceName,
        noteName,
        date
      }));
    let attachmentDirectory = this.joinRelative(settings.exportRootDirectory, attachmentFolder);
    let replacements = new Map();
    if (parsed.images?.length) {
      await IOUtils.makeDirectory(attachmentDirectory, { createAncestors: true });
      for (let index = 0; index < parsed.images.length; index++) {
        let image = parsed.images[index];
        let oldName = MinerUToZoteroCore.sanitizeFileName(image.fileName);
        let desired = MinerUToZoteroCore.buildAttachmentName(settings, {
          noteName,
          index: index + 1,
          date,
          originalRef: oldName
        });
        let imagePath = await this.uniqueFilePath(attachmentDirectory, desired);
        await IOUtils.write(imagePath, image.bytes);
        let finalName = MinerUToZoteroCore.fileNameFromPath(imagePath);
        replacements.set(oldName, finalName);
        replacements.set(`images/${oldName}`, finalName);
      }
    }
    let markdown = MinerUToZoteroCore.rewriteSavedImageLinks(parsed.markdown, replacements);
    if (highlightPayload) {
      markdown = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
        markdown, highlightPayload.highlights, highlightPayload.pages).markdown;
    }
    await IOUtils.writeUTF8(notePath, markdown);
    return notePath;
  },

  pageMapPath(markdownPath) {
    return PathUtils.join(PathUtils.parent(markdownPath), "mineru-pages.json");
  },

  async savePageMap(markdownPath, pages) {
    if (!markdownPath || !Array.isArray(pages) || !pages.length) return null;
    let path = this.pageMapPath(markdownPath);
    await IOUtils.writeUTF8(path, JSON.stringify({ version: 1, pages }));
    return path;
  },

  async loadPageMap(markdownPath) {
    if (!markdownPath) return [];
    let path = this.pageMapPath(markdownPath);
    if (!(await IOUtils.exists(path))) return [];
    try {
      let parsed = JSON.parse(await IOUtils.readUTF8(path));
      return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.pages) ? parsed.pages : [];
    } catch (error) {
      this.log(`Cannot load MinerU page map: ${error}`);
      Zotero.logError(error);
      return [];
    }
  },

  async buildPDFHighlightPayload(attachment, bodyMarkdown = "", pages = []) {
    let highlights = this.collectPDFHighlights(attachment);
    let outline = await this.getPDFOutline(attachment);
    let fuzzyMarkdown = MinerUToZoteroCore.buildFuzzyHighlightOutlineMarkdown(
      bodyMarkdown, highlights, pages);
    return {
      highlights,
      outline,
      pages,
      markdown: fuzzyMarkdown
        || MinerUToZoteroCore.buildHighlightOutlineMarkdown(outline, highlights),
      matchMethod: fuzzyMarkdown
        ? (pages.length ? "exact-then-page-fuzzy" : "exact-then-body-fuzzy")
        : "pdf-outline"
    };
  },

  async saveExternalOnlyResult(attachment, parsed, settings) {
    this.validateSaveSettings(settings);
    let paths = this.externalResultPaths(attachment, settings);
    let storageResult = this.prepareStorageResult(attachment, parsed, settings);
    let highlightPayload = await this.buildPDFHighlightPayload(
      attachment, storageResult.markdown, parsed.pages || []);
    let inlineResult = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
      storageResult.markdown, highlightPayload.highlights, highlightPayload.pages);
    storageResult.markdown = inlineResult.markdown;

    await IOUtils.makeDirectory(paths.markdownDirectory, { createAncestors: true });
    if (storageResult.images.length) {
      await IOUtils.makeDirectory(paths.imageDirectory, { createAncestors: true });
      await this.saveImages(paths.imageDirectory, storageResult.images);
    }
    await IOUtils.writeUTF8(paths.parsedMarkdownPath, storageResult.markdown);
    await this.saveExternalPageMap(attachment, parsed.pages || []);
    let previous = await this.loadExternalState(attachment);
    await this.writeExternalState(attachment, {
      parser: settings.parser,
      parsedMarkdownPath: paths.parsedMarkdownPath,
      highlightMarkdownPath: previous?.highlightMarkdownPath || null,
      imageDirectory: paths.imageDirectory,
      parsedMarkdownPrefix: settings.parsedMarkdownPrefix,
      highlightMarkdownPrefix: settings.highlightMarkdownPrefix
    });
    if (settings.exportHighlightsOnly) {
      await this.saveExternalHighlightOnlyResult(attachment, settings, highlightPayload);
    }
    await this.markParentParsed(attachment);
    this.log(`Saved external-only ${paths.parsedMarkdownPath} (${storageResult.images.length} images)`);
    return {
      kind: "external",
      path: paths.parsedMarkdownPath,
      markdown: storageResult.markdown,
      imageDirectory: paths.imageDirectory,
      highlightPayload,
      inlineHighlightStats: inlineResult.stats
    };
  },

  async syncHighlightsToExternalMarkdown(attachment, existing, settings, payload = null) {
    let current = existing.markdown === undefined
      ? await IOUtils.readUTF8(existing.path)
      : existing.markdown;
    let pages = await this.loadExternalPageMap(attachment);
    payload ||= await this.buildPDFHighlightPayload(attachment, current, pages);
    let inlineResult = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
      current, payload.highlights, payload.pages);
    let paths = this.externalResultPaths(attachment, settings);
    let copied = await this.copyExternalImages(
      inlineResult.markdown, existing.imageDirectory, paths, settings);
    await IOUtils.makeDirectory(paths.markdownDirectory, { createAncestors: true });
    await IOUtils.writeUTF8(paths.parsedMarkdownPath, copied.markdown);
    let previous = await this.loadExternalState(attachment);
    await this.writeExternalState(attachment, {
      parser: previous?.parser || settings.parser,
      parsedMarkdownPath: paths.parsedMarkdownPath,
      highlightMarkdownPath: previous?.highlightMarkdownPath || null,
      imageDirectory: paths.imageDirectory,
      parsedMarkdownPrefix: settings.parsedMarkdownPrefix,
      highlightMarkdownPrefix: settings.highlightMarkdownPrefix
    });
    await this.markParentParsed(attachment);
    this.log(`Synchronized ${payload.highlights.length} PDF highlights to external Markdown`);
    return {
      ...payload,
      externalPath: paths.parsedMarkdownPath,
      exportedImageCount: copied.imageCount,
      parsedMarkdown: copied.markdown,
      inlineHighlightStats: inlineResult.stats
    };
  },

  async migrateInternalResultToExternal(attachment, resultAttachment, settings) {
    let internalPath = resultAttachment.getFilePathAsync
      ? await resultAttachment.getFilePathAsync()
      : resultAttachment.getFilePath?.();
    if (!internalPath) throw new Error("现有 Markdown 文件丢失 / Existing Markdown file is missing.");
    let current = await IOUtils.readUTF8(internalPath);
    let pages = await this.loadPageMap(internalPath);
    let payload = await this.buildPDFHighlightPayload(attachment, current, pages);
    let inlineResult = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
      current, payload.highlights, payload.pages);
    let paths = this.externalResultPaths(attachment, settings);
    let copied = await this.copyExternalImages(
      inlineResult.markdown, PathUtils.parent(internalPath), paths, settings);
    await IOUtils.makeDirectory(paths.markdownDirectory, { createAncestors: true });
    await IOUtils.writeUTF8(paths.parsedMarkdownPath, copied.markdown);
    await this.saveExternalPageMap(attachment, pages);
    await this.writeExternalState(attachment, {
      parser: settings.parser,
      parsedMarkdownPath: paths.parsedMarkdownPath,
      highlightMarkdownPath: null,
      imageDirectory: paths.imageDirectory,
      parsedMarkdownPrefix: settings.parsedMarkdownPrefix,
      highlightMarkdownPrefix: settings.highlightMarkdownPrefix,
      migratedFromZoteroAttachmentKey: resultAttachment.key || null
    });
    await this.markParentParsed(attachment);
    this.log(`Migrated existing Zotero Markdown to external-only storage: ${paths.parsedMarkdownPath}`);
    return {
      ...payload,
      externalPath: paths.parsedMarkdownPath,
      exportedImageCount: copied.imageCount,
      parsedMarkdown: copied.markdown,
      inlineHighlightStats: inlineResult.stats
    };
  },

  async saveExternalHighlightOnlyResult(attachment, settings, payload = null) {
    payload ||= await this.buildPDFHighlightPayload(attachment);
    let paths = this.externalResultPaths(attachment, settings);
    await IOUtils.makeDirectory(paths.markdownDirectory, { createAncestors: true });
    await IOUtils.writeUTF8(paths.highlightMarkdownPath, payload.markdown);
    let previous = await this.loadExternalState(attachment);
    await this.writeExternalState(attachment, {
      ...(previous || {}),
      parsedMarkdownPath: previous?.parsedMarkdownPath || paths.parsedMarkdownPath,
      highlightMarkdownPath: paths.highlightMarkdownPath,
      imageDirectory: previous?.imageDirectory || paths.imageDirectory,
      parsedMarkdownPrefix: settings.parsedMarkdownPrefix,
      highlightMarkdownPrefix: settings.highlightMarkdownPrefix
    });
    this.log(`Saved external-only highlight Markdown: ${paths.highlightMarkdownPath}`);
    return {
      attachment: null,
      externalPath: paths.highlightMarkdownPath,
      markdown: payload.markdown,
      highlightCount: payload.highlights.length
    };
  },

  async exportStoredParsedResult(attachment, resultAttachment, settings, markdown = null) {
    if (!settings.exportRootDirectory) return null;
    this.validateSaveSettings(settings);
    let resultPath = resultAttachment.getFilePathAsync
      ? await resultAttachment.getFilePathAsync()
      : resultAttachment.getFilePath?.();
    if (!resultPath) throw new Error("现有 Markdown 文件丢失 / Existing Markdown file is missing.");
    if (markdown === null) markdown = await IOUtils.readUTF8(resultPath);

    let sourceName = MinerUToZoteroCore.fileStem(
      attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf");
    let date = MinerUToZoteroCore.todayStamp();
    let markdownFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.markdownSavePath, {
        filename: sourceName,
        noteName: sourceName,
        date
      }));
    let markdownDirectory = this.joinRelative(settings.exportRootDirectory, markdownFolder);
    await IOUtils.makeDirectory(markdownDirectory, { createAncestors: true });
    let externalMarkdownPath = PathUtils.join(markdownDirectory,
      this.resultTitle(attachment, settings) + ".md");

    let attachmentFolder = MinerUToZoteroCore.sanitizeRelativePath(
      MinerUToZoteroCore.resolveTemplate(settings.attachmentSavePath, {
        filename: sourceName,
        noteName: sourceName,
        date
      }));
    let attachmentDirectory = this.joinRelative(settings.exportRootDirectory, attachmentFolder);
    let storageDirectory = PathUtils.parent(resultPath);
    let references = MinerUToZoteroCore.collectLocalImageReferences(markdown);
    let sources = new Map();
    for (let reference of references) {
      let fileName = MinerUToZoteroCore.fileNameFromPath(reference);
      let sourcePath = PathUtils.join(storageDirectory, fileName);
      if (this.IMAGE_EXTENSIONS.has(MinerUToZoteroCore.extensionOf(fileName))
        && await IOUtils.exists(sourcePath)) {
        sources.set(fileName.toLowerCase(), { fileName, sourcePath });
      }
    }
    for (let childPath of await IOUtils.getChildren(storageDirectory)) {
      let fileName = MinerUToZoteroCore.fileNameFromPath(childPath);
      if (!this.IMAGE_EXTENSIONS.has(MinerUToZoteroCore.extensionOf(fileName))) continue;
      sources.set(fileName.toLowerCase(), { fileName, sourcePath: childPath });
    }

    let replacements = new Map();
    let finalNames = new Map();
    let usedNames = new Set();
    if (sources.size) await IOUtils.makeDirectory(attachmentDirectory, { createAncestors: true });
    let index = 0;
    for (let source of sources.values()) {
      let desired = MinerUToZoteroCore.buildAttachmentName(settings, {
        noteName: sourceName,
        index: ++index,
        date,
        originalRef: source.fileName
      });
      let finalName = MinerUToZoteroCore.uniqueImageName(desired, usedNames);
      finalNames.set(source.fileName.toLowerCase(), finalName);
      await IOUtils.write(PathUtils.join(attachmentDirectory, finalName),
        new Uint8Array(await IOUtils.read(source.sourcePath)));
    }
    for (let reference of references) {
      let sourceNameKey = MinerUToZoteroCore.fileNameFromPath(reference).toLowerCase();
      let finalName = finalNames.get(sourceNameKey);
      if (!finalName) continue;
      replacements.set(reference, finalName);
      replacements.set(MinerUToZoteroCore.fileNameFromPath(reference), finalName);
    }
    let externalMarkdown = MinerUToZoteroCore.rewriteSavedImageLinks(markdown, replacements);
    await IOUtils.writeUTF8(externalMarkdownPath, externalMarkdown);
    this.log(`Fully exported stored Markdown and ${sources.size} images to ${externalMarkdownPath}`);
    return { markdownPath: externalMarkdownPath, imageCount: sources.size };
  },

  async syncHighlightsToParsedMarkdown(attachment, resultAttachment, settings, payload = null) {
    let path = resultAttachment.getFilePathAsync
      ? await resultAttachment.getFilePathAsync()
      : resultAttachment.getFilePath?.();
    if (!path) throw new Error("现有 Markdown 文件丢失 / Existing Markdown file is missing.");
    let current = await IOUtils.readUTF8(path);
    payload ||= await this.buildPDFHighlightPayload(
      attachment, current, await this.loadPageMap(path));
    let inlineResult = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
      current, payload.highlights, payload.pages);
    let merged = inlineResult.markdown;
    if (merged !== current) await IOUtils.writeUTF8(path, merged);

    let expectedTitle = this.resultTitle(attachment, settings);
    await this.ensureMarkdownAttachmentName(resultAttachment, expectedTitle);

    let changed = false;
    if (!this.itemHasTag(resultAttachment, this.RESULT_TAG)) {
      resultAttachment.addTag(this.RESULT_TAG, 0);
      changed = true;
    }
    if (!(resultAttachment.relatedItems || []).includes(attachment.key)) {
      resultAttachment.addRelatedItem(attachment);
      changed = true;
    }
    if (changed) await resultAttachment.saveTx();

    let exported = await this.exportStoredParsedResult(
      attachment, resultAttachment, settings, merged);
    this.log(`Synchronized ${payload.highlights.length} PDF highlights to parsed Markdown`);
    return {
      ...payload,
      attachment: resultAttachment,
      externalPath: exported?.markdownPath || null,
      exportedImageCount: exported?.imageCount || 0,
      parsedMarkdown: merged,
      inlineHighlightStats: inlineResult.stats
    };
  },

  highlightResultTitle(attachment, settings = this.getSettings()) {
    let source = attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf";
    let prefix = settings && typeof settings === "object"
      ? settings.highlightMarkdownPrefix ?? "Highlight - "
      : this.getSettings().highlightMarkdownPrefix;
    return MinerUToZoteroCore.sanitizeFileName(`${prefix}${MinerUToZoteroCore.fileStem(source)}`);
  },

  async findExistingHighlightResult(attachment, title) {
    let parent = await this.parentItemFor(attachment);
    if (!parent) return null;
    let relatedMatch = null;
    for (let id of parent.getAttachments?.() || []) {
      let item = Zotero.Items.get(id);
      if (!item || item.id === attachment.id || !this.isMarkdownAttachment(item)) continue;
      let tagged = this.itemHasTag(item, this.HIGHLIGHT_RESULT_TAG);
      let related = (item.relatedItems || []).includes(attachment.key);
      if (item.getField?.("title") === title && (tagged || related)) return item;
      if (!relatedMatch && tagged && related) relatedMatch = item;
    }
    return relatedMatch;
  },

  async saveHighlightOnlyResult(attachment, settings, payload = null) {
    if (settings.exportRootDirectory) {
      return this.saveExternalHighlightOnlyResult(attachment, settings, payload);
    }
    payload ||= await this.buildPDFHighlightPayload(attachment);
    let { highlights, markdown } = payload;
    let title = this.highlightResultTitle(attachment, settings);
    let fileName = MinerUToZoteroCore.sanitizeFileName(title) + ".md";
    let existing = await this.findExistingHighlightResult(attachment, title);
    let resultAttachment;
    if (existing) {
      let path = existing.getFilePathAsync ? await existing.getFilePathAsync() : existing.getFilePath?.();
      if (!path) throw new Error("现有高亮 Markdown 文件丢失 / Existing highlight file is missing.");
      await IOUtils.writeUTF8(path, markdown);
      resultAttachment = existing;
      await this.ensureMarkdownAttachmentName(resultAttachment, title);
      let changed = false;
      if (!this.itemHasTag(resultAttachment, this.HIGHLIGHT_RESULT_TAG)) {
        resultAttachment.addTag(this.HIGHLIGHT_RESULT_TAG, 0);
        changed = true;
      }
      if (!(resultAttachment.relatedItems || []).includes(attachment.key)) {
        resultAttachment.addRelatedItem(attachment);
        changed = true;
      }
      if (changed) await resultAttachment.saveTx();
    } else {
      let tempDir = PathUtils.join(PathUtils.tempDir,
        `document-parser-highlight-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      let tempPath = PathUtils.join(tempDir, fileName);
      await IOUtils.makeDirectory(tempDir, { createAncestors: true });
      await IOUtils.writeUTF8(tempPath, markdown);
      try {
        let parent = await this.parentItemFor(attachment);
        resultAttachment = await Zotero.Attachments.importFromFile({
          file: tempPath,
          libraryID: attachment.libraryID,
          parentItemID: parent?.id,
          contentType: "text/markdown",
          charset: "utf-8"
        });
        resultAttachment.setField("title", title);
        resultAttachment.addTag(this.HIGHLIGHT_RESULT_TAG, 0);
        resultAttachment.addRelatedItem(attachment);
        await resultAttachment.saveTx();
      } finally {
        await IOUtils.remove(tempDir, { recursive: true }).catch(() => {});
      }
    }

    let externalPath = null;
    if (settings.exportRootDirectory) {
      this.validateSaveSettings(settings);
      let source = MinerUToZoteroCore.fileStem(
        attachment.getFilename?.() || attachment.getField?.("title") || "document.pdf");
      let date = MinerUToZoteroCore.todayStamp();
      let folder = MinerUToZoteroCore.sanitizeRelativePath(
        MinerUToZoteroCore.resolveTemplate(settings.markdownSavePath, {
          filename: source,
          noteName: source,
          date
        }));
      let directory = this.joinRelative(settings.exportRootDirectory, folder);
      await IOUtils.makeDirectory(directory, { createAncestors: true });
      externalPath = PathUtils.join(directory, fileName);
      await IOUtils.writeUTF8(externalPath, markdown);
    }
    this.log(`Saved ${title} (${highlights.length} highlights)` +
      (externalPath ? `; exported to ${externalPath}` : ""));
    return { attachment: resultAttachment, externalPath, markdown, highlightCount: highlights.length };
  },

  async saveResult(attachment, parsed, settings) {
    if (settings.exportRootDirectory) {
      return this.saveExternalOnlyResult(attachment, parsed, settings);
    }
    this.validateSaveSettings(settings);
    let storageResult = this.prepareStorageResult(attachment, parsed, settings);
    let highlightPayload = await this.buildPDFHighlightPayload(
      attachment, storageResult.markdown, parsed.pages || []);
    let inlineResult = MinerUToZoteroCore.applyPDFHighlightsToMarkdown(
      storageResult.markdown, highlightPayload.highlights, highlightPayload.pages);
    storageResult.markdown = inlineResult.markdown;
    let title = this.resultTitle(attachment, settings);
    let markdownFileName = MinerUToZoteroCore.sanitizeFileName(title) + ".md";
    let existing = settings.replaceExisting ? await this.findExistingResult(attachment, title) : null;
    let resultAttachment;
    if (existing) {
      let path = existing.getFilePathAsync ? await existing.getFilePathAsync() : existing.getFilePath?.();
      if (!path) throw new Error("现有 Markdown 附件文件丢失 / Existing result file is missing.");
      await IOUtils.writeUTF8(path, storageResult.markdown);
      resultAttachment = existing;
    } else {
      let tempDir = PathUtils.join(PathUtils.tempDir,
        `document-parser-md-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      let tempPath = PathUtils.join(tempDir, markdownFileName);
      await IOUtils.makeDirectory(tempDir, { createAncestors: true });
      await IOUtils.writeUTF8(tempPath, storageResult.markdown);
      try {
        let parent = await this.parentItemFor(attachment);
        resultAttachment = await Zotero.Attachments.importFromFile({
          file: tempPath,
          libraryID: attachment.libraryID,
          parentItemID: parent?.id,
          contentType: "text/markdown",
          charset: "utf-8"
        });
        resultAttachment.setField("title", title);
        resultAttachment.addTag(this.RESULT_TAG, 0);
        resultAttachment.addRelatedItem(attachment);
        await resultAttachment.saveTx();
      } finally {
        await IOUtils.remove(tempDir, { recursive: true }).catch(() => {});
      }
    }

    let resultPath = resultAttachment.getFilePathAsync
      ? await resultAttachment.getFilePathAsync()
      : resultAttachment.getFilePath?.();
    if (resultPath) {
      await this.saveImages(PathUtils.parent(resultPath), storageResult.images);
      await this.savePageMap(resultPath, parsed.pages || []);
    }
    let exported = await this.exportStoredParsedResult(
      attachment, resultAttachment, settings, storageResult.markdown);
    if (settings.exportHighlightsOnly) {
      await this.saveHighlightOnlyResult(attachment, settings, highlightPayload);
    }
    let parent = await this.parentItemFor(attachment);
    if (parent && !this.itemHasTag(parent, this.PARENT_TAG)) {
      parent.addTag(this.PARENT_TAG, 0);
      await parent.saveTx();
    }
    this.log(`Saved ${title} (${parsed.images?.length || 0} images)` +
      (exported?.markdownPath ? `; exported to ${exported.markdownPath}` : ""));
    return resultAttachment;
  },

  async checkConfiguration(settings = this.getSettings()) {
    this.validateSaveSettings(settings);
    let lines = [
      `当前后端 / Backend: ${this.PARSER_LABELS[settings.parser]}`,
      `Markdown 文件夹 / folder: ${settings.markdownSavePath}`,
      `解析 Markdown 前缀 / parsed prefix: ${settings.parsedMarkdownPrefix || "（空）/ empty"}`,
      `高亮 Markdown 前缀 / highlight prefix: ${settings.highlightMarkdownPrefix || "（空）/ empty"}`,
      `图片文件夹 / folder: ${settings.attachmentSavePath}`,
      `保存模式 / storage: ${settings.exportRootDirectory
        ? `仅外部目录 / external only (${settings.exportRootDirectory})`
        : "Zotero 附件 / Zotero attachments"}`
    ];
    switch (settings.parser) {
      case "mineru":
        if (!settings.mineruToken && !settings.useFreeWhenNoToken) {
          throw new Error("未配置 MinerU Token，且免费模式已关闭。");
        }
        lines.push(settings.mineruToken
          ? "MinerU Token：已配置 / configured"
          : "MinerU：免费模式（不导出图片）/ free mode (no extracted images)");
        break;
      case "markitdown":
        lines.push(`markitdown: ${(await this.runCommand(settings.markitdownCommand, ["--version"])).trim()}`);
        break;
      case "docling":
        lines.push(`docling: ${(await this.runCommand(settings.doclingCommand, ["--version"])).trim()}`);
        break;
      case "vision":
        if (!settings.visionBaseURL || !settings.visionApiKey || !settings.visionModel) {
          throw new Error("视觉 OCR 需要 API 地址、Key 和模型名。");
        }
        lines.push(`Vision model: ${settings.visionModel}`);
        break;
      case "baidu":
        if (!settings.baiduApiKey || !settings.baiduSecretKey) throw new Error("百度 OCR 需要 API Key 与 Secret Key。");
        lines.push("百度 OCR AK/SK：已配置 / configured");
        break;
      case "textin":
        if (!settings.textinAppId || !settings.textinSecretCode) throw new Error("TextIn 需要 App ID 与 Secret Code。");
        lines.push("TextIn 凭据：已配置 / configured");
        break;
      case "doc2x":
        if (!settings.doc2xApiKey) throw new Error("Doc2X 需要 API Key。");
        lines.push("Doc2X API Key：已配置 / configured");
        break;
    }
    return { ok: true, detail: lines.join("\n") };
  },

  async testCurrentBackend(settings = this.getSettings()) {
    await this.checkConfiguration(settings);
    switch (settings.parser) {
      case "mineru": {
        if (!settings.mineruToken) {
          let response = await this.fetchWithTimeout("https://mineru.net", { method: "GET" }, settings.timeoutMS);
          if (!response.ok) throw new Error(`MinerU 免费服务不可达 / Unreachable (HTTP ${response.status})`);
          return { ok: true, detail: "MinerU 免费服务连接正常；实际解析能力会在转换 PDF 时验证。" };
        }
        let json = await this.requestJSON(`${settings.mineruApiBaseURL}/file-urls/batch`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.mineruToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ files: [{ name: "__mineru_to_zotero_probe__.pdf" }] })
        }, settings.timeoutMS);
        this.unwrapMineru(json);
        return { ok: true, detail: "MinerU API 连接与 Token 验证通过。" };
      }
      case "markitdown":
        return { ok: true, detail: (await this.runCommand(settings.markitdownCommand, ["--version"])).trim() || "markitdown 可用" };
      case "docling":
        return { ok: true, detail: (await this.runCommand(settings.doclingCommand, ["--version"])).trim() || "docling 可用" };
      case "vision": {
        let response = await this.fetchWithTimeout(`${settings.visionBaseURL}/models`, {
          headers: { Authorization: `Bearer ${settings.visionApiKey}` }
        }, settings.timeoutMS);
        if (!response.ok) throw new Error(`Vision API 测试失败 / Failed (HTTP ${response.status})`);
        return { ok: true, detail: `Vision API 连接正常（${settings.visionModel}）。` };
      }
      case "baidu":
        await this.getBaiduAccessToken(settings);
        return { ok: true, detail: "百度 OCR 连接与 AK/SK 验证通过。" };
      case "textin": {
        let response = await this.fetchWithTimeout(
          "https://api.textin.com/ai/service/v1/pdf_to_markdown?get_image=none&markdown_details=0&table_flavor=md",
          {
            method: "POST",
            headers: {
              "x-ti-app-id": settings.textinAppId,
              "x-ti-secret-code": settings.textinSecretCode,
              "Content-Type": "application/octet-stream"
            },
            body: new Uint8Array()
          }, settings.timeoutMS);
        if (response.status === 401 || response.status === 403) {
          throw new Error(`TextIn 鉴权失败 / Authentication failed (HTTP ${response.status})`);
        }
        return { ok: true, detail: "TextIn 服务可达且凭据已被接口接受；完整解析请用 PDF 验证。" };
      }
      case "doc2x": {
        let data = this.unwrapDoc2x(await this.requestJSON(
          "https://v2.doc2x.noedgeai.com/api/v2/parse/preupload",
          { method: "POST", headers: { Authorization: `Bearer ${settings.doc2xApiKey}` } },
          settings.timeoutMS));
        if (!data?.uid || !data?.url) throw new Error("Doc2X 测试返回无效 / Invalid probe response.");
        return { ok: true, detail: "Doc2X 连接与 API Key 验证通过。" };
      }
      default:
        throw new Error("未知解析后端 / Unknown backend.");
    }
  },

  showAlert(window, title, message) {
    let prompt = Services.prompt;
    prompt.alert(window || null, title, message);
  },

  reportFatal(window, error) {
    Zotero.logError(error);
    this.showAlert(window, "Document Parser", error?.message || String(error));
  }
};
