const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "frontend", "backend", "app.js"), "utf8");
function slice(from, to) { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return source.slice(a, b); }
const { artworkStem } = new Function(`${slice("  function artworkStem(", "  function isArtworkFileName")}; return { artworkStem };`)();
const { packWriter } = new Function(`${slice("  let packWriterTail", "  function artwork")}; return { packWriter };`)();

test("artwork file names depend on the source URL, not the list position", () => {
  const a = { paths: [["x", 0, "image"]], source: "https://img.test/a.jpg" };
  const b = { paths: [["x", 1, "image"]], source: "https://img.test/b.jpg" };
  const before = [a, b].map(artworkStem);
  const after = [{ paths: [["x", 0, "image"]], source: "https://img.test/new.jpg" }, a, b].map(artworkStem).slice(1);
  assert.deepEqual(after, before, "inserting an episode ahead of them keeps their names");
  assert.notEqual(before[0], before[1]);
  assert.match(before[0], /^\.image-[0-9a-f]{8}$/);
  assert.equal(artworkStem({ paths: [["image"]], source: "https://img.test/p.jpg" }), ".thumbnail");
});

test("pack writes run one at a time, in order, even after a failure", async () => {
  const log = []; let active = 0, peak = 0;
  const job = (name, ms, fail) => () => new Promise((resolve, reject) => {
    active++; peak = Math.max(peak, active); log.push(`start ${name}`);
    setTimeout(() => { active--; log.push(`end ${name}`); fail ? reject(new Error(name)) : resolve(name); }, ms);
  });
  const results = await Promise.allSettled([packWriter(job("a", 20)), packWriter(job("b", 5, true)), packWriter(job("c", 1))]);
  assert.equal(peak, 1);
  assert.deepEqual(log, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected", "fulfilled"]);
});
