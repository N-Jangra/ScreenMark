const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { openApp, movie, series, settle } = require("./helpers/pipeline");

const library = () => ({ items: [movie("m1"), series("s1")], history: [{ action: "added", detail: "Added Movie m1" }], preferences: { theme: "dark", apiKeys: { tmdb: "SECRET-KEY" } } });
const exported = (app, fileName) => JSON.parse(zlib.gunzipSync(Buffer.from(app.folder.read(fileName), "base64")).toString("utf8"));

test("a backup holds every title and its history, without secrets", async () => {
  const app = await openApp();
  const data = library(), progress = [];
  const result = await app.backend.exportLibrary(data, { mode: "folder", onProgress: done => progress.push(done) });
  const backup = exported(app, result.fileName);
  assert.deepEqual(backup.items.map(item => item.id).sort(), ["m1", "s1"]);
  assert.equal(backup.index.length, 2);
  assert.equal(backup.history.length, 1);
  assert.equal(backup.preferences.theme, "dark");
  assert.ok(!JSON.stringify(backup).includes("SECRET-KEY"));
  assert.equal(progress.at(-1), 2);
});

test("a folder that only has a backup file restores from it", async () => {
  const app = await openApp();
  const { fileName } = await app.backend.exportLibrary(library(), { mode: "folder" });
  const bytes = app.folder.read(fileName);
  app.folder.files.clear();
  app.folder.put(fileName, bytes, true);
  const restored = await app.backend.chooseFolder({ items: [] });
  assert.equal(restored.loadedFromFolder, true);
  assert.deepEqual(restored.items.map(item => item.id).sort(), ["m1", "s1"]);
});

test("choosing an empty folder writes the current library into it", async () => {
  const app = await openApp();
  app.folder.files.clear();
  const chosen = await app.backend.chooseFolder(library());
  await settle(app.folder);
  assert.equal(chosen.loadedFromFolder, false);
  assert.equal(JSON.parse(app.folder.read("screenmark-db/database.json")).items.length, 2);
  const state = await app.backend.inspectFolder();
  assert.equal(state.databaseExists, true);
});

test("the library history survives in the folder", async () => {
  const app = await openApp();
  app.backend.appendJournal("history", { at: 1, action: "added", detail: "first", ids: [] });
  app.backend.appendJournal("history", { at: 2, action: "removed", detail: "second", ids: [] });
  await app.backend.flushJournals();
  await settle(app.folder);
  const rows = await app.backend.readJournal("history");
  assert.deepEqual(rows.map(row => row.detail).sort(), ["first", "second"]);
  await app.backend.clearJournal("history");
  assert.deepEqual(await app.backend.readJournal("history"), []);
});

test("episode stills and title artwork are cached once", async () => {
  const app = await openApp();
  app.backend.setImageStorage("all");
  const item = series("s1", undefined, { backdrop: "https://img.test/back.jpg" });
  const first = await app.backend.cacheEpisodeThumbnails(item);
  assert.equal(first.cached, 3);
  assert.equal(first.failed, 0);
  await app.backend.cacheArtwork(item);
  const downloads = app.folder.downloads.length;
  await app.backend.cacheEpisodeThumbnails(item);
  await app.backend.cacheArtwork(item);
  assert.equal(app.folder.downloads.length, downloads);
});

test("a title's saved pictures load with the network off", async () => {
  const app = await openApp();
  const item = series("s1");
  await app.backend.save({ items: [item], history: [], preferences: {} }, { full: true, urgent: true });
  // The app's order: cache the pictures, then copy them into the title's folder.
  app.backend.setImageStorage("all");
  await app.backend.cacheArtwork(item);
  await app.backend.cacheEpisodeThumbnails(item);
  await app.backend.saveItemArtworkToFolder(item);
  await settle(app.folder);
  // Downloads made while caching are expected; only what the read itself does is counted.
  const downloads = app.folder.downloads.length, fetched = app.network.length;
  const images = await app.backend.loadItemImages(item);
  const local = Object.values(images).filter(value => /^(data:|blob:)/.test(value));
  assert.ok(local.length >= 1, "at least the poster is served from the folder");
  assert.equal(app.folder.downloads.length, downloads);
  assert.deepEqual(app.network.slice(fetched), []);
  const entry = await app.backend.backupItem(item);
  assert.equal(entry.backupRef.id, "s1");
});
