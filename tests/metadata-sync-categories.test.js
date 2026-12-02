"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const esc = value => String(value ?? "");

test("sync status does not show a completed media tab as still saving the other media queue", () => {
  const window = { SplitAppPages: {}, SplitAppSources: { list: () => [] } };
  const context = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent, Intl, console, setTimeout, clearTimeout });
  vm.runInContext(read("frontend/pages/sync.js"), context);
  const html = window.SplitAppPages.sync({
    syncCategory: "series", itemById: () => null, esc,
    metadataSyncState: { active: true, category: "movie", entries: [
      { id: "s1", category: "series", status: "done" },
      { id: "m1", category: "movie", status: "running" }
    ] }
  });
  assert.match(html, /Refresh finished/);
  assert.doesNotMatch(html, /Saving refreshed titles/);
  assert.doesNotMatch(html, /waiting for local save to finish/);
});

test("metadata sync settings show separate Shows and Movies actions and status", () => {
  const window = { SplitAppPages: {} };
  const context = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent, Intl, console, setTimeout, clearTimeout });
  vm.runInContext(read("frontend/pages/settings.js"), context);
  const html = window.SplitAppPages.settings({
    config: { categories: [{ key: "series", label: "Shows" }, { key: "movie", label: "Movies" }] },
    prefs: {}, items: [{ id: "s1", category: "series" }, { id: "m1", category: "movie" }],
    metadataSyncState: { entries: [{ id: "s1", category: "series", status: "done" }, { id: "m1", category: "movie", status: "failed" }] },
    history: [], changeLog: [], esc, settingsGroup: "metadata-sync", settingsParam: "", navItems: []
  });
  assert.match(html, /data-metadata-sync-category="series"[^>]*>Shows/);
  assert.match(html, /data-sync-section-category="series"[\s\S]*?data-category="series" data-scope="needed"/);
  const movieHtml = window.SplitAppPages.settings({
    config: { categories: [{ key: "series", label: "Shows" }, { key: "movie", label: "Movies" }] },
    prefs: {}, items: [{ id: "s1", category: "series" }, { id: "m1", category: "movie" }],
    metadataSyncState: { entries: [{ id: "s1", category: "series", status: "done" }, { id: "m1", category: "movie", status: "failed" }] },
    history: [], changeLog: [], esc, settingsGroup: "metadata-sync", settingsParam: "movie", navItems: []
  });
  assert.match(movieHtml, /data-metadata-sync-category="movie"[^>]*>Movies/);
  assert.match(movieHtml, /data-sync-section-category="movie"[\s\S]*?data-category="movie" data-scope="needed"/);
  assert.match(movieHtml, /Retry failed movies/);
  assert.doesNotMatch(html, /segmented-tabs[^]*?Metadata sync category/);
});

test("metadata refresh queues only its selected media type and bounds large queues to one worker", () => {
  const app = read("frontend/app.js"), start = app.indexOf("async function startMetadataSync"), end = app.indexOf("async function syncMetadataNow", start);
  assert.ok(start >= 0 && end > start);
  const source = app.slice(start, end);
  assert.match(source, /\(category !== "all" && item\.category !== category\)/);
  assert.match(source, /selectedEntries\.filter\(row => row\.status === "queued"\)/);
  assert.match(source, /const workerCount = queue\.length > 100 \? 1/);
  assert.match(app, /const metadataSyncChunkSize = 256/);
  assert.match(app, /page === "sync" \|\| \(page === "settings" && settingsGroup === "metadata-sync"\)/);
  assert.match(source, /if \(queueIndex >= queue\.length\) return;[\s\S]*?await waitForMetadataSyncResume\(\)/);
  assert.match(source, /if \(entry\.status === "running"\) \{ setMetadataSyncStatus\(entry, "queued"\)/);
});
