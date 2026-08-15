const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../core.js");

function marked(text, color = "#ffd400") {
  return `<mark data-zotero-highlight="true" style="background-color: ${color};">${text}</mark>`;
}

test("recognizes supported attachment types", () => {
  assert.equal(core.SUPPORTED_EXTENSIONS.includes("pdf"), true);
  assert.equal(core.SUPPORTED_EXTENSIONS.includes("docx"), true);
  assert.equal(core.SUPPORTED_EXTENSIONS.includes("exe"), false);
  assert.equal(core.extensionOf("C:\\Papers\\Study.PDF"), "pdf");
});

test("normalizes archive paths without escaping root", () => {
  assert.equal(core.normalizeArchivePath("paper/./images/../fig.png"), "paper/fig.png");
  assert.equal(core.normalizeArchivePath("../../fig.png"), "fig.png");
  assert.equal(core.resolveArchiveReference("paper/full.md", "../assets/a.png"), "assets/a.png");
  assert.equal(core.resolveArchiveReference("paper/full.md", "https://example.com/a.png"), "");
});

test("rewrites Markdown and HTML image references", () => {
  const names = new Map([["paper/images/a.png", "figure-1.png"]]);
  const source = "![figure](images/a.png)\n<img src='images/a.png'>";
  assert.equal(
    core.rewriteImageLinks(source, "paper/full.md", names),
    "![figure](images/figure-1.png)\n<img src='images/figure-1.png'>"
  );
});

test("deduplicates sanitized image names", () => {
  const used = new Set();
  assert.equal(core.uniqueImageName("figure.png", used), "figure.png");
  assert.equal(core.uniqueImageName("figure.png", used), "figure-2.png");
  assert.equal(core.uniqueImageName("bad:name.png", used), "bad_name.png");
});

test("mirrors Obsidian save templates and attachment rename modes", () => {
  assert.equal(core.resolveTemplate("MinerU/{filename}/{date}", {
    filename: "Paper", date: "2026-08-14"
  }), "MinerU/Paper/2026-08-14");
  assert.equal(core.sanitizeRelativePath("MinerU/Paper/images"), "MinerU/Paper/images");
  assert.throws(() => core.sanitizeRelativePath("../outside"), /\.\./);
  assert.equal(core.relativePath("MinerU/Paper", "MinerU/Paper/images", "figure.png"), "images/figure.png");
  assert.equal(core.relativePath("Notes/Paper", "Assets/Paper", "figure.png"), "../../Assets/Paper/figure.png");
  assert.equal(core.buildAttachmentName({ attachmentRename: "date-index" }, {
    noteName: "Paper", index: 2, date: "2026-08-14", originalRef: "x.jpg"
  }), "2026-08-14-2.jpg");
  assert.equal(core.buildAttachmentName({
    attachmentRename: "custom",
    attachmentRenameTemplate: "{noteName}_{index}_{date}.{ext}"
  }, {
    noteName: "Paper", index: 3, date: "2026-08-14", originalRef: "x.webp"
  }), "Paper_3_2026-08-14.webp");
});

test("rewrites renamed saved image targets", () => {
  const replacements = new Map([["images/a.png", "../assets/Paper-1.png"]]);
  assert.equal(
    core.rewriteSavedImageLinks("![a](images/a.png)\n<img src=\"images/a.png\">", replacements),
    "![a](../assets/Paper-1.png)\n<img src=\"../assets/Paper-1.png\">"
  );
});

test("collects unique local Markdown and HTML image references", () => {
  const markdown = [
    "![](Paper-1.png)",
    "![again](./Paper-1.png)",
    "<img src='legacy/figure two.jpg'>",
    "![](https://example.com/remote.png)",
    "<img src=\"data:image/png;base64,AAAA\">"
  ].join("\n");
  assert.deepEqual(core.collectLocalImageReferences(markdown), [
    "Paper-1.png", "legacy/figure two.jpg"
  ]);
});

test("normalizes Doc2X formula delimiters", () => {
  const source = "<!-- Meanless: 1 -->\\( x_1 \\) and \\[ y \\]";
  assert.equal(core.normalizeDoc2xMarkdown(source), "$x_1$ and $$y$$");
});

test("rejects CID-dominated local parser output", () => {
  assert.throws(() => core.assertNotCidGarbage("(cid:1)".repeat(30)), /MinerU/);
  assert.doesNotThrow(() => core.assertNotCidGarbage("normal text (cid:1)"));
});

test("keeps the PDF outline and places highlights under the nearest chapter", () => {
  const markdown = core.buildHighlightOutlineMarkdown([
    { title: "Introduction", pageIndex: 0, items: [] },
    {
      title: "Methods", pageIndex: 2, items: [
        { title: "Data", pageIndex: 3, items: [] }
      ]
    }
  ], [
    { text: "Introduction highlight", color: "#ffd400", pageIndex: 0, sortIndex: "00000|000001" },
    { text: "Methods highlight", color: "#5fb236", pageIndex: 2, sortIndex: "00002|000001" },
    { text: "Data highlight", color: "#2ea8e5", pageIndex: 4, sortIndex: "00004|000001" }
  ]);
  assert.ok(markdown.startsWith(`# Introduction\n\n${marked("Introduction highlight")}`));
  assert.ok(markdown.includes(
    `# Methods\n\n${marked("Methods highlight", "#5fb236")}\n\n## Data\n\n${marked("Data highlight", "#2ea8e5")}`));
  assert.doesNotMatch(markdown, /未归类高亮/);
});

test("puts highlights before the first resolvable outline entry in an unassigned section", () => {
  const markdown = core.buildHighlightOutlineMarkdown([
    { title: "Later chapter", pageIndex: 2, items: [] }
  ], [
    { text: "Front matter", pageIndex: 0, sortIndex: "00000|000001" }
  ]);
  assert.match(markdown, /^# Later chapter/m);
  assert.ok(markdown.includes(`# 未归类高亮\n\n${marked("Front matter")}`));
});

test("fuzzy-matches OCR-different highlights to the most similar Markdown section", () => {
  const body = [
    "# Introduction",
    "This section explains the background and research motivation.",
    "",
    "# Methods",
    "The proposed frame-work achieves 95.2 % accuracy on the benchmark dataset.",
    "",
    "# Results",
    "The baseline model reaches only 71 percent accuracy."
  ].join("\n");
  const highlight = "The proposed framework acheives 95.2% accuracy on benchmark data set";
  const markdown = core.buildFuzzyHighlightOutlineMarkdown(body, [
    { text: highlight, sortIndex: "00001|000001" }
  ]);
  assert.ok(core.bestHighlightTextSimilarity(highlight,
    "The proposed frame-work achieves 95.2 % accuracy on the benchmark dataset.") > 0.75);
  assert.ok(markdown.indexOf("# Methods") < markdown.indexOf(marked(highlight)));
  assert.ok(markdown.indexOf(marked(highlight)) < markdown.indexOf("# Results"));
  assert.doesNotMatch(markdown, /未匹配高亮/);
});

test("fuzzy matching chooses the highest-scoring body when sections share words", () => {
  const markdown = core.buildFuzzyHighlightOutlineMarkdown([
    "# Earlier",
    "The model improves accuracy on a small validation set.",
    "",
    "# Best match",
    "Our model substantially improves retrieval accuracy on the large benchmark corpus."
  ].join("\n"), [
    { text: "model improves retrieval accuracy on large benchmark corpus", sortIndex: "1" }
  ]);
  assert.ok(markdown.includes(
    `# Best match\n\n${marked("model improves retrieval accuracy on large benchmark corpus")}`));
});

test("uses the highlight page for fuzzy matching instead of scanning other pages", () => {
  const body = [
    "# Page One",
    "The quantum encoder improves retrieval accuracy on a large benchmark.",
    "",
    "# Page Two",
    "The classical decoder reports a different evaluation result."
  ].join("\n");
  const highlight = "quantum encoder improoves retrieval accuracy on benchmark";
  const pageMap = [
    { pageIndex: 0, blocks: [
      { type: "title", text: "Page One", level: 1 },
      { type: "text", text: "The quantum encoder improves retrieval accuracy on a large benchmark.", level: 0 }
    ] },
    { pageIndex: 1, blocks: [
      { type: "title", text: "Page Two", level: 1 },
      { type: "text", text: "The classical decoder reports a different evaluation accuracy result.", level: 0 }
    ] }
  ];
  const markdown = core.buildFuzzyHighlightOutlineMarkdown(body, [
    { text: highlight, pageIndex: 1, sortIndex: "00001|1" }
  ], pageMap);
  assert.ok(markdown.indexOf("# Page Two") < markdown.indexOf(marked(highlight)));
  assert.ok(!markdown.startsWith(`# Page One\n\n${marked(highlight)}`));
});

test("performs ordinary exact matching before consulting the highlight page", () => {
  const exact = "Exact highlighted sentence";
  const markdown = core.buildFuzzyHighlightOutlineMarkdown([
    "# Exact Section", exact, "", "# Wrong Page", "Other text"
  ].join("\n"), [
    { text: exact, pageIndex: 1, sortIndex: "00001|1" }
  ], [
    { pageIndex: 1, blocks: [
      { type: "title", text: "Wrong Page", level: 1 },
      { type: "text", text: "Other text", level: 0 }
    ] }
  ]);
  assert.ok(markdown.includes(`# Exact Section\n\n${marked("Exact highlighted sentence")}`));
});

test("renders highlight-only content without blockquote syntax", () => {
  assert.equal(core.sanitizeHighlightColor("#5FB236"), "#5fb236");
  assert.equal(core.sanitizeHighlightColor("red; color: white"), "#ffd400");
  assert.equal(
    core.renderHighlightMarkdown({ text: "A < B & C\nsecond line", color: "#a28ae5" }),
    `${marked("A &lt; B &amp; C", "#a28ae5")}\n${marked("second line", "#a28ae5")}`
  );
  assert.equal(
    core.renderHighlightMarkdown({
      text: "Annotated highlight",
      color: "#ffd400",
      comment: "First line\nSecond line"
    }),
    `${marked("Annotated highlight")}\n\n**注释：** First line\nSecond line`
  );
  assert.doesNotMatch(core.renderHighlightMarkdown({ text: "No quote" }), /^>/m);
});

test("links parsed highlights to stable Markdown footnotes and refreshes comments", () => {
  const source = "# Introduction\n\nOriginal highlighted sentence in the body.\n";
  const first = core.applyPDFHighlightsToMarkdown(source, [{
    key: "ABC123XY",
    text: "Original highlighted sentence",
    color: "#ffd400",
    comment: "Important conclusion\nCheck the experiment section"
  }]);
  assert.ok(first.markdown.includes(
    `${marked("Original highlighted sentence")}[^zotero-highlight-abc123xy]`));
  assert.ok(first.markdown.includes(
    "[^zotero-highlight-abc123xy]: Important conclusion\n    Check the experiment section"));
  assert.equal((first.markdown.match(/mineru-to-zotero:highlight-notes:start/g) || []).length, 1);

  const updated = core.applyPDFHighlightsToMarkdown(first.markdown, [{
    key: "ABC123XY",
    text: "Original highlighted sentence",
    color: "#5fb236",
    comment: "Updated note"
  }]);
  assert.equal((updated.markdown.match(/\[\^zotero-highlight-abc123xy\]/g) || []).length, 2);
  assert.ok(updated.markdown.includes("[^zotero-highlight-abc123xy]: Updated note"));
  assert.doesNotMatch(updated.markdown, /Important conclusion|Check the experiment section/);
  assert.ok(updated.markdown.includes("background-color: #5fb236;"));

  const cleared = core.applyPDFHighlightsToMarkdown(updated.markdown, []).markdown;
  assert.equal(cleared, source);
});

test("places a parsed highlight footnote after a Markdown link target", () => {
  const result = core.applyPDFHighlightsToMarkdown(
    "Read [Attention Residuals](https://example.com/paper) for details.\n",
    [{
      key: "LINKNOTE",
      text: "Attention Residuals",
      color: "#f19837",
      comment: "Related work"
    }]
  );
  assert.ok(result.markdown.includes(
    `Read [${marked("Attention Residuals", "#f19837")}](https://example.com/paper)[^zotero-highlight-linknote] for details.`));
});

test("highlights the matched text in place and refreshes its PDF color", () => {
  const source = "# Introduction\n\nThis is **important text** today.\n";
  const first = core.applyPDFHighlightsToMarkdown(source, [
    { text: "This is important text", color: "#ffd400" }
  ]);
  assert.equal(first.stats.matched, 1);
  assert.doesNotMatch(first.markdown, /# PDF 高亮/);
  assert.match(first.markdown,
    /<mark[^>]*background-color: #ffd400;[^>]*>This is <\/mark>\*\*<mark[^>]*>important text<\/mark>\*\*/);
  const updated = core.applyPDFHighlightsToMarkdown(first.markdown, [
    { text: "This is important text", color: "#5fb236" }
  ]);
  assert.equal(updated.stats.matched, 1);
  assert.equal((updated.markdown.match(/data-zotero-highlight=/g) || []).length, 2);
  assert.doesNotMatch(updated.markdown, /#ffd400/);
  assert.match(updated.markdown, /background-color: #5fb236/);
});

test("keeps bracketed citation numbers inside one highlight element", () => {
  const source = "Kimi K3 is built on Kimi Delta Attention [63] and Attention Residuals [57].";
  const result = core.applyPDFHighlightsToMarkdown(source, [
    { text: "Kimi Delta Attention [63]", color: "#ffd400" },
    { text: "Attention Residuals [57]", color: "#ffd400" }
  ]);
  assert.equal(result.stats.matched, 2);
  assert.ok(result.markdown.includes(marked("Kimi Delta Attention [63]")));
  assert.ok(result.markdown.includes(marked("Attention Residuals [57]")));
  assert.doesNotMatch(result.markdown, /\[<mark\b/);
  assert.equal((result.markdown.match(/data-zotero-highlight=/g) || []).length, 2);
});

test("highlights a real Markdown link label without corrupting its target", () => {
  const result = core.applyPDFHighlightsToMarkdown(
    "Read [Attention Residuals](https://example.com/paper) for details.",
    [{ text: "Attention Residuals", color: "#f19837" }]
  );
  assert.equal(result.stats.matched, 1);
  assert.equal(result.markdown,
    `Read [${marked("Attention Residuals", "#f19837")}](https://example.com/paper) for details.`);
});

test("removes old appended sections and generated marks when highlights are deleted", () => {
  const source = [
    "# Parsed body",
    "",
    marked("Original text"),
    "",
    "<!-- mineru-to-zotero:pdf-highlights:start -->",
    "# PDF 高亮",
    "Old appended content",
    "<!-- mineru-to-zotero:pdf-highlights:end -->"
  ].join("\n");
  assert.equal(core.applyPDFHighlightsToMarkdown(source, []).markdown,
    "# Parsed body\n\nOriginal text\n");
});

test("uses a MinerU page block to fuzzy-highlight the original Markdown text", () => {
  const source = "# First\n\nMinerU Zotero Integratlon Test 2026\n";
  const result = core.applyPDFHighlightsToMarkdown(source, [{
    text: "MinerU Zotero Integration Test 2026",
    color: "#2ea8e5",
    pageIndex: 0
  }], [{
    pageIndex: 0,
    blocks: [{ type: "text", text: "MinerU Zotero Integratlon Test 2026", level: 0 }]
  }]);
  assert.equal(result.stats.matched, 1);
  assert.match(result.markdown,
    /<mark[^>]*background-color: #2ea8e5;[^>]*>MinerU Zotero Integratlon Test 2026<\/mark>/);
  assert.doesNotMatch(result.markdown, /MinerU Zotero Integration Test 2026<\/mark>/);
});
