const TARGET_ID = "mineru-to-zotero@example.com";
const TARGET_XPI = "/Users/hongjiahao/code/codex/zotero-highlight-project/mineru-to-zotero/mineru-to-zotero-0.1.24.xpi";
const TEST_ROOT = "/private/tmp/mineru-to-zotero-z9-test-35";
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
    assert(addon.version === "0.1.24", "Unexpected installed version: " + addon.version);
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
  let createdArtifacts;
  await check("external root stores Markdown, highlights and images without Zotero Markdown attachments", async () => {
    let attachmentIDsBefore = (parent.getAttachments?.() || []).slice().sort().join(",");
    let result = await plugin.saveResult(pdf, parsed, settings);
    assert(result?.kind === "external", "Save did not use external-only storage");
    assert((parent.getAttachments?.() || []).slice().sort().join(",") === attachmentIDsBefore,
      "External-only save created a Zotero Markdown attachment");
    assert(await plugin.findExistingParsedMarkdown(pdf) === null,
      "Parsed Markdown was still attached to the Zotero item");
    assert(await plugin.findExistingHighlightResult(pdf, "Highlight - Paper") === null,
      "Highlight Markdown was still attached to the Zotero item");

    let externalMD = PathUtils.join(exportRoot, "Notes", "Paper", "Parsed - Paper.md");
    let externalHighlight = PathUtils.join(exportRoot, "Notes", "Paper", "Highlight - Paper.md");
    let externalImage = PathUtils.join(exportRoot, "Assets", "Paper", "Paper-1.png");
    assert(await IOUtils.exists(externalMD), "External Markdown missing");
    assert(await IOUtils.exists(externalHighlight), "External highlight-only Markdown missing");
    assert(await IOUtils.exists(externalImage), "External image missing");
    let markdown = await IOUtils.readUTF8(externalMD);
    assert(markdown.includes("(Paper-1.png)"), "External Markdown did not use a bare image name");
    assert(!markdown.includes("images/") && !markdown.includes("../") && !markdown.includes("Assets/"),
      "External Markdown still contains an image path prefix");
    assert(markdown.includes(marked("MinerU Zotero Integratlon Test 2026", "#ffd400")),
      "Original parsed text was not highlighted in place");
    assert(markdown.includes(marked("Attention Residuals [57]", "#ffd400"))
      && !markdown.includes("[<mark"),
      "Bracketed citation was split into invalid Markdown highlight markup");
    assert(!markdown.includes("核心结论") && !markdown.includes("相关架构引用"),
      "Parsed Markdown should not contain PDF highlight comments");

    let highlightMarkdown = await IOUtils.readUTF8(externalHighlight);
    assert(highlightMarkdown.includes("# First"),
      "Highlight Markdown did not retain the matched outline heading");
    assert(highlightMarkdown.includes(
      marked("MinerU Zotero Integration Test 2026", "#ffd400") + "\n核心结论"),
      "Highlight comment was not placed directly after its highlighter");
    assert(highlightMarkdown.includes(
      marked("Attention Residuals [57]", "#ffd400") + "\n相关架构引用"),
      "Citation highlight comment was not exported");
    assert(!highlightMarkdown.includes("**注释：**"),
      "Highlight Markdown still adds a formatted comment label");

    let statePath = plugin.externalStatePath(pdf);
    let pageMapPath = plugin.externalPageMapPath(pdf);
    assert(await IOUtils.exists(statePath), "External-only state file missing");
    assert(await IOUtils.exists(pageMapPath), "External-only MinerU page map missing");
    let stateText = await IOUtils.readUTF8(statePath);
    assert(!stateText.includes("MinerU Zotero Integratlon Test 2026"),
      "Plugin state duplicated Parsed Markdown content");
    assert(plugin.itemHasTag(parent, plugin.PARENT_TAG), "Parent parsed tag missing");

    createdArtifacts = {
      attachmentIDs: attachmentIDsBefore,
      externalMD,
      externalHighlight,
      externalImage,
      statePath,
      pageMapPath,
      pageMapContent: await IOUtils.readUTF8(pageMapPath)
    };
  });

  await check("existing external Markdown incrementally syncs without parsing or Zotero attachments", async () => {
    await Zotero.Annotations.saveFromJSON(pdf, {
      key: Zotero.DataObjectUtilities.generateKey(),
      type: "highlight",
      text: "Incremental Highlight Added Later",
      comment: "增量注释",
      color: "#5fb236",
      pageLabel: "1",
      sortIndex: "00000|000003|00000",
      position: { pageIndex: 0, rects: [[72, 680, 390, 704]] },
      tags: []
    });
    let originalParseAttachment = plugin.parseAttachment;
    let parserCalled = false;
    plugin.parseAttachment = async () => {
      parserCalled = true;
      throw new Error("must not parse while the external source exists");
    };
    try {
      let outcome = await plugin.parseBatch(win, [pdf], settings);
      assert(outcome.processed === 0 && outcome.skipped === 1,
        "Existing external result was not skipped");
      assert(!parserCalled, "Parser was invoked despite an existing external Markdown");
      assert(plugin.lastNotification?.message?.includes("未重复解析"),
        "Bottom-right skip notification was not shown");
    } finally {
      plugin.parseAttachment = originalParseAttachment;
    }

    let mainMarkdown = await IOUtils.readUTF8(createdArtifacts.externalMD);
    assert(mainMarkdown.includes("# First"), "External Parsed Markdown was overwritten");
    assert(!mainMarkdown.includes("Incremental Highlight Added Later"),
      "Unmatched highlighter was appended to Parsed Markdown");
    assert(!mainMarkdown.includes("增量注释"),
      "Highlight comment leaked into Parsed Markdown");
    let highlightMarkdown = await IOUtils.readUTF8(createdArtifacts.externalHighlight);
    assert(highlightMarkdown.includes(
      marked("Incremental Highlight Added Later", "#5fb236") + "\n增量注释"),
      "Incremental highlight comment was not written directly after its highlighter");
    assert(await IOUtils.exists(createdArtifacts.externalImage),
      "External image disappeared during incremental sync");
    assert((parent.getAttachments?.() || []).slice().sort().join(",") === createdArtifacts.attachmentIDs,
      "Incremental external sync created a Zotero attachment");
  });

  await check("deleting the external-only source triggers a fresh parse and full reconstruction", async () => {
    await IOUtils.remove(exportRoot, { recursive: true });
    assert(!(await IOUtils.exists(exportRoot)), "External root was not deleted for recovery test");
    let originalParseAttachment = plugin.parseAttachment;
    let parserCalled = false;
    plugin.parseAttachment = async () => {
      parserCalled = true;
      return parsed;
    };
    try {
      let outcome = await plugin.parseBatch(win, [pdf], settings);
      assert(outcome.processed === 1 && outcome.skipped === 0,
        "Missing external source did not trigger a fresh parse");
      assert(parserCalled, "Parser was not invoked after the only Markdown copy was deleted");
    } finally {
      plugin.parseAttachment = originalParseAttachment;
    }
    assert(await IOUtils.exists(createdArtifacts.externalMD), "Parsed Markdown was not reconstructed");
    assert(await IOUtils.exists(createdArtifacts.externalHighlight), "Highlight Markdown was not reconstructed");
    assert(await IOUtils.exists(createdArtifacts.externalImage), "Image was not reconstructed");
    assert((parent.getAttachments?.() || []).slice().sort().join(",") === createdArtifacts.attachmentIDs,
      "External reconstruction created a Zotero Markdown attachment");
  });

  await check("prefix changes create current external files without modifying old files", async () => {
    let renamedSettings = {
      ...settings,
      parsedMarkdownPrefix: "Renamed - ",
      highlightMarkdownPrefix: "Marked - "
    };
    let oldParsedContent = await IOUtils.readUTF8(createdArtifacts.externalMD);
    let oldHighlightContent = await IOUtils.readUTF8(createdArtifacts.externalHighlight);
    let originalParseAttachment = plugin.parseAttachment;
    let originalSaveExternalPageMap = plugin.saveExternalPageMap;
    let parserCalled = false;
    let pageMapRewritten = false;
    plugin.parseAttachment = async () => {
      parserCalled = true;
      throw new Error("must not parse when only prefixes change");
    };
    plugin.saveExternalPageMap = async () => {
      pageMapRewritten = true;
      throw new Error("fixed external mineru-pages.json must not be recreated during rename");
    };
    try {
      let outcome = await plugin.parseBatch(win, [pdf], renamedSettings);
      assert(outcome.processed === 0 && outcome.skipped === 1,
        "Prefix change did not use the external existing-result path");
      assert(!parserCalled, "Prefix change invoked MinerU again");
      assert(!pageMapRewritten, "Prefix change recreated external mineru-pages.json");
    } finally {
      plugin.parseAttachment = originalParseAttachment;
      plugin.saveExternalPageMap = originalSaveExternalPageMap;
    }

    assert(await IOUtils.readUTF8(createdArtifacts.externalMD) === oldParsedContent
      && await IOUtils.readUTF8(createdArtifacts.externalHighlight) === oldHighlightContent,
      "Old external Markdown files were modified after the prefix change");
    assert(await IOUtils.exists(PathUtils.join(
      exportRoot, "Notes", "Paper", "Renamed - Paper.md")),
      "Current-prefix Parsed Markdown was not created");
    assert(await IOUtils.exists(PathUtils.join(
      exportRoot, "Notes", "Paper", "Marked - Paper.md")),
      "Current-prefix Highlight Markdown was not created");
    assert(await IOUtils.readUTF8(createdArtifacts.pageMapPath) === createdArtifacts.pageMapContent,
      "Fixed external mineru-pages.json was modified during prefix change");
    assert((parent.getAttachments?.() || []).slice().sort().join(",") === createdArtifacts.attachmentIDs,
      "Prefix change created a Zotero Markdown attachment");
    let state = JSON.parse(await IOUtils.readUTF8(createdArtifacts.statePath));
    assert(state.parsedMarkdownPath.endsWith("Renamed - Paper.md"),
      "External state did not follow the current Parsed prefix");
    assert(state.highlightMarkdownPath.endsWith("Marked - Paper.md"),
      "External state did not follow the current Highlight prefix");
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
    let toggles = [...container.querySelectorAll(".toggle-control")];
    let expectedToggleAlignment = prefWindow.matchMedia("(max-width: 760px)").matches
      ? "start" : "end";
    assert(toggles.length && toggles.every(toggle =>
      prefWindow.getComputedStyle(toggle).justifySelf === expectedToggleAlignment),
    "Card toggle controls are not aligned for the current pane width");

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
    assert(xhtml.includes("只保存在外部目录，不再创建 Zotero Markdown 附件"),
      "External-only storage behavior is not explained in preferences");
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
