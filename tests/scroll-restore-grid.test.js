"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const app = fs.readFileSync(path.join(__dirname, "..", "frontend", "app.js"), "utf8");

test("a windowed grid is redrawn for the restored scroll position after Back", () => {
  const restore = app.slice(app.indexOf("const restoreScroll = () => {"), app.indexOf("function renderKeepingCollectionScroll()"));
  assert.match(restore, /virtualGrids\.forEach\(entry => updateVirtualGrid\(entry, force\)\)/);
});

test("the folder write delay adapts to how long the last write took", () => {
  const backend = fs.readFileSync(path.join(__dirname, "..", "frontend", "backend", "app.js"), "utf8");
  assert.match(backend, /const adaptiveFolderDelay = base => base === 0 \? 0 : Math\.max\(base, Math\.min\(30000, Math\.round\(folderLastWriteMs \* 1\.5\)\)\);/);
  assert.match(backend, /adaptiveFolderDelay\(folderDelayMs\)/);
});

test("the Device benchmark page does not dereference missing results on a fresh install", () => {
  const settings = fs.readFileSync(path.join(__dirname, "..", "frontend", "pages", "settings.js"), "utf8");
  assert.match(settings, /const applicable = \(results\?\.compaction\?\.libraryItems \|\| 0\) > 0/);
  assert.match(settings, /const jsSingle = results\?\.javascript\?\.singleReadMedianMs/);
  assert.doesNotMatch(settings, /const jsSingle = results\.javascript/);
});
