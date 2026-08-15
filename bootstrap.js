var MinerUToZotero;

function log(message) {
  Zotero.debug("Document Parser: " + message);
}

function install() {
  log("Installed");
}

async function startup({ id, version, rootURI }) {
  log(`Starting ${version}`);
  Zotero.PreferencePanes.register({
    pluginID: id,
    src: rootURI + "preferences.xhtml",
    scripts: [rootURI + "preferences.js"],
    stylesheets: [rootURI + "preferences.css"],
    label: "Document Parser",
    image: rootURI + "icon.svg"
  });
  Services.scriptloader.loadSubScript(rootURI + "core.js");
  Services.scriptloader.loadSubScript(rootURI + "document-parser.js");
  MinerUToZotero.init({ id, version, rootURI });
  MinerUToZotero.addToAllWindows();
}

function onMainWindowLoad({ window }) {
  MinerUToZotero?.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  MinerUToZotero?.removeFromWindow(window);
}

function shutdown() {
  log("Shutting down");
  MinerUToZotero?.removeFromAllWindows();
  MinerUToZotero = undefined;
}

function uninstall() {
  log("Uninstalled");
}
