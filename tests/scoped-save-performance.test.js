"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const backend = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");

test("library mutations do not schedule whole-library diagnostic serialization", () => {
  const start = app.indexOf("function recordLibraryChange("), end = app.indexOf("function saveLibrarySnapshot(", start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(app.slice(start, end), /saveLibrarySnapshot\(\)/);
  assert.match(app, /function checkLibraryDrift\(\)[\s\S]*?saveLibrarySnapshot\(\)/);
});

test("scoped writes pass indexed changed rows and avoid scanning the full ScreenMark library", () => {
  const flushAt = app.indexOf("function flushPersist()");
  const flushEnd = app.indexOf("function recordLog", flushAt);
  const flush = app.slice(flushAt, flushEnd);
  assert.match(flush, /scope\.ids\?\.length[\s\S]*?scope\.ids\.map\(itemById\)\.filter\(Boolean\)[\s\S]*?: undefined/);
  assert.match(flush, /save\(\{ items, history, preferences: prefs, changedItems \}, scope\)/);

  const saveAt = backend.indexOf("function save(data, scope = { full: true })");
  const saveEnd = backend.indexOf("// Persist a single title directly", saveAt);
  const save = backend.slice(saveAt, saveEnd);
  assert.match(save, /const fullSave = Boolean\(scope\.full \|\| !idbHealthy\)/);
  assert.match(save, /const items = fullSave \? sourceItems\.filter\(isLibraryItem\) : sourceItems/);
  assert.match(save, /Array\.isArray\(data\.changedItems\)[\s\S]*data\.changedItems\.filter/);
});
