const test = require("node:test");
const assert = require("node:assert/strict");
const { createFolder, startBackend, openApp, movie, series, settle } = require("./helpers/pipeline");

const save = async (app, items, extra = {}) => { await app.backend.save({ items, history: [], preferences: {}, ...extra }, { full: true, urgent: true }); await settle(app.folder); };
const databaseIn = folder => JSON.parse(folder.read("screenmark-db/database.json"));

test("a save reaches the database, the folder and the encrypted store", async () => {
  const app = await openApp();
  await save(app, [movie("m1"), series("s1")]);
  assert.deepEqual([...app.database.data.items.keys()].sort(), ["m1", "s1"]);
  assert.deepEqual(databaseIn(app.folder).items.map(item => item.id).sort(), ["m1", "s1"]);
  assert.deepEqual([...app.secure.items.keys()].sort(), ["m1", "s1"]);
});

test("a second launch reads the same library back", async () => {
  const first = await openApp();
  await save(first, [movie("m1", { status: "Watchlist" })]);
  const second = startBackend({ folder: first.folder, database: first.database, local: first.local });
  const loaded = await second.backend.load();
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].status, "Watchlist");
});

test("a phone with an empty database restores the library from the folder", async () => {
  const first = await openApp();
  await save(first, [movie("m1"), movie("m2")]);
  const fresh = startBackend({ folder: first.folder });
  const loaded = await fresh.backend.load();
  assert.deepEqual(loaded.items.map(item => item.id).sort(), ["m1", "m2"]);
});

test("a damaged database.json falls back to another recovery copy", async () => {
  const first = await openApp();
  await save(first, [movie("m1")]);
  first.folder.put("screenmark-db/database.json.previous", first.folder.read("screenmark-db/database.json"));
  first.folder.put("screenmark-db/database.json", "{ cut off");
  const fresh = startBackend({ folder: first.folder });
  const loaded = await fresh.backend.load();
  assert.deepEqual(loaded.items.map(item => item.id), ["m1"]);
});

test("loading without a chosen folder asks for one instead of starting empty", async () => {
  const app = startBackend({ chosen: false });
  await assert.rejects(app.backend.load(), /Choose a folder/);
});

test("API keys and cookies never reach the folder", async () => {
  const app = await openApp();
  await save(app, [movie("m1")], { preferences: { apiKeys: { tmdb: "SECRET-KEY" }, sourceOptions: { imdb: { cookies: "SECRET-COOKIE" } } } });
  for (const [name, file] of app.folder.files) assert.ok(!/SECRET-(KEY|COOKIE)/.test(file.data), `${name} holds a secret`);
});

test("removing one title deletes only that title's folder", async () => {
  const app = await openApp();
  const items = [movie("m1"), movie("m2")];
  await save(app, items);
  await app.backend.repairFolderArtwork(items, () => {});
  await settle(app.folder);
  const titleFiles = () => app.folder.names().filter(name => /\/movies\/.*\.thumbnail/.test(name));
  assert.equal(titleFiles().length, 2);
  await app.backend.save({ items: [items[1]], changedItems: [], history: [], preferences: {} }, { ids: [], removed: ["m1"] });
  await settle(app.folder);
  assert.equal(titleFiles().length, 1);
  assert.match(titleFiles()[0], /m2/);
  assert.deepEqual(databaseIn(app.folder).items.map(item => item.id), ["m2"]);
  assert.deepEqual([...app.database.data.items.keys()], ["m2"]);
});

test("saves made back to back end with the newest one everywhere", async () => {
  const app = await openApp({ folder: createFolder({ latency: 3 }) });
  const writes = [1, 2, 3, 4, 5].map(progress => app.backend.save({ items: [movie("m1", { progress, updatedAt: progress })], history: [], preferences: {} }, { full: true, urgent: true }));
  await Promise.all(writes);
  await settle(app.folder);
  assert.equal(app.database.data.items.get("m1").progress, 5);
  assert.equal(databaseIn(app.folder).items[0].progress, 5);
});
