"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const window = {
  SplitAppLibrary: {
    episodeInfo: () => ({
      next: { id: "ep-205", season: 2, number: 5, title: "Next episode", image: "https://img.example/episode.jpg", airdate: "2020-01-01" },
      done: 4,
      total: 10
    })
  }
};
vm.runInNewContext(fs.readFileSync(path.join(root, "frontend/pages/profile.js"), "utf8"), vm.createContext({ window }));

test("watchlist poster view renders poster-only tiles with a progress bar and no episode pill or title", () => {
  window.SplitAppPages["profile-cover"]({ items: [], prefs: {}, esc: value => String(value), isLocalImageUrlAvailable: url => url !== "blob:revoked" });
  const html = window.SplitAppPages["series-watchlist"]({
    items: [{ id: "show-1", title: "Example Show", category: "series", status: "In Progress", progress: 4, image: "https://img.example/poster.jpg" }],
    esc: value => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    roles: { active: "In Progress", done: "Completed", queued: "Watchlist", hold: "On Hold" },
    watchlistView: "posters"
  });

  assert.match(html, /watchlist-content is-posters/);
  assert.match(html, /watchlist-card is-poster-view/);
  assert.match(html, /src="https:\/\/img\.example\/poster\.jpg"/);
  assert.doesNotMatch(html, /src="https:\/\/img\.example\/episode\.jpg"/);
  assert.doesNotMatch(html, /watchlist-poster-episode/);
  assert.doesNotMatch(html, /watchlist-poster-title/);
  assert.doesNotMatch(html, /watchlist-poster-progress-count/);
  assert.match(html, /watchlist-poster-bar[^>]*><i[^>]*width:40%/);
});

test("watchlist poster CSS defines a portrait grid and overlays instead of list rows", () => {
  const css = fs.readFileSync(path.join(root, "frontend/styles/demo-pages.css"), "utf8");
  assert.match(css, /\.watchlist-content\.is-posters \.watchlist-section \{ grid-template-columns: repeat\(auto-fill,minmax\(108px,1fr\)\)/);
  assert.match(css, /\.watchlist-card\.is-poster-view \{[^}]*aspect-ratio: 2 \/ 3/s);
  assert.match(css, /\.watchlist-poster-episode/);
  assert.match(css, /\.watchlist-poster-progress > i/);
});

test("profile cover images keep their title owner so Android can load local backdrop blobs", () => {
  const source = fs.readFileSync(path.join(root, "frontend/pages/profile.js"), "utf8");
  assert.match(source, /imageMarkup\(landscape \? null : item, art \|\| request, `\$\{item\.title\} cover`, fallback, "", null, item, true\)/);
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
  assert.ok(source.includes("else if (!localOnly && /^https?:/i.test(record.online) && navigator.onLine) finishDeferredImage(record.image, record.online)"));
  assert.match(source, /artworkEntry\?\.cacheSignature \|\| artworkEntry\?\.signature/);
});
