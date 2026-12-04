"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const backend = fs.readFileSync("frontend/backend/app.js", "utf8");
const collectAllStart = backend.indexOf("  function collectAllImageCandidates(item) {");
const collectAllEnd = backend.indexOf("\n  const imageHash =", collectAllStart);
const collectStart = backend.indexOf("  function collectImageCandidates(item) {");
const collectEnd = backend.indexOf("\n  const imageHash =", collectStart);
const imageHashStart = backend.indexOf("  const imageHash =");
const imageHashEnd = backend.indexOf("\n  const imageCacheRef", imageHashStart);
const imageHashSource = backend.slice(imageHashStart, imageHashEnd);
const entryStart = backend.indexOf("  function artworkCacheEntries(item) {");
const entryEnd = backend.indexOf("\n  async function syncFolderTree(", entryStart);
const helperStart = backend.indexOf("  function artworkSignatureKey(source) {");
const loadStart = backend.indexOf("  async function loadItemImages(item, options = {}) {");
const loadEnd = backend.indexOf("\n  function decodeImageBlob(", loadStart);
const helperEnd = backend.indexOf("\n  async function loadItemImages(", helperStart);
const relinkStart = backend.indexOf("  function relinkExistingArtwork(candidates, files) {");
const relinkEnd = backend.indexOf("\n  function hasCompleteArtworkRefs", relinkStart);
const fileHelpersStart = backend.indexOf("  function artworkMimeType(fileName) {");
const fileHelpersEnd = backend.indexOf("\n  function hasCompleteArtworkRefs", fileHelpersStart);
const completeRefsStart = backend.indexOf("  function hasCompleteArtworkRefs(refs, candidates) {");
const completeRefsEnd = backend.indexOf("\n  function readFolderImageHashes", completeRefsStart);
const completeRefsSource = backend.slice(completeRefsStart, completeRefsEnd);
const itemDirectoryStart = backend.indexOf("  function itemDirectoryName(item) {");
const itemDirectoryEnd = backend.indexOf("\n  function categoryFolderKind(name)", itemDirectoryStart);
const itemDirectorySource = backend.slice(itemDirectoryStart, itemDirectoryEnd);
const folderIndexStart = backend.indexOf("  function folderIndexItem(item) {");
const folderIndexEnd = backend.indexOf("\n  function hasSavedArtwork", folderIndexStart);
const folderIndexSource = backend.slice(folderIndexStart, folderIndexEnd);

test("detail artwork restores by URL when its old positional thumbnail key changed", async () => {
  const url = "https://images.example/shot.webp", blob = new Blob(["saved-art"], { type: "image/webp" });
  const promoted = [], signatureRequests = [];
  const window = { SplitAppIDB: {
    getDetailArtwork: async () => [],
    getThumbs: async () => [],
    getThumbsBySignature: async signatures => { signatureRequests.push(signatures); return signatures.includes(url) ? [[url, blob]] : []; },
    putDetailArtwork: async rows => promoted.push(...rows)
  } };
  const source = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { artworkCacheEntries, loadItemImages };`;
  const { artworkCacheEntries, loadItemImages } = new Function("app", "window", "console", "getFolderUri", "blobAsBase64", source)(
    { key: "screenmark" }, window, console, async () => null, async () => "U0FWRUQ="
  );
  const item = { id: "offline-title", image: "https://images.example/poster.webp", cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: url }] }] } };
  const entry = artworkCacheEntries(item).find(row => row.signature === url);
  const result = await loadItemImages(item);
  assert.ok(signatureRequests.some(signatures => signatures.includes(url)), JSON.stringify({ entries: artworkCacheEntries(item), result }));
  assert.ok(entry.stableKey.startsWith("screenmark:detail-art:offline-title:"));
  assert.equal(result[`imageUrl:${url}`], "data:image/webp;base64,U0FWRUQ=", JSON.stringify({ signatureRequests, entries: artworkCacheEntries(item), result, promoted }));
  assert.equal(result[entry.paths[0].join(".")], "data:image/webp;base64,U0FWRUQ=");
  assert.deepEqual(promoted.map(row => row[0]), [entry.stableKey]);
});

test("artwork candidate cache reuses stable item entries and invalidates on detail changes", () => {
  const entrySource = `${backend.slice(collectAllStart, collectAllEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\nreturn artworkCacheEntries;`;
  const artworkCacheEntries = new Function("app", "window", entrySource)({ key: "screenmark" }, {});
  const item = { id: "cached-art", updatedAt: 1, cachedDetails: { fetchedAt: 10, sections: [{ kind: "gallery", items: [{ image: "https://images.example/one.webp" }] }] } };
  const first = artworkCacheEntries(item);
  assert.strictEqual(artworkCacheEntries(item), first, "repeated card rendering reuses the computed candidate list");
  item.cachedDetails.sections[0].items.push({ image: "https://images.example/two.webp" });
  item.cachedDetails.fetchedAt++;
  const refreshed = artworkCacheEntries(item);
  assert.notStrictEqual(refreshed, first);
  assert.deepEqual(refreshed.map(row => row.signature), ["https://images.example/one.webp", "https://images.example/two.webp"]);

  const seasonal = { id: "seasonal-title", cachedDetails: { sections: [{ kind: "episodes", season: 3, items: [{ id: "episode-id", number: 1, image: "https://images.example/season-three.webp" }] }] } };
  const episodeEntry = artworkCacheEntries(seasonal)[0];
  assert.equal(episodeEntry.kind, "episode");
  assert.equal(episodeEntry.packKey, "ep:seasonal-title:3:1", "section season metadata supplies a stable key when an episode row omits season");
});

test("cache-only artwork lookup checks IndexedDB before touching the selected folder", async () => {
  const url = "https://images.example/local-poster.webp", blob = new Blob(["poster"], { type: "image/webp" });
  let folderUriCalls = 0, folderListCalls = 0;
  const plugin = { listFiles: async () => { folderListCalls++; return { files: [] }; } };
  const window = { Capacitor: { Plugins: { BackupFolder: plugin } }, SplitAppIDB: {
    getDetailArtwork: async () => [],
    getThumbs: async entries => entries.filter(([key, signature]) => key === "local-title:p" && signature === url).map(([key]) => [key, blob]),
    getThumbsBySignature: async () => [],
    putDetailArtwork: async () => {}
  } };
  const source = `${backend.slice(collectAllStart, collectAllEnd)}\n${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { loadItemImages };`;
  const { loadItemImages } = new Function("app", "imageStorage", "window", "console", "getFolderUri", "blobAsBase64", "detailedItem", source)(
    { key: "screenmark" }, "all", window, console, async () => { folderUriCalls++; return "selected-folder"; }, async () => "UE9TVEVS", async item => item
  );
  const result = await loadItemImages({ id: "local-title", category: "series", image: url }, { source: url, cacheOnly: true });
  assert.equal(result[`imageUrl:${url}`], "data:image/webp;base64,UE9TVEVS");
  assert.equal(folderUriCalls, 0);
  assert.equal(folderListCalls, 0);
});

test("batched local-art lookup reads only the requested sources for one title", async () => {
  const poster = "https://images.example/poster.webp", first = "https://images.example/first.webp";
  const second = "https://images.example/second.webp", unused = "https://images.example/unused.webp";
  const requested = [], blob = new Blob(["cached"], { type: "image/webp" });
  const window = { SplitAppIDB: {
    getDetailArtwork: async entries => { requested.push(...entries.map(([, signature]) => signature)); return []; },
    getThumbs: async entries => { requested.push(...entries.map(([, signature]) => signature)); return entries.filter(([, signature]) => signature === first || signature === second).map(([key]) => [key, blob]); },
    getThumbsBySignature: async signatures => { requested.push(...signatures); return []; },
    putDetailArtwork: async () => {}
  } };
  const source = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { loadItemImages };`;
  const { loadItemImages } = new Function("app", "window", "console", "getFolderUri", "blobAsBase64", source)(
    { key: "screenmark" }, window, console, async () => null, async () => "Q0FDSEVE"
  );
  const item = { id: "batched-title", image: poster, cachedDetails: { sections: [{ kind: "gallery", items: [{ image: first }, { image: second }, { image: unused }] }] } };
  const result = await loadItemImages(item, { sources: [first, second], cacheOnly: true });
  assert.equal(result[`imageUrl:${first}`], "data:image/webp;base64,Q0FDSEVE");
  assert.equal(result[`imageUrl:${second}`], "data:image/webp;base64,Q0FDSEVE");
  assert.ok(requested.includes(first) && requested.includes(second));
  assert.ok(!requested.includes(poster) && !requested.includes(unused), JSON.stringify(requested));
});


test("detail poster finds a cached TVmaze size variant by the same underlying artwork path", async () => {
  const requested = "https://static.tvmaze.com/uploads/images/original_untouched/0/1239.jpg";
  const saved = "https://static.tvmaze.com/uploads/images/medium_portrait/0/1239.jpg";
  const blob = new Blob(["saved-poster"], { type: "image/webp" });
  const window = { SplitAppIDB: {
    getDetailArtwork: async () => [], getThumbs: async () => [],
    getThumbsBySignature: async signatures => signatures.includes(saved) ? [[saved, blob]] : [],
    putDetailArtwork: async () => {}
  } };
  const source = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { artworkCacheEntries, loadItemImages };`;
  const { loadItemImages } = new Function("app", "window", "console", "getFolderUri", "blobAsBase64", source)(
    { key: "screenmark" }, window, console, async () => null, async () => "UE9TVEVS"
  );
  const item = { id: "tvmaze-title", image: requested, cachedDetails: { portraitImage: requested } };
  const result = await loadItemImages(item);
  assert.equal(result[`imageUrl:${requested}`], "data:image/webp;base64,UE9TVEVS");
});

test("local-only profile recovery reads one selected gallery image without materializing other art", async () => {
  const poster = "https://images.example/poster.webp", screenshot = "https://images.example/screenshot.webp";
  const requested = [];
  const blob = new Blob(["saved-shot"], { type: "image/webp" });
  const window = { SplitAppIDB: {
    getDetailArtwork: async () => [],
    getThumbs: async pairs => { requested.push(...pairs); return pairs.some(([key, sig]) => key.includes("sections") && sig === screenshot) ? [[pairs.find(([key, sig]) => key.includes("sections") && sig === screenshot)[0], blob]] : []; },
    getThumbsBySignature: async () => [], putDetailArtwork: async () => {}
  } };
  const source = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { artworkCacheEntries, loadItemImages };`;
  const { loadItemImages } = new Function("app", "window", "console", "getFolderUri", "blobAsBase64", source)(
    { key: "screenmark" }, window, console, async () => null, async () => "U0NSSU5F"
  );
  const item = { id: "selected-title", image: poster, cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: screenshot }] }] } };
  const result = await loadItemImages(item, { source: screenshot });
  assert.equal(result[`imageUrl:${screenshot}`], "data:image/webp;base64,U0NSSU5F");
  assert.ok(requested.length > 0);
  assert.ok(requested.every(([, signature]) => signature === screenshot), JSON.stringify(requested));
});

test("folder gallery reads add a stable URL alias alongside positional paths", async () => {
  const source = backend.slice(loadStart, loadEnd);
  assert.match(source, /collectAllImageCandidates\(item\)\.find\(entry => entry\.paths\.some\(entryPath => entryPath\.length === path\.length && entryPath\.every\(\(part, index\) => String\(part\) === String\(path\[index\]\)\)\)\)/);
  assert.match(source, /result\[`imageUrl:\$\{candidate\.source\}`\] = dataUrl/);
});

function stemFor(source) { let h = 0x811c9dc5; for (const c of String(source)) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return `.image-${h.toString(16).padStart(8, "0")}`; }
test("offline folder lookup refreshes non-empty but incomplete root image links from the title index", async () => {
  const sourceUrl = "https://images.example/episode.webp", id = "offline-series", episodeId = "ep-1";
  const details = { sections: [{ kind: "episodes", items: [{ id: episodeId, image: sourceUrl }] }] };
  const freshRefs = [{ paths: [["cachedDetails", "sections", 0, "items", 0, "image"], ["cachedDetails", "episodesById", episodeId, "image"]], fileName: `${stemFor(sourceUrl)}.webp`, mimeType: "image/webp" }];
  const item = { id, category: "series", metadataSource: "tvmaze", title: "Offline Series", image: "https://images.example/poster.webp", cachedDetails: details, localImageFingerprint: "stale-fingerprint",
    localImageFiles: [{ paths: [["cachedDetails", "episodesById", episodeId, "image"]], fileName: ".image-6.webp", mimeType: "image/webp" }] };
  const index = { id, cachedDetails: details, localImageFiles: freshRefs, thumbnailPath: "", thumbnailMime: "", localImageFingerprint: "new-fingerprint" };
  const reads = [];
  const files = [{ name: "index.json", uri: "index" }, { name: `${stemFor(sourceUrl)}.webp`, uri: "fresh-poster" }];
  const plugin = {
    listFiles: async () => ({ files }),
    readFile: async () => ({ content: JSON.stringify(index) }),
    readBinaryFile: async ({ uri }) => { reads.push(uri); return { base64Content: "AQID" }; }
  };
  const window = { Capacitor: { Plugins: { BackupFolder: plugin } }, SplitAppIDB: { getDetailArtwork: async () => [], getThumbs: async () => [] } };
  const code = `${itemDirectorySource}\n${folderIndexSource}\n${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(fileHelpersStart, fileHelpersEnd)}\n${backend.slice(relinkStart, relinkEnd)}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${completeRefsSource}\n${backend.slice(loadStart, loadEnd)}\nreturn { loadItemImages };`;
  const { loadItemImages } = new Function("app", "folderTreeName", "imageStorage", "window", "console", "getFolderUri", "blobAsBase64", "detailedItem", "findItemFolder", "fileUriPath", code)(
    { key: "screenmark" }, "screenmark-db", "all", window, console, async () => "root", async () => "AQID", async value => value, async () => ({ uri: "title-folder" }), async () => "tree/series/tvmaze/offline-series"
  );
  const result = await loadItemImages(item);
  assert.equal(result[`imageUrl:${sourceUrl}`], "data:image/webp;base64,AQID", JSON.stringify({ result, reads, refs: item.localImageFiles }));
  assert.deepEqual(reads, ["fresh-poster"]);
  assert.equal(item.localImageFiles[0].fileName, `${stemFor(sourceUrl)}.webp`);
});

test("image-only title folders relink cached artwork files and repair index.json without network access", async () => {
  const sourceUrl = "https://images.example/episode.webp";
  const item = { id: "offline-show", category: "series", metadataSource: "tvmaze", title: "Offline Show", image: "https://images.example/poster.webp", cachedDetails: { sections: [{ kind: "episodes", items: [{ id: "ep-1", image: sourceUrl }] }] } };
  const files = [{ name: ".thumbnail.webp", uri: "poster" }, { name: `${stemFor(sourceUrl)}.webp`, uri: "episode" }];
  const writes = [], reads = [];
  const plugin = {
    readBinaryFile: async ({ uri }) => { reads.push(uri); return { base64Content: "AQID" }; },
    listFiles: async () => ({ files }),
    writeNestedFile: async value => writes.push(value)
  };
  const window = { Capacitor: { Plugins: { BackupFolder: plugin } }, SplitAppIDB: { getDetailArtwork: async () => [], getThumbs: async () => [] } };
  const code = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(fileHelpersStart, fileHelpersEnd)}\n${backend.slice(relinkStart, relinkEnd)}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${completeRefsSource}\n${backend.slice(loadStart, loadEnd)}\nreturn { loadItemImages };`;
  const { loadItemImages } = new Function("app", "imageStorage", "window", "console", "getFolderUri", "blobAsBase64", "detailedItem", "folderIndexItem", "itemFolderPath", "findItemFolder", code)(
    { key: "screenmark" }, "all", window, console, async () => "root", async () => "AQID", async value => value,
    value => value, value => ["screenmark-db", value.category, value.metadataSource, value.id], async () => ({ uri: "title-folder" })
  );
  const result = await loadItemImages(item, { source: sourceUrl });
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(writes[0].content).localImageFiles.length, 2);
  assert.equal(result[`imageUrl:${sourceUrl}`], "data:image/webp;base64,AQID");
  assert.deepEqual(reads, ["episode"]);
});

test("detail cover and backdrop can hydrate before large episode and gallery collections", async () => {
  const poster = "https://images.example/poster.webp", backdrop = "https://images.example/backdrop.webp";
  const screenshot = "https://images.example/screenshot.webp", episode = "https://images.example/episode.webp";
  const queried = [];
  const blob = new Blob(["saved-art"], { type: "image/webp" });
  const window = { SplitAppIDB: {
    getDetailArtwork: async pairs => { queried.push(...pairs.map(([key]) => key)); return pairs.map(([key]) => [key, blob]); },
    getThumbs: async () => [], getThumbsBySignature: async () => [], putDetailArtwork: async () => {}
  } };
  const source = `${backend.slice(collectStart, collectEnd)}\n${imageHashSource}\n${backend.slice(entryStart, entryEnd)}\n${backend.slice(helperStart, helperEnd)}\n${backend.slice(loadStart, loadEnd)}\nreturn { artworkCacheEntries, loadItemImages };`;
  const { loadItemImages } = new Function("app", "imageStorage", "window", "console", "getFolderUri", "blobAsBase64", source)(
    { key: "screenmark" }, "all", window, console, async () => null, async () => "U0FWRUQ="
  );
  const item = { id: "large-series", image: poster, backdrop, cachedDetails: { sections: [
    { kind: "episodes", title: "Episodes", items: [{ id: "ep-1", image: episode }] },
    { kind: "gallery", title: "Screenshots", items: [{ image: screenshot }] }
  ] } };
  const core = await loadItemImages(item, { coreOnly: true });
  assert.ok(core.image.startsWith("data:image/webp;base64,"));
  assert.ok(core.backdrop.startsWith("data:image/webp;base64,"));
  assert.ok(!Object.keys(core).some(key => key.includes("episode") || key.includes("screenshot")));
  assert.equal(queried.length, 2);

  queried.length = 0;
  const remaining = await loadItemImages(item, { skipCore: true, skipEpisodeStills: true });
  assert.ok(remaining[`imageUrl:${screenshot}`]);
  assert.ok(!Object.keys(remaining).some(key => key.includes("episode") || key.includes("poster") || key.includes("backdrop")), JSON.stringify(Object.keys(remaining)));
  assert.equal(queried.length, 1);
});

test("detail navigation paints core local art before starting gallery hydration", () => {
  const app = fs.readFileSync("frontend/app.js", "utf8");
  const start = app.indexOf("async function loadDetails(");
  const end = app.indexOf("// Saved titles refresh", start);
  const load = app.slice(start, end);
  const core = load.indexOf("loadItemImages(item, { coreOnly: true })");
  const earlyRender = load.indexOf("item.localImageData = { ...(item.localImageData || {}), ...coreImages }");
  const gallery = load.indexOf("loadItemImages(item, { skipCore: true, skipEpisodeStills: true })");
  assert.ok(start >= 0 && end > start, "loadDetails boundary should exist");
  assert.ok(core >= 0 && earlyRender > core && gallery > earlyRender, "the cover/backdrop must render before gallery hydration starts");
});
