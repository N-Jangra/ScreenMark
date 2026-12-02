"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("0.2.1 release notes remain in history", () => {
  assert.match(read("CHANGELOG.md"), /## \[0\.2\.1\] — 2026-11-21/);
  assert.match(read("CHANGELOG.md"), /Version metadata is 0\.2\.0 \(Android versionCode 200\)/);
  assert.match(read("CHANGELOG.md"), /Android versionCode 222/);
  assert.match(read("android/app/build.gradle"), /versionCode 222/);
  assert.match(read("android/app/build.gradle"), /versionName "0\.2\.3"/);
});
