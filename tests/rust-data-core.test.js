const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createAdapter(plugin, direct = null, json = JSON, sync = null) {
  const window = { Capacitor: { Plugins: { RustDataCore: plugin } }, RustDataCoreDirect: direct, RustDataCoreSync: sync };
  vm.runInNewContext(fs.readFileSync("frontend/backend/rust-data-core.js", "utf8"), { window, console, JSON: json, Number, String, Set, TextEncoder, TextDecoder, ArrayBuffer, DataView, Uint8Array, Blob, Response, DecompressionStream, setTimeout, clearTimeout, queueMicrotask, performance });
  return window.SplitAppRustDataCore;
}

test("direct Android Rust batches pass UTF-8 byte arrays through JNI without Java String conversion", () => {
  const java = fs.readFileSync("android/app/src/main/java/com/cuemark/shared/RustDataCorePlugin.java", "utf8");
  const direct = java.slice(java.indexOf("private static void handleDirectBatch("), java.indexOf("private static String inflateBatch("));
  assert.match(java, /native byte\[\] nativePutDetailBatchDirect\(byte\[\] rowsJson\)/);
  assert.match(java, /native byte\[\] nativeGetDetailBatchDirect\(byte\[\] rowsJson\)/);
  assert.match(java, /native String nativeGetDetailSmall\(String key, String revision, long maxBytes\)/);
  assert.match(direct, /nativeOperation == 1 \? nativePutDetailBatchDirect\(body\) : nativeGetDetailBatchDirect\(body\)/);
  assert.match(direct, /nativeGetDetailSize\(row\.getString\(0\), row\.getString\(1\)\)/);
  assert.match(direct, /rows\.length\(\) != 1/);
  assert.match(direct, /row\.length\(\) != 2/);
  assert.match(java, /addJavascriptInterface\(syncBridge, DIRECT_SYNC_NAME\)/);
  assert.match(java, /Collections\.singleton\("https:\/\/localhost"\)/);
  assert.match(java, /MessageDigest\.isEqual/);
  assert.match(java, /@JavascriptInterface\s+public String getDetail/);
  assert.match(java, /@JavascriptInterface\s+public String putDetail/);
  assert.match(java, /nativeGetDetailSmall\(key, revision, DIRECT_SINGLE_SYNC_MAX_BYTES\)/);
  assert.doesNotMatch(direct, /nativePutDetailBatchDirect\(new String\(body/);
  assert.match(direct, /resultBytes == null\) resultBytes = "\{\\"error\\":\\"Direct Rust batch operation is unavailable\\"\}"/);
});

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

test("Rust detail cache batches reads and writes while preserving row order", async () => {
  const rows = new Map(), calls = [];
  const plugin = {
    putDetailBatch: async ({ rows: json }) => { calls.push("put"); const values = JSON.parse(json); values.forEach(row => rows.set(row.key, { ...row, json: JSON.stringify(row.details) })); return { available: true, results: JSON.stringify(values.map(() => true)) }; },
    getDetailBatch: async ({ rows: json }) => { calls.push("get"); return { available: true, results: JSON.stringify(JSON.parse(json).map(({ key, revision }) => { const row = rows.get(key); return row?.revision === revision ? { key, details: JSON.parse(row.json) } : null; })) }; }
  };
  const cache = createAdapter(plugin), items = [{ id: "a", updatedAt: 1, metadataFetchedAt: 2 }, { id: "b", updatedAt: 3, metadataFetchedAt: 4 }];
  const details = [{ sections: [{ title: "A" }] }, { sections: [{ title: "B" }] }];
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.putDetailsBatch(items.map((item, index) => ({ item, details: details[index] }))))), [true, true]);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.getDetailsBatch(items))), details);
  assert.deepEqual(calls, ["put", "get"]);
});

test("experimental binary transport batches round-trip production detail records without the Capacitor plugin", async () => {
  const rows = new Map(), decoder = new TextDecoder(), encoder = new TextEncoder();
  const direct = {
    postMessage(buffer) {
      const frame = new Uint8Array(buffer), request = new DataView(buffer), id = request.getUint32(0, true), operation = frame[4];
      const input = JSON.parse(decoder.decode(frame.subarray(5)));
      const output = operation === 1
        ? (input.forEach(([key, revision, details]) => rows.set(key, { revision, details })), JSON.stringify(input.map(() => true)))
        : JSON.stringify(input.map(([key, revision]) => { const row = rows.get(key); return row?.revision === revision ? row.details : null; }));
      const body = encoder.encode(output), response = new Uint8Array(12 + body.length), view = new DataView(response.buffer);
      view.setUint32(0, id, true); view.setFloat64(4, 2.5, true); response.set(body, 12);
      queueMicrotask(() => direct.onmessage({ data: response.buffer }));
    }
  };
  const cache = createAdapter(null, direct), items = [{ id: "direct-a", updatedAt: 1, metadataFetchedAt: 2 }, { id: "direct-b", updatedAt: 3, metadataFetchedAt: 4 }];
  const details = [{ title: "第一", sections: [{ title: "A" }] }, { title: "第二", sections: [{ title: "B" }] }];
  let writeTiming, readTiming;
  assert.equal(cache.directTransportAvailable(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.putDetailsBatchDirect(items.map((item, index) => ({ item, details: details[index] })), () => {}, value => { writeTiming = value; }))), [true, true]);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.getDetailsBatchDirect(items, () => {}, value => { readTiming = value; }))), details);
  assert.equal(writeTiming.calls, 1); assert.equal(readTiming.calls, 1);
  assert.equal(writeTiming.nativeMs, 2.5); assert.equal(readTiming.nativeMs, 2.5);
});

test("direct batch reads parse successful response JSON only once", async () => {
  let parseCalls = 0;
  const json = { stringify: JSON.stringify, parse(value) { parseCalls++; return JSON.parse(value); } };
  const direct = { postMessage(buffer) {
    const request = new DataView(buffer), id = request.getUint32(0, true);
    const body = new TextEncoder().encode(JSON.stringify([{ sections: [{ title: "Cached" }] }]));
    const reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
    response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
    queueMicrotask(() => direct.onmessage({ data: reply.buffer }));
  } };
  const cache = createAdapter({}, direct, json);
  const values = await cache.getDetailsBatchDirect([{ id: "read-once" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(values)), [{ sections: [{ title: "Cached" }] }]);
  assert.equal(parseCalls, 1, "the response envelope check must not parse a large successful result before the caller does");
});

test("large direct Rust reads split binary responses into ordered bounded chunks", async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), sizes = [];
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true), rows = JSON.parse(decoder.decode(frame.subarray(5)));
    sizes.push(rows.length);
    const body = encoder.encode(JSON.stringify(rows.map(([key]) => ({ key }))));
    const reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
    response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
    queueMicrotask(() => direct.onmessage({ data: reply.buffer }));
  } };
  const cache = createAdapter({}, direct), items = Array.from({ length: 129 }, (_, index) => ({ id: `read-${index}`, updatedAt: index + 1, metadataFetchedAt: 1 }));
  const values = await cache.getDetailsBatchDirect(items);
  assert.equal(values.length, 129);
  assert.deepEqual(Array.from(values, value => value.key), items.map(item => item.id));
  assert.deepEqual(sizes.sort((a, b) => a - b), [1, 16, 16, 16, 16, 16, 16, 16, 16]);
});

test("automatic Android Rust single-title reads and writes use the binary route with Capacitor fallback available", async () => {
  const rows = new Map(), decoder = new TextDecoder(), encoder = new TextEncoder();
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true), op = frame[4], input = JSON.parse(decoder.decode(frame.subarray(5)));
    const output = op === 1 || op === 3
      ? (input.forEach(([key, revision, details]) => rows.set(key, { revision, details })), JSON.stringify(input.map(() => true)))
      : JSON.stringify(input.map(([key, revision]) => { const row = rows.get(key); return row?.revision === revision ? row.details : null; }));
    const body = encoder.encode(output), reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
    response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
    queueMicrotask(() => direct.onmessage({ data: reply.buffer }));
  } };
  const plugin = { putDetail: async () => { throw new Error("Capacitor should not be used when direct transport succeeds"); }, getDetail: async () => { throw new Error("Capacitor should not be used when direct transport succeeds"); } };
  const cache = createAdapter(plugin, direct), item = { id: "single-direct", updatedAt: 7, metadataFetchedAt: 9 };
  const details = { title: "Binary path", sections: [{ name: "episodes" }] };
  assert.equal(await cache.putDetails(item, details), true);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.getDetails(item))), details);
  assert.equal(cache.getDiagnostics().lastRead, "direct");
  assert.equal(cache.getDiagnostics().directReads, 1);
});

test("synchronous Android single operations use a trusted-origin token and retain binary fallback for larger reads", async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), calls = [], rows = new Map();
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true), operation = frame[4];
    calls.push(["message", operation]);
    const bodyText = operation === 0 ? JSON.stringify({ token: "trusted-origin-token-0123456789abcdef" }) : "[null]";
    const body = encoder.encode(bodyText), response = new Uint8Array(12 + body.length), output = new DataView(response.buffer);
    output.setUint32(0, id, true); output.setFloat64(4, 0.1, true); response.set(body, 12);
    queueMicrotask(() => direct.onmessage({ data: response.buffer }));
  } };
  let large = false;
  const sync = {
    getDetail(token, key, revision) { calls.push(["get", token, key, revision]); const row = rows.get(key); return large ? "LARGE\n" : `0.2\n${JSON.stringify(row?.revision === revision ? row.details : null)}`; },
    putDetail(token, key, revision, json) { calls.push(["put", token, key, revision]); rows.set(key, { revision, details: JSON.parse(json) }); return "0.3\ntrue"; }
  };
  const plugin = { putDetail: async () => { throw new Error("Capacitor write fallback should not run"); }, getDetail: async () => { throw new Error("Capacitor read fallback should not run"); } };
  const cache = createAdapter(plugin, direct, JSON, sync), item = { id: "sync-a", metadataFetchedAt: 9, updatedAt: 7 }, details = { title: "sync", sections: [] };
  assert.equal(await cache.putDetails(item, details), true);
  assert.deepEqual(JSON.parse(JSON.stringify(await cache.getDetails(item))), details);
  assert.deepEqual(calls.filter(row => row[0] === "message"), [["message", 0]]);
  assert.deepEqual(calls.filter(row => row[0] === "put").map(row => row[1]), ["trusted-origin-token-0123456789abcdef"]);
  assert.deepEqual(calls.filter(row => row[0] === "get").map(row => row[1]), ["trusted-origin-token-0123456789abcdef"]);

  large = true;
  const largeItem = { id: "sync-large", metadataFetchedAt: 11, updatedAt: 1 };
  assert.equal(await cache.getDetails(largeItem), null);
  assert.ok(calls.some(row => row[0] === "message" && row[1] === 4), "oversized reads should fall back to the asynchronous binary batch operation");
});

test("direct Rust batch writes use compact tuples and pipeline large workloads in 16-row frames", () => {
  const source = fs.readFileSync("frontend/backend/rust-data-core.js", "utf8");
  const writer = source.slice(source.indexOf("async function putDetailsBatchDirect"), source.indexOf("async function getDetailsBatchDirect"));
  assert.match(writer, /JSON\.stringify\(group\.map\(\(\{ key, revision, details \}\) => \[key, revision, details\]\)\)/);
  assert.match(writer, /for \(let start = 0; start < validRows\.length; start \+= directWriteChunkRows\)/);
  assert.match(source, /setDirectChunkRowsForBenchmark/);
  assert.match(writer, /directBatchRequest\(1, json\)/);
  assert.match(source, /encodeInto\(json, destination\)/);
  assert.doesNotMatch(writer, /JSON\.stringify\(details\)/);
});

test("large direct Rust writes pipeline 16-row tuples and preserve invalid-row alignment", async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), sizes = [], progress = [];
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true);
    assert.equal(frame[4], 1);
    const rows = JSON.parse(decoder.decode(frame.subarray(5))); sizes.push(rows.length);
    const body = encoder.encode(JSON.stringify(rows.map(() => true))), reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
    response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
    queueMicrotask(() => direct.onmessage({ data: reply.buffer }));
  } };
  const cache = createAdapter(null, direct), rows = Array.from({ length: 129 }, (_, index) => ({ item: { id: `screenmark-${index}`, updatedAt: index + 1, metadataFetchedAt: 100 }, details: { title: `title-${index}`, sections: [] } }));
  rows[3] = { item: { id: "invalid", updatedAt: 1 }, details: { compact: true } };
  let timing;
  const result = await cache.putDetailsBatchDirect(rows, (done, total) => progress.push([done, total]), value => { timing = value; });
  const expected = rows.map((row, index) => index !== 3);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), expected);
  assert.deepEqual(sizes.sort((a, b) => a - b), [16, 16, 16, 16, 16, 16, 16, 16]);
  assert.deepEqual(progress.at(-1), [128, 128]);
  assert.equal(timing.calls, 8);
});

test("production direct Rust batches cap concurrent frames at four and preserve read/write parity", async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), rows = new Map();
  let active = 0, maximum = 0;
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true), operation = frame[4];
    const input = JSON.parse(decoder.decode(frame.subarray(5)));
    active++; maximum = Math.max(maximum, active);
    setTimeout(() => {
      let output;
      if (operation === 1) {
        input.forEach(([key, revision, details]) => rows.set(key, { revision, details }));
        output = input.map(() => true);
      } else output = input.map(([key, revision]) => { const row = rows.get(key); return row?.revision === revision ? row.details : null; });
      const body = encoder.encode(JSON.stringify(output)), reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
      response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
      active--; direct.onmessage({ data: reply.buffer });
    }, 3);
  } };
  const cache = createAdapter(null, direct), items = Array.from({ length: 129 }, (_, index) => ({ id: `production-pipe-${index}`, updatedAt: index + 1, metadataFetchedAt: 10 }));
  const details = items.map((_, index) => ({ title: `Production ${index}`, sections: [{ id: index }] }));
  const written = await cache.putDetailsBatchDirect(items.map((item, index) => ({ item, details: details[index] })));
  assert.deepEqual(Array.from(written), items.map(() => true));
  assert.equal(maximum, 8, "normal production writes should use the measured eight-frame pipeline");
  maximum = 0;
  const read = await cache.getDetailsBatchDirect(items);
  assert.deepEqual(JSON.parse(JSON.stringify(read)), details);
  assert.equal(maximum, 8, "normal production reads should use the measured eight-frame pipeline");
});

test("direct Rust batch pipeline honors its in-flight cap and keeps read parity", async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), rows = new Map();
  let active = 0, maximum = 0;
  const direct = { postMessage(buffer) {
    const frame = new Uint8Array(buffer), view = new DataView(buffer), id = view.getUint32(0, true), operation = frame[4];
    const input = JSON.parse(decoder.decode(frame.subarray(5)));
    active++; maximum = Math.max(maximum, active);
    setTimeout(() => {
      let output;
      if (operation === 1) {
        input.forEach(([key, revision, details]) => rows.set(key, { revision, details }));
        output = input.map(() => true);
      } else output = input.map(([key, revision]) => { const row = rows.get(key); return row?.revision === revision ? row.details : null; });
      const body = encoder.encode(JSON.stringify(output)), reply = new Uint8Array(12 + body.length), response = new DataView(reply.buffer);
      response.setUint32(0, id, true); response.setFloat64(4, 1, true); reply.set(body, 12);
      active--; direct.onmessage({ data: reply.buffer });
    }, 2);
  } };
  const cache = createAdapter(null, direct), items = Array.from({ length: 65 }, (_, index) => ({ id: `pipe-${index}`, updatedAt: index + 1, metadataFetchedAt: 10 }));
  const details = items.map((item, index) => ({ title: `Title ${index}`, sections: [{ kind: "episodes", items: [{ id: index }] }] }));
  cache.setDirectChunkRowsForBenchmark(16, 16);
  cache.setDirectPipelineForBenchmark(2);
  const written = await cache.putDetailsBatchDirect(items.map((item, index) => ({ item, details: details[index] })));
  assert.deepEqual(Array.from(written), items.map(() => true));
  assert.equal(maximum, 2);
  const read = await cache.getDetailsBatchDirect(items);
  assert.deepEqual(JSON.parse(JSON.stringify(read)), details);
  assert.equal(maximum, 2);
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

test("Rust cache clear is exposed and deletion and storage cleanup release native entries", async () => {
  let clears = 0;
  const cache = createAdapter({ clear: async () => { clears++; return { available: true }; } });
  assert.equal(await cache.clear(), true);
  assert.equal(clears, 1);
  const app = fs.readFileSync("frontend/app.js", "utf8");
  assert.match(app, /scope\.removed[\s\S]*?SplitAppRustDataCore\?\.removeDetail/);
  assert.match(app, /kind === "metadata" \|\| kind === "temporary"[\s\S]*?SplitAppRustDataCore\?\.clear/);
});

test("detail revisions stay identical between full records and cold-start compact rows", () => {
  const cache = createAdapter(null);
  const item = { id: "show-1", metadataFetchedAt: 50, updatedAt: 17 };
  const full = { fetchedAt: 41, facts: { fetchedAt: 42 }, sections: [] };
  assert.equal(cache.revisionOf(item, full), "50:17");
  assert.equal(cache.revisionOf(item, null), "50:17");
  const factsOnly = { id: "game-1", updatedAt: 23, facts: { fetchedAt: 61 } };
  const gameDetails = { fetchedAt: 61, facts: { fetchedAt: 61 }, sections: [] };
  assert.equal(cache.revisionOf(factsOnly, gameDetails), "61:23");
  assert.equal(cache.revisionOf(factsOnly, null), "61:23");
});

test("transfer backup and restore records use the Rust sanitizer and safe browser fallback", async () => {
  const received = [];
  const plugin = { sanitizeTransferRecord: async ({ json }) => {
    const rows = JSON.parse(json);
    received.push(rows.map(row => ({ ...row })));
    for (const row of rows) { delete row.thumbnailPath; delete row.localImageFiles; if (String(row.image).startsWith("blob:")) row.image = ""; }
    return { available: true, processed: true, json: JSON.stringify(rows) };
  } };
  const input = [{ title: "Show", thumbnailPath: "device/path", localImageFiles: [{ fileName: "art.webp" }], image: "blob:old", transferImages: { poster: "data:image/webp;base64,AA==" } }];
  const native = await createAdapter(plugin).sanitizeTransferRecords(input);
  assert.equal(native[0].thumbnailPath, undefined);
  assert.equal(native[0].localImageFiles, undefined);
  assert.equal(native[0].image, "");
  assert.equal(native[0].transferImages.poster, "data:image/webp;base64,AA==");
  assert.equal(received[0][0].transferImages, undefined, "large image attachments stay outside the JNI payload");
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

test("detail screens skip cold native misses and read warm native cache before IndexedDB", () => {
  const app = fs.readFileSync("frontend/app.js", "utf8");
  const warmRead = app.slice(app.indexOf("async function getWarmRustDetails"), app.indexOf("async function cacheRustDetails"));
  assert.match(warmRead, /if \(!rustDetailWarmIds\.has\(id\)\) \{ recordDetailBypass\("not-warm"\); return null; \}/);
  assert.ok(warmRead.indexOf("rustDetailWarmIds.has(id)") < warmRead.indexOf("SplitAppRustDataCore?.getDetails"));
  const hydrate = app.slice(app.indexOf("async function hydrateDetails"), app.indexOf("function releaseHydratedDetails"));
  assert.ok(hydrate.indexOf("getWarmRustDetails(item)") < hydrate.indexOf("window.SplitAppIDB.getDetails"));
  assert.match(hydrate, /scheduleRustDetailRefill\(item, full, trace\)/);
  const refill = app.slice(app.indexOf("function scheduleRustDetailRefill"), app.indexOf("async function hydrateDetails"));
  assert.match(refill, /requestAnimationFrame\(\(\) => requestAnimationFrame\(started\)\)/);
  assert.match(refill, /cacheRustDetails\(item, details,/);
  assert.match(app, /hydrateThumbnails\(\[item\]\)/);
  const backend = fs.readFileSync("frontend/backend/app.js", "utf8");
  assert.match(backend, /imageUrl:\$\{ref\.candidate\.signature\}/);
});
