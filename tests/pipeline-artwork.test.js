const test = require("node:test");
const assert = require("node:assert/strict");
const { createFolder, startBackend, openApp, movie, series, episode, settle } = require("./helpers/pipeline");

const mirror = async (app, items) => {
  await app.backend.save({ items, history: [], preferences: {} }, { full: true, urgent: true });
  await settle(app.folder);
  await app.backend.repairFolderArtwork(items, () => {});
  await settle(app.folder);
  // Like the app: save again so the titles keep their new picture references.
  await app.backend.save({ items, history: [], preferences: {} }, { full: true, urgent: true });
  await settle(app.folder);
};
const pictures = app => app.folder.names().filter(name => /\/\.(thumbnail|image-)/.test(name));
const indexOf = (app, id) => JSON.parse(app.folder.read(app.folder.names().find(name => name.includes(id) && name.endsWith("index.json"))));

test("every episode picture and the poster are written for a series", async () => {
  const app = await openApp();
  await mirror(app, [series("s1")]);
  const index = indexOf(app, "s1");
  const saved = index.localImageFiles.map(file => file.fileName);
  assert.equal(new Set(saved).size, saved.length, "no file name is used twice");
  assert.equal(saved.length, 4, "one poster and three episode stills");
});

test("file names stay the same when an episode is inserted before them", async () => {
  const app = await openApp();
  await mirror(app, [series("s1", [episode(1), episode(2)])]);
  const before = pictures(app);
  await mirror(app, [series("s1", [episode(0, "https://img.test/new.jpg"), episode(1), episode(2)], { updatedAt: 2 })]);
  const after = pictures(app);
  assert.ok(before.every(name => after.includes(name)), `old names kept: ${before.filter(name => !after.includes(name))}`);
  assert.equal(after.length, before.length + 1, "only the new picture was added");
});

test("syncing an unchanged title again downloads and writes nothing new", async () => {
  const app = await openApp();
  const items = [series("s1")];
  await mirror(app, items);
  const files = pictures(app), downloads = app.folder.downloads.length;
  await mirror(app, items);
  assert.deepEqual(pictures(app), files);
  assert.equal(app.folder.downloads.length, downloads);
});

test("overlapping artwork syncs leave one copy of each picture", async () => {
  const app = await openApp({ folder: createFolder({ latency: 2 }) });
  const item = series("s1");
  await app.backend.save({ items: [item], history: [], preferences: {} }, { full: true, urgent: true });
  await Promise.all([app.backend.saveItemArtworkToFolder(item), app.backend.saveItemArtworkToFolder(item), app.backend.repairFolderArtwork([item], () => {})]);
  await settle(app.folder);
  assert.ok(!pictures(app).some(name => / \(\d+\)/.test(name)), "no duplicate copies");
  assert.equal(pictures(app).length, 4);
});

test("with packs on, a series gets one pack and a movie never does", async () => {
  const app = await openApp();
  app.backend.setArtworkFormat("packs");
  await mirror(app, [series("s1"), movie("m1")]);
  const packs = app.folder.names().filter(name => name.endsWith("art.pack"));
  assert.equal(packs.length, 1);
  assert.match(packs[0], /s1/);
  assert.ok(app.folder.names().some(name => name.includes("m1") && name.includes(".thumbnail")), "the movie keeps its own poster file");
});

test("a title held in short form still writes every episode picture", async () => {
  const app = await openApp();
  const full = series("s1");
  await app.backend.save({ items: [full], history: [], preferences: {} }, { full: true, urgent: true });
  await settle(app.folder);
  const short = { ...full, cachedDetails: { compact: true, sections: [] } };
  await app.backend.repairFolderArtwork([short], () => {});
  await settle(app.folder);
  assert.equal(pictures(app).length, 4);
});

test("saved posters are read back with the network off", async () => {
  const app = await openApp();
  const items = [movie("m1"), series("s1")];
  await app.backend.save({ items, history: [], preferences: {} }, { full: true, urgent: true });
  await settle(app.folder);
  // The artwork job's path: write each title's pictures, then save the titles with their new references.
  for (const item of items) await app.backend.saveItemArtworkToFolder(item);
  await app.backend.save({ items, history: [], preferences: {} }, { full: true, urgent: true });
  await settle(app.folder);
  const later = startBackend({ folder: app.folder, database: app.database, local: app.local });
  const downloads = later.folder.downloads.length;
  const loaded = await later.backend.load();
  await later.backend.hydrateThumbnails(loaded.items, () => {});
  for (const item of loaded.items) assert.ok(item.localThumbnailData, `${item.title} has a list poster`);
  assert.equal(later.folder.downloads.length, downloads);
  assert.deepEqual(later.network, []);
});
