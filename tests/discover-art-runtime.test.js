"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const start = source.indexOf("  const discoverArtUrls = new Map();");
const end = source.indexOf("  async function readDiscoverSuggestions", start);
assert.ok(start >= 0 && end > start, "Discover artwork cache source is present");
const block = source.slice(start, end);
const freshnessStart = source.indexOf("  function cachedDiscoverSections(");
const freshnessEnd = source.indexOf("  async function loadDiscoverSuggestions", freshnessStart);
assert.ok(freshnessStart >= 0 && freshnessEnd > freshnessStart, "Discover shelf freshness helper is present");
const freshnessBlock = source.slice(freshnessStart, freshnessEnd);
const cachedDiscoverSections = new Function(`${freshnessBlock}\nreturn cachedDiscoverSections;`)();
const migrationStart = source.indexOf("  async function readDiscoverSuggestions(");
const migrationEnd = source.indexOf("  function cachedDiscoverSections", migrationStart);
assert.ok(migrationStart >= 0 && migrationEnd > migrationStart, "Discover shelf migration function is present");
const migrationBlock = source.slice(migrationStart, migrationEnd);

test("Discover migrates a stale legacy shelf with its date and removes it only after IndexedDB save", async () => {
  const legacyKey = "screenmark_discover_suggestions_v1", storageKey = "discover-shelf-v1:jikan|series||tvmaze";
  const sections = [{ title: "Legacy" }], day = new Date(Date.now() - 30 * 60 * 60 * 1000).toDateString();
  const saved = new Map([[legacyKey, JSON.stringify({ day, key: "jikan|series|yesterday|", sections })]]);
  const writes = [];
  const localStorage = { getItem: key => saved.get(key) || null, removeItem: key => saved.delete(key) };
  const window = { SplitAppIDB: { async getMetaValue(key) { assert.equal(key, storageKey); return null; }, async setMetaValue(key, value) { writes.push([key, value]); } } };
  const readDiscoverSuggestions = new Function("window", "localStorage", "discoverSuggestionsStorageKey", `${migrationBlock}\nreturn readDiscoverSuggestions;`)(window, localStorage, legacyKey);
  const record = await readDiscoverSuggestions("jikan|series||tvmaze", "jikan", "series");
  assert.deepEqual(record.sections, sections);
  assert.equal(record.version, 1);
  assert.equal(writes[0][0], storageKey);
  assert.equal(record.fetchedAt, Date.parse(day));
  assert.deepEqual(cachedDiscoverSections(record, { offline: true }), sections);
  assert.equal(saved.has(legacyKey), false);
});

test("Discover upgrades a versionless IndexedDB shelf before removing its legacy copy", async () => {
  const legacyKey = "screenmark_discover_suggestions_v1", storageKey = "discover-shelf-v1:jikan|series||tvmaze";
  const sections = [{ title: "Saved" }], stored = { fetchedAt: Date.now(), sections };
  const saved = new Map([[legacyKey, JSON.stringify({ day: new Date().toDateString(), key: "jikan|series|today|", sections })]]), writes = [];
  const localStorage = { getItem: key => saved.get(key) || null, removeItem: key => saved.delete(key) };
  const window = { SplitAppIDB: { async getMetaValue() { return stored; }, async setMetaValue(key, value) { writes.push([key, value]); } } };
  const read = new Function("window", "localStorage", "discoverSuggestionsStorageKey", `${migrationBlock}\nreturn readDiscoverSuggestions;`)(window, localStorage, legacyKey);
  const result = await read("jikan|series||tvmaze", "jikan", "series");
  assert.equal(result.version, 1);
  assert.equal(writes[0][0], storageKey);
  assert.equal(writes[0][1].version, 1);
  assert.equal(saved.has(legacyKey), false);
});

test("Discover retains legacy shelf when IndexedDB cannot store it", async () => {
  const legacyKey = "screenmark_discover_suggestions_v1", day = new Date().toDateString();
  const saved = new Map([[legacyKey, JSON.stringify({ day, key: "jikan|series|today|", sections: [{ title: "Legacy" }] })]]);
  const localStorage = { getItem: key => saved.get(key) || null, removeItem: key => saved.delete(key) };
  const window = { SplitAppIDB: { async getMetaValue() { return null; } } };
  const read = new Function("window", "localStorage", "discoverSuggestionsStorageKey", `${migrationBlock}\nreturn readDiscoverSuggestions;`)(window, localStorage, legacyKey);
  assert.equal(await read("jikan|series||tvmaze", "jikan", "series"), null);
  assert.equal(saved.has(legacyKey), true);
});

test("Discover shelves use the 24-hour window, retain stale data offline, and honor refresh", () => {
  const sections = [{ title: "Saved" }], now = 2_000_000_000_000;
  assert.deepEqual(cachedDiscoverSections({ fetchedAt: now - 23 * 60 * 60 * 1000, sections }, { now }), sections);
  assert.equal(cachedDiscoverSections({ fetchedAt: now - 25 * 60 * 60 * 1000, sections }, { now }), null);
  assert.deepEqual(cachedDiscoverSections({ fetchedAt: now - 25 * 60 * 60 * 1000, sections }, { now, offline: true }), sections);
  assert.equal(cachedDiscoverSections({ fetchedAt: now - 1_000, sections }, { now, forceRefresh: true }), null);
  assert.equal(cachedDiscoverSections({ fetchedAt: 0, sections }, { now, offline: true }), sections);
});

function makeHarness({ fetchImpl = async () => new Response(new Blob(["image-bytes"], { type: "image/jpeg" }), { status: 200, headers: { "content-type": "image/jpeg" } }), nativeAndroid = false } = {}) {
  const rows = new Map(), urls = new Map(); let nextUrl = 0, fetches = 0;
  const mockURL = {
    createObjectURL(blob) { const value = `blob:discover-${++nextUrl}`; urls.set(value, blob); return value; },
    revokeObjectURL(value) { urls.delete(value); }
  };
  const nativeResponse = { status: 200, headers: { "content-type": "image/jpeg" }, data: "aW1hZ2U=" };
  const window = {
    SplitAppIDB: {
      async getDiscoverArt(entries) { return entries.flatMap(([key, sig]) => { const row = rows.get(key); return row?.sig === sig ? [[key, row.blob]] : []; }); },
      async putDiscoverArt(entries) { entries.forEach(([key, sig, blob]) => rows.set(key, { sig, blob })); }
    },
    SplitAppDiscovery: { imageUrl: value => `https://proxy.example/${encodeURIComponent(value)}` },
    Capacitor: { Plugins: { CapacitorHttp: { get: async () => nativeResponse, request: async () => nativeResponse } } },
    addEventListener() {}
  };
  const fetch = (...args) => { fetches++; return fetchImpl(...args); };
  const discoverShelfArt = new Function("window", "URL", "nativeAndroid", "fetch", "Blob", "atob", "Uint8Array", `${block}\nreturn discoverShelfArt;`)(window, mockURL, nativeAndroid, fetch, Blob, atob, Uint8Array);
  return { discoverShelfArt, rows, urls, fetchCount: () => fetches };
}

test("Discover artwork fetches into its own cache and reuses local object URLs", async () => {
  const harness = makeHarness();
  const url = "https://images.example/poster.jpg";
  const sections = [{ items: [{ title: "One", image: url, backdrop: "" }] }];
  const first = await harness.discoverShelfArt(sections, true);
  assert.equal(first[0].items[0].image, url, "first render does not wait for background artwork downloads");
  for (let attempt = 0; attempt < 30 && harness.rows.size === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(harness.fetchCount(), 1);
  assert.equal(harness.rows.size, 1);
  const second = await harness.discoverShelfArt(sections, false);
  assert.match(second[0].items[0].image, /^blob:discover-/);
  assert.equal(harness.urls.size, 1);
  assert.equal(harness.fetchCount(), 1, "offline/local render does not fetch again");
});

test("Discover artwork falls back to native HTTP when Android WebView fetch is blocked", async () => {
  const harness = makeHarness({ nativeAndroid: true, fetchImpl: async () => { throw new Error("CORS blocked"); } });
  const url = "https://images.example/native.jpg";
  await harness.discoverShelfArt([{ items: [{ image: url }] }], true);
  for (let attempt = 0; attempt < 30 && harness.rows.size === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(harness.rows.size, 1);
  assert.equal(harness.rows.values().next().value.blob.type, "image/jpeg");
});

test("Discover artwork ignores failed and oversized responses without breaking shelf rows", async () => {
  const harness = makeHarness({ fetchImpl: async () => new Response(new Blob(["not-image"]), { status: 200, headers: { "content-type": "text/html" } }) });
  const url = "https://images.example/bad.jpg";
  const result = await harness.discoverShelfArt([{ items: [{ title: "Still visible", image: url }] }], true);
  assert.equal(result[0].items[0].image, url);
  for (let attempt = 0; attempt < 30; attempt++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(harness.rows.size, 0);
});
