"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
function load() {
  const window = { SplitAppLibrary: { episodeInfo: item => {
    const section = item.cachedDetails?.sections?.find(row => row.kind === "episodes"), eps = section?.items || [], watched = new Set((item.watchedEpisodeIds || []).map(String));
    return { eps, watched, done: watched.size, total: Number(section?.episodeCount) || item.goal || eps.length };
  } } };
  const context = vm.createContext({ window, Date, Map, Set, Object, Array, String, Number, Math, JSON });
  vm.runInContext(read("frontend/pages/achievements.js"), context);
  return window;
}
test("requested achievement thresholds stay at the reduced collection, watching and discovery goals", () => {
  const rows = load().SplitAppAchievements.entries([], {}), target = (family, title) => rows.find(row => row.family === family && row.title === title)?.target;
  assert.equal(target("series-library", "Show vault"), 50);
  assert.equal(target("series-library", "Television archive"), 100);
  assert.equal(target("binge-master", "Binge master"), 300);
  assert.equal(target("binge-master", "Television titan"), 750);
  assert.equal(target("pilot-hunter", "Pilot machine"), 50);
  assert.equal(target("decade-diver", "Every decade"), 6);
  assert.deepEqual(["Time skipper", "Era collector", "Every year"].map(title => target("time-machine", title)), [8, 15, 25]);
  assert.deepEqual(["Wild taste", "World mapper", "Atlas complete"].map(title => target("genre-cartographer", title)), [8, 15, 30]);
});

test("Achievements count local watched progress and expose linked badge detail pages", () => {
  const window = load(), items = [
    { id: "m", category: "movie", title: "A movie", status: "Completed", favorite: true, rating: 5 },
    { id: "s", category: "series", title: "A series", status: "Watching", goal: 25, watchedEpisodeIds: Array.from({ length: 25 }, (_, i) => `ep-${i}`) }
  ];
  const rows = window.SplitAppAchievements.entries(items, { done: "Completed" }), by = id => rows.find(row => row.id === id);
  assert.equal(by("first-title-t1").unlocked, true);
  assert.equal(by("first-title-t2").unlocked, false);
  assert.equal(by("movie-fan-5-t1").current, 1);
  assert.equal(by("episode-25-t1").unlocked, true);
  assert.equal(by("episode-25-t1").tier, "bronze");
  assert.equal(by("favorite-five-t1").current, 1);
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length, "every achievement has its own id");
  for (const row of rows) assert.match(read(`frontend/${row.asset}`), /<svg/);
  assert.equal(by("collect-1").unlocked, true, "badge-count achievements follow unlocked badges");
  assert.equal(by("medal-bronze-1").unlocked, true);
  assert.equal(by("medal-gold-3").unlocked, false);
  assert.equal(by("level-2").unlocked, window.SplitAppAchievements.progression(rows).level >= 2);
  const unlocked = rows.filter(row => row.unlocked);
  assert.equal(window.SplitAppAchievements.unlocks(items, { done: "Completed" }).length, unlocked.length);
  assert.equal(window.SplitAppAchievements.progression(rows).earned, unlocked.length);
  const home = window.SplitAppPages.achievements({ items, roles: { done: "Completed" }, esc, achievementId: "" });
  assert.match(home, /href="#achievements\/g-medals"[^>]*>View all/);
  const group = window.SplitAppPages.achievements({ items, roles: { done: "Completed" }, esc, achievementId: "g-watching" });
  assert.match(group, /ach-grid/);
  assert.match(group, /is-locked/);
  const detail = window.SplitAppPages.achievements({ items, roles: { done: "Completed" }, esc, achievementId: "a-episode-25-t1" });
  assert.match(detail, /Unlocked/);
  assert.match(detail, /Rarity/);
  assert.match(detail, /href="#achievements\/g-watching"/);
  assert.match(read("frontend/pages/profile.js"), /href="#achievements"[\s\S]*?Achievements/);
  assert.match(read("frontend/index.html"), /pages\/achievements\.js/);
  assert.match(read("frontend/app.js"), /achievements: "Achievements"/);
});

test("compact episode season summaries preserve completed-season achievement counts", () => {
  const window = load();
  const full = { id: "series", category: "series", watchedEpisodeIds: ["a", "b", "c"], cachedDetails: { sections: [{ kind: "episodes", items: [
    { id: "a", season: 1 }, { id: "b", season: 1 }, { id: "c", season: 2 }, { id: "d", season: 2 }
  ] }] } };
  const compact = { ...full, cachedDetails: { compact: true, sections: [{ kind: "episodes", episodeCount: 4, items: [{ id: "d", season: 2 }], seasons: [
    { season: 1, total: 2, ids: ["a", "b"] }, { season: 2, total: 2, ids: ["c", "d"] }
  ] }] } };
  full.goal = 4;
  const fullCount = window.SplitAppAchievements.metrics([full]).seasonsDone;
  const compactCount = window.SplitAppAchievements.metrics([compact]).seasonsDone;
  assert.equal(fullCount, 1);
  assert.equal(compactCount, fullCount);
});

test("achievement baseline waits for successful startup restore and persists earned tier IDs", () => {
  const app = read("frontend/app.js"), finish = app.indexOf("async function finishStartup(success)"), guard = app.indexOf("if (!success)", finish), baseline = app.indexOf("initializeAchievementAwards();", guard);
  assert.ok(finish > 0 && guard > finish && baseline > guard);
  assert.match(app, /function initializeAchievementAwards\(\)\s*\{\s*if \(achievementAwardsReady\) return;/);
  assert.match(app, /function persist\(scope\)\s*\{\s*detectAchievementAwards\(\);/);
  assert.match(app, /localStorage\.setItem\(achievementAwardsKey, JSON\.stringify\(\[\.\.\.new Set\(\[\.\.\.seen, \.\.\.current\]\)\]\)\)/);
});

test("achievement image sharing has an offline-cache SVG fallback and Android PNG transport", () => {
  const page = read("frontend/pages/achievements.js");
  assert.match(page, /cache: "force-cache"/);
  assert.match(page, /data:image\/svg\+xml;charset=utf-8/);
  assert.match(page, /canvas\.toBlob\(resolve, "image\/png"\)/);
  const app = read("frontend/app.js");
  assert.match(app, /async function shareAchievementBadge\(id\)/);
  assert.match(app, /window\.Capacitor\?\.Plugins\?\.ShareIntent/);
  assert.match(app, /nativeShare\.shareImage/);
  assert.match(app, /async function blobAsDataUrl\(blob\)[\s\S]*?reader\.readAsDataURL\(blob\)/);
  assert.match(app, /const src = await blobAsDataUrl\(image\.blob\); await nativeShare\.shareImage\(\{ src,/);
});
