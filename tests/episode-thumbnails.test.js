"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "frontend/backend/app.js"), "utf8");
const start = source.indexOf("  const episodeImageJobs = new Map();");
const end = source.indexOf("  async function syncFolderTree(", start);

function makeCache({ imageStorage = "all", saved = new Map(), onPut = null } = {}) {
  const writes = [], downloads = [];
  const window = { SplitAppIDB: {
    getThumbs: async entries => entries.filter(([key, signature]) => saved.get(key)?.signature === signature).map(([key]) => [key, saved.get(key).blob]),
    putThumbs: async entries => { writes.push(...entries); if (onPut) await onPut(entries); entries.forEach(([key, signature, blob]) => saved.set(key, { signature, blob })); }
  } };
  const block = source.slice(start, end).replace(/\n  async function syncFolderTree\([\s\S]*$/, "");
  const code = `${block}\nreturn cacheEpisodeThumbnails;`;
  const mapLimited = async (rows, limit, callback) => Promise.all(rows.map(callback));
  const cache = new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", "mapLimited", code)(
    { key: "screenmark" }, imageStorage, window,
    async url => { downloads.push(url); return { base64Content: "AQID", mimeType: "image/webp" }; },
    value => global.atob(value), Blob, Uint8Array, setTimeout, mapLimited
  );
  return { cache, writes, downloads, saved };
}

test("metadata cache downloads every episode still without opening or scrolling the episode list", async () => {
  const { cache, writes, downloads } = makeCache();
  const item = { id: "show-1", cachedDetails: { sections: [
    { kind: "episodes", items: [
      { id: 1, image: "https://img.test/one.jpg" },
      { id: 2, image: "https://img.test/two.jpg" },
      { id: 3, image: "" }
    ] },
    { kind: "gallery", items: [{ id: "poster", image: "https://img.test/poster.jpg" }] }
  ] } };
  const result = await cache(item);
  assert.deepEqual(downloads, ["https://img.test/one.jpg", "https://img.test/two.jpg"]);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.map(([key]) => key), ["screenmark:episode:show-1:1", "screenmark:episode:show-1:2"]);
  assert.deepEqual(result, { cached: 2, total: 2, failed: 0 });
});

test("episode progress stays below complete until the final IndexedDB image write resolves", async () => {
  let releaseWrite, beginWrite;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  const writeStarted = new Promise(resolve => { beginWrite = resolve; });
  const { cache } = makeCache({ onPut: async () => { beginWrite(); await writeGate; } });
  const progress = [];
  const running = cache({ id: "show-write-progress", cachedDetails: { sections: [{ kind: "episodes", items: [{ id: "ep", image: "https://img.test/ep.jpg" }] }] } }, value => progress.push(value));
  await writeStarted;
  assert.equal(progress.at(-1).status, "saving");
  assert.equal(progress.at(-1).completed, 0, "the episode remains pending while IndexedDB commits its Blob");
  releaseWrite();
  assert.deepEqual(await running, { cached: 1, total: 1, failed: 0 });
  assert.equal(progress.at(-1).completed, 1);
});

test("cached episode stills are skipped on later sync and image storage preferences are respected", async () => {
  const saved = new Map(), first = makeCache({ saved });
  const item = { id: "show-2", cachedDetails: { sections: [{ kind: "episodes", items: [{ id: "ep", image: "https://img.test/ep.jpg" }] }] } };
  await first.cache(item);
  const second = makeCache({ saved });
  assert.deepEqual(await second.cache(item), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(second.downloads, []);
  const onlineOnly = makeCache({ imageStorage: "online" });
  assert.deepEqual(await onlineOnly.cache(item), { cached: 0, skipped: true });
  assert.deepEqual(onlineOnly.downloads, []);
});

test("opening a season downloads only its episode thumbnails", async () => {
  const { cache, downloads } = makeCache();
  const item = { id: "show-season", cachedDetails: { sections: [
    { kind: "episodes", items: [{ id: "s13", season: 13, image: "https://img.test/s13.jpg" }] },
    { kind: "episodes", items: [{ id: "s14", season: 14, image: "https://img.test/s14.jpg" }, { id: "s15", season: 15, image: "https://img.test/s15.jpg" }] }
  ] } };
  const result = await cache(item, () => {}, 14);
  assert.deepEqual(downloads, ["https://img.test/s14.jpg"]);
  assert.equal(result.total, 1);
});

test("switching seasons hydrates and retains each opened season's cached thumbnails", async () => {
  const saved = new Map();
  const first = makeCache({ saved });
  const item = { id: "show-switch", cachedDetails: { sections: [
    { kind: "episodes", items: [{ id: "s14e1", season: 14, image: "https://img.test/s14.jpg" }] },
    { kind: "episodes", items: [{ id: "s15e1", season: 15, image: "https://img.test/s15.jpg" }] }
  ] } };
  assert.deepEqual(await first.cache(item, () => {}, 14), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(await first.cache(item, () => {}, 15), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(first.downloads, ["https://img.test/s14.jpg", "https://img.test/s15.jpg"], "each explicitly opened season is fetched once");
  const reopened = makeCache({ saved });
  assert.deepEqual(await reopened.cache(item, () => {}, 14), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(await reopened.cache(item, () => {}, 15), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(reopened.downloads, [], "closing and reopening seasons restores both offline caches without refetching");
});

test("details hydration restores each opened season from its own saved IndexedDB rows", async () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("const episodeThumbCacheKey ="), end = app.indexOf("async function hydrateArtworkThumbnailCache", start);
  assert.ok(start >= 0 && end > start);
  const reads = [], saved = new Map([
    ["screenmark:episode:show-hydrate:s14", new Blob(["14"], { type: "image/webp" })],
    ["screenmark:episode:show-hydrate:s15", new Blob(["15"], { type: "image/webp" })]
  ]);
  const thumbUrlCache = new Map();
  const api = { getThumbs: async pairs => { reads.push(pairs); return pairs.filter(([key, signature]) => signature === `https://img.test/${key.endsWith("s14") ? "s14" : "s15"}.jpg` && saved.has(key)).map(([key]) => [key, saved.get(key)]); } };
  const rememberThumbUrl = (key, signature, url) => { thumbUrlCache.set(`${key}|${signature}`, url); return url; };
  const comparableArtworkUrl = value => { const url = new URL(String(value || "")); url.hash = ""; url.search = ""; return url.href; };
  let nextUrl = 0;
  const hydrate = new Function("window", "thumbUrlCache", "rememberThumbUrl", "URL", "comparableArtworkUrl", `${app.slice(start, end)}\nreturn hydrateEpisodeThumbnailCache;`) (
    { SplitAppBackend: { key: "screenmark" }, SplitAppIDB: api }, thumbUrlCache, rememberThumbUrl,
    { createObjectURL: () => `blob:episode-${++nextUrl}` }, comparableArtworkUrl
  );
  const item = { id: "show-hydrate", cachedDetails: { sections: [{ kind: "episodes", items: [
    { id: "s14", season: 14, image: "https://img.test/s14.jpg" },
    { id: "s15", season: 15, image: "https://img.test/s15.jpg" }
  ] }] } };

  assert.equal(await hydrate(item, 14), 1);
  assert.equal(item.localImageData["cachedDetails.episodesById.s14.image"], "blob:episode-1");
  assert.equal(await hydrate(item, 15), 1);
  assert.equal(item.localImageData["cachedDetails.episodesById.s15.image"], "blob:episode-2");
  assert.equal(item.localImageData["cachedDetails.episodesById.s14.image"], "blob:episode-1", "hydrating the next season keeps the first season's mapping");
  assert.deepEqual(reads.map(batch => batch.map(([key]) => key)), [
    ["screenmark:episode:show-hydrate:s14"], ["screenmark:episode:show-hydrate:s15"]
  ]);
});

test("series poster artwork is never downloaded into the episode thumbnail cache", async () => {
  const { cache, writes, downloads } = makeCache();
  const poster = "https://image.tmdb.org/t/p/w500/poster.jpg";
  const item = { id: "show-poster", image: poster, cachedDetails: {
    image: "https://image.tmdb.org/t/p/original/poster.jpg",
    sections: [{ kind: "episodes", items: [
      { id: "bad-episode", image: "https://image.tmdb.org/t/p/w342/poster.jpg" },
      { id: "real-episode", image: "https://image.tmdb.org/t/p/w500/still.jpg" }
    ] }]
  } };
  assert.deepEqual(await cache(item), { cached: 1, total: 1, failed: 0 });
  assert.deepEqual(downloads, ["https://image.tmdb.org/t/p/w500/still.jpg"]);
  assert.deepEqual(writes.map(([key]) => key), ["screenmark:episode:show-poster:real-episode"]);
});

test("episode image download failures are counted so sync can offer retry", async () => {
  const window = { SplitAppIDB: { getThumbs: async () => [], putThumbs: async () => {} } };
  const block = source.slice(start, end).replace(/\n  async function syncFolderTree\([\s\S]*$/, "");
  const mapLimited = async (rows, limit, callback) => Promise.all(rows.map(callback));
  const cache = new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", "mapLimited", `${block}\nreturn cacheEpisodeThumbnails;`)(
    { key: "screenmark" }, "all", window, async () => null, global.atob, Blob, Uint8Array, setTimeout, mapLimited
  );
  const result = await cache({ id: "show-failed", cachedDetails: { sections: [{ kind: "episodes", items: [{ id: "ep", image: "https://img.test/ep.jpg" }] }] } });
  assert.deepEqual(result, { cached: 0, total: 1, failed: 1 });
});

test("season progress counts every season when one image batch crosses the boundary", async () => {
  const { cache } = makeCache(), progress = [];
  const episodes = [
    ...Array.from({ length: 5 }, (_, index) => ({ id: `s1-${index + 1}`, season: 1, image: `https://img.test/s1-${index + 1}.jpg` })),
    ...Array.from({ length: 2 }, (_, index) => ({ id: `s2-${index + 1}`, season: 2, image: `https://img.test/s2-${index + 1}.jpg` }))
  ];
  await cache({ id: "show-season-progress", cachedDetails: { sections: [{ kind: "episodes", items: episodes }] } }, value => progress.push(value));
  assert.equal(progress.at(-1).seasons, 2);
  assert.equal(progress.at(-1).seasonsDone, 2);
});

test("app calls the exported backend cache worker and hydrates local episode Blobs before network checks", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  assert.doesNotMatch(app, /(?<![.\w])cacheEpisodeThumbnails\s*\(/);
  assert.match(app, /window\.SplitAppBackend\?\.cacheEpisodeThumbnails\?\./);
  const loadDetails = app.slice(app.indexOf("async function loadDetails("), app.indexOf("// ----", app.indexOf("async function loadDetails(")));
  assert.doesNotMatch(loadDetails, /hydrateEpisodeThumbnailCache\(item\)/);
  assert.match(loadDetails, /const openSeason = openedEpisodeSeason\(item\);[\s\S]*?queueEpisodeThumbnailCache\(item, openSeason\)/);
  const applyMetadata = app.slice(app.indexOf("function applyLoadedMetadata("), app.indexOf("function readCustomSourceForm(", app.indexOf("function applyLoadedMetadata(")));
  assert.match(applyMetadata, /if \(queueArtwork && item\.cachedDetails\) queueArtworkThumbnailCache\(item\);/);
  assert.doesNotMatch(applyMetadata, /queueEpisodeThumbnailCache/);
  assert.match(app, /queueEpisodeThumbnailCache\(item, detailSeason\)/);
  const resume = app.slice(app.indexOf("function resumeSavedDownload("), app.indexOf("function pumpHydrateQueue(", app.indexOf("function resumeSavedDownload(")));
  assert.match(resume, /cacheEpisodeThumbnails/);
  assert.match(resume, /item\.category !== "series" \|\| prefs\.imageStorage !== "all"/);
  assert.match(app, /const unfinished = \["queued", "running"\]\.includes\(restored\.status\)[\s\S]*item\.category === "series" && prefs\.imageStorage === "all"/);
});

test("opened-season thumbnails hydrate after each committed image batch", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("function queueEpisodeThumbnailCache(");
  const end = app.indexOf("function openedEpisodeSeason(", start);
  const queue = app.slice(start, end);
  assert.match(queue, /const hydrateAndRender = \(\) =>/);
  assert.match(queue, /progress\?\.status === "images"\) hydrateAndRender\(\)/);
  assert.match(queue, /cache\.call\(window\.SplitAppBackend, item, onProgress, season\)/);
  assert.match(queue, /await hydrateEpisodeThumbnailCache\(item, season, renderHydratedSeason\)/);
});

test("Details hydrates cached episode stills per IDB hit and repaints the open season by frame", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("async function hydrateEpisodeThumbnailCache(");
  const end = app.indexOf("async function hydrateArtworkThumbnailCache(", start);
  const hydrate = app.slice(start, end);
  assert.match(hydrate, /if \(api\.getThumbsProgressive\) await api\.getThumbsProgressive\(pairs, accept\)/);
  assert.match(hydrate, /else if \(api\.getThumbsProgressiveUrls\) await api\.getThumbsProgressiveUrls\(pairs, accept\)/);
  assert.match(hydrate, /const rowsToHydrate = rows\.filter\(episode => \{[\s\S]*?localImageUrlAvailable\(localImage\)/);
  assert.match(hydrate, /item\.localImageData\[`cachedDetails\.episodesById\.\$\{String\(episode\.id\)\}\.image`\] = url/);
  const queueStart = app.indexOf("function queueEpisodeThumbnailCache(");
  const queueEnd = app.indexOf("function openedEpisodeSeason(", queueStart);
  const queue = app.slice(queueStart, queueEnd);
  assert.match(queue, /hydrateEpisodeThumbnailCache\(item, season, renderHydratedSeason\)/);
  assert.match(queue, /requestAnimationFrame\(\(\) =>[\s\S]*?render\(\)/);
});

test("general artwork hydration skips live URLs and reloads only evicted entries", async () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("async function hydrateArtworkThumbnailCache(");
  const end = app.indexOf("// Watchlist cards show each series' next episode still", start);
  const liveUrls = new Set(["blob:live"]), thumbUrlCache = new Map(), requested = [];
  const entries = [
    { key: "cover-a", signature: "sig-a", paths: [["image"]] },
    { key: "cover-b", signature: "sig-b", paths: [["backdrop"]] }
  ];
  const blob = new Blob(["image"]);
  const window = {
    SplitAppIDB: { getThumbs: async rows => { requested.push(rows); return [["cover-b", blob]]; } },
    SplitAppBackend: { artworkCacheEntries: () => entries }
  };
  const rememberThumbUrl = (key, signature, value) => { thumbUrlCache.set(`${key}|${signature}`, value); liveUrls.add(value); return value; };
  const hydrate = new Function("window", "thumbUrlCache", "rememberThumbUrl", "localImageUrlAvailable", "URL", "thumbKeyOf", `${app.slice(start, end)}; return hydrateArtworkThumbnailCache;`)(
    window, thumbUrlCache, rememberThumbUrl, value => liveUrls.has(value), { createObjectURL: () => "blob:new" }, () => "poster"
  );
  const item = { id: "artwork-test", localImageData: { "imageUrl:sig-a": "blob:live" } };
  assert.equal(await hydrate(item), 1);
  assert.deepEqual(requested, [[ ["cover-b", "sig-b"] ]]);
  assert.match(app.slice(start, end), /const entryByKey = new Map\(entriesToHydrate\.map\(entry => \[entry\.key, entry\]\)\)/);
  assert.match(app.slice(start, end), /const entry = entryByKey\.get\(key\)/);
  assert.equal(item.localImageData["imageUrl:sig-b"], "blob:new");
  requested.length = 0;
  assert.equal(await hydrate(item), 0);
  assert.deepEqual(requested, [], "the next render should reuse both live URLs without IndexedDB reads");
});

test("general artwork hydration applies progressive hits before the IDB read finishes", async () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("async function hydrateArtworkThumbnailCache(");
  const end = app.indexOf("// Watchlist cards show each series' next episode still", start);
  const entries = [
    { key: "cover-a", signature: "sig-a", paths: [["image"]] },
    { key: "cover-b", signature: "sig-b", paths: [["backdrop"]] }
  ];
  const blob = new Blob(["image"]), liveUrls = new Set(), thumbUrlCache = new Map();
  let deliver, finish;
  const progressive = new Promise(resolve => { finish = resolve; });
  const window = {
    SplitAppIDB: { getThumbsProgressive: async (_rows, onHit) => { deliver = onHit; await progressive; } },
    SplitAppBackend: { artworkCacheEntries: () => entries }
  };
  const rememberThumbUrl = (key, signature, value) => { thumbUrlCache.set(`${key}|${signature}`, value); liveUrls.add(value); return value; };
  const hydrate = new Function("window", "thumbUrlCache", "rememberThumbUrl", "localImageUrlAvailable", "URL", "thumbKeyOf", `${app.slice(start, end)}; return hydrateArtworkThumbnailCache;`)(
    window, thumbUrlCache, rememberThumbUrl, value => liveUrls.has(value), { createObjectURL: () => "blob:progressive" }, () => "poster"
  );
  const item = { id: "artwork-progressive" };
  let notified = 0;
  const pending = hydrate(item, () => notified++);
  while (!deliver) await new Promise(resolve => setImmediate(resolve));
  deliver("cover-a", blob);
  assert.equal(item.localImageData.image, "blob:progressive", "the first hit is usable before the batch settles");
  assert.equal(notified, 1);
  finish();
  assert.equal(await pending, 1);

  const loadDetails = app.slice(app.indexOf("async function loadDetails("), app.indexOf("// ----", app.indexOf("async function loadDetails(")));
  assert.doesNotMatch(loadDetails, /hydrateArtworkThumbnailCache\(item\)/, "Details must not launch a duplicate direct hydration beside the queue");
  assert.match(app, /hydrateArtworkThumbnailCache\(item, \(\) => scheduleDetailArtworkRender\(item\)\)/);
});

test("lazy season expansion renders only the selected episode panel", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const details = fs.readFileSync(path.join(__dirname, "..", "frontend/pages/details.js"), "utf8");
  assert.match(app, /detailSeason: season, detailSeasonSection: section, detailSeasonOnly: true/);
  assert.match(details, /if \(context\.detailSeasonOnly\) return renderLazyEpisodeSeason\(\)/);
  assert.match(details, /const rows = section\.items\.filter\(row => String\(row\.season\) === String\(context\.detailSeason\)\);[\s\S]*?return episodeGuide\(section, rows, watchedIds, !detailPreview, seasonItem, sectionIndex/);
});

test("Discover saves a new row before sync and saves full details before episode images", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const backend = fs.readFileSync(path.join(__dirname, "..", "frontend/backend/app.js"), "utf8");
  const saveStart = backend.indexOf("async function saveLibraryItemToIDB(item, state = {})");
  const saveEnd = backend.indexOf("\n  async function ", saveStart + 1);
  assert.ok(saveStart >= 0 && saveEnd > saveStart, "single-item persistence helper is present");
  assert.match(backend.slice(saveStart, saveEnd), /await window\.SplitAppIDB\.saveSome\(\{ changed: \[stored\]/);
  const add = app.slice(app.indexOf("function addDiscoverResult("), app.indexOf("// Keep the best value per fact", app.indexOf("function addDiscoverResult(")));
  assert.match(add, /const initialWrite = saveLibraryItemToIDB\(item\);[\s\S]{0,400}hydrateSavedItem\(item\)/);
  const hydrate = app.slice(app.indexOf("async function hydrateOne("), app.indexOf("// Restore sync:", app.indexOf("async function hydrateOne(")));
  assert.match(hydrate, /if \(initialWrite\) await initialWrite;[\s\S]{0,500}await window\.SplitAppDetails\.load/);
  assert.match(hydrate, /SplitAppDetails\.load\(item, \{ \.\.\.detailSettings\(\), librarySync: true, \.\.\.\(fastMovieSync \? \{ background: true \} : \{\}\) \}\)/);
  assert.match(hydrate, /applyLoadedMetadata\(item, loaded, \{ queueArtwork: false \}\);\s*(?:if \(fastMovieSync\) item\.fastDetailsPending = true;\s*)?await saveLibraryItemToIDB\(item\);\s*item\.fullDetailsAt = Date\.now\(\)/);
  assert.match(hydrate, /await window\.SplitAppIDB\.getDetails\(item\.id\)[\s\S]{0,100}Title details could not be saved on this device/);
  assert.ok(hydrate.indexOf("await saveLibraryItemToIDB(item)") < hydrate.indexOf("cacheEpisodeThumbnails?.(item"), "explicit artwork sync starts only after full details are persisted");
});


test("thumbnail cache read failures are counted for retry instead of treated as uncached rows", async () => {
  const window = { SplitAppIDB: { getThumbs: async () => { throw new Error("database unavailable"); }, putThumbs: async () => {} } };
  const block = source.slice(start, end).replace(/\n  async function syncFolderTree\([\s\S]*$/, "");
  const cache = new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", `${block}\nreturn cacheEpisodeThumbnails;`)(
    { key: "screenmark" }, "all", window, async () => ({ base64Content: "AQID", mimeType: "image/webp" }), global.atob, Blob, Uint8Array, setTimeout
  );
  const result = await cache({ id: "show-db-failed", cachedDetails: { sections: [{ kind: "episodes", items: [{ id: "ep", image: "https://img.test/ep.jpg" }] }] } });
  assert.deepEqual(result, { cached: 0, total: 1, failed: 1 });
});


test("overlay Retry is handled outside the page-content click delegate", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  assert.match(app, /#sync-overlay \[data-setup-download-retry\][\s\S]{0,100}retryDownloadButton\(overlayRetry\)/);
  assert.match(app, /function retryDownloadButton\(button\)/);
});

test("startup thumbnail cleanup preserves episode blobs for live library titles and prunes deleted titles", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const block = app.match(/const isLiveEpisodeThumbKey = \(key, liveItemIds\) => \{[\s\S]*?\n  \};/)?.[0];
  assert.ok(block, "cleanup predicate is present");
  const predicate = new Function("window", "config", `${block}; return isLiveEpisodeThumbKey;`)({ SplitAppBackend: { key: "screenmark" } }, { key: "screenmark" });
  const live = new Set(["show-live"]);
  assert.equal(predicate("screenmark:episode:show-live:ep:with:colons", live), true);
  assert.equal(predicate("screenmark:episode:show-deleted:ep-1", live), false);
  assert.equal(predicate("show-live:p", live), false, "ordinary poster entries keep their existing live-key check");
  assert.match(app, /filter\(key => !liveKeys\.has\(key\) && !isLiveEpisodeThumbKey\(key, liveItemIds\) && !isLiveArtworkThumbKey\(key, liveItemIds\)\)/);
});

test("artwork sync persists poster, backdrop, and detail gallery images with stable paths", async () => {
  const collectStart = source.indexOf("  function collectAllImageCandidates(item) {");
  const collectEnd = source.indexOf("\n  function itemFingerprint(", collectStart);
  const artworkStart = source.indexOf("  async function cacheArtwork(");
  const artworkEnd = source.indexOf("\n  async function syncFolderTree(", artworkStart);
  const writes = [], artworkWrites = [], saved = new Map(), savedArtwork = new Map();
  const window = { SplitAppIDB: {
    getThumbs: async entries => entries.filter(([key, sig]) => saved.get(key)?.sig === sig).map(([key]) => [key, saved.get(key).blob]),
    putThumbs: async entries => { writes.push(...entries); entries.forEach(([key, sig, blob]) => saved.set(key, { sig, blob })); },
    getDetailArtwork: async entries => entries.filter(([key, sig]) => savedArtwork.get(key)?.sig === sig).map(([key]) => [key, savedArtwork.get(key).blob]),
    putDetailArtwork: async entries => { artworkWrites.push(...entries); entries.forEach(([key, sig, blob]) => savedArtwork.set(key, { sig, blob })); }
  } };
  const code = `${source.slice(collectStart, collectEnd)}\n${source.slice(artworkStart, artworkEnd)}\nreturn { cacheArtwork, artworkCacheEntries };`;
  const mapLimited = async (rows, limit, callback) => Promise.all(rows.map(callback));
  const { cacheArtwork, artworkCacheEntries } = new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", "mapLimited", code)(
    { key: "screenmark" }, "all", window, async () => ({ base64Content: "AQID", mimeType: "image/webp" }), global.atob, Blob, Uint8Array, setTimeout, mapLimited
  );
  const item = { id: "show-1", image: "https://img.test/poster.jpg", localThumbnailData: "blob:already-hydrated", thumbnailPath: "posters/show.webp", backdrop: "https://img.test/backdrop.jpg", cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: "https://img.test/shot.jpg" }] }] } };
  const result = await cacheArtwork(item);
  const entries = artworkCacheEntries(item);
  assert.deepEqual(result, { cached: 3, total: 3, failed: 0 });
  assert.equal(writes.length, 3);
  assert.equal(artworkWrites.length, 3);
  assert.ok(entries.every(row => row.stableKey.startsWith("screenmark:detail-art:show-1:")));
  const poster = entries.find(row => row.key === "show-1:p");
  assert.equal(poster.signature, item.image, "download source remains the poster URL");
  assert.equal(poster.cacheSignature, item.thumbnailPath, "detail and grid use the same local poster row signature");
  assert.equal(writes.find(row => row[0] === "show-1:p")[1], item.thumbnailPath);
  assert.ok(entries.some(row => row.paths.some(path => path.join(".") === "backdrop")));
  assert.ok(entries.some(row => row.paths.some(path => path.join(".").endsWith("items.0.image"))));
});

test("artwork sync advances past stalled images and reports IndexedDB batch failures", async () => {
  const collectStart = source.indexOf("  function collectAllImageCandidates(item) {");
  const collectEnd = source.indexOf("\n  function itemFingerprint(", collectStart);
  const artworkStart = source.indexOf("  async function cacheArtwork(");
  const artworkEnd = source.indexOf("\n  async function syncFolderTree(", artworkStart);
  const window = { SplitAppIDB: { getThumbs: async () => [], putThumbs: async () => {}, getDetailArtwork: async () => [], putDetailArtwork: async () => {} } };
  const code = `${source.slice(collectStart, collectEnd)}\n${source.slice(artworkStart, artworkEnd)}\nreturn cacheArtwork;`;
  const mapLimited = async (rows, limit, callback) => Promise.all(rows.map(callback));
  const makeCache = makeThumbnail => new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", "mapLimited", code)(
    { key: "screenmark" }, "all", window, makeThumbnail, global.atob, Blob, Uint8Array,
    callback => { queueMicrotask(callback); return 1; }, mapLimited
  );
  const item = { id: "stalled-artwork", image: "https://img.test/poster.jpg" };
  const progress = [];
  const result = await makeCache(() => new Promise(() => {}))(item, value => progress.push(value));
  assert.deepEqual(result, { cached: 0, total: 1, failed: 1 });
  assert.deepEqual(progress.at(-1), { status: "artwork", total: 1, completed: 1, cached: 0, failed: 1 });

  window.SplitAppIDB.getThumbs = async () => { throw new Error("IndexedDB unavailable"); };
  const failedBatchProgress = [];
  const failedBatch = await makeCache(async () => ({ base64Content: "AQID", mimeType: "image/webp" }))(item, value => failedBatchProgress.push(value));
  assert.deepEqual(failedBatch, { cached: 0, total: 1, failed: 1 });
  assert.deepEqual(failedBatchProgress.at(-1), { status: "artwork", total: 1, completed: 1, cached: 0, failed: 1 });
});

test("temporary cache clear preserves persistent IndexedDB artwork; explicit image clear removes it", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const clear = app.slice(app.indexOf("async function clearAppCaches(kind)"), app.indexOf("async function clearLogcat()"));
  assert.match(clear, /if \(kind === "images" \|\| kind === "temporary"\)[\s\S]*thumbUrlCache\.clear\(\)/);
  assert.match(clear, /if \(kind === "images"\)\s*\{\s*await window\.SplitAppIDB\?\.clearThumbs/);
  assert.match(clear, /clearDetailArtwork/);
  assert.doesNotMatch(clear.slice(clear.indexOf("if (kind === \"temporary\")")), /clearThumbs/);
});

test("Android watchlist images request their persistent poster or episode cache key", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const profile = fs.readFileSync(path.join(__dirname, "..", "frontend/pages/profile.js"), "utf8");
  assert.match(app, /function imageMarkup\(item, source, alt = "", fallback = "", className = "", episode = null, cacheOwner = item, localOnly = false, localFetchScope = ""\)/);
  assert.match(app, /data-local-episode-id=.*data-local-cache-signature=/);
  assert.match(app, /style="visibility:hidden"/);
  assert.doesNotMatch(app, /useLocalThumb \? " hidden"/);
  assert.match(app, /const episodeThumbKeyOf = \(item, episodeId\) => `\$\{window\.SplitAppBackend\?\.key \|\| config\.key\}:episode:/);
  assert.match(profile, /imageMarkup\(item, thumb, "", fallback, "", episode, item, localOnly, localFetchScope\)/);
  assert.match(profile, /imageMarkup\(null, landscape, "", fallback, "watchlist-landscape-image", null, item, localOnly, localFetchScope\)/);
  assert.match(app, /cachedThumbUrlsProgressively\(batch\.map\(record => \[record\.key, record\.signature\]\)/);
  assert.match(app, /window\.SplitAppIDB\?\.getThumbsProgressive/);
  const drain = app.slice(app.indexOf("async function drainDeferredImages"), app.indexOf("function activateDeferredImage"));
  assert.match(drain, /const episodeRecords = slow\.filter\(record => record\.episodeId\)/);
  assert.match(drain, /loadItemImages\?\.\(item, \{ sources, cacheOnly: true \}\)/);
  assert.match(drain, /loadItemImages\?\.\(item, \{ sources \}\)/);
});

test("profile data URLs already backed by the thumbnail cache render as deferred object URLs", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const imageMarkup = app.slice(app.indexOf("  function imageMarkup("), app.indexOf("  window.SplitAppImageMarkup = imageMarkup"));
  assert.match(imageMarkup, /inlineLocalImage[\s\S]*?localFetchScope === "profile"/);
  assert.match(imageMarkup, /source !== cacheOwner\.customCover/);
  assert.match(imageMarkup, /inlineArtworkEntry \? "" : sized/);
  assert.match(imageMarkup, /inlineArtworkEntry \? "" : fullAttr/);
  assert.match(imageMarkup, /localCacheKey = episode\?\.id != null \? episodeThumbKeyOf\(cacheOwner, episode\.id\) : localEntry\?\.key/);
});

test("deferred images never assign remote URLs while the device is offline", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("  function finishDeferredImage(image, source) {");
  const end = app.indexOf("\n  async function drainDeferredImages()", start);
  assert.ok(start >= 0 && end > start);
  const code = `${app.slice(start, end)}\nreturn finishDeferredImage;`;
  const finish = new Function("navigator", "window", code)({ onLine: false }, { SplitAppDiscovery: { imageUrl: value => value } });
  const image = {
    isConnected: true, dataset: {}, hidden: false, style: {},
    closest: () => null, addEventListener() { this.listenerAdded = true; }
  };
  finish(image, "https://images.example/poster.jpg");
  assert.equal(image.src, undefined);
  assert.equal(image.hidden, true);
  const local = { ...image, dataset: {}, hidden: false, style: {}, closest: () => null };
  finish(local, "blob:local-artwork");
  assert.equal(local.src, "blob:local-artwork");
  const onlineLocalOnly = { ...image, dataset: { localOnly: "true" }, hidden: false, style: {}, closest: () => null };
  const finishOnline = new Function("navigator", "window", code)({ onLine: true }, { SplitAppDiscovery: { imageUrl: value => value } });
  finishOnline(onlineLocalOnly, "https://images.example/profile.jpg");
  assert.equal(onlineLocalOnly.src, undefined);
  assert.equal(onlineLocalOnly.hidden, true);
});

test("visible detail images race remote artwork while checking the durable thumbnail cache", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const start = app.indexOf("  function activateDeferredImage(image) {");
  const end = app.indexOf("\n  function observeDeferredImages", start);
  const activate = app.slice(start, end);
  assert.match(activate, /const localOnly = image\.dataset\.localOnly === "true"/);
  assert.match(activate, /page === "details" && image\.loading === "eager" && !localOnly && navigator\.onLine && \/\^https\?:\/i\.test\(online\)\) finishDeferredImage\(image, online\)/);
  assert.ok(activate.indexOf("if (warm) { finishDeferredImage(image, warm); return; }") < activate.indexOf("race the remote rendition"));
});

test("visible detail artwork starts its bounded cache lookup without waiting for another observer delivery", () => {
  const app = fs.readFileSync("frontend/app.js", "utf8");
  const start = app.indexOf("function observeDeferredImages"), observe = app.slice(start, app.indexOf("function activateDeferredImage", start));
  assert.match(observe, /page === "details" && image\.loading === "eager"\) \{ activateDeferredImage\(image\); return; \}/);
  assert.ok(observe.indexOf("page === \"details\" && image.loading === \"eager\"") < observe.indexOf("deferredObserver.observe(image)"), "visible images are activated before the fallback observer subscription");
});

test("startup backfills missing title artwork for previously saved movies and series", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "frontend/app.js"), "utf8");
  const backend = fs.readFileSync(path.join(__dirname, "..", "frontend/backend/app.js"), "utf8");
  const resume = app.slice(app.indexOf("function resumeSavedDownload("), app.indexOf("function pumpHydrateQueue(", app.indexOf("function resumeSavedDownload(")));
  const hydrate = app.slice(app.indexOf("async function hydrateOne("), app.indexOf("// Restore sync:", app.indexOf("async function hydrateOne(")));
  assert.match(resume, /if \(!navigator\.onLine\)/);
  assert.match(resume, /item\.category !== "series" \|\| prefs\.imageStorage !== "all"/);
  assert.match(resume, /cacheEpisodeThumbnails/);
  assert.match(hydrate, /cacheArtwork/);
  assert.match(hydrate, /cacheEpisodeThumbnails/);
  assert.match(backend, /async function cacheArtwork\([\s\S]*?syncFolderArtwork\(item\)/);
  assert.match(app, /const unfinished = \["queued", "running"\]\.includes\(restored\.status\)[\s\S]*item\.category === "series" && prefs\.imageStorage === "all"/);
});

test("posters-only image storage still persists the cover and backdrop but skips gallery art", async () => {
  const collectStart = source.indexOf("  function collectAllImageCandidates(item) {");
  const collectEnd = source.indexOf("\n  function itemFingerprint(", collectStart);
  const artworkStart = source.indexOf("  async function cacheArtwork(");
  const artworkEnd = source.indexOf("\n  async function syncFolderTree(", artworkStart);
  const writes = [], artworkWrites = [];
  const window = { SplitAppIDB: {
    getThumbs: async () => [], putThumbs: async rows => writes.push(...rows),
    getDetailArtwork: async () => [], putDetailArtwork: async rows => artworkWrites.push(...rows)
  } };
  const code = `${source.slice(collectStart, collectEnd)}\n${source.slice(artworkStart, artworkEnd)}\nreturn { cacheArtwork };`;
  const mapLimited = async (rows, limit, callback) => Promise.all(rows.map(callback));
  const { cacheArtwork } = new Function("app", "imageStorage", "window", "makeThumbnail", "atob", "Blob", "Uint8Array", "setTimeout", "mapLimited", code)(
    { key: "screenmark" }, "posters", window, async () => ({ base64Content: "AQID", mimeType: "image/webp" }), global.atob, Blob, Uint8Array, setTimeout
    , mapLimited
  );
  const item = { id: "posters-only", image: "https://img.test/poster.jpg", backdrop: "https://img.test/backdrop.jpg", cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: "https://img.test/shot.jpg" }] }] } };
  const result = await cacheArtwork(item);
  assert.equal(result.total, 2);
  assert.deepEqual(writes.map(row => row[0]).sort(), ["posters-only:p", "screenmark:art:posters-only:backdrop"].sort());
  assert.equal(artworkWrites.length, 2);
});
