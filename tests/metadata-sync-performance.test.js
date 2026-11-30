"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");

test("metadata network workers do not wait for each debounced native/local persistence write", () => {
  const start = app.indexOf("async function startMetadataSync");
  const end = app.indexOf("async function syncMetadataNow", start);
  assert.ok(start >= 0 && end > start);
  const source = app.slice(start, end);
  assert.match(source, /lastLibraryPersist = persist\(\{ ids: \[item\.id\], backgroundMirror: true \}\)/);
  assert.match(source, /await Promise\.race\(\s*\[\s*lastLibraryPersist/s);
  assert.match(source, /}, 1500\);/);
  assert.doesNotMatch(source, /await persist\(\{ ids: \[item\.id\]/);
});

test("metadata sync terminal state is checkpointed synchronously after rows are finalized", () => {
  const start = app.indexOf("async function startMetadataSync");
  const end = app.indexOf("async function syncMetadataNow", start);
  const source = app.slice(start, end);
  assert.match(source, /if \(entry\.status === "running"\) \{ setMetadataSyncStatus\(entry, "queued"\)/);
  assert.match(source, /if \(!selectedUnfinished && !anyUnfinished\) metadataSyncState\.finishedAt = Date\.now\(\)/);
  assert.match(source, /saveMetadataSyncState\(\); clearTimeout\(metadataSyncRenderTimer\)/);
  assert.doesNotMatch(source, /deferMetadataSyncUpdate\(\); clearTimeout\(metadataSyncRenderTimer\)/);
});

test("movie library sync uses lightweight details except for OMDb and Rotten Tomatoes, then upgrades on open", () => {
  assert.match(app, /fastMovieSync = item\.category === "movie" && !\["omdb", "rottentomatoes"\]\.includes\(item\.metadataSource\)/);
  assert.match(app, /librarySync: true, \.\.\.\(fastMovieSync \? \{ background: true \} : \{\}\)/);
  assert.match(app, /if \(fastMovieSync\) item\.fastDetailsPending = true/);
  assert.match(app, /useCached && !item\.fastDetailsPending && !item\.relinkFresh/);
  assert.match(app, /delete item\.fastDetailsPending/);
  assert.match(app, /item\.fullDetailsAt && !item\.fastDetailsPending/);
  assert.match(app, /if \(fastDetailsPending\) return true/);
});

test("Jikan episode pagination has a hard page and episode cap", () => {
  const controller = fs.readFileSync(path.join(__dirname, "../frontend/backend/features/show-detail-controller.js"), "utf8");
  const start = controller.indexOf("const jikanEpisodes = async");
  const end = controller.indexOf("const animeEpisodeGuide", start);
  assert.ok(start >= 0 && end > start);
  const source = controller.slice(start, end);
  assert.match(source, /const cap = 1200, maxPages = 12/);
  assert.match(source, /page <= maxPages && rows\.length < cap/);
  assert.match(source, /pageRows\.slice\(0, cap - rows\.length\)/);
});
