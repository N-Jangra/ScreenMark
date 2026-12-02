"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { IDBFactory, IDBKeyRange, IDBObjectStore } = require("fake-indexeddb");

const idbSource = fs.readFileSync(path.join(__dirname, "../frontend/backend/idb-store.js"), "utf8");
const workerSource = fs.readFileSync(path.join(__dirname, "../frontend/backend/data-worker.js"), "utf8");

test("relaxed durability is used only for rebuildable artwork cache transactions", () => {
  assert.match(idbSource, /const writeCacheTransaction[\s\S]*?durability: "relaxed"/);
  assert.match(idbSource, /const writeLibraryTransaction = db => db\.transaction\(\["items", "meta", "images", "details", "detail-art"\], "readwrite"\)/);
  assert.doesNotMatch(idbSource, /writeLibraryTransaction[\s\S]{0,80}durability: "relaxed"/);
});

const plain = value => JSON.parse(JSON.stringify(value));

function makeCore() {
  const indexedDB = new IDBFactory();
  const self = { indexedDB };
  const context = vm.createContext({ self, indexedDB, IDBKeyRange, Blob, TextEncoder, TextDecoder, Promise, Map, Set, Object, Array, String, Math, JSON, Error, setTimeout, clearTimeout });
  vm.runInContext(idbSource, context, { filename: "idb-store.js" });
  return { core: self.SplitAppIDBCore, indexedDB, context, self };
}

function makeBrowserCore() {
  const indexedDB = new IDBFactory();
  let workerCreated = 0;
  const root = { indexedDB, location: { protocol: "https:" } };
  class TestWorker { constructor() { workerCreated++; } postMessage() { throw new Error("batch detail reads should bypass the worker clone"); } terminate() {} }
  const context = vm.createContext({ self: root, window: root, indexedDB, IDBKeyRange, Blob, TextEncoder, TextDecoder, Promise, Map, Set, Object, Array, String, Math, JSON, Error, Worker: TestWorker, setTimeout, clearTimeout });
  vm.runInContext(idbSource, context, { filename: "idb-store-browser.js" });
  return { core: root.SplitAppIDBCore, api: root.SplitAppIDB, workerCount: () => workerCreated };
}

function openRaw(indexedDB, name, version, upgrade) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => upgrade(request.result, request.transaction);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function workerCall(context, self, message, includeTransfer = false) {
  return new Promise(resolve => {
    self.postMessage = (value, transfer) => resolve(includeTransfer ? { value, transfer } : value);
    vm.runInContext("self.onmessage", context)( { data: message } );
  });
}

test("creates current stores, migrates old indexes and removes the retired share cache", async () => {
  const { core, indexedDB } = makeCore();
  const old = await openRaw(indexedDB, "screenmark_library", 4, db => {
    const items = db.createObjectStore("items", { keyPath: "id" });
    for (const index of ["status", "category", "updatedAt", "createdAt"]) items.createIndex(index, index);
    db.createObjectStore("meta", { keyPath: "key" });
    db.createObjectStore("thumbs", { keyPath: "key" });
    db.createObjectStore("share-cache", { keyPath: "key" });
  });
  old.close();
  await core.open();
  const db = await core.open();
  assert.equal(db.version, 11);
  assert.deepEqual(Array.from(db.objectStoreNames).sort(), ["detail-art", "details", "discover-art", "images", "items", "meta", "thumbs"]);
  const items = db.transaction("items").objectStore("items");
  assert.deepEqual(Array.from(items.indexNames), ["sourceCategoryProvider"]);
  assert.deepEqual(Array.from(db.transaction("thumbs").objectStore("thumbs").indexNames), ["at", "sig"]);
  assert.deepEqual(Array.from(db.transaction("discover-art").objectStore("discover-art").indexNames), ["at"]);
  db.close();
});

test("Discover artwork uses an isolated byte-bounded pool and validates URL signatures", async () => {
  const { core } = makeCore();
  await core.putDiscoverArt([["discover:a", "https://img/a.jpg", new Blob(["first"], { type: "image/jpeg" })], ["discover:b", "https://img/b.jpg", new Blob(["second"], { type: "image/jpeg" })]]);
  const rows = await core.getDiscoverArt([["discover:a", "https://img/a.jpg"], ["discover:b", "wrong signature"]]);
  assert.deepEqual(rows.map(row => row[0]), ["discover:a"]);
  await core.trimDiscoverArt(1, 1024);
  const remaining = await core.getDiscoverArt([["discover:a", "https://img/a.jpg"], ["discover:b", "https://img/b.jpg"]]);
  assert.equal(remaining.length, 1);
});

test("page batch detail reads use asynchronous IndexedDB directly without cloning a full batch from the worker", async () => {
  const { core, api, workerCount } = makeBrowserCore();
  const saved = [{ id: "batch-a", title: "A", cachedDetails: { sections: [{ id: 1 }] } }, { id: "batch-b", title: "B", cachedDetails: { sections: [{ id: 2 }] } }];
  await core.save({ items: saved, history: [], preferences: {} });
  const values = await api.getDetailsBatch(["batch-a", "missing", "batch-b"]);
  assert.deepEqual(plain(values), [saved[0].cachedDetails, null, saved[1].cachedDetails]);
  assert.equal(workerCount(), 0, "batch values should not be cloned back from the data worker");
});

test("detail artwork is linked by source signature and remains outside the bounded thumbnail cache", async () => {
  const { core } = makeCore();
  const url = "https://images.example/poster.webp", blob = new Blob(["poster-bytes"], { type: "image/webp" });
  await core.putThumbs([["old-positional-key", url, blob]]);
  const indexed = await core.getThumbsBySignature([url]);
  assert.equal(indexed[0][0], url);
  assert.equal(indexed[0][1].size, blob.size);
  await core.putDetailArtwork([["stable-item-url-key", url, blob, "item-1"]]);
  const saved = await core.getDetailArtwork([["stable-item-url-key", url]]);
  assert.equal(saved[0][0], "stable-item-url-key");
  assert.equal(saved[0][1].size, blob.size);
  await core.deleteThumbs(["old-positional-key"]);
  assert.equal((await core.getDetailArtwork([["stable-item-url-key", url]]))[0][1].size, blob.size);
  await core.putDetailArtwork([["stable-item-url-key", url, new Blob(["updated-bytes"], { type: "image/webp" }), "item-1", { persisted: true }]]);
  await core.putDetailArtwork([["stable-item-url-key", url, blob, "item-1"]]);
  assert.equal(await core.trimDetailArtwork(0, 0), 0, "replacement bytes are non-persisted until the pack is updated");
  await core.putDetailArtwork([["stable-item-url-key", url, blob, "item-1", { persisted: true, folderId: "folder-a" }]]);
  assert.equal(await core.trimDetailArtwork(0, 0), 0, "without an active folder artwork remains non-evictable");
  assert.equal(await core.trimDetailArtwork(0, 0, "folder-b"), 0, "a different selected folder cannot authorize eviction");
  assert.equal(await core.trimDetailArtwork(0, 0, "folder-a"), 1, "only artwork present in the active folder pack can be evicted");
  assert.deepEqual(plain(await core.getDetailArtwork([["stable-item-url-key", url]])), []);
});

test("detail-art eviction is scoped to the folder whose pack was verified", () => {
  const backend = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");
  assert.match(backend, /const artworkFolderId = uri => uri \? String\(uri\) : ""/);
  assert.match(backend, /persisted: true, folderId: artworkFolderId\(uri\)/);
  assert.match(backend, /if \(!uri \|\| uri !== activeFolderUri\) return 0/);
  assert.match(backend, /hasPersistedFolder\?\.\(\{ uri \}\)[\s\S]*if \(!grant\?\.valid\)/);
  assert.match(backend, /trimPersistedArtworkForFolder\(uri\)/);
  assert.match(backend, /activeFolderUri = "";\s*if \(!prompt\) throw new Error\("The previously selected storage folder is unavailable/);
  assert.match(idbSource, /row\.persisted && row\.folderId === String\(folderId\)/);
  assert.match(idbSource, /trimDetailArtwork: \(maxEntries, maxBytes, folderId\) => call\("trimDetailArtwork", maxEntries, maxBytes, folderId\)/);
});

test("deleting a library item also deletes its separately cached detail artwork", async () => {
  const { core } = makeCore(), blob = new Blob(["x"], { type: "image/webp" }), url = "https://images.example/x.webp";
  await core.save({ items: [{ id: "remove-me", title: "Temp" }], history: [], preferences: {} });
  await core.putDetailArtwork([["remove-me:stable-art", url, blob, "remove-me"]]);
  await core.save({ items: [], history: [], preferences: {} });
  assert.deepEqual(plain(await core.getDetailArtwork([["remove-me:stable-art", url]])), []);
});

test("loads empty state, saves changed rows, skips no-op writes and returns persisted metadata", async () => {
  const { core } = makeCore();
  assert.deepEqual(plain(await core.loadAll()), { items: [], history: [], preferences: {}, empty: true });
  const history = [{ id: "h1", kind: "added" }], preferences = { theme: "dark" };
  const first = { id: "a", title: "Alpha", category: "series", progress: 1 };
  await core.save({ items: [first], history, preferences });
  let loaded = await core.loadAll();
  assert.deepEqual(plain(loaded.items), [first]);
  assert.deepEqual(plain(loaded.history), history);
  assert.deepEqual(plain(loaded.preferences), preferences);
  assert.equal(loaded.empty, false);

  await core.save({ items: [{ ...first }], history, preferences });
  await core.save({ items: [{ ...first, title: "Alpha Updated" }], history, preferences });
  loaded = await core.loadAll();
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].title, "Alpha Updated");

  await core.save({ items: [], history: null, preferences: null });
  loaded = await core.loadAll();
  assert.deepEqual(plain(loaded.items), []);
  assert.deepEqual(plain(loaded.history), []);
  assert.deepEqual(plain(loaded.preferences), {});
});

test("full details live separately while list rows stay compact and hydrate on demand", async () => {
  const { core } = makeCore();
  const details = { description: "long description", raw: { data: "large" }, sections: [
    { kind: "episodes", items: [{ id: "e1", title: "Pilot", summary: "long episode text" }] },
    { kind: "people", items: [{ name: "Actor" }] }
  ] };
  await core.save({ items: [{ id: "split", title: "Split", cachedDetails: details }], history: [], preferences: {} });
  const db = await core.open();
  const tx = db.transaction(["items", "details"], "readonly");
  const [row, storedDetails] = await Promise.all([
    new Promise(resolve => { const r = tx.objectStore("items").get("split"); r.onsuccess = () => resolve(r.result); }),
    new Promise(resolve => { const r = tx.objectStore("details").get("split"); r.onsuccess = () => resolve(r.result); })
  ]);
  assert.equal(row.cachedDetails, undefined);
  assert.equal(row.detailsStore, true);
  assert.equal(storedDetails.cachedDetails.sections[1].kind, "people");
  assert.equal((await core.getDetails("split")).description, "long description");
  const loaded = await core.loadAll({ slim: true, slimMin: 1 });
  assert.equal(loaded.items[0].cachedDetails.compact, true);
  assert.equal(loaded.items[0].cachedDetails.sections[0].items[0].summary, undefined);
  const batch = await core.readBatch(null, 10);
  assert.equal(batch[0].cachedDetails.sections[1].kind, "people", "exports hydrate complete details");
  assert.equal((await core.getDetailsBatch(["split", "missing"]))[0].sections[1].kind, "people");
  assert.equal((await core.getDetailsBatch(["split", "missing"]))[1], null);
});

test("progress saves keep the durable full details row without rewriting it from a compact library copy", async () => {
  const originalPut = IDBObjectStore.prototype.put;
  let detailPuts = 0;
  IDBObjectStore.prototype.put = function(value, ...args) {
    if (this.name === "details") detailPuts++;
    return originalPut.call(this, value, ...args);
  };
  try {
    const { core } = makeCore();
    const details = { fetchedAt: 10, sections: [{ kind: "episodes", items: [{ id: "e1", title: "Pilot", summary: "large" }] }] };
    await core.save({ items: [{ id: "compact-write", title: "Show", progress: 0, cachedDetails: details }], history: [], preferences: {} });
    const initialWrites = detailPuts;
    const compact = await core.loadAll({ slim: true, slimMin: 0 });
    assert.equal(compact.items[0].cachedDetails.compact, true);
    await core.saveSome({ changed: [{ ...compact.items[0], progress: 1 }], detailsChangedIds: [], history: [], preferences: {} });
    assert.equal(detailPuts, initialWrites, "a progress-only save must not rewrite the full provider detail payload");
    assert.equal((await core.getDetails("compact-write")).sections[0].items[0].summary, "large");

    const replacement = { fetchedAt: 11, sections: [{ kind: "episodes", items: [{ id: "e2", title: "Second" }] }] };
    await core.saveSome({ changed: [{ ...compact.items[0], cachedDetails: replacement }], detailsChangedIds: ["compact-write"], history: [], preferences: {} });
    assert.equal(detailPuts, initialWrites + 1);
    assert.equal((await core.getDetails("compact-write")).sections[0].items[0].id, "e2");
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test("single-title detail hits skip the unrelated library-row read", async () => {
  const { core } = makeCore();
  await core.save({ items: [{ id: "fast-hit", title: "Fast", cachedDetails: { description: "saved", sections: [] } }], history: [], preferences: {} });
  const db = await core.open(), reads = [], rawTransaction = db.transaction.bind(db);
  db.transaction = (...args) => {
    const tx = rawTransaction(...args), rawObjectStore = tx.objectStore.bind(tx);
    tx.objectStore = name => {
      const store = rawObjectStore(name), rawGet = store.get.bind(store);
      store.get = (...getArgs) => { reads.push(String(name)); return rawGet(...getArgs); };
      return store;
    };
    return tx;
  };
  assert.equal((await core.getDetails("fast-hit")).description, "saved");
  assert.deepEqual(reads, ["details"]);
});

test("batched detail reads fall back to legacy inline item details when the detail store misses", async () => {
  const { core } = makeCore();
  await core.save({ items: [{ id: "legacy-detail", title: "Legacy", cachedDetails: { compact: true, sections: [{ kind: "episodes", items: [] }] } }], history: [], preferences: {} });
  const db = await core.open(), tx = db.transaction(["items", "details"], "readwrite");
  const itemStore = tx.objectStore("items"), row = await new Promise(resolve => { const request = itemStore.get("legacy-detail"); request.onsuccess = () => resolve(request.result); });
  row.detailsStore = false;
  row.listDetails = { compact: true, sections: [{ kind: "episodes", title: "Legacy inline" }] };
  itemStore.put(row);
  tx.objectStore("details").delete("legacy-detail");
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
  const [details] = await core.getDetailsBatch(["legacy-detail"]);
  assert.equal(details.sections[0].title, "Legacy inline");
});

test("compact episode indexes keep next and upcoming rows without loading full guides", async () => {
  const { core } = makeCore();
  const episodes = Array.from({ length: 60 }, (_, index) => ({ id: `e${index}`, title: `Episode ${index}`, season: 1, number: index + 1, airdate: "2020-01-01", summary: "long episode synopsis" }));
  episodes[40].airdate = "2099-01-01";
  episodes.slice(41).forEach(row => { delete row.airdate; });
  const details = { sections: [{ kind: "episodes", title: "Episode guide", items: episodes }] };
  await core.save({ items: [{ id: "indexed", title: "Indexed", category: "series", goal: 60, watchedEpisodeIds: episodes.slice(0, 10).map(row => row.id), cachedDetails: details }], history: [], preferences: {} });
  // Emulate rows persisted by the prior compact projection, which marked the
  // details compact but retained every compact episode row.
  const db = await core.open(), legacyTx = db.transaction("items", "readwrite"), store = legacyTx.objectStore("items");
  const legacyRow = await new Promise(resolve => { const request = store.get("indexed"); request.onsuccess = () => resolve(request.result); });
  legacyRow.listDetails = { compact: true, sections: [{ kind: "episodes", title: "Episode guide", episodeCount: 2, items: episodes.map(({ summary, ...row }) => row) }] };
  store.put(legacyRow);
  await new Promise((resolve, reject) => { legacyTx.oncomplete = resolve; legacyTx.onerror = () => reject(legacyTx.error); });
  const loaded = await core.loadAll({ slim: true, slimMin: 1 });
  const section = loaded.items[0].cachedDetails.sections[0];
  assert.equal(section.episodeCount, 60);
  assert.deepEqual(plain(section.seasons), [{ season: 1, total: 60, ids: episodes.map(row => row.id) }]);
  assert.ok(section.items.length <= 4, "the list projection retains only progress and schedule candidates");
  assert.ok(section.items.some(row => row.id === "e10"), "the next unwatched episode remains available");
  assert.ok(section.items.some(row => row.id === "e40" && row.compactUpcoming), "the nearest future episode remains available");
  assert.ok(section.items.some(row => row.id === "e41" && row.compactUpcoming), "an unannounced episode after the schedule remains available");
  assert.equal((await core.loadAll({ slim: true, slimMin: 1 })).items[0].cachedDetails.sections[0].episodeCount, 60, "repeat loads preserve the full count");
  const full = await core.getDetails("indexed");
  assert.equal(full.sections[0].items.length, 60);
  assert.equal(full.sections[0].items[0].summary, "long episode synopsis");
});

test("compact season summaries match full achievement grouping and survive repeated compaction", () => {
  const { core } = makeCore();
  const item = { category: "series", watchedEpisodeIds: ["a", "b", "null"], goal: 3 };
  const details = { sections: [{ kind: "episodes", items: [
    { id: "a", season: 1, number: 1 },
    { id: "b", season: "1", number: 2 },
    { id: "ignored", season: 2, number: 0 },
    { id: null, season: 3, number: 1 }
  ] }] };
  const compact = plain(core.compactDetails(details, item));
  const firstSummary = compact.sections[0].seasons;
  assert.deepEqual(firstSummary, [
    { season: 1, total: 1, ids: ["a"] },
    { season: "1", total: 1, ids: ["b"] },
    { season: 3, total: 1, ids: ["null"] }
  ]);
  const compactAgain = plain(core.compactDetails(compact, item));
  assert.deepEqual(compactAgain.sections[0].seasons, firstSummary, "recompacting selected episode rows retains the full saved season summary");
});

test("single-pass compact episode projection preserves legacy selections for long guides", () => {
  const { core } = makeCore();
  const episodes = Array.from({ length: 1200 }, (_, index) => ({
    id: `e${index}`, title: `Episode ${index}`, season: 1, number: index + 1,
    airdate: index >= 1150 ? "" : index % 113 === 0 ? `${2099 + (index % 2)}-01-01` : "2020-01-01",
    summary: "remove from compact projection"
  }));
  const item = { category: "series", goal: 1200, watchedEpisodeIds: episodes.filter((_, index) => index % 5 === 0).map(row => row.id) };
  const details = { sections: [{ kind: "episodes", title: "Episode guide", items: episodes }] };
  const watched = new Set(item.watchedEpisodeIds.map(String));
  const airTime = episode => {
    const raw = String(episode?.airdate || "").trim(), dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (dateOnly) { const [, y, m, d] = dateOnly.map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); }
    const time = Date.parse(raw); return Number.isFinite(time) ? time : 0;
  };
  const lastDated = episodes.reduce((last, episode, index) => airTime(episode) > 0 ? index : last, -1);
  const next = episodes.find(episode => !watched.has(String(episode?.id)));
  const lastWatched = [...episodes].reverse().find(episode => watched.has(String(episode?.id)));
  const upcoming = episodes.filter(episode => airTime(episode) > Date.now()).sort((a, b) => airTime(a) - airTime(b))[0];
  const unannounced = lastDated >= 0 ? episodes.find((episode, index) => index > lastDated && !airTime(episode)) : null;
  const expected = new Map();
  for (const [episode, marker] of [[next, ""], [lastWatched, ""], [upcoming, "upcoming"], [unannounced, "upcoming"]]) {
    if (!episode) continue;
    expected.set(String(episode.id), { ...(expected.get(String(episode.id)) || {}), id: episode.id, title: episode.title, name: episode.name, season: episode.season, number: episode.number, airdate: episode.airdate, airstamp: episode.airstamp, runtime: episode.runtime, type: episode.type, kind: episode.kind, image: episode.image, url: episode.url, ...(marker ? { compactUpcoming: true } : {}) });
  }
  const compact = plain(core.compactDetails(details, item).sections[0].items);
  assert.deepEqual(compact, plain([...expected.values()]));
});

test("legacy inline details migrate in resumable batches and remain readable", async () => {
  const { core, indexedDB } = makeCore();
  const db = await openRaw(indexedDB, "screenmark_library", 7, database => {
    const items = database.createObjectStore("items", { keyPath: "id" });
    items.createIndex("sourceCategoryProvider", ["metadataSource", "category", "providerId"]);
    database.createObjectStore("meta", { keyPath: "key" });
    database.createObjectStore("images", { keyPath: "key" });
    database.createObjectStore("thumbs", { keyPath: "key" });
  });
  const tx = db.transaction(["items", "meta", "images", "thumbs"], "readwrite");
  for (let i = 0; i < 5; i++) tx.objectStore("items").put({ id: String(i), title: "Legacy " + i, cachedDetails: { description: "detail " + i, sections: [{ kind: "people", items: [{ name: "Actor" }] }] } });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  db.close();
  await core.open();
  const first = await core.migrateDetailsBatch(2);
  assert.deepEqual(plain(first), { migrated: 2, done: false, lastId: "1", completed: 2, total: 5 });
  const second = await core.migrateDetailsBatch(2);
  assert.deepEqual(plain(second), { migrated: 2, done: false, lastId: "3", completed: 4, total: 5 });
  const third = await core.migrateDetailsBatch(2);
  assert.deepEqual(plain(third), { migrated: 1, done: true, lastId: "4", completed: 5, total: 5 });
  assert.equal((await core.getDetails("4")).description, "detail 4");
  assert.equal((await core.getRecord("4")).cachedDetails.sections[0].kind, "people");
  assert.equal((await core.loadAll()).items.length, 5);
});

test("saveSome inserts, updates and deletes only requested records", async () => {
  const { core } = makeCore();
  await core.save({ items: [{ id: "a", title: "A" }, { id: "b", title: "B" }], history: [], preferences: {} });
  await core.saveSome({ changed: [{ id: "b", title: "B2" }, { id: "c", title: "C" }], removedIds: ["a"], history: [{ id: "x" }], preferences: { compact: true } });
  const loaded = await core.loadAll();
  assert.deepEqual(plain(loaded.items), [{ id: "b", title: "B2" }, { id: "c", title: "C" }]);
  assert.deepEqual(plain(loaded.history), [{ id: "x" }]);
  assert.deepEqual(plain(loaded.preferences), { compact: true });

  await core.saveSome({ changed: [{ id: "ignored", title: "Ignored" }, { title: "Missing ID" }], removedIds: ["ignored"] });
  assert.deepEqual(plain((await core.loadAll()).items), plain(loaded.items));
});

test("repairs malformed metadata shapes when read and re-saved", async () => {
  const { core } = makeCore();
  const db = await core.open();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({ key: "state", history: { wrong: true }, preferences: [] });
    tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error);
  });
  const loaded = await core.loadAll();
  assert.deepEqual(plain(loaded.history), []);
  assert.deepEqual(plain(loaded.preferences), {});
  await core.save({ items: [], history: [], preferences: {} });
  const repaired = await core.loadAll();
  assert.deepEqual(plain(repaired.history), []);
  assert.deepEqual(plain(repaired.preferences), {});
  db.close();
});

test("thumbnail queries validate signatures, ignore invalid blobs and support delete/clear", async () => {
  const { core } = makeCore();
  const cover = new Blob(["cover"], { type: "image/webp" });
  const portrait = new Blob(["portrait"], { type: "image/jpeg" });
  await core.putThumbs([["movie:1", "v1", cover], ["series:2", "v2", portrait], ["bad", "v", "not a blob"], null]);
  assert.equal((await core.getThumbs([["movie:1", "v1"], ["movie:1", "old"], ["series:2", "v2"], ["missing", "v"]])).length, 2);
  const keys = (await core.listThumbKeys()).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  assert.deepEqual(plain(keys), [["movie:1", "v1"], ["series:2", "v2"]]);
  await core.deleteThumbs(["movie:1"]);
  assert.deepEqual(plain(await core.listThumbKeys()), [["series:2", "v2"]]);
  await core.deleteThumbs([]);
  await core.clearThumbs();
  assert.deepEqual(plain(await core.listThumbKeys()), []);
});

test("progressive thumbnail reads deliver each hit before the batch completes", async () => {
  const { core } = makeCore(), cover = new Blob(["cover"], { type: "image/webp" }), portrait = new Blob(["portrait"], { type: "image/jpeg" });
  await core.putThumbs([["movie:1", "v1", cover], ["series:2", "v2", portrait]]);
  let completed = false;
  const hits = [];
  const result = await core.getThumbsProgressive([["movie:1", "v1"], ["series:2", "v2"], ["stale", "v0"]], (key, blob) => {
    assert.equal(completed, false, "cache hits are reported before the read promise resolves");
    hits.push([key, blob.size]);
  });
  completed = true;
  assert.equal(result, 2);
  assert.deepEqual(hits.map(([key]) => key).sort(), ["movie:1", "series:2"]);
  assert.deepEqual(hits.map(([, size]) => size).sort((a, b) => a - b), [5, 8]);
});

test("progressive URL thumbnail reads create URLs in the storage context and report blob sizes", async () => {
  const { core, self } = makeCore(), cover = new Blob(["cover"], { type: "image/webp" });
  const revoked = [], created = [];
  self.URL = { createObjectURL(blob) { const url = `blob:worker-test/${created.length + 1}`; created.push([url, blob.size]); return url; }, revokeObjectURL(url) { revoked.push(url); } };
  await core.putThumbs([["movie:1", "v1", cover]]);
  const hits = [];
  assert.equal(await core.getThumbsProgressiveUrls([["movie:1", "v1"], ["missing", "v0"]], (key, url, size) => hits.push([key, url, size])), 1);
  assert.deepEqual(hits, [["movie:1", "blob:worker-test/1", 5]]);
  assert.deepEqual(created, [["blob:worker-test/1", 5]]);
  assert.deepEqual(revoked, []);
  self.URL.createObjectURL = () => { throw new Error("URL creation unavailable in this worker"); };
  const fallback = [];
  assert.equal(await core.getThumbsProgressiveUrls([["movie:1", "v1"]], (key, value, size) => fallback.push([key, value instanceof Blob, size])), 1);
  assert.deepEqual(fallback, [["movie:1", true, 5]]);
});

test("data worker sends progressive thumbnail object URLs and byte sizes without Blob payloads", async () => {
  const { core, context, self } = makeCore(), thumb = new Blob(["still"]);
  self.URL = { createObjectURL: () => "blob:worker-still", revokeObjectURL() {} };
  self.SplitAppIDBCore = core;
  await core.putThumbs([["episode:1", "sig", thumb]]);
  context.importScripts = () => {};
  vm.runInContext(workerSource, context, { filename: "data-worker-progressive-urls.js" });
  const messages = [];
  self.postMessage = message => messages.push(message);
  await self.onmessage({ data: { id: 91, op: "getThumbsProgressiveUrls", args: [[ ["episode:1", "sig"] ]] } });
  assert.deepEqual(plain(messages.map(message => message.progress ? { id: message.id, progress: { key: message.progress.key, url: message.progress.url, size: message.progress.size, hasBlob: Object.hasOwn(message.progress, "blob") } } : message)), [
    { id: 91, progress: { key: "episode:1", url: "blob:worker-still", size: 5, hasBlob: false } },
    { id: 91, ok: true, result: 1 }
  ]);
});

test("thumbnail count caps are ignored so browser artwork remains available offline", async () => {
  const { core } = makeCore();
  const blob = new Blob(["thumb"]);
  await core.putThumbs([["old", "1", blob, { persisted: true }], ["middle", "1", blob, { persisted: true }], ["new", "1", blob, { persisted: true }]]);
  const db = await core.open();
  const tx = db.transaction("thumbs", "readwrite"), store = tx.objectStore("thumbs");
  for (const [key, at] of [["old", 1], ["middle", 2], ["new", 3]]) {
    const row = await new Promise(resolve => { const request = store.get(key); request.onsuccess = () => resolve(request.result); });
    row.at = at;
    store.put(row);
  }
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });

  await core.putThumbs([["only-copy", "1", blob]]);
  const copyTx = db.transaction("thumbs", "readwrite"), copyStore = copyTx.objectStore("thumbs");
  for (const [key, at] of [["only-copy", 0]]) {
    const row = await new Promise(resolve => { const request = copyStore.get(key); request.onsuccess = () => resolve(request.result); });
    row.at = at;
    copyStore.put(row);
  }
  await new Promise((resolve, reject) => { copyTx.oncomplete = resolve; copyTx.onerror = () => reject(copyTx.error); });

  assert.deepEqual(plain((await core.listThumbKeys()).map(([key]) => key).sort()), ["middle", "new", "old", "only-copy"]);

  assert.equal((await core.listThumbKeys()).length, 4);
  await core.putThumbs([["extra", "1", blob]]);
  assert.equal((await core.listThumbKeys()).length, 5, "new thumbnails remain cached without trimming");
  assert.equal(typeof core.trimThumbs, "undefined", "there is no thumbnail trimming");
  assert.equal(typeof core.setThumbLimit, "undefined", "there is no thumbnail limit");
  assert.equal((await core.listThumbKeys()).length, 5);
});

test("data worker dispatches every database operation and rejects unknown operations", async () => {
  const { core, context, self } = makeCore();
  self.SplitAppIDBCore = core;
  self.postMessage = () => {};
  context.importScripts = () => {};
  vm.runInContext(workerSource, context, { filename: "data-worker.js" });

  const call = async (id, op, args = []) => workerCall(context, self, { id, op, args });
  assert.deepEqual(plain(await call(1, "open")), { id: 1, ok: true, result: null });
  assert.equal((await call(2, "loadAll")).result.empty, true);
  assert.equal((await call(3, "save", [{ items: [{ id: "w", title: "Worker" }], history: [], preferences: {} }])).ok, true);
  assert.equal((await call(4, "saveSome", [{ changed: [{ id: "w", title: "Worker 2" }] }])).ok, true);
  const blob = new Blob(["thumb"]);
  assert.equal((await call(5, "putThumbs", [[["w", "sig", blob]]])).ok, true);
  assert.equal((await call(6, "getThumbs", [[["w", "sig"]]])).result.length, 1);
  assert.equal((await call(7, "listThumbKeys")).result.length, 1);
  assert.equal((await call(10, "deleteThumbs", [["w"]])).ok, true);
  assert.deepEqual(plain((await call(11, "listThumbKeys")).result), []);
  assert.equal((await call(12, "clearThumbs")).ok, true);
  assert.equal((await call(13, "removeEverything")).ok, false);
  assert.match((await call(13, "removeEverything")).error, /Unknown data worker op/);
});

test("visible worker facade paces progressive thumbnail hits across paint frames", async () => {
  const raf = [];
  let activeWorker;
  class FakeWorker {
    constructor() { activeWorker = this; }
    postMessage(message) { this.request = message; }
    terminate() {}
  }
  const window = {
    indexedDB: new IDBFactory(),
    location: { protocol: "https:" },
    document: { visibilityState: "visible" },
    requestAnimationFrame: callback => raf.push(callback)
  };
  const context = vm.createContext({ window, self: window, indexedDB: window.indexedDB, Worker: FakeWorker, Promise, Map, Set, Object, Array, String, Math, JSON, Error, setTimeout, clearTimeout });
  vm.runInContext(idbSource, context, { filename: "idb-store-progressive-worker.js" });

  const hits = [];
  let settled = false;
  const request = window.SplitAppIDB.getThumbsProgressive([], key => hits.push(key)).then(value => { settled = true; return value; });
  for (let index = 0; index < 20; index++) activeWorker.onmessage({ data: { id: 1, progress: { key: String(index), blob: {} } } });
  activeWorker.onmessage({ data: { id: 1, ok: true, result: 20 } });

  assert.equal(hits.length, 0, "a visible page waits for its first paint frame");
  assert.equal(settled, false, "the operation does not resolve before queued hits are delivered");
  raf.shift()();
  await Promise.resolve();
  assert.equal(hits.length, 16, "one frame receives a bounded group of up to sixteen image sources");
  assert.equal(settled, false);
  raf.shift()();
  assert.equal(await request, 20);
  assert.equal(hits.length, 20);
  assert.equal(settled, true);
});

test("visible worker facade forwards progressive URL values and byte sizes", async () => {
  const raf = [];
  let activeWorker;
  class FakeWorker {
    constructor() { activeWorker = this; }
    postMessage(message) { this.request = message; }
    terminate() {}
  }
  const window = {
    indexedDB: new IDBFactory(), location: { protocol: "https:" }, document: { visibilityState: "visible" },
    requestAnimationFrame: callback => raf.push(callback)
  };
  const context = vm.createContext({ window, self: window, indexedDB: window.indexedDB, Worker: FakeWorker, Promise, Map, Set, Object, Array, String, Math, JSON, Error, setTimeout, clearTimeout });
  vm.runInContext(idbSource, context, { filename: "idb-store-progressive-url-worker.js" });
  const hits = [];
  let settled = false;
  const request = window.SplitAppIDB.getThumbsProgressiveUrls([], (key, url, size) => hits.push([key, url, size])).then(value => { settled = true; return value; });
  activeWorker.onmessage({ data: { id: 1, progress: { key: "episode:1", url: "blob:worker-created", size: 17 } } });
  activeWorker.onmessage({ data: { id: 1, ok: true, result: 1 } });
  assert.equal(hits.length, 0);
  raf.shift()();
  assert.deepEqual(hits, [["episode:1", "blob:worker-created", 17]]);
  assert.equal(await request, 1);
  assert.equal(settled, true);
});

test("visible main-thread fallback paces progressive thumbnail hits and skips library priming", async () => {
  const raf = [], timers = new Map(); let nextTimer = 1;
  const indexedDB = new IDBFactory();
  const window = {
    indexedDB,
    location: { protocol: "file:" },
    document: { visibilityState: "visible" },
    requestAnimationFrame: callback => raf.push(callback)
  };
  const context = vm.createContext({ window, self: window, indexedDB, IDBKeyRange, Blob, Promise, Map, Set, Object, Array, String, Math, JSON, Error,
    setTimeout(callback) { const id = nextTimer++; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(idbSource, context, { filename: "idb-store-progressive-fallback.js" });
  const rows = Array.from({ length: 20 }, (_, index) => [`episode-${index}`, "sig", new Blob([String(index)])]);
  await window.SplitAppIDB.putThumbs(rows);

  const hits = [];
  let settled = false, firstFrameHits = null;
  const request = window.SplitAppIDB.getThumbsProgressive(rows.map(([key]) => [key, "sig"]), key => hits.push(key)).then(value => { settled = true; return value; });
  for (let attempt = 0; attempt < 30 && !settled; attempt++) {
    await new Promise(resolve => global.setTimeout(resolve, 0));
    if (raf.length) { raf.shift()(); if (firstFrameHits === null && hits.length) firstFrameHits = hits.length; }
  }
  assert.equal(await request, 20);
  assert.ok(firstFrameHits > 0 && firstFrameHits <= 16, "the first visible frame respects the per-frame cap");
  assert.equal(hits.length, 20);
  assert.equal(settled, true);
});

test("main-thread fallback creates progressive thumbnail URLs and retains size metadata", async () => {
  const raf = [], timers = new Map(); let nextTimer = 1, nextUrl = 1;
  const indexedDB = new IDBFactory(), window = {
    indexedDB, location: { protocol: "file:" }, document: { visibilityState: "visible" },
    requestAnimationFrame: callback => raf.push(callback),
    URL: { createObjectURL: blob => `blob:fallback/${nextUrl++}/${blob.size}`, revokeObjectURL() {} }
  };
  const context = vm.createContext({ window, self: window, indexedDB, IDBKeyRange, Blob, Promise, Map, Set, Object, Array, String, Math, JSON, Error,
    setTimeout(callback) { const id = nextTimer++; timers.set(id, callback); return id; }, clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(idbSource, context, { filename: "idb-store-progressive-url-fallback.js" });
  const rows = Array.from({ length: 20 }, (_, index) => [`episode-${index}`, "sig", new Blob([String(index)])]);
  await window.SplitAppIDB.putThumbs(rows);
  const hits = []; let settled = false;
  const request = window.SplitAppIDB.getThumbsProgressiveUrls(rows.map(([key]) => [key, "sig"]), (key, url, size) => hits.push([key, url, size])).then(value => { settled = true; return value; });
  for (let attempt = 0; attempt < 30 && !settled; attempt++) {
    await new Promise(resolve => global.setTimeout(resolve, 0));
    if (raf.length) raf.shift()();
  }
  assert.equal(await request, 20);
  assert.equal(hits.length, 20);
  assert.match(hits[0][1], /^blob:fallback\//);
  assert.equal(hits[0][2], 1);
  assert.equal(settled, true);
});

test("reports a blocked schema upgrade promptly instead of hanging", async () => {
  const { core, indexedDB } = makeCore();
  const held = await openRaw(indexedDB, "screenmark_library", 4, db => {
    db.createObjectStore("items", { keyPath: "id" });
    db.createObjectStore("meta", { keyPath: "key" });
    db.createObjectStore("thumbs", { keyPath: "key" });
  });
  try {
    await assert.rejects(core.open(), /upgrade is blocked/);
  } finally { held.close(); }
});

test("public IndexedDB facade supports all operations when workers are unavailable", async () => {
  const indexedDB = new IDBFactory();
  const window = { indexedDB, location: { protocol: "file:" } };
  const context = vm.createContext({ window, self: window, indexedDB, Blob, TextEncoder, TextDecoder, Promise, Map, Set, Object, Array, String, Math, JSON, Error, setTimeout, clearTimeout });
  vm.runInContext(idbSource, context, { filename: "idb-store-fallback.js" });
  const db = window.SplitAppIDB;
  assert.equal(typeof db, "object");
  await db.open();
  assert.equal((await db.loadAll()).empty, true);
  await db.save({ items: [{ id: "fallback", title: "Fallback" }], history: [], preferences: {} });
  await db.saveSome({ changed: [{ id: "fallback", title: "Fallback updated" }] });
  assert.equal((await db.loadAll()).items[0].title, "Fallback updated");
  const details = [{ id: "fallback-detail", value: { title: "Fallback detail", sections: [{ kind: "episodes", items: [] }] } }];
  await db.putDetailsBatch(details);
  assert.deepEqual(plain(await db.getDetailsBatch([details[0].id])), [details[0].value]);
  assert.equal(await db.removeDetailsBatch([details[0].id]), 1);
  assert.deepEqual(plain(await db.getDetailsBatch([details[0].id])), [null]);
  await db.putThumbs([["fallback", "sig", new Blob(["art"])] ]);
  assert.equal((await db.getThumbs([["fallback", "sig"]])).length, 1);
  assert.equal((await db.listThumbKeys()).length, 1);
  await db.deleteThumbs(["fallback"]);
  assert.deepEqual(plain(await db.listThumbKeys()), []);
  await db.clearThumbs();
});

test("artwork catalog indexes posters, backgrounds and screenshots per title and follows updates and deletes", async () => {
  const { core } = makeCore();
  const show = { id: "s1", title: "Show", category: "series", metadataSource: "tvmaze", providerId: "9", image: "https://img/p.jpg", backdrop: "https://img/b.jpg", cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots (2)", items: [{ title: "One", image: "https://img/s1.jpg" }, { title: "Two", image: "https://img/s2.jpg" }] }, { kind: "gallery", title: "Logos", items: [{ image: "https://img/l.png" }] }] } };
  await core.save({ items: [show], history: [], preferences: {} });
  assert.deepEqual(plain(await core.imageCounts("s1")), { poster: 1, background: 1, screenshot: 2, logo: 1 });
  assert.deepEqual((await core.listImages("s1", "screenshot")).map(row => row.url), ["https://img/s1.jpg", "https://img/s2.jpg"]);
  await core.saveSome({ changed: [{ ...show, cachedDetails: { sections: [] } }], history: [], preferences: {} });
  assert.deepEqual(plain(await core.imageCounts("s1")), { poster: 1, background: 1 });
  await core.saveSome({ removedIds: ["s1"], history: [], preferences: {} });
  assert.deepEqual(plain(await core.imageCounts("s1")), {});
});

test("artwork catalog is untouched by saves that do not change a title's pictures and updates when they do", async () => {
  const { core } = makeCore();
  const show = { id: "p1", title: "Show", category: "series", image: "https://img/p.jpg", progress: 0, cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: "https://img/a.jpg" }] }] } };
  await core.save({ items: [show], history: [], preferences: {} });
  const before = await core.listImages("p1");
  await core.saveSome({ changed: [{ ...show, progress: 3 }], history: [], preferences: {} });
  assert.deepEqual(plain(await core.listImages("p1")), plain(before));
  await core.saveSome({ changed: [{ ...show, progress: 3, cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: "https://img/a.jpg" }, { image: "https://img/b.jpg" }] }] } }], history: [], preferences: {} });
  assert.equal((await core.listImages("p1", "screenshot")).length, 2);
});
