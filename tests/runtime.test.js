const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const core = require("../core.js");

function loadPlugin(overrides = {}) {
  const prefs = new Map();
  const context = {
    MinerUToZoteroCore: core,
    Zotero: {
      Prefs: { get: key => prefs.get(key) },
      Items: { get: id => overrides.items?.get(id) },
      MenuManager: {},
      debug() {},
      logError() {},
      getMainWindows: () => [],
      ...overrides.Zotero
    },
    ChromeUtils: overrides.ChromeUtils || {},
    IOUtils: overrides.IOUtils || {},
    PathUtils: overrides.PathUtils || {},
    Services: overrides.Services || {},
    Components: overrides.Components || {},
    AbortController,
    TextDecoder,
    URLSearchParams,
    Uint8Array,
    Map,
    Set,
    fetch,
    setTimeout,
    clearTimeout,
    console
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve("../document-parser.js"), "utf8"), context);
  return { plugin: context.MinerUToZotero, prefs };
}

function virtualFileSystem() {
  const files = new Map();
  const directories = new Set();
  return {
    files,
    directories,
    IOUtils: {
      exists: async path => files.has(path) || directories.has(path),
      readUTF8: async path => String(files.get(path)),
      writeUTF8: async (path, value) => { files.set(path, String(value)); },
      read: async path => files.get(path),
      write: async (path, value) => { files.set(path, new Uint8Array(value)); },
      makeDirectory: async path => { directories.add(path); },
      remove: async path => { files.delete(path); directories.delete(path); },
      getChildren: async path => [...files.keys()].filter(candidate =>
        candidate.startsWith(path + "/") && !candidate.slice(path.length + 1).includes("/"))
    },
    PathUtils: {
      profileDir: "/profile",
      tempDir: "/tmp",
      join: (...parts) => parts.join("/").replace(/\/{2,}/g, "/"),
      parent: value => value.slice(0, value.lastIndexOf("/")) || "/",
      isAbsolute: value => String(value).startsWith("/")
    }
  };
}

test("collects only PDF child attachments without duplicates", () => {
  const pdf = { id: 2, isAttachment: () => true, getFilename: () => "Paper.PDF" };
  const unsupported = { id: 3, isAttachment: () => true, getFilename: () => "data.zip" };
  const office = { id: 4, isAttachment: () => true, getFilename: () => "draft.docx" };
  const items = new Map([[2, pdf], [3, unsupported], [4, office]]);
  const parent = { isAttachment: () => false, isRegularItem: () => true, getAttachments: () => [2, 3, 4] };
  const { plugin } = loadPlugin({ items });
  assert.equal(plugin.collectPDFAttachments([parent, pdf, office]).map(item => item.id).join(","), "2");
});

test("detects an existing plugin-generated Markdown related to the PDF", async () => {
  const pdf = { id: 2, key: "PDFKEY", isAttachment: () => true, getFilename: () => "Paper.pdf" };
  const result = {
    id: 3,
    isAttachment: () => true,
    getFilename: () => "Parsed (MinerU) - Paper.md",
    getField: () => "Parsed (MinerU) - Paper",
    getTags: () => [{ tag: "#Document-Parse" }],
    relatedItems: ["PDFKEY"]
  };
  const parent = { getAttachments: () => [2, 3] };
  const { plugin } = loadPlugin({ items: new Map([[2, pdf], [3, result]]) });
  plugin.parentItemFor = async () => parent;
  assert.equal(await plugin.findExistingParsedMarkdown(pdf), result);
});

test("skips parser invocation when every PDF already has generated Markdown", async () => {
  const pdf = { id: 2, isAttachment: () => true, getFilename: () => "Paper.pdf" };
  const { plugin } = loadPlugin();
  plugin.findExistingParsedMarkdown = async () => ({ id: 3 });
  plugin.parseAttachment = async () => { throw new Error("parser must not run"); };
  plugin.buildPDFHighlightPayload = async () => ({ highlights: [], outline: [], markdown: "" });
  let synchronized = 0;
  plugin.syncHighlightsToParsedMarkdown = async () => { synchronized++; };
  let notification = "";
  plugin.showNotification = (_title, message) => { notification = message; };
  plugin.showAlert = () => { throw new Error("modal alert must not be shown"); };
  const outcome = await plugin.parseBatch(null, [pdf], plugin.getSettings());
  assert.equal(outcome.processed, 0);
  assert.equal(outcome.skipped, 1);
  assert.equal(synchronized, 1);
  assert.match(notification, /未重复解析/);
  assert.match(notification, /已同步 1 个 PDF 的高亮/);
});

test("stores Markdown, highlights and images only outside Zotero when export root is set", async () => {
  const vfs = virtualFileSystem();
  let imported = 0;
  let parentTagged = false;
  const { plugin } = loadPlugin({
    IOUtils: vfs.IOUtils,
    PathUtils: vfs.PathUtils,
    Zotero: {
      Attachments: { importFromFile: async () => { imported++; } }
    }
  });
  const pdf = {
    id: 2,
    key: "PDFKEY01",
    libraryID: 1,
    getFilename: () => "Paper.pdf",
    getField: () => "Paper.pdf"
  };
  const parent = {
    getTags: () => parentTagged ? [{ tag: plugin.PARENT_TAG }] : [],
    addTag: () => { parentTagged = true; },
    saveTx: async () => {}
  };
  plugin.parentItemFor = async () => parent;
  plugin.buildPDFHighlightPayload = async (_attachment, _body, pages) => ({
    highlights: [{ text: "Body", color: "#ffd400", pageIndex: 0 }],
    pages,
    markdown: "# First\n\n<mark>Body</mark>\ncomment\n"
  });
  const settings = {
    ...plugin.getSettings(),
    exportRootDirectory: "/export",
    markdownSavePath: "Notes/{filename}",
    attachmentSavePath: "Assets/{filename}",
    attachmentRename: "note-index",
    exportHighlightsOnly: true
  };
  const result = await plugin.saveResult(pdf, {
    markdown: "Body\n\n![](images/original.png)",
    images: [{ fileName: "original.png", bytes: new Uint8Array([1, 2, 3]) }],
    pages: [{ pageIndex: 0, blocks: [{ type: "text", text: "Body" }] }]
  }, settings);

  assert.equal(result.kind, "external");
  assert.equal(imported, 0, "External-only mode created a Zotero Markdown attachment");
  assert.equal(parentTagged, true);
  assert.ok(vfs.files.has("/export/Notes/Paper/Parsed - Paper.md"));
  assert.ok(vfs.files.has("/export/Notes/Paper/Highlight - Paper.md"));
  assert.ok(vfs.files.has("/export/Assets/Paper/Paper-1.png"));
  assert.match(vfs.files.get("/export/Notes/Paper/Parsed - Paper.md"),
    /<mark[^>]*>Body<\/mark>/);
  assert.match(vfs.files.get("/export/Notes/Paper/Parsed - Paper.md"), /!\[\]\(Paper-1\.png\)/);
  const statePath = "/profile/mineru-to-zotero/state/1-PDFKEY01/state.json";
  const pageMapPath = "/profile/mineru-to-zotero/state/1-PDFKEY01/mineru-pages.json";
  assert.ok(vfs.files.has(statePath));
  assert.ok(vfs.files.has(pageMapPath));
  assert.doesNotMatch(vfs.files.get(statePath), /<mark>|Body/,
    "Plugin state duplicated Markdown content");
});

test("updates an existing external result without parsing or creating Zotero attachments", async () => {
  const vfs = virtualFileSystem();
  const { plugin } = loadPlugin({ IOUtils: vfs.IOUtils, PathUtils: vfs.PathUtils });
  const pdf = {
    id: 2,
    key: "PDFKEY02",
    libraryID: 1,
    getFilename: () => "Paper.pdf",
    getField: () => "Paper.pdf"
  };
  const oldMarkdown = "Body\n\n![](Paper-1.png)\n";
  vfs.files.set("/old/Parsed - Paper.md", oldMarkdown);
  vfs.files.set("/old/images/Paper-1.png", new Uint8Array([1, 2, 3]));
  vfs.files.set("/profile/mineru-to-zotero/state/1-PDFKEY02/state.json", JSON.stringify({
    parsedMarkdownPath: "/old/Parsed - Paper.md",
    imageDirectory: "/old/images"
  }));
  vfs.files.set("/profile/mineru-to-zotero/state/1-PDFKEY02/mineru-pages.json",
    JSON.stringify({ version: 1, pages: [] }));
  plugin.parentItemFor = async () => null;
  plugin.findExistingParsedMarkdown = async () => null;
  plugin.buildPDFHighlightPayload = async () => ({
    highlights: [{ text: "Body", color: "#5fb236" }],
    pages: [],
    markdown: "# First\n\n<mark>Body</mark>\n"
  });
  let parsed = false;
  plugin.parseAttachment = async () => { parsed = true; throw new Error("must not parse"); };
  plugin.showNotification = () => {};
  const settings = {
    ...plugin.getSettings(),
    exportRootDirectory: "/new",
    markdownSavePath: "Notes/{filename}",
    parsedMarkdownPrefix: "Renamed - ",
    highlightMarkdownPrefix: "Marked - ",
    attachmentSavePath: "Assets/{filename}",
    attachmentRename: "note-index",
    exportHighlightsOnly: true
  };
  const outcome = await plugin.parseBatch(null, [pdf], settings);

  assert.equal(outcome.skipped, 1);
  assert.equal(parsed, false);
  assert.equal(vfs.files.get("/old/Parsed - Paper.md"), oldMarkdown,
    "Old external Markdown was modified");
  assert.ok(vfs.files.has("/new/Notes/Paper/Renamed - Paper.md"));
  assert.ok(vfs.files.has("/new/Notes/Paper/Marked - Paper.md"));
  assert.ok(vfs.files.has("/new/Assets/Paper/Paper-1.png"));
});

test("migrates a legacy Zotero Markdown to external-only storage without deleting it", async () => {
  const vfs = virtualFileSystem();
  const { plugin } = loadPlugin({ IOUtils: vfs.IOUtils, PathUtils: vfs.PathUtils });
  const pdf = {
    id: 2,
    key: "PDFKEY03",
    libraryID: 1,
    getFilename: () => "Paper.pdf",
    getField: () => "Paper.pdf"
  };
  const internalPath = "/zotero-storage/Parsed - Paper.md";
  const internalMarkdown = "Body\n\n![](Paper-1.png)\n";
  vfs.files.set(internalPath, internalMarkdown);
  vfs.files.set("/zotero-storage/Paper-1.png", new Uint8Array([1, 2, 3]));
  vfs.files.set("/zotero-storage/mineru-pages.json",
    JSON.stringify({ version: 1, pages: [{ pageIndex: 0, blocks: [] }] }));
  const internalAttachment = {
    key: "INTERNAL",
    getFilePathAsync: async () => internalPath
  };
  plugin.parentItemFor = async () => null;
  plugin.buildPDFHighlightPayload = async (_attachment, _body, pages) => ({
    highlights: [{ text: "Body", color: "#ffd400" }],
    pages,
    markdown: "# First\n\n<mark>Body</mark>\n"
  });
  const settings = {
    ...plugin.getSettings(),
    exportRootDirectory: "/export",
    markdownSavePath: "Notes/{filename}",
    attachmentSavePath: "Assets/{filename}",
    attachmentRename: "note-index"
  };
  await plugin.migrateInternalResultToExternal(pdf, internalAttachment, settings);

  assert.equal(vfs.files.get(internalPath), internalMarkdown,
    "Migration modified or deleted the existing Zotero Markdown");
  assert.ok(vfs.files.has("/export/Notes/Paper/Parsed - Paper.md"));
  assert.ok(vfs.files.has("/export/Assets/Paper/Paper-1.png"));
  const state = JSON.parse(vfs.files.get(
    "/profile/mineru-to-zotero/state/1-PDFKEY03/state.json"));
  assert.equal(state.migratedFromZoteroAttachmentKey, "INTERNAL");
});

test("reads and normalizes preferences", () => {
  const { plugin, prefs } = loadPlugin();
  prefs.set("extensions.mineru-to-zotero.parser", "vision");
  prefs.set("extensions.mineru-to-zotero.visionApiKey", "Bearer secret");
  prefs.set("extensions.mineru-to-zotero.timeoutSec", 60);
  const settings = plugin.getSettings();
  assert.equal(settings.parser, "vision");
  assert.equal(settings.visionApiKey, "secret");
  assert.equal(settings.timeoutMS, 60000);
  assert.equal(settings.markdownSavePath, "MinerU/{filename}");
  assert.equal(settings.parsedMarkdownPrefix, "Parsed - ");
  assert.equal(settings.highlightMarkdownPrefix, "Highlight - ");
  assert.equal(settings.attachmentRename, "note-index");
  assert.equal(settings.exportHighlightsOnly, false);
});

test("collects only PDF highlights and reads their page positions", () => {
  const { plugin } = loadPlugin();
  const attachment = {
    getAnnotations: () => [
      {
        key: "SECOND01",
        annotationType: "highlight",
        annotationText: "Second",
        annotationComment: "Second note",
        annotationColor: "#5FB236",
        annotationPosition: JSON.stringify({ pageIndex: 2 }),
        annotationSortIndex: "00002|000002"
      },
      {
        annotationType: "note",
        annotationText: "Ignore note",
        annotationPosition: JSON.stringify({ pageIndex: 0 }),
        annotationSortIndex: "00000|000001"
      },
      {
        key: "FIRST001",
        annotationType: "highlight",
        annotationText: "First",
        annotationColor: "invalid",
        annotationPosition: JSON.stringify({ pageIndex: 0 }),
        annotationSortIndex: "00000|000002"
      }
    ]
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(plugin.collectPDFHighlights(attachment))),
    [
      {
        text: "First", color: "#ffd400", pageIndex: 0,
        sortIndex: "00000|000002", key: "FIRST001"
      },
      {
        text: "Second", color: "#5fb236", pageIndex: 2,
        sortIndex: "00002|000002", comment: "Second note", key: "SECOND01"
      }
    ]
  );
});

test("normalizes MinerU legacy content lists into a compact page map", () => {
  const { plugin } = loadPlugin();
  const pages = plugin.normalizeMineruContentList([
    { type: "text", text: "Introduction", text_level: 1, page_idx: 0, bbox: [1, 2, 3, 4] },
    { type: "text", text: "First page body", page_idx: 0, bbox: [5, 6, 7, 8] },
    { type: "text", text: "Second page body", page_idx: 1, bbox: [9, 10, 11, 12] }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(pages)), [
    { pageIndex: 0, blocks: [
      { type: "text", text: "Introduction", level: 1, bbox: [1, 2, 3, 4] },
      { type: "text", text: "First page body", level: 0, bbox: [5, 6, 7, 8] }
    ] },
    { pageIndex: 1, blocks: [
      { type: "text", text: "Second page body", level: 0, bbox: [9, 10, 11, 12] }
    ] }
  ]);
});

test("normalizes MinerU content_list_v2 pages and title levels", () => {
  const { plugin } = loadPlugin();
  const pages = plugin.normalizeMineruContentList([[
    {
      type: "title",
      content: { title_content: [{ type: "text", content: "1 Introduction" }], level: 1 },
      bbox: [83, 121, 917, 156]
    },
    {
      type: "paragraph",
      content: { paragraph_content: [{ type: "text", content: "Structured body" }] },
      bbox: [80, 170, 920, 240]
    }
  ]]);
  assert.equal(pages[0].pageIndex, 0);
  assert.equal(pages[0].blocks[0].text, "1 Introduction");
  assert.equal(pages[0].blocks[0].level, 1);
  assert.equal(pages[0].blocks[1].text, "Structured body");
});

test("uses a prefix-independent fixed MinerU page map filename", () => {
  const { plugin } = loadPlugin({
    PathUtils: {
      parent: value => value.slice(0, value.lastIndexOf("/")),
      join: (...parts) => parts.join("/")
    }
  });
  assert.equal(plugin.pageMapPath("/storage/Parsed - Paper.md"),
    "/storage/mineru-pages.json");
  assert.equal(plugin.pageMapPath("/storage/Renamed - Paper.md"),
    "/storage/mineru-pages.json");
});

test("uses the exact highlight export title and refreshes it without parsing again", async () => {
  const pdf = { id: 2, isAttachment: () => true, getFilename: () => "Paper.pdf" };
  const { plugin } = loadPlugin();
  assert.equal(plugin.highlightResultTitle(pdf), "Highlight - Paper");
  assert.equal(plugin.highlightResultTitle(pdf, {
    highlightMarkdownPrefix: "Highlights_"
  }), "Highlights_Paper");
  plugin.findExistingParsedMarkdown = async () => ({ id: 3 });
  plugin.parseAttachment = async () => { throw new Error("parser must not run"); };
  const payload = { highlights: [{ text: "Highlight" }], outline: [], markdown: "> Highlight\n" };
  plugin.buildPDFHighlightPayload = async () => payload;
  let mainRefreshed = 0;
  plugin.syncHighlightsToParsedMarkdown = async (_pdf, _result, _settings, received) => {
    mainRefreshed++;
    return payload;
  };
  let refreshed = 0;
  plugin.saveHighlightOnlyResult = async (_pdf, _settings, received) => {
    assert.equal(received, payload);
    refreshed++;
  };
  plugin.showNotification = () => {};
  const outcome = await plugin.parseBatch(null, [pdf], {
    ...plugin.getSettings(),
    exportHighlightsOnly: true
  });
  assert.equal(outcome.processed, 0);
  assert.equal(outcome.skipped, 1);
  assert.equal(mainRefreshed, 1);
  assert.equal(refreshed, 1);
});

test("keeps parsed and highlight-only Markdown separate after incremental sync", async () => {
  let stored = "# First\n\nOriginal body text\n";
  const { plugin } = loadPlugin({
    IOUtils: {
      readUTF8: async () => stored,
      writeUTF8: async (_path, value) => { stored = value; }
    }
  });
  const pdf = { key: "PDFKEY" };
  const result = {
    relatedItems: ["PDFKEY"],
    getFilePathAsync: async () => "/storage/Paper.md",
    getTags: () => [{ tag: plugin.RESULT_TAG }]
  };
  const highlightMarkdown = "# First\n\n<mark>Original body text</mark>\n";
  const payload = {
    highlights: [{ text: "Original body text", color: "#ffd400", pageIndex: 0 }],
    pages: [],
    markdown: highlightMarkdown
  };
  plugin.buildPDFHighlightPayload = async () => payload;
  plugin.loadPageMap = async () => [];
  plugin.exportStoredParsedResult = async () => null;
  const synchronized = await plugin.syncHighlightsToParsedMarkdown(pdf, result, {});
  assert.equal(synchronized.markdown, highlightMarkdown);
  assert.equal(synchronized.parsedMarkdown, stored);
  assert.match(stored, /<mark[^>]*>Original body text<\/mark>/);
  assert.doesNotMatch(stored, /# PDF 高亮/);
});

test("uses a Zotero ProgressWindow for non-modal bottom-right notifications", () => {
  let headline = "";
  let description = "";
  let shown = false;
  let closeDelay = 0;
  class ProgressWindow {
    changeHeadline(value) { headline = value; }
    addDescription(value) { description = value; }
    show() { shown = true; }
    startCloseTimer(value) { closeDelay = value; }
  }
  const { plugin } = loadPlugin({ Zotero: { ProgressWindow } });
  plugin.showNotification("MinerU to Zotero", "已同步 PDF 高亮");
  assert.equal(headline, "MinerU to Zotero");
  assert.equal(description, "已同步 PDF 高亮");
  assert.equal(shown, true);
  assert.equal(closeDelay, 6000);
});

test("registers conversion as a first-level MenuManager item", () => {
  let definition;
  const { plugin } = loadPlugin({
    Zotero: {
      MenuManager: { registerMenu: value => { definition = value; } }
    }
  });
  plugin.init({ id: "mineru-to-zotero@example.com", version: "0.1.7", rootURI: "file:///plugin/" });
  assert.equal(plugin.registerMenuForZotero8(), true);
  assert.equal(definition.menus.length, 1);
  assert.equal(definition.menus[0].menuType, "menuitem");
  assert.equal(definition.menus[0].label, "将PDF解析为Markdown文件");
  assert.equal(definition.menus[0].l10nID, undefined);
  assert.equal(definition.menus[0].menus, undefined);
  let visibleLabel = "";
  definition.menus[0].onShowing(null, {
    items: [],
    menuElem: { setAttribute: (name, value) => { if (name === "label") visibleLabel = value; } },
    setEnabled() {}
  });
  assert.equal(visibleLabel, "将PDF解析为Markdown文件");
  visibleLabel = "";
  definition.menus[0].onShowing({
    currentTarget: {
      querySelector: () => ({
        setAttribute: (name, value) => { if (name === "label") visibleLabel = value; }
      })
    }
  }, { items: [], setEnabled() {} });
  assert.equal(visibleLabel, "将PDF解析为Markdown文件");
});

test("renames extracted images and rewrites Windows-style Markdown references", () => {
  const { plugin } = loadPlugin();
  const attachment = { getFilename: () => "Kimi K3 (Draft).pdf" };
  const parsed = {
    markdown: "![](images\\a.png)\n<img src='IMAGES\\B.JPG'>",
    images: [
      { fileName: "a.png", bytes: new Uint8Array([1]) },
      { fileName: "b.jpg", bytes: new Uint8Array([2]) }
    ]
  };
  const result = plugin.prepareStorageResult(attachment, parsed, {
    attachmentRename: "note-index",
    attachmentRenameTemplate: "{noteName}-{index}.{ext}"
  });
  assert.equal(result.images[0].fileName, "Kimi K3 (Draft)-1.png");
  assert.equal(result.images[1].fileName, "Kimi K3 (Draft)-2.jpg");
  assert.match(result.markdown, /^!\[\]\(<Kimi K3 \(Draft\)-1\.png>\)/);
  assert.match(result.markdown, /src='Kimi K3 \(Draft\)-2\.jpg'/);
  assert.doesNotMatch(result.markdown, /images\//);
});

test("uses Parsed - as the default result title prefix", () => {
  const { plugin } = loadPlugin();
  const attachment = { getFilename: () => "Paper.pdf" };
  assert.equal(plugin.resultTitle(attachment), "Parsed - Paper");
  assert.doesNotMatch(plugin.resultTitle(attachment), /MinerU/);
  assert.equal(plugin.resultTitle(attachment, {
    parsedMarkdownPrefix: "Parsed - "
  }), "Parsed - Paper");
});

test("uses Gecko Subprocess pipes for local backends", async () => {
  let options;
  const process = {
    stdout: { readString: async () => "# Markdown" },
    stderr: { readString: async () => "" },
    wait: async () => ({ exitCode: 0 })
  };
  const { plugin } = loadPlugin({
    ChromeUtils: {
      importESModule: () => ({
        Subprocess: {
          pathSearch: async () => "/usr/local/bin/markitdown",
          call: async value => { options = value; return process; }
        }
      })
    }
  });
  const output = await plugin.runCommand("markitdown", ["/tmp/paper.pdf"]);
  assert.equal(output, "# Markdown");
  assert.equal(options.command, "/usr/local/bin/markitdown");
  assert.equal(options.environmentAppend, true);
  assert.equal(options.environment.PYTHONUTF8, "1");
});

test("uses Zotero HTTP for privileged cross-origin requests", async () => {
  let request;
  const bytes = new Uint8Array([123, 34, 111, 107, 34, 58, 116, 114, 117, 101, 125]).buffer;
  const { plugin } = loadPlugin({
    Zotero: {
      HTTP: {
        request: async (method, url, options) => {
          request = { method, url, options };
          return { status: 200, response: bytes, getResponseHeader: () => "application/json" };
        }
      }
    }
  });
  const response = await plugin.fetchWithTimeout("https://mineru.net/api/test", {
    method: "POST",
    headers: { Authorization: "Bearer token" },
    body: "{}"
  }, 5000);
  assert.equal(request.method, "POST");
  assert.equal(request.options.responseType, "arraybuffer");
  assert.equal(request.options.successCodes, false);
  assert.equal(response.ok, true);
  assert.equal(await response.text(), '{"ok":true}');
});
