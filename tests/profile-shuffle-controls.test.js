"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../frontend/pages/profile.js"), "utf8");
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const makePages = (nativeAndroid = false) => {
  const store = new Map();
  const localStorage = { getItem: key => store.get(key) || null, setItem: (key, value) => store.set(key, String(value)) };
  const window = { SplitAppPages: { profileCoverAspect: () => "3 / 1" }, ...(nativeAndroid ? { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" } } : {}) };
  const math = Object.create(Math); math.random = () => 0;
  const context = vm.createContext({ window, localStorage, Intl, Date, Map, Set, WeakMap, Object, Array, String, Number, Math: math, JSON });
  vm.runInContext(source, context);
  return { pages: window.SplitAppPages, store, window };
};
const title = (id, art, extra = {}) => ({ id, title: `Title ${id}`, category: "series", image: art, backdrop: `${art}-background`, localPortraitData: "data:image/jpeg;base64,AA==", localLandscapeData: "data:image/jpeg;base64,Ag==", localImageData: { "cachedDetails.sections.0.items.0.image": "data:image/jpeg;base64,Aw==" }, cachedDetails: { sections: [{ kind: "gallery", title: "Screenshots", items: [{ image: `${art}-gallery` }] }] }, ...extra });

test("profile editor exposes selected-title and single-title shuffle pools", () => {
  const { pages } = makePages();
  const items = [title("a", "https://img/a.jpg"), title("b", "https://img/b.jpg")];
  pages.setCoverTab("cover");
  const selected = pages["profile-cover"]({ items, prefs: { profileCoverSource: "selected", profileCoverSelectedIds: ["b"] }, esc });
  assert.match(selected, /Selected titles only/);
  assert.match(selected, /data-cover-select-mode="selected" data-cover-kind="cover" data-id="b"[^>]*aria-pressed="true"/);
  assert.match(selected, /Shuffle now/);
  const one = pages["profile-cover"]({ items, prefs: { profileCoverSource: "title", profileCoverTitleId: "a" }, esc });
  assert.match(one, /data-cover-select-mode="title" data-cover-kind="cover" data-id="a"[^>]*aria-pressed="true"/);
});

test("profile editor title artwork resolves from local copies only on Android", () => {
  const { pages, window } = makePages(true), calls = [];
  const localOnlyMarkup = (...args) => { calls.push(args); return '<img data-deferred-image data-local-only="true">'; };
  window.SplitAppImageMarkup = localOnlyMarkup;
  const item = { id: "offline", title: "Offline title", category: "series", image: "https://img.example/poster.jpg" };
  const html = pages["profile-cover"]({
    items: [item], prefs: { profileAvatarSource: "title", profileAvatarTitleId: "offline" }, esc,
    imageMarkup: localOnlyMarkup
  });
  const editorTile = calls.find(args => args[4] === "profile-title-image");
  assert.ok(editorTile);
  assert.equal(editorTile[8], "profile-cover");
  assert.equal(editorTile[1], item.image, "remote URL is used only as the local artwork lookup signature");
  assert.ok(calls.every(args => args[7] === true), "all profile editor image requests prohibit online fallback");
  assert.match(html, /data-local-only="true"/);
  assert.doesNotMatch(html, /<img src="https:\/\/img\.example\/poster\.jpg"/);
});

test("profile editor styling keeps shuffle options compact and clears the bottom navigation", () => {
  const css = fs.readFileSync(path.join(__dirname, "../frontend/styles/demo-pages.css"), "utf8");
  assert.match(css, /body\[data-page="profile-cover"\] #page-content \{ padding-bottom: calc\(132px \+ env\(safe-area-inset-bottom\)\); \}/);
  assert.match(css, /\.profile-cover-page \.profile-cover-option \{ flex: 1 1 calc\(50% - 8px\)/);
});

test("selected-title shuffle is constrained to chosen titles and a saved image from that title", () => {
  const { pages, store } = makePages();
  const items = [title("a", "https://img/a.jpg"), title("b", "https://img/b.jpg"), title("c", "https://img/c.jpg")];
  pages.shuffleProfileCover(items, { profileCoverSource: "selected", profileCoverSelectedIds: ["b", "c"] }, "cover");
  const saved = JSON.parse(store.get("screenmark_profile_cover"));
  assert.ok(["b", "c"].includes(saved.id));
  const candidates = pages.coverCandidates(items.find(item => item.id === saved.id), "cover");
  assert.ok(candidates.some(candidate => candidate.value === saved.image));
  pages.shuffleProfileCover(items, { profileCoverSource: "title", profileCoverTitleId: "a" }, "cover");
  const one = JSON.parse(store.get("screenmark_profile_cover"));
  assert.equal(one.id, "a");
  assert.ok(pages.coverCandidates(items[0], "cover").some(candidate => candidate.value === one.image));
});

test("profile title selections update and persist the scoped pool preferences", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /const coverSelect = eventClosest\(event, "\[data-cover-select-mode\]"\)/);
  assert.match(app, /prefs\[key\] = selected\.includes\(id\) \? selected\.filter\(value => value !== id\) : \[\.\.\.selected, id\]/);
  assert.match(app, /else prefs\[key\] = id;\s*setPreference\(key, prefs\[key\]\); render\(\); return;/);
});

test("cropped profile avatar and background data images remain the selected image", () => {
  const { pages } = makePages(), item = title("chosen", "https://img/chosen.jpg"), cropped = "data:image/jpeg;base64,AA==";
  pages.setCoverTab("cover");
  const background = pages["profile-cover"]({ items: [item], prefs: { profileCoverSource: "pinned", profileCoverPinned: "chosen", profileCoverPinnedImage: cropped }, esc });
  assert.ok(background.includes(cropped), "background preview renders the saved crop");
  pages.setCoverTab("avatar");
  const avatar = pages["profile-cover"]({ items: [item], prefs: { profileAvatarSource: "pinned", profileAvatarPinned: "chosen", profileAvatarPinnedImage: cropped }, esc });
  assert.ok(avatar.includes(cropped), "avatar preview renders the saved crop");
});

test("profile changes flush both the encrypted metadata and portable folder snapshot immediately", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /persist\(\{ meta: true, urgent: \/\^profile\(Cover\|Avatar\)\/\.test\(key\) \}\)/);
  assert.match(app, /if \(scope\.urgent\) persistUrgent = true/);
  assert.match(app, /urgent: persistUrgent/);
  const backend = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");
  assert.match(backend, /payload\.urgent \|\| payload\.removedIds\.length > 0/);
  assert.match(backend, /scheduleFolderWrite\(\(\) => payload, payload\.items\.length, payload\.urgent\)/);
});

test("profile title avatars use the local-only artwork recovery path", () => {
  assert.match(source, /imageMarkup\(item, request,[\s\S]*?"profile-avatar-image", null, item, true, localFetchScope\)/);
  assert.match(source, /pickedSrc\(item, "avatar", prefs\) \|\| artOf\(item\) \|\| remoteArtOf\(item, false\)/);
  assert.match(source, /const selected = isPickedSource\(source\) \? prefs\.profileAvatarPinnedImage : \["selected", "title"\]\.includes\(source\) \? readJson\(KINDS\.avatar\.store\)\.image/);
});

test("profile selections keep the cached artwork URL identity instead of serializing its local data URL", () => {
  assert.match(source, /return match\?\.value \|\| match\?\.src \|\| ""/);
  assert.match(source, /const match = flatCandidates\(item, kind\)\.find\(row => row\.value === saved\.image\); return match\?\.value \|\| match\?\.src \|\| ""/);
  assert.ok(source.includes("if (/^data:image\\//i.test(wanted)) return wanted;"));
});

test("profile data-image pins hydrate from preferences after mounting without base64 in profile markup", () => {
  const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
  assert.match(app, /data-profile-pinned-image="\$\{profilePinnedImage\}" data-profile-image-token=/);
  assert.match(app, /async function hydrateProfilePinnedImages\(root\)/);
  assert.match(app, /content\.innerHTML = pageHtml;\s*if \(page === "profile"\) hydrateProfilePinnedImages\(content\)/);
  assert.match(app, /node\.src = cached\.url/);
  assert.match(source, /data-profile-custom-avatar="\$\{imageToken\(src\)\}"/);
  assert.doesNotMatch(source, /background-image:url\('\$\{esc\(src\)\}'\)/);
});

test("movie and show collections filter by available year and source", () => {
  const { pages } = makePages();
  const rows = [
    title("tmdb", "https://img/t.jpg", { category: "movie", year: "2020-04-03", metadataSource: "tmdb" }),
    title("rt", "https://img/r.jpg", { category: "movie", year: "2022", metadataSource: "rottentomatoes", favorite: true }),
    title("manual", "https://img/m.jpg", { category: "movie", year: "2022", metadataSource: "" })
  ];
  const html = pages.movies({ items: rows, esc, config: { categories: [{ key: "movie", statuses: ["Backlog"] }] }, profileYearFilter: "2022", profileSourceFilter: "rottentomatoes" });
  assert.match(html, /<select data-profile-facet="year"[^>]*>[\s\S]*<option value="2022" selected>2022<\/option>/);
  assert.match(html, /<select data-profile-facet="source"[^>]*>[\s\S]*<option value="rottentomatoes" selected>rottentomatoes<\/option>/);
  assert.match(html, /<option value="tmdb">tmdb<\/option>/);
  assert.doesNotMatch(html, /<option value="imdb">imdb<\/option>/);
  assert.doesNotMatch(html, /data-id="tmdb"/);
  assert.match(html, /data-id="rt"/);
  assert.doesNotMatch(html, /data-id="manual"/);
});

test("series, movie, and favorites grids tag artwork for the bounded local cache pipeline", () => {
  const { pages } = makePages(), imageCalls = [], imageMarkup = (...args) => { imageCalls.push(args); return '<img data-deferred-image>'; };
  const series = title("show", "https://img/show.jpg", { category: "series" });
  const movie = title("film", "https://img/movie.jpg", { category: "movie", favorite: true });
  const context = { esc, imageMarkup, roles: {}, config: { categories: [{ key: "series", statuses: [] }, { key: "movie", statuses: [] }] } };
  pages.series({ ...context, items: [series] });
  pages.movies({ ...context, items: [movie] });
  pages["series-favorites"]({ ...context, items: [series] });
  pages["movie-favorites"]({ ...context, items: [movie] });
  assert.deepEqual(imageCalls.map(args => args[8]), ["series", "movies", "series-favorites", "movie-favorites"]);
  assert.ok(imageCalls.every(args => args[6]?.id), "each deferred image retains its title cache owner");
});
