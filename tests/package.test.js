const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const packageJSON = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const updates = JSON.parse(fs.readFileSync(path.join(root, "updates.json"), "utf8"));

test("Zotero manifest contains required install metadata", () => {
  const zotero = manifest.applications?.zotero;
  assert.ok(zotero?.id);
  assert.match(zotero?.update_url || "", /^https:\/\//);
  assert.ok(zotero?.strict_min_version);
  assert.ok(zotero?.strict_max_version);
});

test("package and update manifest versions stay aligned", () => {
  const id = manifest.applications.zotero.id;
  const latest = updates.addons[id].updates.at(-1);
  assert.equal(packageJSON.version, manifest.version);
  assert.equal(latest.version, manifest.version);
});
