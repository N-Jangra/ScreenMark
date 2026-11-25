const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createAdapter(plugin) {
  const window = { Capacitor: { Plugins: { RustDataCore: plugin } } };
  vm.runInNewContext(fs.readFileSync("frontend/backend/rust-data-core.js", "utf8"), { window, console, JSON, Number, String, Set });
  return window.SplitAppRustDataCore;
}

test("Rust detail cache round-trips Unicode JSON using a stable revision", async () => {
  const rows = new Map(), calls = [];
  const plugin = {
    putDetail: async row => { calls.push(["put", row]); rows.set(row.key, row); return { available: true, cached: true }; },
    getDetail: async ({ key, revision }) => { calls.push(["get", key, revision]); const row = rows.get(key); return row?.revision === revision ? { available: true, hit: true, json: row.json } : { available: true, hit: false }; }
  };
  const cache = createAdapter(plugin), item = { id: "a-1", updatedAt: 17, metadataFetchedAt: 41 };
  const details = { title: "攻殻機動隊", fetchedAt: 41, sections: [{ title: "Posters", image: "data:image" }] };
  assert.equal(await cache.putDetails(item, details), true);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.getDetails(item))), details);
  assert.equal(calls[0][1].revision, "41:17");
});

test("stale, absent, malformed, oversized, and unavailable native entries fall back safely", async () => {
  const cache = createAdapter({
    putDetail: async () => ({ available: true, cached: false }),
    getDetail: async () => ({ available: true, hit: true, json: "[]" })
  });
  assert.equal(await cache.getDetails({ id: "a", updatedAt: 1, fullDetailsAt: 2 }), null);
  assert.equal(await cache.putDetails({ id: "a", updatedAt: 1, fullDetailsAt: 2 }, { fetchedAt: 2, body: "x".repeat(4 * 1024 * 1024 + 1) }), false);
  assert.deepEqual(JSON.parse(JSON.stringify(await createAdapter(null).configure("auto"))), { available: false, budgetBytes: 0 });
});

test("transfer backup and restore records use the Rust sanitizer and safe browser fallback", async () => {
  const plugin = { sanitizeTransferRecord: async ({ json }) => {
    const rows = JSON.parse(json);
    for (const row of rows) { delete row.thumbnailPath; delete row.localImageFiles; if (String(row.image).startsWith("blob:")) row.image = ""; }
    assert.equal(rows[0].transferImages, undefined, "large image attachments stay outside the JNI payload");
    return { available: true, processed: true, json: JSON.stringify(rows) };
  } };
  const input = [{ title: "Show", thumbnailPath: "device/path", localImageFiles: [{ fileName: "art.webp" }], image: "blob:old", transferImages: { poster: "data:image/webp;base64,AA==" } }];
  const native = await createAdapter(plugin).sanitizeTransferRecords(input);
  assert.equal(native[0].thumbnailPath, undefined);
  assert.equal(native[0].localImageFiles, undefined);
  assert.equal(native[0].image, "");
  assert.equal(native[0].transferImages.poster, "data:image/webp;base64,AA==");
  const fallback = await createAdapter(null).sanitizeTransferRecords(input);
  assert.equal(fallback[0].thumbnailPath, undefined);
  assert.equal(fallback[0].image, "");
  assert.equal(fallback[0].transferImages.poster, "data:image/webp;base64,AA==");
});

test("restore patches are planned in Rust batches and retain the bounded JavaScript fallback", async () => {
  const received = [];
  const native = createAdapter({ planTransferPatches: async ({ json }) => {
    const rows = JSON.parse(json); received.push(rows);
    return { available: true, processed: true, json: JSON.stringify(rows.map(row => {
      const patch = {};
      for (const field of row.fields) { const blank = value => value == null || value === "" || value === false || value === 0 || (Array.isArray(value) && !value.length) || (value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length); if (blank(row.existing[field]) && !blank(row.incoming[field])) patch[field] = row.incoming[field]; }
      return Object.keys(patch).length ? patch : null;
    })) };
  } });
  const fields = ["favorite", "progress", "cachedDetails", "year"];
  const rows = [{ existing: { favorite: false, progress: 0, cachedDetails: {}, year: "2020", title: "Kept" }, incoming: { favorite: true, progress: 5, cachedDetails: { synopsis: "saved" }, year: "2024", title: "Changed" } }, { existing: { progress: 9 }, incoming: { progress: 2 } }];
  const patches = await native.planTransferPatches(rows, fields);
  assert.equal(patches[0].favorite, true);
  assert.equal(patches[0].progress, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(patches[0].cachedDetails)), { synopsis: "saved" });
  assert.equal(patches[0].year, undefined, "existing non-empty fields are preserved");
  assert.equal(patches[0].title, undefined);
  assert.equal(patches[1], null);
  assert.deepEqual(received[0][0].fields, fields);
  assert.equal(received[0][0].existing.title, undefined, "only restore fields cross JNI");
  const fallback = await createAdapter(null).planTransferPatches(rows, fields);
  assert.equal(fallback[0].favorite, true);
  assert.equal(fallback[0].progress, 5);
  assert.equal(fallback[0].year, undefined);
  assert.equal(fallback[1], null);

});

test("detail screens use native cache before IndexedDB and aliases cached art by URL", () => {
  const app = fs.readFileSync("frontend/app.js", "utf8");
  const hydrate = app.slice(app.indexOf("async function hydrateDetails"), app.indexOf("function releaseHydratedDetails"));
  assert.ok(hydrate.indexOf("native?.getDetails") < hydrate.indexOf("window.SplitAppIDB.getDetails"));
  assert.match(app, /hydrateThumbnails\(\[item\]\)/);
  const backend = fs.readFileSync("frontend/backend/app.js", "utf8");
  assert.match(backend, /imageUrl:\$\{ref\.candidate\.signature\}/);
});
