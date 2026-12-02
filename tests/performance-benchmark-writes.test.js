"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("detail-size diagnostics show the sampled share above the sync-read limit", () => {
  const settings = read("frontend/pages/settings.js");
  assert.match(settings, /const overSyncLimitShare = sampleCount \? `\$\{\(overSyncLimit \* 100 \/ sampleCount\)\.toFixed\(1\)\}%` : "—"/);
  assert.match(settings, /\$\{overSyncLimit\} \(\$\{overSyncLimitShare\}\) exceed the 64 KiB synchronous-read limit/);
});

test("device benchmark repeats IndexedDB and Rust cache writes for the selected passes", () => {
  const app = read("frontend/app.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /for \(let pass = 0; pass < selection\.passes; pass\+\+\) \{\s*update\(`Writing IndexedDB/);
  assert.match(app, /for \(let pass = 0; pass < selection\.passes; pass\+\+\) \{\s*update\(`Writing Rust cache/);
  assert.match(app, /writePassMs: jsWritePassMs, singleWritePassMs: jsSingleWritePassMs, singleWriteMedianMs:/);
  assert.match(app, /writePassMs: rustWritePassMs, writeTimingPassMs: rustWriteTimingPassMs, singleWritePassMs: rustSingleWritePassMs, singleWriteMedianMs:/);
  assert.match(settings, /row\.writePassMs\?\.length \? readSummary\(row\.writeMs, row\.writePassMs\)/);
  assert.match(settings, /Batch write p50 \/ max or cold path/);
  assert.match(settings, /Single write p50 \/ max/);
  assert.match(settings, /results\?\.schemaVersion >= 18/);
  assert.match(settings, /results\?\.validation\?\.cachePaths\?\.\[key\] === true/);
  assert.match(app, /cleanupVerified = Array\.isArray\(remaining\) && remaining\.every\(value => !value\)/);
  assert.match(app, /benchmarkResult\.cleanupIdbEntries = cleanupIdbEntries/);
});

test("batch sample controls cover the Rust cache capacity for large libraries", () => {
  const app = read("frontend/app.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /records: \[16, 32, 64, 128, 256\]/);
  assert.match(app, /Math\.min\(256, 256 - \(Number\(stats\.entries\) \|\| 0\)\)/);
  assert.match(app, /candidates\.length >= 256/);
  assert.match(settings, /data-detail-cache-benchmark-records/);
  assert.match(app, /records: \[16, 32, 64, 128, 256\]/);
});

test("direct Rust device benchmark reports and applies the production 16-row chunk size", () => {
  const benchmark = read("tests/device/rust-cache-production-benchmark.cdp.js");
  assert.match(benchmark, /const commonChunkRows = Number\([\s\S]*?\|\| 16/);
  assert.match(benchmark, /const writeChunkRows = Number\([\s\S]*?\|\| commonChunkRows/);
  assert.match(benchmark, /const readChunkRows = Number\([\s\S]*?\|\| commonChunkRows/);
  assert.match(benchmark, /adapter\.setDirectChunkRowsForBenchmark\(writeChunkRows, readChunkRows\)/);
  assert.match(benchmark, /--pipeline=\(1\|2\|4\|8\|0\)/);
  assert.match(benchmark, /adapter\.setDirectPipelineForBenchmark\(pipelineLimit\)/);
  assert.match(benchmark, /finally \{[\s\S]*?setDirectChunkRowsForBenchmark\(16, 16\)[\s\S]*?setDirectPipelineForBenchmark\(8\)/);
});

test("Phase 2 benchmark includes bounded count-limited getAll pagination and clone accounting", () => {
  const app = read("frontend/app.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /bounded-getAll-count-32/);
  assert.match(app, /store\.getAll\(range, batchSize\)/);
  assert.match(app, /maxBatchCloneBytes/);
  assert.match(settings, /Bounded count-32 scan/);
  assert.match(settings, /boundedGetAll/);
});

test("large IndexedDB detail batches avoid the worker-to-page structured clone", () => {
  const source = read("frontend/backend/idb-store.js");
  assert.match(source, /getDetailsBatch: ids => core\.getDetailsBatch\(ids\)/);
  assert.match(source, /structured-clone on the UI thread/);
});

test("Phase 3 benchmark compares bounded Rust bridge pipeline counts with full parity", () => {
  const app = read("frontend/app.js"), adapter = read("frontend/backend/rust-data-core.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /concurrencyValues = \[1, 2, 4, 8, 0\]/);
  assert.match(app, /setDirectChunkRowsForBenchmark\?\.\(16, 16\)/);
  assert.match(app, /bridgePipeline = \{ scenario:/);
  assert.match(adapter, /setDirectPipelineForBenchmark\(value\)/);
  assert.match(adapter, /directProductionMaxInFlight = 8/);
  assert.match(adapter, /let directMaxInFlight = directProductionMaxInFlight/);
  assert.match(app, /finally \{ native\.setDirectPipelineForBenchmark\(8\); \}/);
  assert.match(settings, /Rust bridge pipeline experiment/);
});

test("combined batch reads use one Rust read and one IndexedDB fallback batch", () => {
  const app = read("frontend/app.js");
  assert.match(app, /if \(\(wants\("batch-read"\) \|\| wants\("single-read"\)\) && !wants\("batch-write"\)\) \{\s*await window\.SplitAppIDB\.putDetailsBatch\(idbKeys\.map/);
  assert.match(app, /const readCombinedBatch = async items => \{\s*const values = await native\.getDetailsBatch\(items/);
  assert.match(app, /window\.SplitAppIDB\.getDetailsBatch\(missing\.map\(index => items\[index\]\.id\)\)/);
  assert.match(app, /if \(wants\("batch-read"\)\) \{\s*const readStart = performance\.now\(\), batch = await readCombinedBatch\(combinedItems\)/);
  assert.match(app, /if \(wants\("single-read"\)\) for \(const item of combinedItems\.slice/);
});

test("selected page benchmarks measure template work and DOM mount/layout separately", () => {
  const app = read("frontend/app.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /mount\.innerHTML = html/);
  assert.match(app, /root\.getBoundingClientRect\(\); void root\.scrollHeight/);
  assert.match(app, /domMedianMs:[\s\S]*?nodeCount/);
  assert.match(settings, /Template or batch p50/);
  assert.match(settings, /DOM mount \+ layout p50 \/ max/);
  assert.match(settings, /do not measure display paint/);
  assert.match(app, /details-overview.*details-episodes.*details-ratings.*details-cast/);
  assert.match(settings, /Series details · Episodes/);
  assert.match(app, /needsPageDetailSample[\s\S]*?detailSampleForTab/);
  assert.match(app, /This saved detail sample has no \$\{detailView\} tab/);
  assert.match(app, /detailSampleBytes: detailSample\?\.detailsBytes/);
  assert.match(settings, /saved detail/);
  assert.match(app, /firstHitMedianMs:[\s\S]*?imageHits, imageBytes/);
  assert.match(app, /htmlBytes: entries\.length, passes: times\.length, error: ""/);
  assert.match(app, /SplitAppIDBCore\?\.getThumbs/);
  assert.match(app, /getThumbsProgressiveUrls/);
  assert.match(app, /Blob-stream and URL-stream reads returned different cached images/);
  assert.match(settings, /main-thread bulk/);
  assert.match(settings, /URL complete · .*Blob control/);
  assert.match(app, /selection\.pages\.includes\("details-cast"\)[\s\S]*?remainingSeries[\s\S]*?section\.kind === "people"/);
  assert.match(app, /if \(tab === "cast"\) return largestDetailSample\(samplesByCategory\.series\.filter\(row => \(row\.details\.sections \|\| \[\]\)\.some\(section => section\.kind === "people" && section\.items\?\.length\)\)\)/);
  assert.match(app, /castLazyFallback[\s\S]*?detailCastOnline: true, detailCastLoading: true/);
  assert.match(app, /Cast & Crew · lazy loading shell/);
  assert.match(settings, /First artwork \/ progressive total/);
});

test("single-title measurements time each production lookup and combined cache reports its own latency", () => {
  const app = read("frontend/app.js"), settings = read("frontend/pages/settings.js");
  assert.match(app, /for \(const id of idbKeys\.slice\(0, selection\.singleRecords\)\)[\s\S]{0,180}SplitAppIDB\.getDetails\(id\)[\s\S]{0,120}jsSingleReadPassMs\.push\(performance\.now\(\) - before\)/);
  assert.match(app, /for \(const item of rustItems\.slice\(0, selection\.singleRecords\)\)[\s\S]{0,150}native\.getDetails\(item, selection\.transport\)[\s\S]{0,120}rustSingleReadPassMs\.push\(performance\.now\(\) - singleReadStart\)/);
  assert.match(app, /singleReadPassMs: combinedSingleReadPassMs, singleReadMedianMs:/);
  assert.match(app, /benchmarkResult = \{ schemaVersion: 18,/);
  assert.match(app, /rustSlimMin: 1, rustCompactRows: rustCandidate\.compactRows, rustHydrateWouldRun: rustCandidate\.hydrateWouldRun/);
  assert.match(settings, /results\?\.compaction\?\.rustHydrateWouldRun === true/);
  assert.match(settings, /Rust\/combined candidate:.*rustCompactRows/);
  assert.match(settings, /results\.compaction\?\.rustHydrateWouldRun === false \? "Rust has no effect because this library has no saved detail records to cache\."/);
  assert.match(app, /warmupPasses: 1/);
  assert.match(app, /canonical full-record JSON equality on untimed cache warm-ups/);
  assert.match(app, /if \(!matchesDetails\(warmBatch\)\)/);
  assert.match(app, /validation: \{ method:/);
  assert.match(app, /writeTimingPassMs: rustWriteTimingPassMs/);
  assert.match(app, /readTimingPassMs: rustReadTimingPassMs/);
  assert.match(settings, /Rust native \/ JS transport p50 split/);
  assert.match(settings, /Batch throughput \(records\/s\)/);
  assert.match(settings, /recordsPerSecond\(row\.records, row\.readMedianMs\)/);
  assert.match(settings, /timingP50\(row\.writeTimingPassMs, "calls"\)/);
  assert.match(settings, /JNI\/native time from total wrapper time/);
  assert.match(app, /if \(wants\("batch-read"\) \|\| wants\("single-read"\)\) \{\s*const warmBatch = await native\.getDetailsBatch\(rustItems, undefined, undefined, selection\.transport\)/);
  assert.match(app, /if \(wants\("single-read"\) && rustItems\.length\) \{\s*const warmSingle = await native\.getDetails\(rustItems\[0\], selection\.transport\)/);
  assert.match(app, /if \(wants\("batch-read"\) \|\| wants\("single-read"\)\) \{\s*const warmBatch = await window\.SplitAppIDB\.getDetailsBatch\(idbKeys\)/);
  assert.match(app, /if \(wants\("single-read"\)\) \{\s*if \(idbKeys\.length\) \{\s*const warmSingle = await window\.SplitAppIDB\.getDetails\(idbKeys\[0\]\)/);
  assert.match(settings, /Single read p50 \/ max/);
  assert.match(settings, /Not selected/);
  assert.match(settings, /\["batch-write", "Batch writes"\]/);
  assert.match(settings, /\["single-read", "Single-title reads"\]/);
  assert.match(app, /const wants = operation => selection\.operations\.includes\(operation\)/);
  assert.match(app, /wants\("batch-write"\)/);
  assert.match(app, /wants\("batch-read"\)/);
  assert.match(app, /data-detail-cache-benchmark-operation/);
  assert.match(settings, /data-detail-cache-benchmark-single-records/);
  assert.match(settings, /data-detail-cache-benchmark-artwork-entries/);
  assert.match(app, /slice\(0, selection\.artworkEntries\)/);
  assert.match(settings, /Single-title sample/);
  assert.match(app, /transport: selection\.transport/);
  assert.match(app, /detailCacheBenchmarkSelection\.transport = root\.querySelector\("\[data-detail-cache-benchmark-transport\]"\)/);
  assert.match(settings, /data-detail-cache-benchmark-transport/);
  assert.match(settings, /Direct Android binary/);
  assert.match(settings, /Capacitor JSON bridge/);
});

test("Rust recommendation applicability is independent of the selected JavaScript threshold", () => {
  const app = read("frontend/app.js"), start = app.indexOf("  const rustCandidateApplicability = rows => {");
  const end = app.indexOf("\n  };", start);
  assert.ok(start >= 0 && end > start, "benchmark candidate applicability helper exists");
  const candidateApplicability = new Function(`${app.slice(start, end + 5)}; return rustCandidateApplicability;`)();
  assert.deepEqual(candidateApplicability([{ id: "small-library-title", detailsStore: true }]), { compactRows: 1, hydrateWouldRun: true });
  assert.deepEqual(candidateApplicability([{ id: "no-details" }]), { compactRows: 0, hydrateWouldRun: false });
  assert.deepEqual(candidateApplicability([]), { compactRows: 0, hydrateWouldRun: false });
  assert.match(app, /hydrateWouldRun: items\.length > 0 && \(prefs\.detailCacheMode !== "javascript" \|\| items\.some\(item => item\?\.cachedDetails\?\.compact\)\)/, "the result retains a separate applicability value for the currently selected mode");
});

test("real-record device benchmark compares IndexedDB writes and refuses a hidden WebView", () => {
  const benchmark = read("tests/device/rust-cache-production-benchmark.cdp.js");
  assert.match(benchmark, /visibility\.visible === false/);
  assert.match(benchmark, /putDetailsBatch\(idbEntries\)/);
  assert.match(benchmark, /batchReadThreePassesMs/);
  assert.match(benchmark, /singleReadThreePassesMs/);
  assert.match(benchmark, /writeMedianMs: \[\.\.\.idbWritePasses\]/);
  assert.match(benchmark, /putDetailsBatchDirect/);
  assert.match(benchmark, /getDetailsBatchDirect/);
  assert.match(benchmark, /wants\("direct"\)/);
  assert.match(benchmark, /wants\("capacitor"\)/);
  assert.match(benchmark, /writePassMs: rustWritePasses/);
  assert.doesNotMatch(benchmark, /\bjsWriteMs\b|\bjsReadMs\b/);
  assert.match(benchmark, /finally \{[\s\S]*?adapter\.removeDetail\(key\)[\s\S]*?removeDetailsBatch\(idbKeys\)/);
});

test("routine ScreenMark saves do not send unchanged full details back through the IDB worker", () => {
  const backend = read("frontend/backend/app.js"), store = read("frontend/backend/idb-store.js");
  assert.match(backend, /const itemDetailsRefs = new Map\(\)/);
  assert.match(backend, /detailsChangedIds: payload\.detailsChangedIds/);
  assert.match(store, /const detailsChanged = explicitDetails \? explicitDetails\.has\(id\)/);
  assert.match(store, /!current \|\| \(detailsChanged && incoming && !incoming\.compact\)/);
});
