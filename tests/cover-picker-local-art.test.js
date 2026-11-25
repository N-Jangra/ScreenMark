"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "../frontend/app.js"), "utf8");
const backend = fs.readFileSync(path.join(__dirname, "../frontend/backend/app.js"), "utf8");
test("Change cover resolves saved art before rendering and keeps indexed images over folder fallbacks", () => {
  const picker = app.slice(app.indexOf("async function openCoverPicker("), app.indexOf("function openItemActions(", app.indexOf("async function openCoverPicker(")));
  assert.ok(picker.indexOf("await window.SplitAppBackend?.loadItemImages?.(item)") < picker.indexOf("const urls = coverCandidates(item, localImages)"));
  assert.match(backend, /for \(const path of image\.paths \|\| \[\]\) \{\s*if \(!result\[path\.join\("\."\)\]\) result\[path\.join\("\."\)\] = dataUrl;[\s\S]*imageUrl:\$\{candidate\.source\}/);
  assert.match(app, /const add = \(url, \.\.\.paths\) =>/);
  assert.match(app, /if \(src && src !== url\) rows\.push\(\{ url, src \}\)/);
  assert.match(app, /No saved image copy is linked to this title yet/);
  assert.match(app, /Profile photo choices are strictly local/);
});

test("profile overview hydrates its visible titles and selected profile art from local storage", () => {
  assert.match(app, /if \(page === "profile" \|\| page === "profile-cover"\) hydrateProfileArt\(content\)/);
  const hydrate = app.slice(app.indexOf("function hydrateProfileArt("), app.indexOf("const stableJson", app.indexOf("function hydrateProfileArt(")));
  assert.match(hydrate, /loadItemImages\(item, \{ skipEpisodeStills: true \}\)/);
  assert.match(hydrate, /profileAvatarPinned|screenmark_profile_avatar_pick/);
  assert.match(hydrate, /slice\(0, 4\)/);
  assert.match(hydrate, /mapPool\(jobs, 2/);
  assert.doesNotMatch(hydrate, /fetch\(|navigator\.onLine|XMLHttpRequest/);
});
