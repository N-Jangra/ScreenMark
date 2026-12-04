"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("image cache policy explains offline retention and persisted-only cleanup", () => {
  const page = read("frontend/pages/settings.js");
  assert.match(page, /<h2>Image cache<\/h2><p class="storage-muted">Artwork is cached on this device so titles look right offline/);
  assert.doesNotMatch(page, /data-image-cache-limit/);
});

test("Storage reports browser persistence and origin quota instead of hiding the request result", () => {
  const page = read("frontend/pages/settings.js"), app = read("frontend/app.js");
  assert.match(page, /id="storage-health"[\s\S]*?Persistent storage[\s\S]*?Origin storage used \/ quota/);
  assert.match(app, /Promise\.resolve\(window\.SplitAppIDB\?\.persistStorage\?\.\(\)\)\.then\(value => \{ storagePersistence = value \? "granted" : "not granted"/);
  assert.match(app, /estimateStorage\?\.\(\)/);
  assert.match(app, /health\.innerHTML = `[^`]*Origin storage used \/ quota/);
});
