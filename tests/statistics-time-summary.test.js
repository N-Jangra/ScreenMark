"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/statistics.js"), "utf8");
const window = {};
vm.runInNewContext(source, vm.createContext({ window, Map, Set, Number, String, Array, Math, Date, Intl, JSON }));
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const items = [
  { id: "show", title: "Tracked show", category: "series", status: "In Progress", progress: 1583, goal: 2000, facts: { episodeCount: 2000, runtimeMinutes: 60 } },
  { id: "movie", title: "Completed movie", category: "movie", status: "Completed", progress: 45360, goal: 45360, facts: { runtimeMinutes: 45360, totalMinutes: 45360 } }
];
const context = statsCategory => ({
  items, history: [], config: { nounPlural: "titles", categories: [{ key: "series", unit: "episodes" }, { key: "movie", unit: "minutes" }] },
  prefs: {}, esc, roles: { done: "Completed", active: "In Progress" }, statsCategory
});

test("Statistics Shows selector displays only tracked series time with its data-derived duration", () => {
  const html = window.SplitAppPages.statistics(context("series"));
  assert.match(html, /data-stats-category="series">Shows/);
  assert.match(html, /Series time/);
  assert.match(html, /<strong>2<\/strong><small>MONTHS<\/small><\/span><span class="profile-time-value"><strong>5<\/strong><small>DAYS<\/small><\/span><span class="profile-time-value"><strong>23<\/strong><small>HOURS/);
  assert.match(html, /Based on tracked episode progress/);
  assert.doesNotMatch(html, /Movie time/);
});

test("Statistics Movies selector displays only completed movie time with its data-derived duration", () => {
  const html = window.SplitAppPages.statistics(context("movie"));
  assert.match(html, /data-stats-category="movie">Movies/);
  assert.match(html, /Movie time/);
  assert.match(html, /<strong>1<\/strong><small>MONTHS<\/small><\/span><span class="profile-time-value"><strong>1<\/strong><small>DAYS<\/small><\/span><span class="profile-time-value"><strong>12<\/strong><small>HOURS/);
  assert.match(html, /Based on completed movies and saved progress/);
  assert.doesNotMatch(html, /Series time/);
});
