"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/discover.js"), "utf8");
const indexHtml = fs.readFileSync(path.join(__dirname, "../frontend/index.html"), "utf8");
const appSource = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const discoverCss = fs.readFileSync(path.join(__dirname, "../frontend/styles/demo-pages.css"), "utf8");

test("Discover suggestions persist per source and category in IndexedDB with a stale offline fallback", () => {
  assert.match(appSource, /discoverSuggestionsStorageKey = `\$\{config\.key\}_discover_suggestions_v1`/);
  assert.match(appSource, /getMetaValue\?\.\(storageKey\)/);
  assert.match(appSource, /typeof window\.SplitAppIDB\?\.setMetaValue === "function"/);
  assert.match(appSource, /const legacyFetchedAt = Date\.parse\(String\(legacy\?\.day \|\| ""\)\)/);
  assert.match(appSource, /version: 1, fetchedAt: legacyFetchedAt, sections: legacy\.sections/);
  assert.match(appSource, /const record = \{ version: 1, fetchedAt: Date\.now\(\), sections \}/);
  assert.match(appSource, /await window\.SplitAppIDB\.setMetaValue\(storageKey, migrated\)/);
  assert.match(appSource, /function cachedDiscoverSections\(record, \{ forceRefresh = false, offline = false, now = Date\.now\(\) \} = \{\}\)/);
  assert.match(appSource, /Math\.max\(0, now - fetchedAt\) < 24 \* 60 \* 60 \* 1000/);
  assert.match(appSource, /return !forceRefresh && \(fresh \|\| offline\) \? record\.sections : null/);
  assert.match(appSource, /Showing saved suggestions from/);
  assert.match(appSource, /else \{ suggestionsCache = null; await loadDiscoverSuggestions\(true\); \}/);
  assert.match(appSource, /setMetaValue\?\.\(`discover-shelf-v1:\$\{cacheKey\}`, record\)/);
});

test("returning from Discover details preserves the query and cached result list", () => {
  assert.match(appSource, /returningToDiscover = previousPage === "details" && nextPage === "discover" && detailReturnPage === "discover"/);
  assert.match(appSource, /page !== "discover" && !\(page === "details" && detailReturnPage === "discover"\) && !returningToDiscover\) \{ discoverSource = ""; discoverQuery = ""; discoverRequestId\+\+; discoverCache = null; \}/);
  assert.match(appSource, /next !== "discover" && !\(next === "details" && detailReturnPage === "discover"\)/);
  assert.match(appSource, /discoverCache && discoverCache\.source === discoverSource && discoverCache\.query === discoverQuery && discoverCache\.category === currentDiscoverCategory\(\)\) paintDiscoverResults/);
});

test("Discover category swipe requires a deliberate horizontal gesture and preserves rail scrolling", () => {
  assert.match(appSource, /const swipeThreshold = swipe\.discover \? 150 : 56/);
  assert.match(appSource, /const directionRatio = swipe\.discover \? 2\.8 : 1\.35/);
  assert.match(appSource, /if \(\(swipe\.stats \|\| swipe\.discover\) && rowCanScroll\(swipe, dx\)\) return/);
});
const window = {};
vm.runInNewContext(source, vm.createContext({ window, String, Array, Number, Object }));

test("Discover result cards show available genre chips and preserve escaped card data", () => {
  const html = window.SplitAppDiscoverCards.card({
    category: "series", title: "A <show>", year: "2024-05-01", image: "https://img.example/poster.jpg",
    rating: 8.2, genres: ["Drama", "Comedy", "Drama"]
  }, 3, { saved: true });
  assert.match(html, /discover-catalog-type[^>]*>SHOW/);
  assert.match(html, /discover-catalog-rating[^>]*>★ 8\.2/);
  assert.match(html, /A &lt;show&gt;/);
  assert.match(html, /discover-catalog-genres[^>]*aria-label="Genres: Drama, Comedy"[^>]*><span>Drama<\/span><span>Comedy<\/span>/);
  assert.doesNotMatch(html, />Drama<\/span><span>Comedy<\/span><span>Drama</);
  assert.match(html, /discover-catalog-add is-saved/);
});

test("Discover loading cards reserve poster, badges, add control, title, year and genre-chip positions", () => {
  const html = window.SplitAppDiscoverCards.loading({ count: 6 });
  assert.match(html, /discover-catalog-grid discover-catalog-loading/);
  assert.equal((html.match(/class="discover-catalog-card"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-skeleton-poster"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-skeleton-type"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-skeleton-rating"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-skeleton-title"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-skeleton-year"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-catalog-genres"/g) || []).length, 6);
  assert.equal((html.match(/<i><\/i><i><\/i>/g) || []).length, 6);
  assert.equal((html.match(/class="discover-catalog-add"/g) || []).length, 6);
  assert.match(html, /aria-hidden="true"/);
});

test("Discover suggestion placeholders retain Latest and Trending shelf headings", () => {
  const html = window.SplitAppDiscoverCards.loading({ sections: [["Latest", 3], ["Trending", 3]] });
  assert.match(html, /discover-catalog-loading-sections/);
  assert.match(html, /<h2>Latest<\/h2>/);
  assert.match(html, /<h2>Trending<\/h2>/);
  assert.equal((html.match(/class="discover-catalog-section"/g) || []).length, 2);
  assert.equal((html.match(/class="discover-catalog-card"/g) || []).length, 6);
  assert.equal((html.match(/class="discover-catalog-genres"/g) || []).length, 6);
});

test("Discover input, keyboard action and Search button share the native form submit path", () => {
  assert.match(indexHtml, /<form[^>]*id="discover-top-search"[^>]*data-discover-search-form[^>]*role="search"/);
  assert.match(indexHtml, /id="discover-query"[^>]*type="search"[^>]*enterkeyhint="search"/);
  assert.match(indexHtml, /<button[^>]*type="button"[^>]*data-discover-clear/);
  assert.match(indexHtml, /<button[^>]*type="submit"[^>]*data-discover-submit/);
  assert.match(appSource, /\$\("#discover-top-search"\)\.addEventListener\("submit"/);
  assert.match(appSource, /event\.currentTarget\.querySelector\("#discover-query"\)\?\.blur\(\)/);
  assert.match(appSource, /function discoverRequestKey\(\) \{\s*return `\$\{discoverQuery\.trim\(\)\.toLocaleLowerCase\(\)\}\\u0000\$\{currentDiscoverCategory\(\)\}\\u0000\$\{discoverSource\}`;/);
  assert.match(appSource, /requestKey = discoverRequestKey\(\)/);
  assert.match(appSource, /discoverSubmitted !== discoverRequestKey\(\)/);
  assert.match(appSource, /\$\("#header-type"\)\.addEventListener\("click", event => \{[\s\S]*?discoverQuery = \$\("#discover-query"\)\?\.value \?\? discoverQuery;[\s\S]*?discoverCategoryChoice = button\.dataset\.discoverCategory/);
  assert.doesNotMatch(appSource, /const discoverCategoryButton = eventClosest\(event, "\[data-discover-category\]"\)/);
  assert.doesNotMatch(appSource, /event\.target\.id === "discover-query" && \(event\.key === "Enter"/);
});

test("Discover search bar keeps its controls visible, sized, and focused on narrow screens", () => {
  assert.match(discoverCss, /\.topbar \.discover-top-search \{[^}]*display: grid;[^}]*grid-template-columns: minmax\(0,1fr\) auto;[^}]*min-width: 0;/s);
  assert.match(discoverCss, /\.discover-top-search\[hidden\] \{ display: none; \}/);
  assert.match(discoverCss, /\.discover-top-search \.discover-search-action:focus-visible \{ outline:/);
  assert.match(discoverCss, /\.discover-top-search \.discover-search-submit \{ display: inline-flex;[^}]*min-width: 96px;/);
});

test("search placeholders mirror the search results layout (per-source shelves, or one grid for a single source)", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/discover.js"), "utf8");
  const window = {};
  vm.runInContext(source, vm.createContext({ window, String, Array, Object }));
  const shelves = window.SplitAppDiscoverCards.loading({ searchShelves: ["TVmaze", "TMDB"] });
  assert.match(shelves, /discover-search-sections/);
  assert.equal((shelves.match(/discover-source-section/g) || []).length, 2);
  assert.match(shelves, /<h2>TVmaze<\/h2>/);
  assert.equal((shelves.match(/<article class="discover-catalog-card">/g) || []).length, 12);
  const single = window.SplitAppDiscoverCards.loading({ searchSource: "Kitsu" });
  assert.match(single, /discover-all-results-grid discover-catalog-loading/);
  assert.match(single, /<h2>Kitsu<\/h2>/);
  assert.equal((single.match(/<article class="discover-catalog-card">/g) || []).length, 9);
  const main = window.SplitAppDiscoverCards.loading({ sections: [["Latest", 3], ["Trending", 3]] });
  assert.match(main, /discover-catalog-loading-sections/);
  const css = fs.readFileSync(path.join(__dirname, "../frontend/styles/demo-pages.css"), "utf8");
  assert.match(css, /\.discover-all-results-grid\.discover-catalog-loading \{ display: grid !important; grid-template-columns: repeat\(3/);
  assert.match(fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8"), /loading\(searchSourceName \? \{ searchSource: searchSourceName \} : \{ searchShelves:/);
});
