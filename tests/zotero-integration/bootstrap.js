const TARGET_ID = "mineru-to-zotero@example.com";
const TARGET_XPI = "/Users/hongjiahao/code/codex/zotero-highlight-project/mineru-to-zotero/mineru-to-zotero-0.1.22.xpi";
const TEST_ROOT = "/private/tmp/mineru-to-zotero-z9-test-32";
const RESULT_PATH = TEST_ROOT + "/results.json";

function nsiFile(path) {
  let file = Components.classes["@mozilla.org/file/local;1"]
    .createInstance(Components.interfaces.nsIFile);
  file.initWithPath(path);
  return file;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function marked(text, color) {
  return `<mark data-zotero-highlight="true" style="background-color: ${color};">${text}</mark>`;
}

function buildTestPDF() {
  let stream = "BT /F1 20 Tf 72 720 Td (MinerU Zotero Integration Test 2026) Tj ET";
  let objects = [
    "<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R /PageMode /UseOutlines >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Outlines /First 7 0 R /Last 7 0 R /Count 1 >>",
    "<< /Title (Introduction) /Parent 6 0 R /Dest [3 0 R /Fit] >>"
  ];
  let pdf = "%PDF-1.4\n";
  let offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  let xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index++) {
    pdf += String(offsets[index]).padStart(10, "0") + " 00000 n \n";
  }
  return pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

async function waitForTarget() {
  for (let index = 0; index < 80; index++) {
    let win = Zotero.getMainWindows?.()[0];
    if (win?.MinerUToZotero) return { win, plugin: win.MinerUToZotero };
    await Zotero.Promise.delay(250);
  }
  throw new Error("Target plugin did not initialize");
}

async function installTarget() {
  let { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  let previous = await AddonManager.getAddonByID(TARGET_ID);
  if (previous) await previous.uninstall();
  let install = await AddonManager.getInstallForFile(nsiFile(TARGET_XPI));
  assert(install, "AddonManager rejected the XPI");
  await install.install();
  let addon = await AddonManager.getAddonByID(TARGET_ID);
  assert(addon, "Installed add-on was not found");
  assert(addon.isActive, "Installed add-on is not active");
  assert(!addon.appDisabled, "Installed add-on is app-disabled");
  return addon;
}

async function runTests() {
  let checks = [];
  let check = async (name, callback) => {
    await callback();
    checks.push({ name, ok: true });
  };

  await IOUtils.makeDirectory(TEST_ROOT, { createAncestors: true });
  let addon;
  await check("AddonManager installs and activates XPI", async () => {
    addon = await installTarget();
    assert(addon.version === "0.1.22", "Unexpected installed version: " + addon.version);
  });

  let { win, plugin } = await waitForTarget();
  await check("plugin registers a first-level item menu", async () => {
    assert(plugin.menuRegistered || win.document.getElementById(plugin.ROOT_MENU_ID), "Menu was not registered");
    assert(!win.document.getElementById(plugin.PARSE_MENU_ID), "Legacy submenu child still exists");
    assert(plugin.getSettings().parsedMarkdownPrefix === "Parsed - ",
      "Default parsed Markdown prefix is not Parsed - ");
    assert(plugin.getSettings().highlightMarkdownPrefix === "Highlight - ",
      "Default highlight Markdown prefix changed unexpectedly");
  });

  let pdfPath = TEST_ROOT + "/Paper.pdf";
  await IOUtils.writeUTF8(pdfPath, buildTestPDF());
  let parent = new Zotero.Item("journalArticle");
  parent.libraryID = Zotero.Libraries.userLibraryID;
  parent.setField("title", "Integration Paper");
  await parent.saveTx();
  let pdf = await Zotero.Attachments.importFromFile({
    file: pdfPath,
    libraryID: parent.libraryID,
    parentItemID: parent.id,
    contentType: "application/pdf"
  });
  let firstHighlightKey = Zotero.DataObjectUtilities.generateKey();
  let citationHighlightKey = Zotero.DataObjectUtilities.generateKey();
  await Zotero.Annotations.saveFromJSON(pdf, {
    key: firstHighlightKey,
    type: "highlight",
    text: "MinerU Zotero Integration Test 2026",
    comment: "核心结论",
    color: "#ffd400",
    pageLabel: "1",
    sortIndex: "00000|000001|00000",
    position: { pageIndex: 0, rects: [[72, 716, 430, 740]] },
    tags: []
  });
  await Zotero.Annotations.saveFromJSON(pdf, {
    key: citationHighlightKey,
    type: "highlight",
    text: "Attention Residuals [57]",
    comment: "相关架构引用",
    color: "#ffd400",
    pageLabel: "1",
    sortIndex: "00000|000002|00000",
    position: { pageIndex: 0, rects: [[72, 690, 300, 712]] },
    tags: []
  });

  await check("reads Zotero PDF highlights and the real PDF bookmark outline", async () => {
    let highlights = plugin.collectPDFHighlights(pdf);
    assert(highlights.length === 2, "Zotero highlights were not collected");
    assert(highlights[0].text === "MinerU Zotero Integration Test 2026", "Highlight text changed");
    assert(highlights[0].color === "#ffd400", "PDF highlight color was not read");
    assert(highlights[0].pageIndex === 0, "Highlight page index was not read");
    assert(highlights[0].comment === "核心结论", "PDF highlight comment was not read");
    assert(highlights[0].key === firstHighlightKey, "PDF highlight key was not preserved");
    assert(highlights[1].text === "Attention Residuals [57]",
      "Bracketed citation highlighter was not collected");
    let outline = await plugin.getPDFOutline(pdf);
    assert(outline.length === 1 && outline[0].title === "Introduction",
      "PDF bookmark outline was not read: " + JSON.stringify(outline)
      + "; error=" + plugin.lastPDFOutlineError);
    assert(outline[0].pageIndex === 0, "PDF bookmark destination page was not resolved");
  });

  await check("visible Zotero context menu contains the requested text", async () => {
    let popup = win.document.getElementById("zotero-itemmenu")
      || win.document.getElementById("item-tree-context-menu")
      || win.document.getElementById("zotero-item-tree-menu");
    assert(popup, "Item context menu popup missing");
    popup.openPopupAtScreen(120, 120, true);
    await Zotero.Promise.delay(400);
    let labels = [...popup.querySelectorAll("menuitem")].map(item =>
      item.getAttribute("label") || item.label || item.textContent || "");
    let customMarkup = [...popup.querySelectorAll(".zotero-custom-menu-item")]
      .map(item => item.outerHTML).join("\n");
    popup.hidePopup();
    assert(labels.includes("将PDF解析为Markdown文件"),
      "Requested menu text is not visible; labels=" + labels.join(" | ") + "\ncustom=" + customMarkup);
  });

  await check("regular item and direct PDF resolve to the same PDF attachment", async () => {
    let fromParent = plugin.collectPDFAttachments([parent]);
    let direct = plugin.collectPDFAttachments([pdf]);
    assert(fromParent.length === 1 && fromParent[0].id === pdf.id, "Parent item did not resolve its PDF");
    assert(direct.length === 1 && direct[0].id === pdf.id, "Direct PDF was not accepted");
  });

  await check("right-click command routes the matched PDF to the active parser", async () => {
    let originalParseBatch = plugin.parseBatch;
    let captured = null;
    plugin.parseBatch = async (_window, attachments, settings) => {
      captured = { ids: attachments.map(item => item.id), parser: settings.parser };
    };
    try {
      await plugin.handleParseCommand(win, [parent]);
    } finally {
      plugin.parseBatch = originalParseBatch;
    }
    assert(captured?.ids?.length === 1 && captured.ids[0] === pdf.id, "Command did not send the child PDF");
    assert(captured.parser === "mineru", "Default backend was not MinerU");
  });

  await check("MinerU free-service connectivity probe reaches the real service", async () => {
    let result = await plugin.testCurrentBackend({
      ...plugin.getSettings(),
      parser: "mineru",
      mineruToken: "",
      useFreeWhenNoToken: true,
      timeoutMS: 20000
    });
    assert(result?.ok, "MinerU connectivity probe did not pass");
  });

  await check("real PDF upload, MinerU polling and Markdown download complete end to end", async () => {
    let file = await plugin.getAttachmentFile(pdf);
    let parsedResult = await plugin.parseWithMineru(file, {
      ...plugin.getSettings(),
      parser: "mineru",
      mineruToken: "",
      useFreeWhenNoToken: true,
      pollIntervalMS: 3000,
      timeoutMS: 180000
    });
    assert(typeof parsedResult?.markdown === "string" && parsedResult.markdown.trim(),
      "MinerU returned empty Markdown");
  });

  let exportRoot = TEST_ROOT + "/export";
  let settings = {
    ...plugin.getSettings(),
    parser: "mineru",
    replaceExisting: true,
    exportRootDirectory: exportRoot,
    markdownSavePath: "Notes/{filename}",
    parsedMarkdownPrefix: "Parsed - ",
    highlightMarkdownPrefix: "Highlight - ",
    attachmentSavePath: "Assets/{noteName}",
    attachmentRename: "custom",
    attachmentRenameTemplate: "{noteName}-{index}.{ext}",
    exportHighlightsOnly: true
  };
  let parsed = {
    markdown: "# First\n\nMinerU Zotero Integratlon Test 2026 and Attention Residuals [57].\n\n![](images/original.png)",
    images: [{ fileName: "original.png", bytes: new Uint8Array([137, 80, 78, 71]) }],
    pages: [{
      pageIndex: 0,
      blocks: [
        { type: "title", text: "First", level: 1, bbox: [70, 90, 540, 130] },
        { type: "text", text: "MinerU Zotero Integratlon Test 2026 and Attention Residuals [57].", level: 0, bbox: [70, 140, 540, 180] }
      ]
    }]
  };
  let result;
  let createdArtifacts;
  await check("save creates Zotero Markdown, renamed image, tags, relation and external export", async () => {
    result = await plugin.saveResult(pdf, parsed, settings);
    let resultPath = await result.getFilePathAsync();
    assert(result.getField("title") === "Parsed - Paper", "Parsed Markdown title ignored its prefix");
    assert(result.getFilename() === "Parsed - Paper.md",
      "Stored Markdown filename ignored its prefix: " + resultPath);
    let markdown = await IOUtils.readUTF8(resultPath);
    assert(markdown.includes("(Paper-1.png)"), "Stored Markdown link did not use a bare file name");
    assert(!markdown.includes("images/"), "Stored Markdown still contains an image path prefix");
    assert(!markdown.includes("# PDF 高亮")
      && !markdown.includes("mineru-to-zotero:pdf-highlights"),
      "Parsed Markdown still contains an appended PDF highlight section");
    assert(markdown.includes(marked("MinerU Zotero Integratlon Test 2026", "#ffd400")),
      "Original parsed text was not highlighted in place");
    assert(markdown.includes(marked("Attention Residuals [57]", "#ffd400"))
      && !markdown.includes("[<mark"),
      "Bracketed citation was split into invalid Markdown highlight markup");
    assert(markdown.includes("background-color: #ffd400;"),
      "Parsed Markdown did not preserve the PDF highlight color");
    assert(!markdown.includes("核心结论") && !markdown.includes("相关架构引用")
      && !markdown.includes("zotero-highlight-")
      && !markdown.includes("mineru-to-zotero:highlight-notes"),
      "Parsed Markdown should not contain PDF highlight comments or footnotes");
    assert(await IOUtils.exists(PathUtils.join(PathUtils.parent(resultPath), "Paper-1.png")), "Stored image missing beside Markdown");
    let pageMapPath = PathUtils.join(PathUtils.parent(resultPath), "mineru-pages.json");
    assert(await IOUtils.exists(pageMapPath), "MinerU page map sidecar was not saved in Zotero storage");
    let pageMap = JSON.parse(await IOUtils.readUTF8(pageMapPath));
    assert(pageMap.pages?.[0]?.pageIndex === 0, "Saved MinerU page map is invalid");
    assert(plugin.itemHasTag(result, plugin.RESULT_TAG), "Result tag missing");
    assert(plugin.itemHasTag(parent, plugin.PARENT_TAG), "Parent tag missing");
    assert((result.relatedItems || []).includes(pdf.key), "Source relation missing");
    let exportedMD = PathUtils.join(exportRoot, "Notes", "Paper", "Parsed - Paper.md");
    let exportedImage = PathUtils.join(exportRoot, "Assets", "Paper", "Paper-1.png");
    assert(await IOUtils.exists(exportedMD), "External Markdown missing");
    assert(await IOUtils.exists(exportedImage), "External image missing");
    let externalMarkdown = await IOUtils.readUTF8(exportedMD);
    assert(externalMarkdown.includes("(Paper-1.png)"), "External Markdown did not use a bare file name");
    assert(!externalMarkdown.includes("Assets/") && !externalMarkdown.includes("../"),
      "External Markdown still contains an image path prefix");

    let highlightResult = await plugin.findExistingHighlightResult(pdf, "Highlight - Paper");
    assert(highlightResult, "Highlight-only Zotero Markdown was not created");
    assert(highlightResult.getField("title") === "Highlight - Paper", "Highlight title ignored its prefix");
    assert(highlightResult.getFilename() === "Highlight - Paper.md", "Highlight filename ignored its prefix");
    assert(plugin.itemHasTag(highlightResult, plugin.HIGHLIGHT_RESULT_TAG), "Highlight result tag missing");
    assert((highlightResult.relatedItems || []).includes(pdf.key), "Highlight source relation missing");
    let highlightMarkdown = await IOUtils.readUTF8(await highlightResult.getFilePathAsync());
    assert(highlightMarkdown.includes("# First"),
      "Fuzzy body match did not select the most similar Markdown heading");
    assert(highlightMarkdown.includes(marked("MinerU Zotero Integration Test 2026", "#ffd400")),
      "Highlighted text missing beneath the outline heading");
    assert(highlightMarkdown.includes(marked("Attention Residuals [57]", "#ffd400"))
      && !highlightMarkdown.includes("[<mark"),
      "Highlight-only Markdown corrupted a bracketed citation");
    assert(highlightMarkdown.includes(`${marked("MinerU Zotero Integration Test 2026", "#ffd400")}\n核心结论`),
      "Highlight-only Markdown did not place the comment after its highlight");
    assert(highlightMarkdown.includes(`${marked("Attention Residuals [57]", "#ffd400")}\n相关架构引用`),
      "Highlight-only Markdown lost the citation highlight comment");
    assert(!highlightMarkdown.includes("**注释：**"),
      "Highlight-only Markdown still adds a formatted comment label");
    assert(!highlightMarkdown.includes("MinerU Zotero Integratlon Test 2026"),
      "Parsed body paragraph leaked into highlight-only Markdown");
    let externalHighlight = PathUtils.join(exportRoot, "Notes", "Paper", "Highlight - Paper.md");
    assert(await IOUtils.exists(externalHighlight), "External highlight-only Markdown missing");
    assert(await IOUtils.readUTF8(externalHighlight) === highlightMarkdown,
      "External and Zotero highlight Markdown differ");
    createdArtifacts = {
      parsedID: result.id,
      parsedKey: result.key,
      parsedPath: resultPath,
      pageMapPath,
      pageMapContent: await IOUtils.readUTF8(pageMapPath),
      highlightID: highlightResult.id,
      highlightKey: highlightResult.key,
      highlightPath: await highlightResult.getFilePathAsync()
    };
  });

  await check("existing Markdown incrementally syncs highlights without a modal or parser call", async () => {
    let incrementalHighlightKey = Zotero.DataObjectUtilities.generateKey();
    await Zotero.Annotations.saveFromJSON(pdf, {
      key: incrementalHighlightKey,
      type: "highlight",
      text: "Incremental Highlight Added Later",
      comment: "增量注释",
      color: "#5fb236",
      pageLabel: "1",
      sortIndex: "00000|000003|00000",
      position: { pageIndex: 0, rects: [[72, 680, 390, 704]] },
      tags: []
    });
    await IOUtils.remove(exportRoot, { recursive: true });
    assert(!(await IOUtils.exists(exportRoot)), "External export root was not deleted for rebuild test");
    let originalParseAttachment = plugin.parseAttachment;
    let originalShowAlert = plugin.showAlert;
    let called = false;
    let modalCalled = false;
    plugin.parseAttachment = async () => { called = true; throw new Error("must not parse"); };
    plugin.showAlert = () => { modalCalled = true; };
    try {
      let outcome = await plugin.parseBatch(win, [pdf], settings);
      assert(outcome.processed === 0 && outcome.skipped === 1, "Existing result was not skipped");
      assert(!called, "Parser was invoked despite an existing Markdown result");
      assert(!modalCalled, "Existing-result path displayed a modal alert");
      assert(plugin.lastNotification?.message?.includes("未重复解析"),
        "Bottom-right skip notification was not shown");
      assert(plugin.lastNotification.message.includes("独立 Highlight Markdown 也已更新"),
        "Bottom-right notification did not mention the highlight file refresh");
      assert(plugin.lastNotification.message.includes("外部 Markdown 和图片已按当前设置完整导出"),
        "Bottom-right notification did not mention the full external export");

      let mainMarkdown = await IOUtils.readUTF8(await result.getFilePathAsync());
      assert(mainMarkdown.includes("# First"), "Parsed body was overwritten during highlight sync");
      assert(!mainMarkdown.includes("# PDF 高亮")
        && !mainMarkdown.includes("mineru-to-zotero:pdf-highlights"),
        "Incremental sync appended a PDF highlight section");
      assert((mainMarkdown.match(/MinerU Zotero Integratlon Test 2026<\/mark>/g) || []).length === 1,
        "Existing original text highlight was duplicated in parsed Markdown");
      assert(!mainMarkdown.includes("Incremental Highlight Added Later"),
        "Unmatched highlighter was appended to the end of parsed Markdown");

      let highlightResult = await plugin.findExistingHighlightResult(pdf, "Highlight - Paper");
      let markdown = await IOUtils.readUTF8(await highlightResult.getFilePathAsync());
      assert(markdown.includes(marked("MinerU Zotero Integration Test 2026", "#ffd400")),
        "Existing-result path did not refresh the highlight file");
      assert((markdown.match(/Incremental Highlight Added Later<\/mark>/g) || []).length === 1,
        "New highlight was not incrementally added to Highlight Markdown");
      assert(markdown.includes(marked("Incremental Highlight Added Later", "#5fb236")),
        "Highlight Markdown did not preserve the green PDF highlight color");
      assert(markdown.includes(`${marked("Incremental Highlight Added Later", "#5fb236")}\n增量注释`),
        "Incremental Highlight Markdown did not place the comment after its highlight");
      assert(!mainMarkdown.includes("增量注释") && !mainMarkdown.includes("zotero-highlight-"),
        "Incremental sync wrote a highlight comment into Parsed Markdown");
      let externalMain = await IOUtils.readUTF8(
        PathUtils.join(exportRoot, "Notes", "Paper", "Parsed - Paper.md"));
      let externalHighlight = await IOUtils.readUTF8(
        PathUtils.join(exportRoot, "Notes", "Paper", "Highlight - Paper.md"));
      let externalImage = PathUtils.join(exportRoot, "Assets", "Paper", "Paper-1.png");
      assert(!externalMain.includes("Incremental Highlight Added Later")
        && !externalMain.includes("# PDF 高亮"),
        "External parsed Markdown appended unmatched highlight content");
      assert((externalHighlight.match(/Incremental Highlight Added Later<\/mark>/g) || []).length === 1,
        "External Highlight Markdown did not receive the new highlight");
      assert(externalMain.includes("background-color: #ffd400;")
        && externalHighlight.includes("background-color: #5fb236;"),
        "External Markdown files did not retain their matched PDF highlight colors");
      assert(await IOUtils.exists(externalImage),
        "Deleted external image was not fully exported again from Zotero storage");
    } finally {
      plugin.parseAttachment = originalParseAttachment;
      plugin.showAlert = originalShowAlert;
    }
  });

  await check("prefix changes rename both Zotero Markdown attachments without recreating them", async () => {
    let renamedSettings = {
      ...settings,
      parsedMarkdownPrefix: "Renamed - ",
      highlightMarkdownPrefix: "Marked - "
    };
    let oldExternalParsed = PathUtils.join(
      exportRoot, "Notes", "Paper", "Parsed - Paper.md");
    let oldExternalHighlight = PathUtils.join(
      exportRoot, "Notes", "Paper", "Highlight - Paper.md");
    let oldExternalParsedContent = await IOUtils.readUTF8(oldExternalParsed);
    let oldExternalHighlightContent = await IOUtils.readUTF8(oldExternalHighlight);
    let attachmentIDs = (parent.getAttachments?.() || []).slice().sort().join(",");
    let originalParseAttachment = plugin.parseAttachment;
    let originalSavePageMap = plugin.savePageMap;
    let parserCalled = false;
    let pageMapRewritten = false;
    plugin.parseAttachment = async () => {
      parserCalled = true;
      throw new Error("must not parse when only prefixes change");
    };
    plugin.savePageMap = async () => {
      pageMapRewritten = true;
      throw new Error("fixed mineru-pages.json must not be recreated during rename");
    };
    try {
      let outcome = await plugin.parseBatch(win, [pdf], renamedSettings);
      assert(outcome.processed === 0 && outcome.skipped === 1,
        "Prefix change did not use the existing-result path");
      assert(!parserCalled, "Prefix change invoked MinerU again");
      assert(!pageMapRewritten, "Prefix change recreated mineru-pages.json");
    } finally {
      plugin.parseAttachment = originalParseAttachment;
      plugin.savePageMap = originalSavePageMap;
    }

    assert(result.id === createdArtifacts.parsedID && result.key === createdArtifacts.parsedKey,
      "Parsed Markdown Zotero item was recreated");
    assert(result.getField("title") === "Renamed - Paper"
      && result.getFilename() === "Renamed - Paper.md",
      "Parsed Markdown attachment was not renamed to the current prefix");
    let renamedParsedPath = await result.getFilePathAsync();
    assert(renamedParsedPath !== createdArtifacts.parsedPath
      && !(await IOUtils.exists(createdArtifacts.parsedPath))
      && await IOUtils.exists(renamedParsedPath),
      "Parsed Markdown file was copied instead of renamed");

    let renamedHighlight = await plugin.findExistingHighlightResult(pdf, "Marked - Paper");
    assert(renamedHighlight?.id === createdArtifacts.highlightID
      && renamedHighlight?.key === createdArtifacts.highlightKey,
      "Highlight Markdown Zotero item was recreated");
    assert(renamedHighlight.getFilename() === "Marked - Paper.md",
      "Highlight Markdown attachment was not renamed to the current prefix");
    let renamedHighlightPath = await renamedHighlight.getFilePathAsync();
    assert(renamedHighlightPath !== createdArtifacts.highlightPath
      && !(await IOUtils.exists(createdArtifacts.highlightPath))
      && await IOUtils.exists(renamedHighlightPath),
      "Highlight Markdown file was copied instead of renamed");
    assert((parent.getAttachments?.() || []).slice().sort().join(",") === attachmentIDs,
      "Prefix change created an additional Zotero attachment");

    assert(await IOUtils.exists(createdArtifacts.pageMapPath),
      "Fixed mineru-pages.json disappeared during Markdown rename");
    assert(await IOUtils.readUTF8(createdArtifacts.pageMapPath) === createdArtifacts.pageMapContent,
      "Fixed mineru-pages.json was modified during Markdown rename");
    assert(!createdArtifacts.pageMapPath.includes("Parsed - Paper.pages.json"),
      "Page map still depends on the Parsed Markdown prefix");

    assert(await IOUtils.readUTF8(oldExternalParsed) === oldExternalParsedContent
      && await IOUtils.readUTF8(oldExternalHighlight) === oldExternalHighlightContent,
      "Old external Markdown files were modified after the prefix change");
    assert(await IOUtils.exists(PathUtils.join(
      exportRoot, "Notes", "Paper", "Renamed - Paper.md")),
      "Current-prefix parsed Markdown was not externally exported");
    assert(await IOUtils.exists(PathUtils.join(
      exportRoot, "Notes", "Paper", "Marked - Paper.md")),
      "Current-prefix Highlight Markdown was not externally exported");
  });

  await check("preference pane loads, aligns checkboxes, saves fields and runs action buttons", async () => {
    let pane = Zotero.PreferencePanes.pluginPanes.find(entry => entry.pluginID === TARGET_ID);
    assert(pane?.id, "Registered preference pane ID missing");
    let prefWindow = Zotero.Utilities.Internal.openPreferences(pane.id);
    for (let index = 0; index < 80; index++) {
      if (prefWindow?.Zotero_Preferences?.panes?.get(pane.id)?.loaded) break;
      await Zotero.Promise.delay(250);
    }
    let loadedPane = prefWindow.Zotero_Preferences.panes.get(pane.id);
    assert(loadedPane?.loaded, "Preference pane did not load");
    let container = loadedPane.container;
    assert(prefWindow.getComputedStyle(container.querySelector(":scope > h1")).display === "none",
      "Automatic preference heading is still visible");
    let exportInput = container.querySelector("#export-root-directory");
    let markdownInput = container.querySelector("#markdown-save-path");
    let parsedPrefixInput = container.querySelector("#parsed-markdown-prefix");
    let highlightPrefixInput = container.querySelector("#highlight-markdown-prefix");
    let renameSelect = container.querySelector("#attachment-rename");
    let highlightsCheckbox = container.querySelector("#export-highlights-only");
    let saveButton = container.querySelector("#parser-save");
    assert(exportInput && markdownInput && parsedPrefixInput && highlightPrefixInput
      && renameSelect && highlightsCheckbox && saveButton,
      "Preference controls missing after load");
    exportInput.value = TEST_ROOT + "/pane-export";
    exportInput.dispatchEvent(new prefWindow.Event("input", { bubbles: true }));
    markdownInput.value = "Custom/{filename}/{date}";
    markdownInput.dispatchEvent(new prefWindow.Event("input", { bubbles: true }));
    parsedPrefixInput.value = "Parsed - ";
    parsedPrefixInput.dispatchEvent(new prefWindow.Event("change", { bubbles: true }));
    highlightPrefixInput.value = "Marked - ";
    highlightPrefixInput.dispatchEvent(new prefWindow.Event("change", { bubbles: true }));
    renameSelect.value = "custom";
    renameSelect.dispatchEvent(new prefWindow.Event("change", { bubbles: true }));
    highlightsCheckbox.checked = true;
    highlightsCheckbox.dispatchEvent(new prefWindow.Event("change", { bubbles: true }));
    await Zotero.Promise.delay(700);
    assert(Zotero.Prefs.get(plugin.PREF_BRANCH + "exportRootDirectory", true) === TEST_ROOT + "/pane-export",
      "Export root was not automatically saved");
    assert(Zotero.Prefs.get(plugin.PREF_BRANCH + "markdownSavePath", true) === "Custom/{filename}/{date}",
      "Markdown folder template was not automatically saved");
    assert(Zotero.Prefs.get(plugin.PREF_BRANCH + "parsedMarkdownPrefix", true) === "Parsed - ",
      "Parsed Markdown prefix was not automatically saved with its trailing space");
    assert(Zotero.Prefs.get(plugin.PREF_BRANCH + "highlightMarkdownPrefix", true) === "Marked - ",
      "Highlight Markdown prefix was not automatically saved with its trailing space");
    assert(Zotero.Prefs.get(plugin.PREF_BRANCH + "exportHighlightsOnly", true) === true,
      "Highlight-only export setting was not automatically saved");
    assert(container.querySelector("#parser-status").textContent.includes("已自动保存"),
      "Automatic-save status was not shown");
    assert(!container.querySelector("#attachment-rename-template").hidden, "Custom rename template did not appear");
    let checkboxes = [...container.querySelectorAll('.parser-grid input[type="checkbox"]')];
    assert(checkboxes.length && checkboxes.every(box => prefWindow.getComputedStyle(box).justifySelf === "start"),
      "Checkbox is not left-aligned");

    let diagnosticsButton = container.querySelector("#parser-diagnostics");
    diagnosticsButton.click();
    for (let index = 0; index < 40 && diagnosticsButton.disabled; index++) await Zotero.Promise.delay(100);
    assert(container.querySelector("#parser-status").textContent.includes("当前后端"), "Diagnostics button did not run");

    let originalTest = plugin.testCurrentBackend;
    plugin.testCurrentBackend = async () => ({ ok: true, detail: "integration connectivity OK" });
    try {
      let testButton = container.querySelector("#parser-test");
      testButton.click();
      for (let index = 0; index < 40 && testButton.disabled; index++) await Zotero.Promise.delay(100);
      assert(container.querySelector("#parser-status").textContent.includes("integration connectivity OK"),
        "Test connection button did not invoke the plugin");
    } finally {
      plugin.testCurrentBackend = originalTest;
    }
  });

  await check("preference pane source exposes save, test, diagnostics, guide and Obsidian-compatible fields", async () => {
    let xhtml = await (await fetch(plugin.rootURI + "preferences.xhtml")).text();
    for (let id of ["parser-save", "parser-test", "parser-diagnostics", "parser-guide",
      "markdown-save-path", "attachment-save-path", "attachment-rename", "attachment-rename-template",
      "parsed-markdown-prefix", "highlight-markdown-prefix", "export-highlights-only"]) {
      assert(xhtml.includes(`id=\"${id}\"`), "Missing preference control: " + id);
    }
    assert(!xhtml.includes("Document Parser / 文档解析器"), "Removed preference heading is still present");
  });

  return { ok: true, zoteroVersion: Zotero.version, addonVersion: addon.version, checks };
}

async function startup() {
  try {
    await Zotero.uiReadyPromise;
    let result = await runTests();
    await IOUtils.writeUTF8(RESULT_PATH, JSON.stringify(result, null, 2));
  } catch (error) {
    await IOUtils.makeDirectory(TEST_ROOT, { createAncestors: true }).catch(() => {});
    await IOUtils.writeUTF8(RESULT_PATH, JSON.stringify({
      ok: false,
      message: error?.message || String(error),
      error: error?.stack || String(error)
    }, null, 2)).catch(() => {});
    Zotero.logError(error);
  } finally {
    Services.startup.quit(Components.interfaces.nsIAppStartup.eForceQuit);
  }
}

function install() {}
function shutdown() {}
function uninstall() {}
