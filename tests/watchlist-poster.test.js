"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
let episodeInfoCalls = 0;
const window = {
  SplitAppLibrary: {
    episodeInfo: () => { episodeInfoCalls++; return ({
      next: { id: "ep-205", season: 2, number: 5, title: "Next episode", image: "https://img.example/episode.jpg", airdate: "2020-01-01" },
      done: 4,
      total: 10
    }); }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(root, "frontend/pages/profile.js"), "utf8"), vm.createContext({ window }));

test("watchlist poster view renders poster-only tiles with a progress bar and no episode pill or title", () => {
  window.SplitAppPages["profile-cover"]({ items: [], prefs: {}, esc: value => String(value), isLocalImageUrlAvailable: url => url !== "blob:revoked" });
  const imageCalls = [], imageMarkup = (...args) => {
    imageCalls.push(args);
    return `<img data-source="${args[1]}" data-local-only="${args[7]}" data-local-fetch-scope="${args[8] || ""}">`;
  };
  const html = window.SplitAppPages["series-watchlist"]({
    items: [{ id: "show-1", title: "Example Show", category: "series", status: "In Progress", progress: 4, image: "https://img.example/poster.jpg" }],
    esc: value => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "posters",
    imageMarkup
  });

  assert.match(html, /watchlist-content is-posters/);
  assert.match(html, /watchlist-card is-poster-view/);
  assert.match(html, /data-source="https:\/\/img\.example\/poster\.jpg"/);
  assert.match(html, /data-local-only="true" data-local-fetch-scope="series-watchlist"/);
  assert.equal(imageCalls[0][8], "series-watchlist");
  assert.doesNotMatch(html, /src="https:\/\/img\.example\/episode\.jpg"/);
  assert.doesNotMatch(html, /watchlist-poster-episode/);
  assert.doesNotMatch(html, /watchlist-poster-title/);
  assert.doesNotMatch(html, /watchlist-poster-progress-count/);
  assert.match(html, /watchlist-poster-bar[^>]*><i[^>]*width:40%/);
});

test("series watchlist card backdrops use the title artwork key, not the next-episode thumbnail key", () => {
  const calls = [], imageMarkup = (...args) => {
    calls.push(args);
    return `<img class="${args[4]}" data-episode-key="${args[5]?.id || ""}" data-scope="${args[8] || ""}">`;
  };
  window.SplitAppPages["series-watchlist"]({
    items: [{ id: "show-card", title: "Example Show", category: "series", status: "In Progress", updatedAt: Date.now(), progress: 3,
      image: "https://img.example/poster.jpg", localPortraitData: "data:image/jpeg;base64,AA==", backdrop: "https://img.example/backdrop.jpg", localLandscapeData: "data:image/jpeg;base64,BB==" }],
    esc: value => String(value),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "cards",
    imageMarkup
  });
  const backdropCall = calls.find(args => args[4] === "watchlist-landscape-image");
  assert.ok(backdropCall, "card view requests the landscape artwork");
  assert.equal(backdropCall[5], null, "backdrops must not be keyed as episode stills");
  assert.equal(backdropCall[8], "series-watchlist");
});

test("series watchlist computes episode progress once per title and reuses it while sorting and rendering cards", () => {
  episodeInfoCalls = 0;
  const items = Array.from({ length: 12 }, (_, index) => ({ id: `series-${index}`, title: `Series ${index}`, year: 2020, category: "series", status: "In Progress", progress: index % 5, updatedAt: Date.now() - index }));
  const html = window.SplitAppPages["series-watchlist"]({
    items,
    esc: value => String(value),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "list",
    imageMarkup: () => ""
  });
  assert.equal((html.match(/data-watchlist-root=/g) || []).length, 8);
  assert.equal(episodeInfoCalls, items.length);
});

test("movie watchlist poster and backdrop use the movie local-art scope", () => {
  const calls = [], imageMarkup = (...args) => {
    calls.push(args);
    return `<img class="${args[4]}" data-scope="${args[8] || ""}">`;
  };
  window.SplitAppPages["movie-watchlist"]({
    items: [{ id: "movie-card", title: "Example Movie", category: "movie", status: "Watching", updatedAt: Date.now(),
      image: "https://img.example/poster.jpg", localPortraitData: "data:image/jpeg;base64,AA==", backdrop: "https://img.example/backdrop.jpg", localLandscapeData: "data:image/jpeg;base64,BB==" }],
    esc: value => String(value),
    roles: { active: "Watching", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "cards",
    imageMarkup
  });
  const posterCall = calls.find(args => args[4] === "" && args[5]?.title === "Ready to watch");
  const backdropCall = calls.find(args => args[4] === "watchlist-landscape-image");
  assert.ok(posterCall, "movie card requests poster artwork");
  assert.ok(backdropCall, "movie card requests landscape artwork");
  assert.equal(posterCall[8], "movie-watchlist");
  assert.equal(backdropCall[5], null, "backdrop uses title art cache key");
  assert.equal(backdropCall[8], "movie-watchlist");
});

test("large watchlists render a smaller first batch and keep the rest reachable through Show more", () => {
  const items = Array.from({ length: 50 }, (_, index) => ({
    id: `show-${index}`, title: `Show ${index}`, category: "series", status: "Watchlist", createdAt: index + 1
  }));
  const context = {
    items,
    esc: value => String(value),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "list"
  };
  const render = () => window.SplitAppPages["series-watchlist"](context);
  const first = render();
  assert.equal((first.match(/data-watchlist-root=/g) || []).length, 8);
  assert.match(first, /Show more · 8 of 50/);
  window.SplitAppPages.loadMoreWatchlist("series|watchlist|Watching");
  const expanded = render();
  assert.equal((expanded.match(/data-watchlist-root=/g) || []).length, 16);
  assert.match(expanded, /Show more · 16 of 50/);
});

test("watchlist reuses derived filtering and duplicate-title progress ordering until the library revision changes", () => {
  episodeInfoCalls = 0;
  const items = Array.from({ length: 50 }, (_, index) => ({
    id: `cached-show-${index}`, title: `Cached Show ${index}`, category: "series", status: "In Progress", createdAt: index + 1
  }));
  const context = {
    items, dataRevision: 1, esc: value => String(value),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" }, watchlistView: "list"
  };
  const render = () => window.SplitAppPages["series-watchlist"](context);
  const first = render(), firstCalls = episodeInfoCalls;
  assert.ok(firstCalls >= items.length);
  episodeInfoCalls = 0;
  assert.equal(render(), first);
  assert.equal(episodeInfoCalls, 0, "same library revision reuses derived status/progress work");
  context.dataRevision++;
  render();
  assert.ok(episodeInfoCalls >= items.length, "a library mutation invalidates cached derivations");
});

test("local image misses use bounded reads, chunked cache writes, and per-image updates", () => {
  const app = fs.readFileSync(path.join(root, "frontend/app.js"), "utf8");
  const start = app.indexOf("const slow = [], localBatchRecords = [];");
  const end = app.indexOf("// Other local-only surfaces", start);
  assert.ok(start >= 0 && end > start, "scoped local pages have an isolated local-art pipeline");
  const flow = app.slice(start, end);
  assert.match(flow, /const concurrency = nativeAndroid[\s\S]*?\? 2 : 4/);
  assert.match(flow, /const chunkSize = concurrency \* 2/);
  assert.match(flow, /grouped\.get\(id\)\.push\(record\)/);
  assert.match(flow, /sources, cacheOnly: true/);
  assert.match(flow, /mapPool\(groups, concurrency/);
  assert.match(flow, /SplitAppIDB\?\.putThumbs\?\.\(writes\)/);
  assert.match(app, /data-art-mode="\$\{artMode\}"/);
  assert.match(flow, /resolved\.forEach\(\(\{ record, local \}\) => finishDeferredImage\(record\.image, local \|\|/);
  assert.match(flow, /finishDeferredImage\(record\.image, record\.online\);[\s\S]*?localBatchRecords\.push\(record\)/);
  assert.match(flow, /local \|\| \(navigator\.onLine && !hasSavedArtwork\(record\.image\.dataset\.localItemId\) && \(record\.image\.dataset\.localOnly !== "true" \|\| listScopes\.includes\(record\.image\.dataset\.localFetchScope\)\)/);
  assert.doesNotMatch(flow, /\brender\s*\(/, "artwork completion must not rebuild the watchlist");
});

test("watchlist poster CSS defines a portrait grid and overlays instead of list rows", () => {
  const css = fs.readFileSync(path.join(root, "frontend/styles/demo-pages.css"), "utf8");
  assert.match(css, /\.watchlist-content\.is-posters \.watchlist-section \{ grid-template-columns: repeat\(auto-fill,minmax\(108px,1fr\)\)/);
  assert.match(css, /\.watchlist-card\.is-poster-view \{[^}]*aspect-ratio: 2 \/ 3/s);
  assert.doesNotMatch(css, /\.watchlist-poster-episode|\.watchlist-poster-progress/, "no demo-pages CSS for overlays the markup never renders");
});

test("profile cover images keep their title owner so Android can load local backdrop blobs", () => {
  const source = fs.readFileSync(path.join(root, "frontend/pages/profile.js"), "utf8");
  assert.match(source, /imageMarkup\(landscape \? null : item, art \|\| request, `\$\{item\.title\} cover`, fallback, landscape \? "profile-cover-image" : "profile-poster-image", null, item, true, localFetchScope\)/);
});

test("profile poster falls back when its cached blob URL has been revoked", () => {
  const source = fs.readFileSync(path.join(root, "frontend/pages/profile.js"), "utf8"), window = { SplitAppPages: {}, SplitAppLibrary: { episodeInfo: () => null } };
  vm.runInNewContext(source, vm.createContext({ window, URL: { createObjectURL: () => "blob:fresh" } }));
  const item = { id: "stale", title: "Stale art", category: "series", status: "In Progress", customCover: "blob:revoked", localThumbnailData: "blob:revoked", image: "https://img.example/saved.jpg", localPortraitData: "data:image/jpeg;base64,AA==" };
  window.SplitAppPages.profile({ items: [], esc: value => String(value), prefs: {}, config: {}, isLocalImageUrlAvailable: url => url !== "blob:revoked" });
  const html = window.SplitAppPages.profile({ items: [item], esc: value => String(value), prefs: {}, config: {}, isLocalImageUrlAvailable: url => url !== "blob:revoked" });
  assert.match(html, /data:image\/jpeg;base64,AA==/);
  assert.doesNotMatch(html, /blob:revoked/);
  const collection = window.SplitAppPages.series({ items: [item], esc: value => String(value), config: { categories: [{ key: "series", statuses: [] }] }, roles: {}, imageMarkup: (owner, src) => `<img src="${src}">`, isLocalImageUrlAvailable: url => url !== "blob:revoked" });
  assert.match(collection, /data:image\/jpeg;base64,AA==/);
  assert.doesNotMatch(collection, /blob:revoked/);
});

test("Android poster cache misses paint online artwork without waiting on saved-folder storage", () => {
  const source = fs.readFileSync(path.join(root, "frontend/app.js"), "utf8");
  assert.match(source, /else if \(\(!localOnly \|\| \[[^\]]*\]\.includes\(record\.image\.dataset\.localFetchScope\)\) && !hasSavedArtwork\(record\.image\.dataset\.localItemId\) && \/\^https\?:\/i\.test\(record\.online\) && navigator\.onLine\) \{\s*finishDeferredImage\(record\.image, record\.online\);/);
  assert.match(source, /localEntry\?\.cacheSignature \|\| localEntry\?\.signature/);
});
