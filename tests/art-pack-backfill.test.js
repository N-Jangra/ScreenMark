"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const source = fs.readFileSync(path.join(__dirname, "..", "frontend", "backend", "app.js"), "utf8");
const body = source.slice(source.indexOf("async function backfillArtPacks("), source.indexOf("async function getFolderUri("));

test("art pack backfill is exported and additive", () => {
  assert.match(source, /backfillArtPacks,\n\s+inspectArtworkFiles,\n\s+cacheEpisodeThumbnails,/);
  assert.match(body, /plugin\.packMigrate\(/);
  assert.match(body, /hadPack && migration\?\.success === true\) summary\.alreadyPacked/);
  assert.doesNotMatch(body, /deleteFile|removeFile|deleteFolder/);
});

test("pack index lookup matches the provider-renamed art.index.json", () => {
  const java = fs.readFileSync(path.join(__dirname, "..", "android", "app", "src", "main", "java", "com", "cuemark", "screenmark", "BackupFolderPlugin.java"), "utf8");
  assert.match(java, /"art\.index"\.equals\(childName\) && "art\.index\.json"\.equals\(name\)/);
});

test("one-picture titles do not get a pack", () => {
  assert.match(source, /const MIN_PACK_FILES = 3;/);
  assert.match(body, /!hadPack && refs\.length < \(artworkFormat === "packs" \? 1 : MIN_PACK_FILES\)\) \{ summary\.skippedSmall/);
  assert.match(source, /const wantsPack = item\.category === "series" && \(artworkFormat === "packs" \|\| item\.localImageFiles\.length >= 3 \|\| existingFiles\.some/);
  assert.match(source, /indexedImageFiles\.length >= 3 && plugin\.packMigrate && artworkFormat !== "images"/);
});

test("the backfill has a Storage button and a one-time automatic run that waits for quiet", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend", "app.js"), "utf8");
  const settings = fs.readFileSync(path.join(__dirname, "..", "frontend", "pages", "settings.js"), "utf8");
  assert.match(settings, /button\("art-pack-backfill"/);
  assert.match(app, /action === "art-pack-backfill"/);
  assert.match(app, /scheduleAutoPackBackfill\(\);/);
  assert.match(app, /packBackfillSaved\(\)\?\.done/, "a finished run is remembered and does not repeat on its own");
  assert.match(app, /document\.hidden \|\| \(auto && Date\.now\(\) - packBackfill\.lastInputAt < 2500\) \|\| \(auto && metadataSync\)/);
  assert.match(source, /beforeEach/);
});

test("pruning unlisted artwork never deletes the pack", () => {
  const backend = fs.readFileSync(path.join(__dirname, "..", "frontend", "backend", "app.js"), "utf8");
  assert.match(backend, /isArtworkFileName\(oldFile\.name\) && oldFile\.name !== "art\.pack" && !usedFileNames\.has\(oldFile\.name\)/);
});

test("artwork storage settings: format and stored size reach the backend and the Storage page", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend", "app.js"), "utf8");
  const settings = fs.readFileSync(path.join(__dirname, "..", "frontend", "pages", "settings.js"), "utf8");
  assert.match(app, /setArtworkFormat\?\.\(prefs\.artworkFormat\)/);
  assert.match(app, /setArtworkMaxEdge\?\.\(prefs\.artworkMaxEdge\)/);
  assert.match(settings, /"artworkFormat", \["both\|Images and packs", "images\|Images only", "packs\|Packs only"\]/);
  assert.match(settings, /"artworkMaxEdge", \["500\|Standard \(500 px\)"/);
  assert.match(source, /if \(\(artworkFormat !== "packs" && !\(seriesPackOnly && item\.category === "series"\)\) \|\| stem === "\.thumbnail"\) await plugin\.writeNestedBinaryFile/);
  assert.match(source, /plugin\.packAppend && artworkFormat !== "images"/);
});

test("the artwork folder check is read-only and reachable from Settings → Storage", () => {
  const start = source.indexOf("async function inspectArtworkFiles("), end = source.indexOf("async function getFolderUri(", start);
  const check = source.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(check, /plugin\.listFiles/);
  assert.doesNotMatch(check, /deleteFile|writeNested|writeFile|packAppend|packMigrate|renameFolderFile/);
  const settings = fs.readFileSync(path.join(__dirname, "..", "frontend", "pages", "settings.js"), "utf8");
  assert.match(settings, /button\("art-folder-scan"/);
});
