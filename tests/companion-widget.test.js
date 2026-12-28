const test = require("node:test");
const assert = require("node:assert/strict");

global.window = { APP_CONFIG: { categories: [{ key: "series" }] }, SplitAppLibrary: { episodeInfo: () => null, isUpcoming: () => false } };
require("../frontend/components/companion.js");
const { widget } = window.SplitAppCompanion;
const now = new Date(2026, 11, 15).getTime();

test("the widget ring counts every title once and the chart covers six months", () => {
  const items = ["A", "A", "B", "C", "D", "E", "F"].map((status, index) => ({ id: String(index), status, createdAt: new Date(2026, index % 2 ? 11 : 6, 2).getTime() }));
  const data = widget(items, now);
  assert.equal(data.segments.reduce((sum, row) => sum + row.value, 0), items.length);
  assert.equal(data.segments.length, 5);
  assert.deepEqual(data.months.map(month => month.label), ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
  assert.equal(data.months.reduce((sum, month) => sum + month.value, 0), items.length);
});

test("an empty library still gets a heading and a message", () => {
  const data = widget([], now);
  assert.equal(data.total, 0);
  assert.equal(data.body, data.empty);
});
