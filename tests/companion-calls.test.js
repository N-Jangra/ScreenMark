"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "frontend");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("every SplitAppCompanion function the app calls is exported", () => {
  const exported = read("components/companion.js").match(/SplitAppCompanion = Object\.freeze\(\{([^}]*)\}/)[1].split(",").map(name => name.trim());
  const files = ["app.js", ...["pages", "components"].flatMap(dir => fs.readdirSync(path.join(root, dir)).map(name => `${dir}/${name}`))];
  for (const file of files.filter(name => name.endsWith(".js"))) {
    for (const [, name] of read(file).matchAll(/SplitAppCompanion\??\.(\w+)/g)) assert.ok(exported.includes(name), `${file} calls ${name}`);
  }
});
