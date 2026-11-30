"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
test("late native restore preserves scroll position on movies, shows and favorite grids", () => {
  assert.match(app, /function renderKeepingCollectionScroll\(\)[\s\S]*?\["series", "movies", "series-favorites", "movie-favorites"\]\.includes\(page\)/);
  assert.match(app, /window\.scrollTo\(\{ top, behavior: "instant" \}\);\s*scheduleVirtualUpdate\(\);/);
  assert.match(app, /if \(libraryStamp\(\) !== before\) \{ applyPreferences\(\); renderKeepingCollectionScroll\(\); \}/);
});
