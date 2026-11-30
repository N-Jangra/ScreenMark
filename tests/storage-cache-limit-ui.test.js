"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("image cache limit control has a stacked responsive layout and accessible label", () => {
  const page = read("frontend/pages/settings.js"), styles = read("frontend/styles.css");
  assert.match(page, /label class="storage-cache-limit"[\s\S]*?select data-image-cache-limit aria-label="Image cache limit"/);
  assert.match(styles, /\.storage-cache-limit\s*\{\s*display:\s*grid;/);
  assert.match(styles, /\.storage-cache-limit select\s*\{\s*width:\s*100%;/);
});
