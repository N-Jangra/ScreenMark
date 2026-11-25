"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/profile.js"), "utf8");
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const makePages = () => {
  const window = {};
  vm.runInContext(source, vm.createContext({ window, Intl, Date, Map, Set, WeakMap, Object, Array, String, Number, Math, JSON }));
  return window.SplitAppPages;
};
const context = items => ({
  items,
  esc,
  dataRevision: 1,
  roles: { done: "Completed" },
  config: { categories: [{ key: "series", statuses: ["Completed", "Watchlist"] }] }
});

test("Series Favorites has a working, accessible remove-heart on saved favorites", () => {
  const pages = makePages();
  const html = pages["series-favorites"](context([{ id: "saved", title: "Saved Show", category: "series", favorite: true, status: "Completed" }]));
  assert.match(html, /class="profile-fav-heart is-active" data-action="toggle-favorite" data-id="saved" aria-label="Remove Saved Show from favorites" aria-pressed="true"/);
});

test("empty Series Favorites picker keeps add-hearts on local library candidates", () => {
  const pages = makePages();
  const html = pages["series-favorites"](context([{ id: "candidate", title: "Candidate Show", category: "series", favorite: false, status: "Watchlist" }]));
  assert.match(html, /class="profile-fav-heart" data-action="toggle-favorite" data-id="candidate" aria-label="Add Candidate Show to favorites" aria-pressed="false"/);
});

test("ordinary Shows collection does not add favorite controls", () => {
  const pages = makePages();
  const html = pages.series(context([{ id: "show", title: "Saved Show", category: "series", favorite: true, status: "Completed" }]));
  assert.doesNotMatch(html, /profile-fav-heart/);
});

test("Shows and Series Favorites expose an independent collection search field", () => {
  const pages = makePages();
  const rows = [{ id: "s1", title: "Only Murders", category: "series", favorite: false, status: "Watchlist" }];
  const shows = pages.series(context(rows));
  const favorites = pages["series-favorites"](context(rows));
  assert.match(shows, /data-collection-search="series\|false"[^>]*placeholder="Search shows"/);
  assert.match(favorites, /data-collection-search="series\|true"[^>]*placeholder="Search show favorites"/);
});
