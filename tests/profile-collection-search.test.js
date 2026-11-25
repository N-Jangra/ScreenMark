const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("frontend/pages/profile.js", "utf8");

test("profile collection search state is applied to both series and movie lists", () => {
  assert.match(source, /const searchKey = `\$\{kind\}\|\$\{favorites\}`/);
  assert.match(source, /const searchText = collectionSearchValues\.get\(searchKey\) \|\| ""/);
  assert.match(source, /const matchesSearch = item => !normalizedSearch \|\| lowerTitle\(item\)\.includes\(normalizedSearch\)/);
  assert.match(source, /window\.SplitAppPages\.setCollectionSearch = \(key, value\) =>/);
});
