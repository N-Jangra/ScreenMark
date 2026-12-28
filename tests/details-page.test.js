"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const metadataSource = fs.readFileSync(path.join(__dirname, "../frontend/backend/features/metadata.js"), "utf8");
const pageSource = fs.readFileSync(path.join(__dirname, "../frontend/pages/details.js"), "utf8");
const appSource = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const backendSource = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");

function renderLoadingDetails(categoryKey, detailTab = "") {
  const window = {
    SplitAppDates: { text: value => String(value ?? "") },
    SplitAppLibrary: { episodeInfo: () => null }
  };
  const contextVm = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(metadataSource, contextVm, { filename: "metadata.js" });
  vm.runInContext(pageSource, contextVm, { filename: "details.js" });
  const item = { id: "loading-item", title: "Loading title", category: categoryKey, metadataSource: "tvmaze", providerId: "1", status: "Playing", progress: 0, goal: 0, watchedEpisodeIds: [] };
  const categories = [
    { key: "movie", label: "Movies", singular: "Movie", unit: "minutes", step: 10, icon: "🎬", statuses: ["Backlog", "Completed"] },
    { key: "series", label: "Shows", singular: "TV series", unit: "episodes", step: 1, icon: "📺", statuses: ["Backlog", "Playing", "Completed"] }
  ];
  const renderContext = {
    detailPreview: null, items: [item], itemById: id => id === item.id ? item : null,
    detailItemId: item.id, detailReturnPage: "series-watchlist", detailData: null, detailLoading: true,
    detailError: "", detailEditMode: false, category: key => categories.find(row => row.key === key),
    labelCategory: key => categories.find(row => row.key === key)?.label || key,
    prefs: {}, roles: { queued: "Backlog", active: "Playing", hold: "On Hold", dropped: "Dropped", done: "Completed" },
    esc: value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]),
    detailTab, detailStackSize: 0
  };
  return window.SplitAppPages.details(renderContext);
}

function renderLoadingRef(kind, refItem = null) {
  const window = {
    SplitAppDates: { text: value => String(value ?? "") },
    SplitAppLibrary: { episodeInfo: () => null }
  };
  const contextVm = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(metadataSource, contextVm, { filename: "metadata.js" });
  vm.runInContext(pageSource, contextVm, { filename: "details.js" });
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  return window.SplitAppPages.details({
    detailPreview: null, items: [], detailItemId: "", detailReturnPage: "library", detailData: null, detailLoading: false,
    detailError: "", detailEditMode: false, category: () => null, labelCategory: key => key, prefs: {}, roles: {}, esc,
    detailRef: { type: kind, id: "ref-1", title: "Loading title", extra: { source: "tvmaze" } },
    detailRefOffset: 0, refData: null, refLoading: true, refError: "", refItem
  });
}

test("lazy season lookup keeps original cached section indexes after empty sections are filtered", () => {
  const window = {
    SplitAppDates: { text: value => String(value ?? "") },
    SplitAppLibrary: { annotateEpisodes() {}, isUpcoming: () => false, episodeInfo: () => ({ eps: [], watched: new Set(), done: 0, total: 0 }) }
  };
  const contextVm = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(metadataSource, contextVm, { filename: "metadata.js" });
  vm.runInContext(pageSource, contextVm, { filename: "details.js" });
  const item = { id: "show", title: "Show", category: "series", status: "Playing", watchedEpisodeIds: [] };
  const sections = [
    { kind: "carousel", title: "empty", items: [] },
    { kind: "carousel", title: "Poster", items: [{ title: "art" }] },
    { kind: "ratings", title: "Ratings", items: [] },
    { kind: "episodes", title: "Episodes", items: [{ id: "s1e1", season: 1, number: 1, title: "Pilot" }] }
  ];
  item.cachedDetails = { sections };
  const esc = value => String(value ?? "").replace(/[&<>\"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;", "'": "&#39;" })[char]);
  const base = {
    detailPreview: null, items: [item], itemById: id => id === item.id ? item : null,
    detailItemId: item.id, detailReturnPage: "series-watchlist", detailData: item.cachedDetails,
    detailLoading: false, detailError: "", detailEditMode: false, category: () => ({ unit: "episodes", step: 1 }),
    labelCategory: key => key, prefs: {}, roles: { queued: "Backlog", active: "Playing", hold: "On Hold", dropped: "Dropped", done: "Completed" }, esc
  };
  const full = window.SplitAppPages.details(base);
  assert.match(full, /data-season-panel="1" data-season-section="3"/);
  const lazy = window.SplitAppPages.details({ ...base, detailSeasonOnly: true, detailSeason: "1", detailSeasonSection: "3" });
  assert.match(lazy, /data-season-panel="1" data-season-section="3"/);
  assert.match(lazy, /<li class="episode-row[\s\S]*?Pilot/);
});

test("episode ratings render the active layout and keep the alternate layout deferred", () => {
  assert.match(pageSource, /const activeHorizontal = layout === "horizontal" \? horizontal : ""/);
  assert.match(pageSource, /const activeVertical = layout === "vertical" \? vertical : ""/);
  assert.match(pageSource, /<template data-ratings-layout-template="\$\{alternateLayout\}">\$\{alternateMarkup\}<\/template>/);
  const appSource = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(appSource, /function activateRatingsLayout\(rating, layout, automatic = false\)/);
  assert.match(appSource, /const panelKey = layout === "horizontal" \? "h" : layout === "vertical" \? "v" : ""/);
  assert.match(appSource, /panel\.append\(template\.content\.cloneNode\(true\)\)/);
  assert.match(appSource, /if \(activateRatingsLayout\(grid, next, false\)\) grid\.dataset\.layoutMode = "manual"/);
  assert.match(appSource, /panel\.querySelectorAll\("\.ep-ratings-v\[data-ratings-lazy\]"\)\.forEach\(observeRatingsChunks\)/);
});

test("cold series details show the episode skeleton in an active Episodes tab", () => {
  const html = renderLoadingDetails("series");
  assert.match(html, /aria-selected="true"[^>]*data-detail-tab="episodes"/);
  assert.match(html, /data-detail-panel="episodes"[^>]*><section class="detail-section detail-skeleton-block"[^>]*><h3>Episodes<\/h3>/);
  assert.match(html, /class="detail-skeleton-episodes"/);
  assert.doesNotMatch(html, /data-detail-panel="episodes" hidden/);
});

test("cold movie placeholders stay in their corresponding Overview, Details and Media tabs", () => {
  const html = renderLoadingDetails("movie");
  assert.match(html, /aria-selected="true"[^>]*data-detail-tab="overview"/);
  assert.match(html, /data-detail-panel="overview"[^>]*>[\s\S]*?<h3>Synopsis<\/h3>/);
  assert.match(html, /data-detail-panel="details" hidden><\/div>/);
  assert.match(html, /data-detail-panel="media" hidden><\/div>/);
  const details = renderLoadingDetails("movie", "details");
  assert.match(details, /data-detail-panel="details"[^>]*>[\s\S]*?<h3>Production details<\/h3>/);
  const media = renderLoadingDetails("movie", "media");
  assert.match(media, /data-detail-panel="media"[^>]*>[\s\S]*?<h3>Images<\/h3>/);
});

test("series Details builds only the selected tab's content", () => {
  const html = renderLoadingDetails("series", "episodes");
  assert.match(html, /data-detail-panel="episodes"[^>]*>[\s\S]*?<h3>Episodes<\/h3>/);
  assert.match(html, /data-detail-panel="overview" hidden><\/div>/);
  assert.match(html, /data-detail-panel="cast" hidden><\/div>/);
});

test("inactive Details tabs do not serialize large gallery images into the active tab", () => {
  const largeImage = `data:image/webp;base64,${"A".repeat(50000)}`;
  const sections = [
    { kind: "gallery", title: "Posters", items: [{ title: "Poster", image: largeImage }] },
    { kind: "episodes", title: "Episodes", items: [{ id: "ep1", season: 1, number: 1, title: "Pilot" }] }
  ];
  const episodes = renderLoadedDetails("series", { castOnline: false, detailTab: "episodes", sections });
  assert.doesNotMatch(episodes, /A{100}/);
  assert.match(episodes, /data-detail-panel="overview" hidden><\/div>/);
  const overview = renderLoadedDetails("series", { castOnline: false, detailTab: "overview", sections });
  assert.match(overview, /A{100}/);
});

test("detail tab switching rerenders the selected content while retaining scroll and focus", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  const start = app.indexOf('const tabButton = eventClosest(event, "[data-detail-tab]")');
  const end = app.indexOf("return;", start);
  const handler = app.slice(start, end);
  assert.match(handler, /const scrollTop = window\.scrollY;\s*if \(!updateDetailTab\(\)\) render\(\);/);
  assert.match(handler, /activeTab\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(handler, /window\.scrollTo\(0, scrollTop\)/);
});

test("cast profile loading uses its portrait and credits layout with an accessible status", () => {
  const html = renderLoadingRef("person");
  assert.match(html, /demo-person-page[^>]*aria-busy="true"/);
  assert.match(html, /role="status"[^>]*>Loading cast profile from TVmaze/);
  assert.match(html, /class="demo-actor-hero ref-skeleton-actor"/);
  assert.match(html, /class="demo-actor-portrait ref-skeleton-portrait detail-skeleton-block"/);
  assert.match(html, /<h3>Cast &amp; crew<\/h3>/);
  assert.match(html, /class="ref-skeleton-cast-row"/);
  assert.doesNotMatch(html, /Loading from TVmaze/);
});

test("character loading uses the character profile and Appears in list placeholders", () => {
  const html = renderLoadingRef("character");
  assert.match(html, /Character profile/);
  assert.match(html, /<h3>Appears in<\/h3>/);
  assert.match(html, /detail-carousel ref-skeleton-cast/);
  assert.match(html, /role="status"[^>]*>Loading character from TVmaze/);
});

test("episode loading holds the still, synopsis, cast and saved-series guide positions", () => {
  const html = renderLoadingRef("episode", { id: "show-1", title: "Example series" });
  assert.match(html, /class="ep-still ref-skeleton-still detail-skeleton-block"/);
  assert.match(html, /class="ref-skeleton-episode-title"/);
  assert.match(html, /<h3>Synopsis<\/h3>/);
  assert.match(html, /<h3>Cast<\/h3>/);
  assert.match(html, /ref-skeleton-series ref-skeleton-section/);
  assert.match(html, /role="status"[^>]*>Loading episode details from TVmaze/);
});

test("episode detail hero uses the saved episode still and never the series cover", () => {
  const episode = { id: "kitsu-episode:ep1", title: "Pilot", season: 1, number: 1, image: "https://images.example/pilot.jpg", ref: { type: "episode", id: "ep1" } };
  const item = { id: "show-1", title: "Example series", category: "series", image: "https://images.example/series-poster.jpg",
    cachedDetails: { sections: [{ kind: "episodes", items: [episode] }] },
    localImageData: { "cachedDetails.episodesById.kitsu-episode:ep1.image": "blob:saved-episode-still" } };
  const window = { SplitAppDates: { text: value => String(value ?? "") },
    SplitAppLibrary: { episodeInfo: () => ({ eps: [episode], watched: new Set(), done: 0, total: 1, mark: () => "" }) } };
  const contextVm = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(metadataSource, contextVm, { filename: "metadata.js" });
  vm.runInContext(pageSource, contextVm, { filename: "details.js" });
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const render = isLocalImageUrlAvailable => window.SplitAppPages.details({
    detailPreview: null, items: [item], detailItemId: item.id, detailReturnPage: "library", detailData: null, detailLoading: false,
    detailError: "", detailEditMode: false, category: () => null, labelCategory: value => value, prefs: {}, roles: {}, esc,
    detailRef: { type: "episode", id: "ep1", title: "Pilot", extra: { source: "kitsu" } }, detailRefOffset: 0,
    refData: { type: "episode", source: "Kitsu", title: "Pilot", subtitle: "Example series · Episode 1", image: "" },
    refLoading: false, refError: "", refItem: item, isLocalImageUrlAvailable
  });
  const html = render(() => true);
  assert.match(html, /data-detail-image-src="blob:saved-episode-still"/);
  assert.doesNotMatch(html, /data-detail-image-src="https:\/\/images\.example\/series-poster\.jpg"/);
  const afterEviction = render(url => url !== "blob:saved-episode-still");
  assert.match(afterEviction, /data-detail-image-src="https:\/\/images\.example\/pilot\.jpg"/, "a revoked cached URL falls back to the saved episode source URL");
  assert.doesNotMatch(afterEviction, /data-detail-image-src="blob:saved-episode-still"/);
});

test("detail renderer can validate blob URLs against the active session artwork caches", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  const context = app.slice(app.indexOf("function pageContext()"), app.indexOf("// ---- Device artwork cache", app.indexOf("function pageContext()")));
  assert.match(app, /function localImageUrlAvailable\(url\)[\s\S]*?thumbUrlCache\.values\(\)[\s\S]*?nativeImageFallbacks\.values\(\)/);
  assert.match(context, /isLocalImageUrlAvailable: localImageUrlAvailable/);
});

function renderLoadedDetails(categoryKey, { castOnline, sections = [], metadataMode = "", detailTab = "cast", detailSeason = "", detailEpisodeStart = 0, detailEpisodeLimit = 24, localImageData = {}, onImageCalls = null, episodeInfo = () => null }) {
  const imageCalls = [];
  const window = { SplitAppDates: { text: value => String(value ?? "") }, SplitAppLibrary: { episodeInfo },
    SplitAppImageMarkup: (item, source, alt, fallback, className, episode, owner, localOnly, scope) => { imageCalls.push({ source, scope, owner }); return /^https?:/i.test(source)
      ? `<img data-deferred-image data-local-fetch-scope="${scope || ""}" data-lazy-src="${source}"${episode?.id != null ? ` data-local-episode-id="${episode.id}"` : ""} alt="${alt}">`
      : `<img src="${source}" alt="${alt}">` } };
  const contextVm = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(metadataSource, contextVm, { filename: "metadata.js" });
  vm.runInContext(pageSource, contextVm, { filename: "details.js" });
  const item = { id: "i1", title: "Saved title", category: categoryKey, metadataSource: "tvmaze", providerId: "1", status: "Backlog", progress: 0, goal: 0, watchedEpisodeIds: [], localImageData };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const html = window.SplitAppPages.details({
    detailPreview: null, items: [item], detailItemId: item.id, detailReturnPage: "series", detailData: { title: item.title, sections, fields: [], facts: {} },
    detailLoading: false, detailError: "", detailEditMode: false, category: () => ({ statuses: ["Backlog", "Completed"], unit: "episodes" }), labelCategory: key => key,
    prefs: { metadataMode }, roles: { queued: "Backlog", active: "Playing", hold: "On Hold", dropped: "Dropped", done: "Completed" }, esc, detailCastOnline: castOnline, detailTab, detailSeason, detailEpisodeStart, detailEpisodeLimit, detailStackSize: 0
  });
  onImageCalls?.(imageCalls);
  return html;
}

test("offline title Overview and Episodes render local artwork only", () => {
  const remote = "https://images.example/still.jpg";
  let imageCalls = [];
  const overview = renderLoadedDetails("series", { castOnline: false, metadataMode: "offline", detailTab: "overview", onImageCalls: calls => { imageCalls = calls; }, sections: [
    { kind: "gallery", title: "Screenshots", items: [{ title: "Saved still", image: remote }] }
  ], localImageData: { "cachedDetails.sections.0.items.0.image": "blob:cached-still" } });
  assert.match(overview, /data-detail-image-src="blob:cached-still"/);
  assert.doesNotMatch(overview, /images\.example\/still\.jpg/);
  assert.ok(imageCalls.some(call => call.scope === "details" && call.owner?.id === "i1"), "gallery artwork retains its local title owner");
  assert.match(fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8"), /nativeAndroid \|\| localOnly \|\| localFetchScope/);

  const offlineGallery = renderLoadedDetails("series", { castOnline: false, metadataMode: "offline", detailTab: "overview", sections: [
    { kind: "gallery", title: "Screenshots", items: [{ title: "Folder-only still", image: remote }] }
  ] });
  assert.match(offlineGallery, /data-local-fetch-scope="details" data-lazy-src="https:\/\/images\.example\/still\.jpg"/);
  assert.doesNotMatch(offlineGallery, /<img[^>]+\ssrc="https:\/\/images\.example\/still\.jpg"/);

  const episodes = renderLoadedDetails("series", { castOnline: false, metadataMode: "offline", detailTab: "episodes", sections: [
    { kind: "episodes", items: [{ id: "ep1", season: 1, number: 1, title: "Pilot", image: remote }] }
  ] });
  assert.match(episodes, /data-local-fetch-scope="details" data-lazy-src="https:\/\/images\.example\/still\.jpg"/);
  assert.doesNotMatch(episodes, /<img[^>]+\ssrc="https:\/\/images\.example\/still\.jpg"/);
});

test("large episode guides render season totals and watched counts from grouped rows", () => {
  const items = Array.from({ length: 1200 }, (_, index) => ({
    id: `ep-${index + 1}`, season: Math.floor(index / 100) + 1, number: (index % 100) + 1,
    title: `Episode ${index + 1}`, airdate: `2020-01-${String((index % 28) + 1).padStart(2, "0")}`
  }));
  const html = renderLoadedDetails("series", {
    castOnline: false, detailTab: "episodes",
    sections: [{ kind: "episodes", title: "Episode guide", items }]
  });
  assert.match(html, /Season 1/);
  assert.match(html, /Season 12/);
  assert.match(html, /data-season-pill="1"/);
  assert.match(html, /data-season-pill="12"/);
  assert.match(html, /data-season-panel="1"/);
  assert.match(html, /data-season-panel="12"/);
  assert.match(html, /data-season-panel="2" data-season-section="0" hidden><template data-lazy-season><\/template>/);
  assert.doesNotMatch(html, /S2·E1 — Episode 101/, "collapsed seasons should not build episode rows until opened");
  assert.equal((html.match(/class="episode-row/g) || []).length, 24, "initial rendering should format a bounded chunk from the selected season");
  assert.match(html, /data-season-more="1" data-season-section="0" data-season-offset="24" data-season-total="100"/);
  const opened = renderLoadedDetails("series", {
    castOnline: false, detailTab: "episodes", detailSeason: "2", detailEpisodeStart: 24,
    sections: [{ kind: "episodes", title: "Episode guide", items }]
  });
  assert.match(opened, /S2·E25 — Episode 125/);
  assert.doesNotMatch(opened, /S1·E1 — Episode 1/);
  assert.equal((opened.match(/class="episode-row/g) || []).length, 24, "each follow-up render should format only the requested chunk");
});

test("continue tracking renders a small episode window around the next episode", () => {
  const eps = Array.from({ length: 1200 }, (_, index) => ({ id: `ep-${index + 1}`, season: 1, number: index + 1, title: `Episode ${index + 1}` }));
  const focus = 600;
  const html = renderLoadedDetails("series", {
    castOnline: false,
    detailTab: "overview",
    episodeInfo: () => ({ eps, watched: new Set(), next: eps[focus], mark: () => "" }),
    sections: [{ kind: "episodes", title: "Episode guide", items: eps }]
  });
  const trackingRail = html.match(/<div class="tracking-episode-rail"[\s\S]*?<\/div><\/section>/)?.[0] || "";
  assert.equal((trackingRail.match(/class="tracking-episode-card/g) || []).length, 8, "the always-visible rail stays bounded for long series");
  assert.match(trackingRail, /Episode 599/);
  assert.match(trackingRail, /Episode 606/);
  assert.doesNotMatch(trackingRail, /Episode 1<\/small>/, "the rail does not render the entire season history");
});

test("Cast & Crew tab is lazy online and explains its online requirement offline", () => {
  const online = renderLoadedDetails("series", { castOnline: true });
  assert.match(online, /data-detail-tab="cast"/);
  assert.match(online, /data-cast-lazy/);
  const offline = renderLoadedDetails("series", { castOnline: false });
  assert.match(offline, /data-detail-tab="cast"/);
  assert.match(offline, /Needs an internet connection/);
  assert.match(offline, /data-cast-load>Try again/);
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /Needs an internet connection\. Cast, person, and character details are not saved for offline use/);
  const cast = [{ kind: "people", title: "Cast", items: [{ title: "Actor", meta: "Role" }] }];
  const loaded = renderLoadedDetails("movie", { castOnline: true, sections: cast });
  assert.match(loaded, /data-detail-tab="cast"/);
  assert.doesNotMatch(loaded, /data-cast-lazy/);
  assert.match(loaded, /Actor/);
});

test("offline person and character routes stop before provider requests and retry on reconnect", () => {
  const start = appSource.indexOf("  async function loadDetailRef()");
  const end = appSource.indexOf("  // Cast & crew is never stored", start);
  assert.ok(start >= 0 && end > start);
  const loader = appSource.slice(start, end);
  const localOnly = loader.indexOf("const localOnly = prefs.metadataMode === \"offline\" || !navigator.onLine || referenceSourceUnavailable");
  const offlineError = loader.indexOf("Needs an internet connection. Cast, person, and character details are not saved for offline use.");
  const providerLoad = loader.indexOf("window.SplitAppDetails.loadRef(ref");
  assert.ok(localOnly >= 0 && offlineError > localOnly && providerLoad > offlineError, "offline state is checked before the source request");
  assert.match(appSource, /window\.addEventListener\("online", \(\) => \{ if \(page === "details"\) \{ render\(\); if \(detailRef\) loadDetailRef\(\);/);
});

test("portable storage removes cast data without changing the live detail response", () => {
  const start = backendSource.indexOf("  function portableItem(");
  const end = backendSource.indexOf("  function hasPersistedCast", start);
  assert.ok(start >= 0 && end > start);
  const portableItem = new Function(`${backendSource.slice(start, end)}\nreturn portableItem;`)();
  const item = {
    id: "cast-live",
    facts: { cast: ["Live actor"] },
    cachedDetails: {
      raw: { Actors: "Live actor" },
      facts: { cast: ["Live actor"] },
      fields: [{ label: "Cast", value: "Live actor" }],
      sections: [
        { kind: "people", title: "Cast", items: [{ title: "Live actor", raw: { name: "Live actor" } }] },
        { kind: "episodes", title: "Season 1", items: [{ id: "ep-1", raw: { Actors: "Live actor" } }] },
        { kind: "gallery", title: "Gallery", items: [{ image: "https://image.example/still.jpg" }] }
      ]
    }
  };
  const stored = portableItem(item);
  assert.equal(stored.cachedDetails.sections[0].items.length, 0, "empty people slot preserves following section indexes");
  assert.equal(stored.cachedDetails.sections[1].items[0].raw, undefined);
  assert.equal(stored.cachedDetails.raw, undefined);
  assert.equal(stored.facts.cast, undefined);
  assert.equal(stored.cachedDetails.facts.cast, undefined);
  assert.equal(stored.cachedDetails.fields.length, 0);
  assert.doesNotMatch(JSON.stringify(stored), /Live actor/);
  assert.equal(item.cachedDetails.sections[0].items[0].title, "Live actor", "live data remains available for the current online visit");
});

test("detail tab panels let horizontal rails shrink so cast & crew scrolls sideways", () => {
  const css = fs.readFileSync(path.join(__dirname, "../frontend/styles/demo-pages.css"), "utf8");
  assert.match(css, /\.detail-tab-panel \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.detail-tab-panel > \*[^{]*\{[^}]*min-width: 0/);
});

test("season check confirmation offers earlier seasons only when marking a later season watched", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  const handler = app.slice(app.indexOf('const seasonButton = eventClosest(event, "[data-season-toggle]")'), app.indexOf('const caughtUp = eventClosest(event, "[data-watchlist-caught-up]")'));
  assert.match(handler, /Number\(row\.season\) < season/);
  assert.match(handler, /appConfirm\(`Also mark earlier seasons/);
  assert.match(handler, /then\(includeEarlier => applySeason\(includeEarlier\)\)/);
  assert.match(handler, /if \(!undo && earlierIds\.length\)/, "unchecking and first-season actions need no extra dialog");
  assert.match(handler, /\[\.\.\.new Set\(\[\.\.\.earlierIds, \.\.\.ids\]\)\]/, "yes adds previous season episode IDs without duplicates");
});

test("ScreenMark JSON export completion reports title count and never game wording", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  const body = app.slice(app.indexOf("async function exportListBody"), app.indexOf("const fileName = ", app.indexOf("async function exportListBody")));
  assert.match(body, /Exported \$\{items\.length\} titles\./);
  assert.doesNotMatch(body, /Exported \$\{items\.length\} games/);
});

test("Discover category changes preserve the query and reload results for the selected type", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.doesNotMatch(app, /const discoverCategoryButton = eventClosest\(event, "\[data-discover-category\]"\)/, "category changes should have a single click handler");
  const typeHandler = app.slice(app.indexOf('$("#header-type").addEventListener("click"'), app.indexOf('$("#discover-top-search").addEventListener("submit"'));
  assert.match(typeHandler, /discoverQuery = \$\("#discover-query"\)\?\.value \?\? discoverQuery/);
  assert.match(typeHandler, /discoverSubmitted = ""/);
  assert.doesNotMatch(typeHandler, /discoverQuery\s*=\s*""/);
  const render = app.slice(app.indexOf("function render()"), app.indexOf("function renderPage"));
  assert.match(render, /discoverCache\.category === currentDiscoverCategory\(\)/);
  assert.match(render, /discoverQuery\.trim\(\) && discoverSubmitted !== discoverRequestKey\(\)\) submitDiscover\(\)/);
  assert.match(app, /function discoverRequestKey\(\)[\s\S]*?discoverQuery\.trim\(\)\.toLocaleLowerCase\(\)[\s\S]*?currentDiscoverCategory\(\)[\s\S]*?discoverSource/);
});

test("ScreenMark exports use title terminology and serialize one export at a time", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /Exported \$\{items\.length\} titles\./);
  assert.doesNotMatch(app, /Exported \$\{items\.length\} games\./);
  assert.match(app, /async function exportNames\(format\)[\s\S]*?if \(exportRunning\)[\s\S]*?exportNamesBody/);
  assert.match(app, /async function exportList\(options = \{\}\)[\s\S]*?if \(exportRunning\)[\s\S]*?exportListBody/);
});

test("detail swipe tab selection advances one visible tab and stops at either end", () => {
  const window = { SplitAppPages: {} };
  const context = vm.createContext({ window, URL, Promise, Map, Set, Object, Array, String, Number, Math, Date, RegExp, Error, JSON, encodeURIComponent });
  vm.runInContext(pageSource, context, { filename: "details.js" });
  const next = window.SplitAppPages.adjacentDetailTab;
  const tabs = ["overview", "episodes", "ratings", "cast"];
  assert.equal(next(tabs, "episodes", 1), "ratings");
  assert.equal(next(tabs, "episodes", -1), "overview");
  assert.equal(next(tabs, "cast", 1), null);
  assert.equal(next(tabs, "overview", -1), null);
  assert.equal(next(tabs, "missing", 1), null);
});

test("mobile detail swipes respect nested horizontal scrollers before switching tabs", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /\$\("#page-content"\)\.addEventListener\("touchstart", event => \{[\s\S]*?capture: true, passive: true/);
  assert.match(app, /rowCanScroll\(swipe, dx\)/);
  assert.match(app, /adjacentDetailTab\(keys, current, dx < 0 \? 1 : -1\)/);
});
