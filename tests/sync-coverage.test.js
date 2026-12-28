const test = require("node:test");
const assert = require("node:assert/strict");

global.window = {};
require("../frontend/components/sync-coverage.js");
const { summarize, markup } = window.SplitAppSyncCoverage;
const items = ["done", "queued", "failed", "nokey", "old", "fresh"].map(id => ({ id, title: id, category: "series" })).concat({ id: "m", category: "movie" });
const data = summarize({ items, category: "series", entries: [{ id: "done", status: "checked" }, { id: "queued", status: "queued" }, { id: "failed", status: "failed" }, { id: "nokey", status: "skipped" }],
  blockedReason: item => item.id === "nokey" ? "TMDB has no API key" : "", isStale: item => item.id === "old" });

test("every title of one kind is counted exactly once", () => {
  assert.equal(data.total, 6);
  assert.equal(data.synced + data.waiting + data.failed + data.current + data.due + data.blocked.length, data.total);
});

test("the card says how many are up to date and why others cannot sync", () => {
  const html = markup(data, "series", String);
  assert.match(html, /2 of 6 shows are up to date/);
  assert.match(html, /TMDB has no API key \(1\)/);
});
