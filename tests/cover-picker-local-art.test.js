"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const backend = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");
const profileSource = fs.readFileSync(path.join(__dirname, "../frontend/pages/profile.js"), "utf8");
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
test("Change cover paints available art immediately and checks IndexedDB before the selected folder", () => {
  const picker = app.slice(app.indexOf("async function openCoverPicker("), app.indexOf("function openItemActions(", app.indexOf("async function openCoverPicker(")));
  assert.ok(picker.indexOf("paint(immediate, immediate.length < sourceCount); showPopup(dialog)") < picker.indexOf("loadItemImages?.(item, { skipEpisodeStills: true, cacheOnly: true })"));
  assert.ok(picker.indexOf("loadItemImages?.(item, { skipEpisodeStills: true, cacheOnly: true })") < picker.indexOf("loadItemImages?.(item, { skipEpisodeStills: true })"));
  assert.match(backend, /for \(const path of image\.paths \|\| \[\]\) \{\s*if \(!result\[path\.join\("\."\)\]\) result\[path\.join\("\."\)\] = dataUrl;[\s\S]*imageUrl:\$\{candidate\.source\}/);
  assert.match(app, /const add = \(url, \.\.\.paths\) =>/);
  assert.match(app, /if \(src && src !== url\) rows\.push\(\{ url, src \}\)/);
  assert.match(app, /No saved image copy is linked to this title yet/);
  assert.match(app, /Pick a cover already saved on this device/);
});

test("profile title art uses deferred per-image loading without full-page hydration rerenders", () => {
  const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/profile.js"), "utf8");
  assert.match(source, /resolvedScope = scope \|\| \(owner && \["series", "movie"\]\.includes\(owner\.category\) \? "profile" : ""\)/);
  assert.match(source, /editorTitleImage\(item, kind, esc, imageMarkup, "profile-cover"\)/);
  assert.match(app, /localBatchPages = new Set\(\["series-watchlist", "movie-watchlist", "profile", "profile-cover", "series", "movies", "series-favorites", "movie-favorites", "details", "timeline"\]/);
  assert.doesNotMatch(app, /hydrateProfileArt\(content\)/);
  assert.doesNotMatch(app, /function hydrateProfileArt\(/);
});

test("Pick from series and Pick from movies only show titles in the chosen media category", () => {
  const window = {};
  vm.runInNewContext(profileSource, vm.createContext({ window, Intl, Date, Map, Set, WeakMap, Object, Array, String, Number, Math, JSON }));
  const pages = window.SplitAppPages;
  pages.setCoverTab("cover");
  const items = [
    { id: "show", title: "Series title", category: "series", image: "https://img/show.jpg", backdrop: "https://img/show-wide.jpg" },
    { id: "movie", title: "Movie title", category: "movie", image: "https://img/movie.jpg", backdrop: "https://img/movie-wide.jpg" }
  ];
  const series = pages["profile-cover"]({ items, prefs: { profileCoverSource: "pinned-series" }, esc: escapeHtml });
  assert.match(series, /value="pinned-series" checked/);
  assert.match(series, /data-cover-title="cover" data-id="show"/);
  assert.doesNotMatch(series, /data-cover-title="cover" data-id="movie"/);
  const movies = pages["profile-cover"]({ items, prefs: { profileCoverSource: "pinned-movie" }, esc: escapeHtml });
  assert.match(movies, /value="pinned-movie" checked/);
  assert.match(movies, /data-cover-title="cover" data-id="movie"/);
  assert.doesNotMatch(movies, /data-cover-title="cover" data-id="show"/);
});

test("timeline thumbnails participate in bounded local image recovery; statistics uses data-only activity rows", () => {
  const timeline = fs.readFileSync(path.join(__dirname, "../frontend/pages/timeline.js"), "utf8");
  const statistics = fs.readFileSync(path.join(__dirname, "../frontend/pages/statistics.js"), "utf8");
  assert.match(timeline, /"timeline-thumb-image", null, game, true, "timeline"/);
  assert.match(app, /"details", "timeline"\]\)/);
  assert.match(timeline, /\.slice\(0, 120\)/);
  assert.doesNotMatch(statistics, /SplitAppImageMarkup|<img\b/);
});
