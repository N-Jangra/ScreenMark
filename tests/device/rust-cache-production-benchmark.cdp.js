// Run from this app directory after launching a debuggable CueMark app and
// forwarding its WebView socket to localhost:9222. Usage:
// node tests/device/rust-cache-production-benchmark.cdp.js <package> [serial] [--batch-write] [--batch-read] [--single-read] [--passes=N] [--records=N] [--pipeline=1|2|4|8|0]
// This compares IndexedDB, the RustDataCore Capacitor bridge, and experimental
// direct WebMessage JSON/binary response paths using real app library records.
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const WebSocket = require("ws");

const pkg = process.argv[2];
const serial = process.argv[3] || process.env.ADB_SERIAL || "JB7LZHZHXWV4AYON";
if (!pkg) throw new Error("Pass an installed debuggable app package");
const selected = new Set(process.argv.slice(4));
const cdpPort = Math.max(1, Math.min(65535, Number([...selected].find(value => /^--cdp-port=\d+$/.test(value))?.split("=")[1]) || Number(process.env.SCREENMARK_CDP_PORT) || 9222));
const wants = name => selected.size === 0 || selected.has(`--${name}`);
const passCount = Math.max(1, Math.min(15, Number([...selected].find(value => /^--passes=\d+$/.test(value))?.split("=")[1]) || 3));

const adb = (...args) => execFileSync("adb", ["-s", serial, ...args], { encoding: "utf8" });
const pssKb = () => {
  const text = adb("shell", "dumpsys", "meminfo", pkg);
  const match = text.match(/^\s*TOTAL\s+(\d+)/m) || text.match(/TOTAL PSS:\s*(\d+)/i);
  return match ? Number(match[1]) : null;
};
const pageTarget = () => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${cdpPort}/json/list`, response => {
    let body = "";
    response.on("data", chunk => body += chunk);
    response.on("end", () => {
      try { resolve(JSON.parse(body).find(row => row.type === "page")); }
      catch (error) { reject(error); }
    });
  }).on("error", reject);
});
const runInWebView = async expression => {
  const target = await pageTarget();
  if (!target) throw new Error("No debuggable app WebView found on localhost:9222");
  try {
    const visibility = JSON.parse(target.description || "{}");
    if (visibility.visible === false) throw new Error("App WebView is hidden; unlock and foreground the app before benchmarking.");
  } catch (error) {
    if (/WebView is hidden/.test(String(error?.message))) throw error;
  }
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const timer = setTimeout(() => { socket.close(); reject(new Error("WebView benchmark timed out")); }, 240000);
    socket.on("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })));
    socket.on("message", raw => {
      const message = JSON.parse(raw.toString());
      if (message.id !== 1) return;
      clearTimeout(timer); socket.close();
      const result = message.result?.result;
      if (message.error || result?.subtype === "error" || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message.error || message.result.exceptionDetails || result.value)));
      else resolve(result?.value);
    });
    socket.on("error", error => { clearTimeout(timer); reject(error); });
  });
};

async function benchmarkProductionCaches(selectedOperations = []) {
  const selected = new Set(selectedOperations);
  const wants = name => selected.size === 0 || selected.has(`--${name}`);
  const passCount = Math.max(1, Math.min(15, Number([...selected].find(value => /^--passes=\d+$/.test(value))?.split("=")[1]) || 3));
  const commonChunkRows = Number([...selected].find(value => /^--chunk=\d+$/.test(value))?.split("=")[1]) || 16;
  const writeChunkRows = Number([...selected].find(value => /^--write-chunk=\d+$/.test(value))?.split("=")[1]) || commonChunkRows;
  const readChunkRows = Number([...selected].find(value => /^--read-chunk=\d+$/.test(value))?.split("=")[1]) || commonChunkRows;
  const pipelineValue = [...selected].find(value => /^--pipeline=(1|2|4|8|0)$/.test(value));
  const pipelineLimit = pipelineValue ? Number(pipelineValue.split("=")[1]) : 8;
  const sampleLimit = Math.max(1, Math.min(256, Number([...selected].find(value => /^--records=\d+$/.test(value))?.split("=")[1]) || 256));
  const rust = window.Capacitor?.Plugins?.RustDataCore;
  const adapter = window.SplitAppRustDataCore;
  if (!rust || !adapter || !window.SplitAppIDBCore) throw new Error("Production Rust and IndexedDB APIs are missing");
  adapter.setDirectChunkRowsForBenchmark(writeChunkRows, readChunkRows);
  adapter.setDirectPipelineForBenchmark(pipelineLimit);
  const availability = await rust.isAvailable();
  if (!availability?.available) throw new Error("Production Rust library did not load in this APK");
  const before = await rust.stats();
  const db = await window.SplitAppIDBCore.open();
  const tx = db.transaction(["items", "details"], "readonly");
  const request = store => new Promise((resolve, reject) => {
    const pending = tx.objectStore(store).getAll();
    pending.onsuccess = () => resolve(pending.result || []);
    pending.onerror = () => reject(pending.error);
  });
  const [items, detailRows] = await Promise.all([request("items"), request("details")]);
  const itemById = new Map(items.map(item => [String(item.id), item]));
  const encoder = new TextEncoder();
  const detailsOf = row => row.cachedDetails || row.value || row.details || null;
  const availableBytes = Math.max(0, Number(before.budgetBytes) - Number(before.usedBytes));
  const availableEntries = Math.max(0, Math.min(256, 256 - Number(before.entries)));
  let used = 0;
  const records = [];
  for (const row of detailRows) {
    const id = String(row.id), item = itemById.get(id), details = detailsOf(row);
    if (!item || !details || details.compact) continue;
    const json = JSON.stringify(details), bytes = encoder.encode(json).length;
    const revision = adapter.revisionOf(item, details);
    if (!revision || bytes > 4 * 1024 * 1024 || records.length >= Math.min(availableEntries, sampleLimit) || used + bytes > availableBytes) continue;
    records.push({ id, item, details, json, bytes, revision, benchItem: { ...item, id: `__rust_cache_bench__${id}` } });
    used += bytes;
  }
  if (!records.length) throw new Error(`No real detail records fit the Rust cache (budget ${before.budgetBytes}, used ${before.usedBytes})`);
  const stable = value => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
    return value;
  };
  const equal = (left, right) => JSON.stringify(stable(left)) === JSON.stringify(stable(right));
  const checksum = { value: 0 };
  const keys = records.map(row => row.benchItem.id);
  const idbKeys = records.map(row => `__rust_cache_bench_idb__${row.id}`);
  const idbEntries = records.map((row, index) => ({ id: idbKeys[index], value: row.details }));
  for (const key of keys) await adapter.removeDetail(key);

  try {
  await window.SplitAppIDB.putDetailsBatch(idbEntries);
  const idbWritePasses = [];

  let idbBatchReadPasses = [], idbSingleReadMs = 0;
  if (wants("batch-read")) {
    const warm = await window.SplitAppIDB.getDetailsBatch(idbKeys);
    if (warm.some((value, index) => !value || !equal(value, records[index].details))) throw new Error("IndexedDB batch-read warm-up mismatch");
  }
  if (wants("single-read")) {
    const start = performance.now();
    for (let round = 0; round < 3; round++) for (let index = 0; index < records.length; index++) {
      const value = await window.SplitAppIDB.getDetails(idbKeys[index]);
      if (!value || !equal(value, records[index].details)) throw new Error(`IndexedDB single-read mismatch at ${records[index].id}`);
      checksum.value += String(value.title || "").length;
    }
    idbSingleReadMs = performance.now() - start;
  }

  const rustItems = records.map(row => row.benchItem);
  const rustRows = records.map((row, index) => ({ item: rustItems[index], details: row.details }));
  const rustPutBatch = wants("direct") ? adapter.putDetailsBatchDirect.bind(adapter) : (rows, onProgress, onTiming) => adapter.putDetailsBatch(rows, onProgress, onTiming, wants("capacitor") ? "capacitor" : "auto");
  const rustGetBatch = wants("direct") ? adapter.getDetailsBatchDirect.bind(adapter) : (items, onProgress, onTiming) => adapter.getDetailsBatch(items, onProgress, onTiming, wants("capacitor") ? "capacitor" : "auto");
  const rustTransport = wants("direct") ? "direct" : wants("capacitor") ? "capacitor" : "auto";
  if (wants("direct") && !adapter.directTransportAvailable()) throw new Error("Experimental binary Rust transport is unavailable in this WebView");
  let rustWritePasses = [], rustWriteTiming = [];
  if (wants("batch-write") || wants("batch-read") || wants("single-read")) {
    const warm = await rustPutBatch(rustRows);
    if (warm.length !== rustRows.length || warm.some(value => !value)) throw new Error("Rust batch-write warm-up did not cache every real record");
  }
  let rustBatchReadPasses = [], rustSingleReadMs = 0, rustReadTiming = [];
  if (wants("batch-read")) {
    // Untimed warm-up: the measured read passes below alternate backend order.
    const warm = await rustGetBatch(rustItems);
    if (warm.length !== records.length || warm.some((value, index) => !value || !equal(value, records[index].details))) throw new Error("Rust batch-read warm-up mismatch");
  }
  for (let pass = 0; pass < passCount; pass++) {
    const order = pass % 2 ? ["rust", "javascript"] : ["javascript", "rust"];
    for (const backend of order) {
      if (wants("batch-write")) {
        const start = performance.now();
        if (backend === "javascript") {
          await window.SplitAppIDB.putDetailsBatch(idbEntries);
          idbWritePasses.push(performance.now() - start);
        } else {
          let timing = null;
          const written = await rustPutBatch(rustRows, () => {}, value => { timing = value; });
          rustWritePasses.push(performance.now() - start); rustWriteTiming.push(timing);
          if (written.length !== rustRows.length || written.some(value => !value)) throw new Error(`Rust batch write mismatch in pass ${pass + 1}`);
        }
      }
      if (wants("batch-read")) {
        const start = performance.now();
        if (backend === "javascript") {
          const values = await window.SplitAppIDB.getDetailsBatch(idbKeys);
          if (values.length !== records.length || values.some(value => !value)) throw new Error(`IndexedDB batch-read mismatch in pass ${pass + 1}`);
          idbBatchReadPasses.push(performance.now() - start);
        } else {
          let timing = null;
          const values = await rustGetBatch(rustItems, () => {}, value => { timing = value; });
          if (values.length !== records.length || values.some(value => !value)) throw new Error(`Rust batch-read mismatch in pass ${pass + 1}`);
          rustBatchReadPasses.push(performance.now() - start); rustReadTiming.push(timing);
        }
      }
    }
  }
  // Compare complete production values outside the timed loops so deep parity
  // checks do not inflate the bridge and deserialization measurements.
  if (wants("batch-read")) {
    const [idbValues, rustValues] = await Promise.all([window.SplitAppIDB.getDetailsBatch(idbKeys), rustGetBatch(rustItems)]);
    if (idbValues.length !== records.length || rustValues.length !== records.length) throw new Error("Final parity sample length mismatch");
    for (let index = 0; index < records.length; index++) {
      if (!equal(idbValues[index], records[index].details) || !equal(rustValues[index], records[index].details) || !equal(idbValues[index], rustValues[index])) throw new Error(`Final complete-value parity mismatch at ${records[index].id}`);
    }
  }
  const idbBatchReadMs = idbBatchReadPasses.reduce((sum, value) => sum + value, 0);
  const rustBatchReadMs = rustBatchReadPasses.reduce((sum, value) => sum + value, 0);
  if (wants("single-read")) {
    const start = performance.now();
    for (let round = 0; round < 3; round++) for (let index = 0; index < records.length; index++) {
      const value = await adapter.getDetails(rustItems[index], rustTransport);
      if (!value || !equal(value, records[index].details)) throw new Error(`Rust single-read mismatch at ${records[index].id}`);
      checksum.value += String(value.title || "").length;
    }
    rustSingleReadMs = performance.now() - start;
  }

  if (wants("combined")) for (const key of keys) await adapter.removeDetail(key);
  let combinedColdMs = 0;
  if (wants("combined")) {
    const start = performance.now();
    for (const row of records) {
      let value = await adapter.getDetails(row.benchItem);
      if (!value) {
        value = await window.SplitAppIDB.getDetails(row.id);
        if (!value) throw new Error(`IDB fallback missed real row ${row.id}`);
        if (!await adapter.putDetails(row.benchItem, value)) throw new Error(`Rust read-through did not cache ${row.id}`);
      }
      if (!equal(value, row.details)) throw new Error(`Combined cold-path mismatch at ${row.id}`);
      checksum.value += String(value.title || "").length;
    }
    combinedColdMs = performance.now() - start;
  }
  let combinedWarmMs = 0;
  if (wants("combined")) {
    const start = performance.now();
    for (let round = 0; round < 3; round++) for (const row of records) {
      const value = await adapter.getDetails(row.benchItem) || await window.SplitAppIDB.getDetails(row.id);
      if (!value || !equal(value, row.details)) throw new Error(`Combined warm-path mismatch at ${row.id}`);
      checksum.value += String(value.title || "").length;
    }
    combinedWarmMs = performance.now() - start;
  }

  let cleanupRemoved = 0;
  for (const key of keys) if (await adapter.removeDetail(key)) cleanupRemoved++;
  const cleanupCheck = await adapter.getDetails(records[0].benchItem);
  if (cleanupCheck) throw new Error("Rust cache removal left a benchmark record readable");
  const after = await rust.stats();
  return {
    title: document.title,
    libraryItems: items.length,
    storedDetailRecords: detailRows.length,
    sampledRealRecords: records.length,
    requestedRecordLimit: sampleLimit,
    sampleBytes: used,
    cacheBudgetBytes: before.budgetBytes,
    cacheEntriesBefore: before.entries,
    cacheEntriesAfterCleanup: after.entries,
    cleanupRemoved,
    operations: [...selected],
    passCount,
    directChunkRows: writeChunkRows === readChunkRows ? writeChunkRows : null,
    directWriteChunkRows: writeChunkRows,
    directReadChunkRows: readChunkRows,
    directMaxInFlight: pipelineLimit || "unbounded",
    indexedDb: {
      writePassMs: idbWritePasses,
      writeMedianMs: [...idbWritePasses].sort((a, b) => a - b)[Math.floor(idbWritePasses.length / 2)] || 0,
      batchReadThreePassesMs: idbBatchReadMs,
      batchReadPassMs: idbBatchReadPasses,
      singleReadThreePassesMs: idbSingleReadMs
    },
    rustBridge: {
      writePassMs: rustWritePasses,
      writeMedianMs: [...rustWritePasses].sort((a, b) => a - b)[Math.floor(rustWritePasses.length / 2)] || 0,
      writeTiming: rustWriteTiming,
      batchReadThreePassesMs: rustBatchReadMs,
      batchReadPassMs: rustBatchReadPasses,
      readTiming: rustReadTiming,
      singleReadThreePassesMs: rustSingleReadMs
    },
    combinedReadThrough: { coldMissIdbFillMs: combinedColdMs, threeWarmReadPassesMs: combinedWarmMs },
    rustStatsBefore: before,
    rustStatsAfterCleanup: after,
    jsHeap: performance.memory ? { usedBytes: performance.memory.usedJSHeapSize, totalBytes: performance.memory.totalJSHeapSize } : null,
    checksum: checksum.value,
      transport: wants("direct") ? "AndroidX WebMessageListener ArrayBuffer → JNI Rust" : wants("capacitor") ? "Capacitor plugin JSON envelope → JNI Rust" : adapter.directTransportAvailable() ? "Automatic: direct binary Rust transport with Capacitor fallback" : "Capacitor plugin JSON envelope → JNI Rust (binary route unavailable)",
      note: "Timings run inside the production WebView using real IndexedDB detail records and the installed native Rust cache; they include JS serialization/parsing and transport overhead."
  };
  } finally {
    // Do not leave disposable benchmark values in the user's in-memory cache
    // if a cache path, parity check, or result serialization throws.
    for (const key of keys) { try { await adapter.removeDetail(key); } catch (_) {} }
    try { await window.SplitAppIDB.removeDetailsBatch(idbKeys); } catch (_) {}
    adapter.setDirectChunkRowsForBenchmark(16, 16);
    adapter.setDirectPipelineForBenchmark(8);
  }
}

(async () => {
  const pssBeforeKb = pssKb();
  const resultText = await runInWebView(`(${benchmarkProductionCaches.toString()})(${JSON.stringify([...selected])})`);
  const result = typeof resultText === "string" ? JSON.parse(resultText) : resultText;
  await new Promise((resolve, reject) => {
    const targetPromise = pageTarget();
    targetPromise.then(target => {
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      socket.on("open", () => socket.send(JSON.stringify({ id: 1, method: "HeapProfiler.collectGarbage" })));
      socket.on("message", raw => { if (JSON.parse(raw.toString()).id === 1) { socket.close(); resolve(); } });
      socket.on("error", reject);
    }, reject);
  });
  const pssAfterGcKb = pssKb();
  console.log(JSON.stringify({ package: pkg, serial, pssBeforeKb, pssAfterGcKb, result }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
