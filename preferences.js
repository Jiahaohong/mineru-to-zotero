var MinerUToZoteroPreferences = {
  PREF_BRANCH: "extensions.mineru-to-zotero.",
  initialized: false,
  autoSaveTimer: null,
  AUTO_SAVE_DELAY_MS: 450,
  DEFAULTS: {
    parser: "mineru",
    pollIntervalSec: 3,
    timeoutSec: 300,
    mineruApiBaseURL: "https://mineru.net/api/v4",
    mineruToken: "",
    useFreeWhenNoToken: true,
    mineruLanguage: "ch",
    mineruEnableOCR: true,
    mineruEnableFormula: true,
    mineruEnableTable: true,
    markitdownCommand: "markitdown",
    doclingCommand: "docling",
    visionBaseURL: "https://api.openai.com/v1",
    visionApiKey: "",
    visionModel: "gpt-4o-mini",
    visionPrompt: "Convert every visible element in this image to accurate Markdown. Preserve headings, lists, tables, formulas, and reading order. Output Markdown only.",
    baiduApiKey: "",
    baiduSecretKey: "",
    baiduRecognizeFormula: true,
    textinAppId: "",
    textinSecretCode: "",
    doc2xApiKey: "",
    exportRootDirectory: "",
    markdownSavePath: "MinerU/{filename}",
    parsedMarkdownPrefix: "Parsed - ",
    highlightMarkdownPrefix: "Highlight - ",
    attachmentSavePath: "MinerU/{filename}/images",
    attachmentRename: "note-index",
    attachmentRenameTemplate: "{noteName}-{index}.{ext}",
    exportHighlightsOnly: false
  },
  FIELDS: [
    ["parser-backend", "parser", "string"],
    ["parser-poll-interval", "pollIntervalSec", "int"],
    ["parser-timeout", "timeoutSec", "int"],
    ["mineru-base-url", "mineruApiBaseURL", "string"],
    ["mineru-token", "mineruToken", "secret"],
    ["mineru-free", "useFreeWhenNoToken", "bool"],
    ["mineru-language", "mineruLanguage", "string"],
    ["mineru-ocr", "mineruEnableOCR", "bool"],
    ["mineru-formula", "mineruEnableFormula", "bool"],
    ["mineru-table", "mineruEnableTable", "bool"],
    ["markitdown-command", "markitdownCommand", "string"],
    ["docling-command", "doclingCommand", "string"],
    ["vision-base-url", "visionBaseURL", "string"],
    ["vision-api-key", "visionApiKey", "secret"],
    ["vision-model", "visionModel", "string"],
    ["vision-prompt", "visionPrompt", "string"],
    ["baidu-api-key", "baiduApiKey", "secret"],
    ["baidu-secret-key", "baiduSecretKey", "secret"],
    ["baidu-formula", "baiduRecognizeFormula", "bool"],
    ["textin-app-id", "textinAppId", "secret"],
    ["textin-secret-code", "textinSecretCode", "secret"],
    ["doc2x-api-key", "doc2xApiKey", "secret"],
    ["export-root-directory", "exportRootDirectory", "string"],
    ["markdown-save-path", "markdownSavePath", "string"],
    ["parsed-markdown-prefix", "parsedMarkdownPrefix", "prefix"],
    ["highlight-markdown-prefix", "highlightMarkdownPrefix", "prefix"],
    ["attachment-save-path", "attachmentSavePath", "string"],
    ["attachment-rename", "attachmentRename", "string"],
    ["attachment-rename-template", "attachmentRenameTemplate", "string"],
    ["export-highlights-only", "exportHighlightsOnly", "bool"]
  ],

  $(id) { return document.getElementById(id); },

  init() {
    if (this.initialized) return;
    this.initialized = true;
    for (let [id, pref, type] of this.FIELDS) {
      let input = this.$(id);
      let value = Zotero.Prefs.get(this.PREF_BRANCH + pref, true);
      if (value === undefined || value === null) value = this.DEFAULTS[pref];
      if (type === "bool") input.checked = !!value;
      else input.value = value === undefined || value === null ? "" : String(value);
    }
    this.$("parser-backend").addEventListener("change", () => this.updateVisibility());
    this.$("attachment-rename").addEventListener("change", () => this.updateRenameVisibility());
    this.$("parser-save").addEventListener("click", () => {
      this.cancelAutoSave();
      this.save(false);
    });
    this.$("choose-export-root").addEventListener("click", () => this.chooseExportDirectory());
    this.$("parser-test").addEventListener("click", event => this.runPluginTask(event.currentTarget, "测试中 / Testing...", "testCurrentBackend"));
    this.$("parser-diagnostics").addEventListener("click", event => this.runPluginTask(event.currentTarget, "检测中 / Checking...", "checkConfiguration"));
    this.$("parser-guide").addEventListener("click", () => this.showSetupGuide());
    this.$("parser-docs").addEventListener("click", () => Zotero.launchURL("https://mineru.net/apiManage/docs"));
    this.bindAutoSave();
    this.updateVisibility();
    this.updateRenameVisibility();
  },

  bindAutoSave() {
    for (let [id, _pref, type] of this.FIELDS) {
      let input = this.$(id);
      if (type === "bool" || input.tagName?.toLowerCase() === "select") {
        input.addEventListener("change", () => this.autoSaveNow());
      } else {
        input.addEventListener("input", () => this.scheduleAutoSave());
        input.addEventListener("change", () => this.autoSaveNow());
      }
    }
  },

  scheduleAutoSave() {
    this.cancelAutoSave();
    this.autoSaveTimer = window.setTimeout(() => {
      this.autoSaveTimer = null;
      this.autoSaveNow();
    }, this.AUTO_SAVE_DELAY_MS);
  },

  cancelAutoSave() {
    if (this.autoSaveTimer !== null) {
      window.clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
  },

  autoSaveNow() {
    this.cancelAutoSave();
    if (this.save(true)) this.setStatus("已自动保存 / Saved automatically", false);
  },

  updateVisibility() {
    let selected = this.$("parser-backend").value;
    for (let section of document.querySelectorAll("[data-backend]")) {
      section.hidden = section.dataset.backend !== selected;
    }
  },

  updateRenameVisibility() {
    let custom = this.$("attachment-rename").value === "custom";
    for (let element of document.querySelectorAll(".rename-template-row")) element.hidden = !custom;
  },

  save(silent) {
    try {
      let pending = [];
      for (let [id, pref, type] of this.FIELDS) {
        let input = this.$(id);
        let value;
        if (type === "bool") value = !!input.checked;
        else if (type === "int") {
          value = parseInt(input.value, 10);
          if (!Number.isFinite(value) || value <= 0) throw new Error("数值字段必须为正整数");
        } else {
          value = String(input.value || "");
          if (type !== "prefix") value = value.trim();
          if (type === "secret") value = value.replace(/^Bearer\s+/i, "");
        }
        pending.push([pref, value]);
      }
      let plugin = this.getPlugin();
      if (plugin) {
        let candidate = { ...plugin.getSettings() };
        for (let [pref, value] of pending) candidate[pref] = value;
        plugin.validateSaveSettings(candidate);
      }
      for (let [pref, value] of pending) {
        Zotero.Prefs.set(this.PREF_BRANCH + pref, value, true);
      }
      if (!silent) this.setStatus("已保存 / Saved", false);
      return true;
    } catch (error) {
      this.setStatus(error?.message || String(error), true);
      return false;
    }
  },

  getPlugin() {
    if (window.opener?.MinerUToZotero) return window.opener.MinerUToZotero;
    for (let mainWindow of Zotero.getMainWindows?.() || []) {
      if (mainWindow.MinerUToZotero) return mainWindow.MinerUToZotero;
    }
    return null;
  },

  async chooseExportDirectory() {
    try {
      let { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
      let picker = new FilePicker();
      picker.init(window, "选择外部导出根目录", picker.modeGetFolder);
      let result = await picker.show();
      if (result !== picker.returnOK) return;
      // Zotero's FilePicker wrapper returns a path string. Older wrappers may
      // expose an nsIFile-like object, so retain that form as a fallback.
      let selectedFile = picker.file;
      let selected = typeof selectedFile === "string" ? selectedFile : selectedFile?.path;
      if (selected) {
        this.$("export-root-directory").value = selected;
        this.autoSaveNow();
      }
    } catch (error) {
      this.setStatus(error?.message || String(error), true);
    }
  },

  async runPluginTask(button, busyLabel, method) {
    this.cancelAutoSave();
    if (!this.save(true)) return;
    let plugin = this.getPlugin();
    if (!plugin?.[method]) {
      this.setStatus("插件主窗口尚未就绪，请关闭设置后重试。", true);
      return;
    }
    let original = button.textContent;
    button.disabled = true;
    button.textContent = busyLabel;
    this.setStatus(busyLabel, false);
    try {
      let result = await plugin[method](plugin.getSettings());
      this.setStatus(`✓ ${result?.detail || "通过 / OK"}`, false);
    } catch (error) {
      this.setStatus(`✗ ${error?.message || String(error)}`, true);
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  },

  showSetupGuide() {
    Services.prompt.alert(window, "安装与配置引导 / Setup guide",
      "1. 默认选择 MinerU；填写 Token，或开启无 Token 免费接口。\n" +
      "2. 如需仅保存到 Zotero 之外，选择外部导出根目录；设置后不会创建 Zotero Markdown 附件。\n" +
      "3. Markdown/图片文件夹支持 {filename}、{date}、{noteName}。\n" +
      "4. 点击“检测配置”，再点击“测试当前后端”。\n" +
      "5. 在 Zotero 中右键论文条目或 PDF，选择“转换 PDF 为 Markdown”。");
  },

  setStatus(message, error) {
    let status = this.$("parser-status");
    status.textContent = message;
    status.className = error ? "error" : "success";
  }
};

if (typeof window !== "undefined") {
  window.MinerUToZoteroPreferences = MinerUToZoteroPreferences;
}
