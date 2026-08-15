const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadPreferences() {
  const values = new Map();
  const elements = new Map();
  const selectIDs = new Set(["parser-backend", "attachment-rename"]);
  const checkboxIDs = new Set([
    "mineru-free", "mineru-ocr", "mineru-formula", "mineru-table",
    "baidu-formula", "export-highlights-only"
  ]);
  function element(id) {
    if (!elements.has(id)) {
      let listeners = new Map();
      elements.set(id, {
        id,
        tagName: selectIDs.has(id) ? "SELECT" : "INPUT",
        value: "",
        checked: false,
        textContent: "",
        className: "",
        hidden: false,
        addEventListener(type, callback) { listeners.set(type, callback); },
        dispatch(type) { listeners.get(type)?.({ currentTarget: this }); }
      });
      if (checkboxIDs.has(id)) elements.get(id).type = "checkbox";
    }
    return elements.get(id);
  }
  const window = {
    setTimeout,
    clearTimeout,
    opener: {
      MinerUToZotero: {
        getSettings: () => ({}),
        validateSaveSettings() {}
      }
    }
  };
  const context = {
    window,
    document: {
      getElementById: element,
      querySelectorAll: () => []
    },
    Zotero: {
      Prefs: {
        get: key => values.get(key),
        set: (key, value) => values.set(key, value)
      },
      getMainWindows: () => []
    },
    Services: {},
    ChromeUtils: {},
    setTimeout,
    clearTimeout,
    console
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve("../preferences.js"), "utf8"), context);
  return { preferences: window.MinerUToZoteroPreferences, values, element };
}

test("automatically saves select and checkbox changes immediately", () => {
  const { preferences, values, element } = loadPreferences();
  preferences.init();
  element("parser-backend").value = "vision";
  element("parser-backend").dispatch("change");
  assert.equal(values.get("extensions.mineru-to-zotero.parser"), "vision");
  element("export-highlights-only").checked = true;
  element("export-highlights-only").dispatch("change");
  assert.equal(values.get("extensions.mineru-to-zotero.exportHighlightsOnly"), true);
  assert.match(element("parser-status").textContent, /已自动保存/);
});

test("debounces text input before automatically saving", async () => {
  const { preferences, values, element } = loadPreferences();
  preferences.AUTO_SAVE_DELAY_MS = 20;
  preferences.init();
  element("markdown-save-path").value = "Notes/{filename}";
  element("markdown-save-path").dispatch("input");
  assert.equal(values.has("extensions.mineru-to-zotero.markdownSavePath"), false);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(values.get("extensions.mineru-to-zotero.markdownSavePath"), "Notes/{filename}");
});

test("preserves trailing spaces in Markdown filename prefixes", () => {
  const { preferences, values, element } = loadPreferences();
  preferences.init();
  assert.equal(element("parsed-markdown-prefix").value, "Parsed - ");
  assert.equal(element("highlight-markdown-prefix").value, "Highlight - ");
  element("parsed-markdown-prefix").value = "Parsed - ";
  element("parsed-markdown-prefix").dispatch("change");
  element("highlight-markdown-prefix").value = "Marked - ";
  element("highlight-markdown-prefix").dispatch("change");
  assert.equal(values.get("extensions.mineru-to-zotero.parsedMarkdownPrefix"), "Parsed - ");
  assert.equal(values.get("extensions.mineru-to-zotero.highlightMarkdownPrefix"), "Marked - ");
});
