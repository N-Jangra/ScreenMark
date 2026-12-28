"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.join(__dirname, "../frontend");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("every inline script is allowed by hash, so editing one needs a new hash", () => {
  const policy = html.match(/script-src ([^;"]*)/)[1];
  assert.doesNotMatch(policy, /unsafe-inline/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  assert.ok(scripts.length);
  for (const script of scripts) {
    const hash = crypto.createHash("sha256").update(script, "utf8").digest("base64");
    assert.ok(policy.includes(`'sha256-${hash}'`), `add 'sha256-${hash}' to script-src`);
  }
});

test("markup uses no inline event handlers, which the policy would block", () => {
  const files = ["app.js", "index.html", ...["pages", "components"].flatMap(folder => fs.readdirSync(path.join(root, folder)).map(name => `${folder}/${name}`))];
  for (const file of files) assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /\son[a-z]+=["']/, file);
});
