"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const backend = fs.readFileSync(path.join(root, "frontend/backend/app.js"), "utf8");
const frontend = fs.readFileSync(path.join(root, "frontend/app.js"), "utf8");

test("folder list hydration retains managed Blob URLs, not base64 data URLs", () => {
  const start = backend.indexOf("async function hydrateThumbnails(items, onBatch)");
  const end = backend.indexOf("function artworkSignatureKey", start);
  assert.ok(start >= 0 && end > start);
  const hydrate = backend.slice(start, end);
  assert.match(hydrate, /folderImageUrl\(key, sig, blob\)/);
  assert.match(hydrate, /isFolderImageUrlAvailable\(value\)/);
  assert.doesNotMatch(hydrate, /item\.local(?:Portrait|Thumbnail|Landscape)Data\s*=\s*`data:/);
  assert.doesNotMatch(backend, /item\.local(?:Portrait|Thumbnail)Data\s*=\s*`data:/);
  assert.match(frontend, /window\.SplitAppThumbUrls = Object\.freeze\([\s\S]*create:[\s\S]*rememberThumbUrl/);
  assert.match(frontend, /imageUrlIsLive\(url\)[\s\S]*image\.dataset\.lazySrc === url/);
  assert.match(backend, /image\.dataset\?\.lazySrc === oldUrl/);
  assert.match(frontend, /const expiredFolderUrl = \/\^blob:/);
  assert.match(frontend, /if \(\/\^blob:\/i\.test\(dataUrl \|\| ""\)\).*fetch\(dataUrl\)/s);
});
