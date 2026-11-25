"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("0.2.1 release notes remain in history", () => {
  assert.match(read("CHANGELOG.md"), /## \[0\.2\.1\] — 2026-11-21/);
  assert.match(read("CHANGELOG.md"), /Version metadata is 0\.2\.1 \(Android versionCode 201\)/);
});
