const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const between = (from, to) => { const start = app.indexOf(from), end = app.indexOf(to, start); assert.ok(start >= 0 && end > start, from); return app.slice(start, end); };
const roles = { queued: "Watchlist", active: "In Progress", hold: "On Hold", dropped: "Dropped", done: "Completed" };

test("custom statuses and a hand-picked Watchlist are not changed by the idle rule", () => {
  const old = Date.now() - 40 * 86400000;
  const items = ["Plan to rewatch", "Watchlist", "In Progress"].map((status, index) => ({ id: String(index), category: "series", status, progress: 3, lastProgressAt: old, ...(status === "Watchlist" ? { keepQueuedAt: Date.now() } : {}) }));
  const run = new Function("items", "history", "roles", "category", "persist", "scheduleSeriesInactivityCheck", "latestEpisodeActivityByItem",
    `${between("  const isBuiltInStatus", "\n  // Each open sheet")}; return applySeriesInactivityTransitions;`)(items, [], roles, () => ({ baseStatuses: Object.values(roles) }), () => {}, () => {}, () => new Map());
  run();
  assert.deepEqual(items.map(item => item.status), ["Plan to rewatch", "Watchlist", "Dropped"]);
});

test("Watchlist asks before erasing watched episodes", async () => {
  let asked = 0;
  const confirm = new Function("roles", "appConfirm", `${between("  async function confirmSeriesReset", "\n  function setItemStatus")}; return confirmSeriesReset;`)(roles, async () => { asked++; return false; });
  assert.equal(await confirm([{ category: "series", status: "In Progress", progress: 2 }], "Watchlist"), false);
  assert.equal(await confirm([{ category: "series", status: "In Progress", progress: 0 }], "Watchlist"), true);
  assert.equal(asked, 1);
});

test("a backup fills watch data on an untouched title and keeps tracked progress", () => {
  const restore = new Function("defaultStatus", `${between("  function restoreWatchData", "\n  async function importList")}; return restoreWatchData;`)(() => "Watchlist");
  const saved = { category: "series", status: "In Progress", watchedEpisodeIds: ["1", "2"], review: "good", episodeNotes: { 1: { note: "a" } } };
  const filled = restore({ category: "series", status: "Watchlist" }, saved);
  assert.deepEqual(filled.watchedEpisodeIds, ["1", "2"]);
  assert.equal(filled.status, "In Progress");
  assert.equal(filled.review, "good");
  const kept = restore({ category: "series", status: "Completed", progress: 5, review: "mine" }, saved);
  assert.equal(kept.watchedEpisodeIds, undefined);
  assert.equal(kept.status, undefined);
  assert.equal(kept.review, undefined);
});

test("a completed series still gets a reminder for a new season", () => {
  global.window = { SplitAppLibrary: { episodeInfo: item => ({ eps: item.eps }) } };
  require("../frontend/components/companion.js");
  const later = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const show = status => ({ id: status, title: status, category: "series", status, eps: [{ season: 2, number: 1, airdate: later }] });
  assert.deepEqual(window.SplitAppCompanion.reminders([show("Completed"), show("Dropped")]).map(row => row.id), ["Completed"]);
});
