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
  assert.match(source, /lastLibraryPersist = persist\(\{ ids: \[item\.id\] \}\)/);
  assert.match(source, /await lastLibraryPersist/);
  assert.doesNotMatch(source, /await persist\(\{ ids: \[item\.id\] \}\)/);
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
