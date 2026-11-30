"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

function declaration(source, name) {
  const functionStart = source.indexOf(`function ${name}(`);
  assert.notEqual(functionStart, -1, `${name} declaration exists`);
  const start = source.slice(Math.max(0, functionStart - 6), functionStart) === "async " ? functionStart - 6 : functionStart;
  const open = source.indexOf("{", functionStart);
  let depth = 0, quote = "", escaped = false;
  for (let index = open; index < source.length; index++) {
    const ch = source[index];
    if (quote) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === quote) quote = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`${name} declaration is balanced`);
}

test("0.2.0 release notes remain archived", () => {
  assert.match(read("CHANGELOG.md"), /## \[0\.2\.0\] — 2026-11-18/);
  assert.match(read("CHANGELOG.md"), /Version metadata is 0\.2\.0 \(Android versionCode 200\)/);
});

test("leaving the empty favorites picker replaces its temporary setup history entry", () => {
  const app = read("frontend/app.js");
  assert.match(app, /const destination = added \? target : "profile";[\s\S]*?goto\(destination, false\); historyPush\(true\);/);
});

test("moving a movie or series to Backlog clears watch progress", () => {
  const app = read("frontend/app.js");
  const details = read("frontend/pages/details.js");
  assert.match(details, /seriesProgress > 0 \? \[roles\.queued, roles\.active, roles\.hold, roles\.dropped, roles\.done\]/);
  assert.match(app, /progress > 0 && status !== roles\.queued \? \[roles\.active, roles\.hold, roles\.dropped, roles\.done\] : \[roles\.queued, roles\.done\]/);
  assert.match(app, /if \(item\.category === "movie" && status === roles\.queued\) \{ item\.progress = 0; delete item\.lastProgressAt; \}/);
  assert.match(app, /if \(item\.category === "series" && status === roles\.queued\) \{ item\.progress = 0; item\.watchedEpisodeIds = \[\]; delete item\.lastProgressAt; \}/);
});

test("moving a game to Backlog clears progress", () => {
  const app = read("frontend/app.js");
  assert.match(app, /if \(item\.category === "game" && status === roles\.queued\) \{ item\.progress = 0; delete item\.lastProgressAt; \}/);
});

test("hydrated detail data is released after five minutes and stays persisted in IndexedDB", () => {
  const app = read("frontend/app.js");
  assert.match(app, /const HYDRATED_DETAIL_IDLE_MS = 5 \* 60 \* 1000/);
  assert.match(app, /item\.cachedDetails = \{ compact: true, facts: full\.facts \|\| \{\}, sections: \[\] \}/);
  assert.match(app, /window\.SplitAppIDB\.getDetails\(item\.id\)/);
});

test("detail status transition to Backlog clears movie and series progress", () => {
  const app = read("frontend/app.js"), context = {
    roles: { queued: "Backlog", active: "Playing", hold: "On Hold", dropped: "Dropped", done: "Completed" },
    statusOptions: { custom: { movie: [], series: [] } }, trackedStatuses: [], history: [],
    persist: () => {}, Number, Date
  };
  const setItemStatus = vm.runInNewContext(`(${declaration(app, "setItemStatus")})`, context);
  const movie = { id: "m", title: "Movie", category: "movie", status: "Completed", progress: 120, goal: 120, lastProgressAt: 123 };
  setItemStatus(movie, "Backlog");
  assert.equal(movie.progress, 0);
  assert.equal("lastProgressAt" in movie, false);
  const series = { id: "s", title: "Series", category: "series", status: "Playing", progress: 3, watchedEpisodeIds: ["e1", "e2", "e3"], lastProgressAt: 456 };
  setItemStatus(series, "Backlog");
  assert.equal(series.progress, 0);
  assert.deepEqual(Array.from(series.watchedEpisodeIds), []);
  assert.equal("lastProgressAt" in series, false);
});

test("movie deletes await an urgent scoped persistence write before navigation", () => {
  const app = read("frontend/app.js");
  const remove = declaration(app, "deleteItem");
  const removeDetails = declaration(app, "deleteFromDetails");
  assert.match(remove, /await persist\(\{ removed: \[id\], urgent: true \}\);[\s\S]*goto\(addReturnPage\)/);
  assert.match(removeDetails, /await persist\(\{ removed: \[id\], urgent: true \}\);[\s\S]*goto\(detailReturnPage\)/);
});

test("back links have no underline across every app surface and interactive state", () => {
  const styles = read("frontend/styles.css");
  assert.match(styles, /a\.detail-back,\s*a\.detail-back:visited,\s*a\.detail-back:hover,\s*a\.detail-back:focus-visible\s*\{\s*text-decoration:\s*none\s*!important;/);
});
