# ScreenMark performance plan: evidence and phase decisions

## Reconciled Phase 0 evidence and Phase 1 gate (2026-11-30)

This section supersedes the earlier preliminary Phase 0/1 tables below where their sample descriptions differ. Values are classified as user-action measurements or benchmark constructs. All cold traces below used a verified Android force-stop and distinct relaunch PID with IndexedDB retained; none is an empty-storage launch.

### Phase 0 measurements

**User actions — process-cold detail opens.** Three title categories were measured on realme RMX3242 / Android 13, 8 cores, 4 GiB, library size 611. The cache settings differed, so these are observations, not an A/B comparison:

| Cache state / title category | Detail read / data ready | First content frame | Data → presented frame | First / all initially visible artwork | Rust refill phases |
| --- | ---: | ---: | ---: | ---: | --- |
| Auto, full-memory movie (2,815 B) | 102.6 ms / 102.6 ms | 181.5 ms | 79.0 ms | 480.6 / 480.6 ms | no IDB read |
| Auto, full-memory series (99,178 B) | 202.8 ms / 202.8 ms | 467.5 ms | 264.9 ms | 1,401.9 / 1,482.4 ms | no IDB read |
| Low, compact series (200,560 B) | IDB 318.1 ms; data ready 425.2 ms | 146.8 ms | 251.2 ms | 385.2 ms / not completed in trace | bridge serialization 2.5, native 0.65, WebView 38.35, decode 0.2 ms; refill 42.7 ms |
| Low, compact series (99,178 B) | IDB 467.4 ms; data ready 573.0 ms | 140.7 ms | 292.8 ms | 385.4 ms / not completed in trace | serialization 1.6, native 0.704, WebView 61.296, decode 0.1 ms; refill 65.7 ms |
| Low, compact movie (2,815 B) | IDB 260.3 ms; data ready 386.0 ms | 190.9 ms | 87.9 ms | 495.0 / 495.0 ms | serialization 0.1, native 0.536, WebView 21.46, decode 0.1 ms; refill 23.4 ms |

The detail size does not explain the IDB spread: the 2.8 KiB, 99 KiB, and 200 KiB compact rows took 260, 467, and 318 ms respectively. An earlier 958.6 ms compact read remains an outlier, not discarded evidence. Rust cache lookup itself was about 1–5 ms when attempted; these first-process-cold details were not in the Rust warm-ID set, so they fell through to IndexedDB. In the full-memory samples, no IDB/Rust lookup occurred. Artwork timings are actual first-visible image decode observations, not the Settings progressive-cache workload.

One TVD detail trace with diagnostics enabled measured first-content frame 172.9 ms and data-ready-to-frame 194.6 ms. Episodes and Ratings user actions recorded render work 21.5, 106.1, and 129.7 ms across the tab selections; corresponding first-presented tab frames were 61.2, 35.4, and 38.2 ms. ADB touch scrolls were physically performed in both tabs; 20 retained frame-gap samples had maxima 16.554–16.566 ms. Thus measured scroll was smooth, while tab render work includes a >100 ms pass. The trace set is small and these values should not be treated as percentiles.

**Reopen rate.** Diagnostics observed one TVD reopen in the same WebView session (two opens, one unique title), plus two additional controlled opens in a separate automation sequence. Both reused full details already held in JavaScript memory. This is not a representative user reopen-rate sample; no population rate is available. Do not infer low reopen rate or justify warming from it.

**Benchmark constructs.** The production record benchmark used 111 complete detail records / 1,163,711 serialized bytes, nine passes, 16 single-title samples, and 240 artwork entries. Sample size distribution: p50 2,937 B, p90 25,379 B, max 198,169 B; all 111 records fit the configured 4 MiB per-entry cap and 4 MiB aggregate Rust budget (the sample is 1.16 MB). The saved-detail library contained 547 full detail rows. Per-pass values are preserved in Settings result JSON. The prior Settings run reported pre/post internal PSS 472,386 / 313,002 KiB and independent post-cleanup Android PSS 258,068 KiB; these are different sampling moments and not a controlled PSS delta. A separate full-vs-compact startup experiment read 611 rows: full hydration median 2,329 ms (2,286.9–2,641.9), compact 1,498.5 ms (1,440.8–1,743.7). Its PSS deltas were noisy across GC and are not used as a memory improvement claim.

### Phase 1 decision table (completed before further implementation)

| Finding from Phase 0 | Decision |
| --- | --- |
| No measured process-cold open is consistently below 100 ms. Full-memory data-ready was 102.6–202.8 ms; compact retained-IDB reads were 260.3–467.4 ms, with a 958.6 ms outlier. | Phase 2 is justified for compact cold reads. Keep worker keyed get as production pending a same-record bounded-count A/B; existing alternatives are not yet sufficient evidence to change strategy. |
| Compact IDB is a major cold-open component, while full-memory opens also have slow first-content and artwork. Read latency varied substantially independent of record size. | Investigate read strategies and startup/hydration separately; do not assume serialization is the compact-read bottleneck. |
| Rust lookup/native refill are low single-digit milliseconds; measured WebView refill overhead is tens of milliseconds. | Phase 3 bridge/pipelining experiment is warranted only as a controlled benchmark. Keep bytes and chunk size 16; Rust source inspection confirms raw JSON values are appended without per-record parse/re-encode. No representation change is indicated. |
| Observed same-session reopen count is too small and already hits full JS memory. | Skip Phase 4 warming. Do not build speculative background warm-up. |
| Actual visible frame and artwork delays exceed 100 ms on several opens; Episodes/Ratings render work reached 106.1/129.7 ms, although measured touch scrolling was smooth. | Phase 5 is justified for tab/render path and image critical-path inspection. Do not change episode chunk size or add a scroll queue absent scroll evidence. |

**Phase 1 gate:** the table is now filled. Phase 2 and a bounded Phase 3 experiment plus targeted Phase 5 investigation are evidence-triggered. Phase 4 is skipped. No later-phase product change is authorized by these measurements alone; each change remains gated on an isolated, relevant measurement.

This document records the Phase 0–6 work on a realme RMX3242 (Android 13, 8 cores, 4 GiB). The installed debug app used the `rust` detail-cache mode and the library’s normal `auto` memory setting for the final Settings benchmark. The library had 611 items. No data representation or database schema change was made. The Settings run exercised 111 complete production detail records (1,163,711 serialized bytes), not synthetic data.

## Phase 0: measurement and baseline

Phase 0 tracing records user actions separately from benchmark constructs. A process-cold trace is accepted only with a successful ADB force-stop and a distinct relaunch PID; these runs retained IndexedDB, so they are not empty-cache tests. Trace data avoids title names and IDs. It includes data-ready/presented-frame timing, artwork decode, selected-tab paint, physical-input scroll frames, reopen state, and Rust refill phase timing.

After the two evidence-triggered changes below, three verified process-cold/IndexedDB-retained title opens measured:

| User-flow measure | Values | Median / range |
| --- | --- | --- |
| Full details ready | 263.8, 239.6, 228.0 ms | 239.6 ms |
| IndexedDB full-detail read | 213.7, 104.2, 100.2 ms | 104.2 ms |
| Data ready to presented frame | 216.7, 144.6, 104.7 ms | 144.6 ms |
| First route content frame | 78.2, 179.3, 165.1 ms | 165.1 ms |
| First visible artwork decode | 1067.2, 623.2, 712.1 ms | 712.1 ms; 623.2–1067.2 ms |
| Rust refill WebView bridge overhead | 63.8, 27.4, 152.8 ms | 63.8 ms |

Native refill work was below 1 ms in these user traces. Two same-session reopens reused full details already in JavaScript memory; they did not read IndexedDB or Rust. Their first artwork decode was 270.8 and 215.0 ms. A separate uncontrolled trace is retained but excluded from the cold-open summary. A physical touch scroll trace measured a maximum frame gap of 16.806 ms. Selected-tab first presented frames ranged from 47.8 to 309.4 ms; this small trace set is diagnostic rather than a stable percentile estimate.

These samples are small and title-dependent. The earlier pre-change cold-open median was 319.3 ms, but the samples were not paired; the apparent change to 239.6 ms is indicative and is not a controlled improvement claim.

## Phase 1: classify the measured costs

| Finding | Decision |
| --- | --- |
| Cold full-detail open is not under 100 ms. | Investigate IndexedDB and the post-data presentation path; do not describe the current screen as meeting the latency target. |
| IndexedDB read is the largest single cold-open component, with a 104.2 ms median and 213.7 ms maximum in the three accepted traces. | Run the production-record strategy A/B before changing the durable read path. |
| Native Rust work is small, while WebView refill overhead is tens to hundreds of milliseconds and refill is asynchronous. | Preserve the record format and schedule the Rust refill after the detail view has received two paint frames. |
| Reopens already reuse full in-memory details; only two repeat opens are represented. | Do not add automatic cache warming based on this small sample. |
| Actual first artwork decode remains 623–1067 ms; a real touch scroll is smooth. | Keep the visible-image priority change, but do not add a scroll queue or claim the artwork target is met. The remaining image delay needs a later user-flow-focused investigation. |

## Phase 2: production-record IndexedDB A/B

The final Settings run compared the same 2,407-byte saved detail record over nine alternating passes. Every strategy returned the complete value with parity. The store contained 660 rows and a full-store clone was 9,535,795 bytes.

| Strategy | Median | Maximum |
| --- | ---: | ---: |
| Existing worker keyed get | 91.9 ms | 96.0 ms |
| Main-thread keyed get | 85.8 ms | 108.7 ms |
| Main-thread `getAll(IDBKeyRange.only(id), 1)` | 84.7 ms | 86.1 ms |
| Main-thread full-store `getAll()` then filter | 647.1 ms | 721.9 ms |

Keep the worker keyed read. The key-range alternatives save only about 7 ms at the median, while running on the UI thread; the full-store alternative clones nearly 9.5 MB and takes about 0.65 seconds. The evidence does not justify moving reads to the main thread or materializing the store. No cursor-walk or signature-index change was indicated by these measurements.

## Phase 3: bridge and representation decision

The final same-record-set comparison kept the object representation in IndexedDB and the Rust cache’s existing byte representation. The UI needs full detail objects, IndexedDB currently stores structured objects, and the Rust wrapper already transfers a binary payload. Changing IndexedDB to strings would add parsing and migration work without removing the WebView transfer. No representation change was made, so no migration was introduced. Any future representation proposal must document what IndexedDB stores, what the UI consumes, revision checks, migration behavior, and full read/write parity before implementation.

Rust’s selected Android binary transport reported these nine batch phase samples:

- Writes: serialization 13.0–14.9 ms, native work 6.2–15.0 ms, WebView overhead 52.6–67.6 ms, response decode 0–0.2 ms.
- Reads: serialization 0–0.3 ms, native work 3.5–6.1 ms, WebView overhead 52.1–64.4 ms, response decode 13.3–14.3 ms.

This confirms the Rust computation is not the dominant cost; bridge and response handling account for more time. Keep the existing binary bridge and avoid adding queueing or pipelining without evidence that end-to-end latency improves without increasing memory or tail latency. The targeted production change defers background Rust refill until two paint frames after detail data is ready; the data format and IndexedDB revision semantics remain unchanged.

## Phase 4: cache warming

Skipped. Reopens already hit full JavaScript in-memory details and do not invoke a Rust/IndexedDB read. The trace set is too small to establish a useful warm-up target or quantify FIFO churn. The final benchmark’s PSS change also argues against speculative preloading; no all-record warm-up was added.

## Phase 5: rendering and artwork

The Settings page benchmark measured hidden template/mount/layout work, not display paint. Nine-pass medians were: Shows 0.4 ms, Movies 0.7 ms, Shows watchlist 1.5 ms, Discover 0.1 ms, details overview 2.5 ms, episodes 14.5 ms, ratings 6.2 ms, cast shell 2.3 ms, Statistics 1.5 ms, and Profile 3.8 ms. The larger Episodes details workload was 16.0 ms. Use the Phase 0 user-flow paint values above for actual presentation conclusions.

The saved-artwork benchmark requested 240 entries; 68 had cached image hits. Median first hit was 24.3 ms, while progressive completion was 301.8 ms. On actual detail opens, the first visible image still decoded after 623–1067 ms. The first four visible detail images now receive eager loading and high fetch priority, but the samples do not prove that this solved first-artwork latency. Keep Blob-progressive hydration and investigate the remaining actual-image path separately. Physical scrolling did not justify a queue, multithreading, or chunk-size change.

## Phase 6: final verification

One final on-device Settings run used the detailed selection: nine passes, up to 128 sampled records, 16 single-title records, 240 artwork entries, all three modes (JavaScript, Rust, combined), all five operation groups, all 12 page workloads, diagnostics enabled, and automatic binary transport. It ran for 280.6 seconds.

### Matched full-record read/write results

All three cache paths passed canonical full-record equality. The matched sample was the same 111 production records and 1,163,711 bytes for every path.

| Operation | IndexedDB / JavaScript p50 | Rust p50 | Rust max |
| --- | ---: | ---: | ---: |
| Batch write, 111 records | 362.8 ms | 85.2 ms | 94.6 ms |
| Batch read, 111 records | 404.1 ms | 72.3 ms | 86.7 ms |
| Single-record write (16 calls) | 89.7 ms | 7.1 ms | JavaScript 99.1 ms; Rust 16.8 ms |
| Single-record read (144 calls across nine passes) | 87.7 ms | 7.6 ms | JavaScript 109.3 ms; Rust 32.9 ms |

The benchmark also ran serial single calls across the full 111-record matched sample. Median total write time was 10,836.7 ms for IndexedDB and 1,109.3 ms for Rust; median total read time was 10,532.7 ms and 1,101.7 ms respectively. These totals intentionally include 111 calls. Combined mode’s matched cold read-through was 142.6 ms (Rust miss 6.4 ms, IndexedDB fallback 136.2 ms), followed by a 16.7 ms refill.

At that time, Rust batch and single-record medians were below 100 ms, but JavaScript batch reads/writes and cold full-detail user opens were not. This is historical evidence; see the final status section below for the latest comparable run.

### Cleanup, memory, device, and tests

- Rust cache parity: JavaScript, Rust, and combined all `true`.
- Benchmark cleanup: all 222 temporary Rust entries were removed; the benchmark also requested deletion of its isolated IndexedDB rows.
- Settings benchmark PSS: 196,562 KiB before and 232,019 KiB during the post-workload snapshot (a transient +35,457 KiB, taken before the final cleanup block).
- Post-cleanup Android `dumpsys meminfo`: process `13154`, PSS 194,645 KiB, about 1,917 KiB below the pre-run snapshot. The benchmark’s temporary PSS rise did not persist after cleanup.
- Device: realme RMX3242, Android 13, 8 cores, 4 GiB; installed debug package `com.cuemark.screenmark.test`.
- `npm test`: 351 passed, 0 failed.

### Phase outcome

This phase outcome reflects the measurements available at that time. The later paused status and latest comparable results are recorded at the end of this document.

## Final cleaned APK Settings run — 2026-11-30

The final Android debug build, including verified cleanup reporting and with the rejected transferable path removed, was installed on the realme RMX3242. Settings ran nine measured passes, requested 128 batch records, sampled 16 single-title records and 240 artwork entries, used direct Rust binary transport, selected all 12 page workloads, all three cache modes and all five operation groups, and enabled Phase 0 diagnostics. The real detail sample contained 111 records / 1,163,711 bytes from a 611-title library. Duration was 294.7 seconds. The same-sample worker transport A/B was run immediately before removing the failed experiment; its results are preserved below.

| Path / operation | p50 | Maximum |
| --- | ---: | ---: |
| JavaScript IndexedDB batch write, 111 records | 280.5 ms | 346.7 ms |
| JavaScript IndexedDB batch read, 111 records | 343.1 ms | 526.4 ms |
| JavaScript single writes, 16 calls | 91.3 ms | 109.1 ms |
| JavaScript single reads, 144 calls | 93.6 ms | 176.4 ms |
| Rust batch write, 111 records | 102.4 ms | 135.3 ms |
| Rust batch read, 111 records | 83.1 ms | 89.0 ms |
| Rust single writes, 16 calls | 6.5 ms | 42.6 ms |
| Rust single reads, 144 calls | 7.7 ms | 60.4 ms |
| Combined warm batch read | 86.2 ms | 116.8 ms |
| Combined warm single read, 144 calls | 7.0 ms | 53.2 ms |

Canonical full-record parity passed for JavaScript, Rust, and combined paths. Rust reported 222 temporary entries removed and the post-run cache stats showed zero entries. The final benchmark removed 111 IndexedDB rows and reported `cleanupVerified: true`; an independent post-run audit found zero benchmark-prefixed IndexedDB rows and zero Rust entries (547 total saved detail rows remained). An earlier run had exposed 113 leftover benchmark-prefixed keys, including two older leftovers; they were explicitly deleted before this final run. The Settings benchmark now verifies cleanup by reading all requested keys after deletion.

The worker transport A/B rejected the transferable JSON experiment. Existing structured-clone worker batch writes measured 382.4 ms p50 / 551.2 ms max and reads 299.3 / 395.5 ms. Transferable JSON measured 411.0 / 548.7 ms writes and 316.2 / 437.7 ms reads. Full-record parity passed, but transfer was slower on both operations and did not improve frame gaps (both had a 16.6 ms median and 182.1 ms maximum). The transferable API, benchmark comparison, and related tests have been removed from source; structured-clone remains the production path. The main-thread comparison from the earlier run also remains rejected because its 231.8 ms max frame gap exceeded the worker path's 198.6 ms.

The final production-record read-strategy A/B passed parity. Worker keyed get measured 89.8 / 122.1 ms; main-thread keyed get 86.2 / 164.3 ms; main-thread key-range getAll 86.2 / 94.2 ms; full-store getAll/filter 609.7 / 678.5 ms while cloning 9.54 MB. The small main-thread median savings do not justify moving reads onto the UI thread.

The run recorded three verified Android process-cold opens with IndexedDB retained: details data ready in 228.0–263.8 ms (median 239.6), data-to-presented-frame in 104.7–216.7 ms (median 144.6), and first visible artwork decode in 623.2–1,067.2 ms. The Settings artwork workload had 69 hits among 240 keys / 1,815,736 bytes; Blob-progressive hydration measured 131.9 ms and first hit 29.2 ms. Page hidden DOM mount/layout stayed below 100 ms for every selected workload; Series Details Episodes measured 70.6 ms p50 / 74.8 ms max. These page figures are not visible-paint measurements.

Android `dumpsys meminfo` PSS snapshots outside the benchmark were 263,746 KiB before the run and 251,588 KiB after cleanup. The benchmark's internal PSS was 273,051 KiB before and 250,798 KiB at its post-workload snapshot (−22,253 KiB). Device PSS fell after this run; one workload does not establish a general memory improvement.

Final source verification: `npm test` passed 351/351; `node --check` passed for app, Settings and IndexedDB worker files; `git diff --check` passed. `npx cap sync android` and `./gradlew assembleDebug` succeeded; the resulting APK was installed and launched. Its packaged `app.js` hash matched the source and contained no transferable transport API.

### Phase gate summary

At that time, the transferable bridge proposal had been removed after regressing latency. JavaScript batch operations, process-cold title presentation, artwork decode, and some Rust/combined maxima remained above the requested 100 ms target. This older status is superseded by the final paused comparison below.

## Cold detail loading update and final Settings run — 2026-11-30

The current `loadDetails()` path was waiting for a compact-record full-detail lookup before setting `detailLoading` and rendering. That delayed the existing detail skeleton and also delayed reads of saved poster/artwork Blobs and folder-backed title images. The route now renders its loading state before awaiting full details, keeps the compact episode projection out of the complete detail view, starts independent saved-art and folder-image hydration alongside the IndexedDB read, and ignores late results after the request becomes stale. This improves time-to-visible loading UI and overlaps available local image work; it does not make the full detail record arrive sooner. The follow-up trace results are below.

### Process-cold trace follow-up

After that APK was installed, two additional traces used successful ADB force-stops and distinct relaunched PIDs while retaining IndexedDB. Diagnostics were enabled. The first process started with a compact in-memory projection and read the full production detail row from IndexedDB: data-ready 1,032.5 ms, IndexedDB read 958.6 ms, Rust refill bridge overhead 88.1 ms, first route content frame 112.8 ms, and first visible artwork decode 511.8 ms. A subsequent process-cold launch had the full detail record in memory at route open and therefore did not read IndexedDB: data-ready 208.0 ms, first route content frame 448.4 ms, and first visible artwork decode 1,301.3 ms. These are two different cache states, not a paired comparison; the outlying first IndexedDB read is evidence that cold worker/startup behavior needs more investigation, not a representative steady-state estimate. Neither sample meets the visible-content or artwork 100 ms target. The loading-state change was installed, but these diagnostic timings do not establish an improvement over a paired pre-change flow.

The rebuilt and installed debug APK was run once with nine passes, all three cache modes, all five operation groups, all 12 page/artwork workloads, diagnostics enabled, direct Android binary transport, a 128-record batch request, 16 single-title samples, and 240 artwork entries. The real sample was 111 full production records / 1,163,711 bytes from a 611-title library. Duration was 324.9 seconds.

| Operation | JavaScript + IndexedDB p50 / max | Rust p50 / max | Combined p50 / max |
| --- | ---: | ---: | ---: |
| Batch write, 111 records | 298.4 / 482.7 ms | 105.9 / 114.3 ms | not selected |
| Batch read, 111 records | 370.3 / 393.4 ms | 101.9 / 107.0 ms | 109.1 / 130.4 ms |
| Single writes, 16 calls | 101.8 / 128.6 ms | 9.8 / 37.7 ms | not selected |
| Single reads, 144 calls | 94.5 / 120.8 ms | 18.2 / 96.9 ms | 17.5 / 74.0 ms |

All three paths passed canonical full-record parity. The benchmark removed 222 temporary Rust entries and 111 temporary IndexedDB rows, and reported verified cleanup. An independent post-run audit found zero Rust entries, zero benchmark-prefixed IndexedDB keys, and all 547 saved detail rows intact. Benchmark PSS snapshots were 472,386 KiB before and 313,002 KiB after workload (−159,384 KiB); the independent post-cleanup Android snapshot was 258,068 KiB. These differing snapshots reflect when the workload and cleanup were sampled and are not a controlled memory-improvement claim.

All page workloads completed without errors. Hidden DOM mount/layout maxima remained below 100 ms (Episodes 83.9 ms); these are not visible-paint measurements. The 240-key artwork workload had 69 hits / 1,815,736 bytes; Blob-progressive completion was 197.9 ms p50 / 31.4 ms to first hit. The strategy A/B again passed parity: worker key-get 119.4 / 157.5 ms, main-thread key-get 98.2 / 153.6 ms, key-range getAll 91.6 / 118.7 ms, and full-store getAll/filter 613.4 / 828.3 ms while cloning 6,787,747 bytes. The small key-range median advantage does not justify moving the read off the worker.

`npm test` passed 351/351 on the final source. `npx cap sync android` and `./gradlew assembleDebug` succeeded after selecting the installed Java 17 JDK (the default Java 21 installation lacks `jlink`). The APK was installed and launched; its packaged `app.js` SHA-256 matched the source. The result confirms that read/write acceptance is still **not passed**: Rust batch medians and maxima remain above 100 ms, JavaScript batch paths are much slower, and this run did not include a new user-flow trace to quantify the immediate skeleton/artwork overlap. Do not port to SavePoint. Continue from this evidence after review, and run the next full Settings benchmark only after the next optimization pass.

## Final planned implementation before the Phase 6 run — 2026-11-30

The durable detail store remains unchanged. IndexedDB stores detail rows as structured-clone objects in `details` under `{ id, cachedDetails }`; the UI consumes normal JavaScript detail objects. Legacy detail data may still fall back to inline fields on `items`. Rust stores a bounded UTF-8 JSON byte copy keyed by item ID and a revision computed from the shared fetch timestamp plus `updatedAt` (`fetched:changed`). Rust batch writes parse tuple metadata and retain each detail JSON value as raw bytes; batch reads append a valid raw JSON slice directly to the response. The JavaScript adapter parses the returned batch once into UI objects. There is no string/schema migration proposal: replacing IndexedDB objects with serialized strings would add UI parsing and migration costs without removing the bridge transfer. The revision source remains the compact item row so cold-start writes and reads agree even if a saved detail object has an older fetch timestamp.

Before the final Settings run, three evidence-triggered pieces are now in the source:

1. The Phase 2 read A/B includes main-thread `getAll(range, 32)` over successive key ranges. It returns at most 32 detail rows per request, scans in key order until it finds the same last-selected production record, and reports pass timings, rows scanned, calls, total clone bytes, maximum single-batch clone size, per-strategy PSS snapshots, and full-record parity. It is diagnostic only; the worker keyed get remains production.
2. The Phase 3 bridge A/B keeps the 16-row chunk size fixed and compares 1, 2, 4, and current unbounded in-flight binary requests, alternating order over the same production sample. It records per-pass end-to-end and phase timings, parity, and PSS snapshots. The runner restores the existing unbounded behavior after the experiment. No queue/pipeline production change is presumed; adoption depends on measured end-to-end and memory/tail results.
3. Phase 5 measured detail artwork delay at 385–1,482 ms while visible user-tab frames and touch scrolling were fast. `prioritizeVisibleDetailImages()` already identifies the on-screen/near-screen set and marks it eager; `observeDeferredImages()` nevertheless waited for a later IntersectionObserver callback to start those images' cache lookup. The detail route now immediately activates only those already-prioritized eager images, retaining the same progressive IndexedDB lookup, queue bounds, cache-hit handling, and online fallback. This removes an avoidable scheduling hop, but the final device flow must measure whether first visible artwork improved.

The details page benchmark's hidden DOM mount values are not used as visible-paint evidence. Existing touch traces had ~16.6 ms maximum frame gaps, so this pass does not change episode chunk size or add a scroll queue. Existing repeat-open observations are insufficient to establish a representative reopen rate; Phase 4 warming remains skipped.

The full nine-pass Settings benchmark and production-record A/B remain to be run once on the rebuilt APK, after the above changes. Phase 6 will record per-pass p50/max, parity, complete cleanup, Android PSS/device state, actual detail artwork/tab/scroll flows, and `npm test`. Do not port to SavePoint until those Phase 6 gates are complete and the 100 ms acceptance status is reported honestly.

## Phase 6 final run — 2026-11-30

One final Settings benchmark ran on the installed debug APK with the saved detailed selection: 9 passes, 128-record batch, 16 single-title sample, 240 artwork requests, all 12 page workloads, all 3 cache modes, all 5 operation groups, direct Android binary transport, and diagnostics. It used 111 complete production records (1,167,106 bytes) from a 611-item library with 547 durable detail rows. Total benchmark duration was 353.3 seconds. Full-record canonical JSON parity passed for JavaScript, Rust, and combined paths.

### Production-record batch and single-record results

| Cache path | Batch write p50 / max | Batch read p50 / max | Single write p50 | Single read p50 |
| --- | ---: | ---: | ---: | ---: |
| JavaScript + IndexedDB | 265.7 / 373.8 ms | 422.0 / 508.5 ms | 94.9 ms | 89.5 ms |
| Rust binary bridge | 98.1 / 170.6 ms | 86.7 / 109.2 ms | 9.7 ms | 11.2 ms |
| Combined | — | 87.4 / 105.0 ms | — | 12.4 ms |

The Rust path is materially faster than JavaScript for the sampled batch and single-record operations, but the 100 ms gate is not fully met: Rust batch write/read maxima are 170.6/109.2 ms, and JavaScript batch operations remain far above 100 ms. The combined mode does not benchmark a write batch. These are end-to-end timings including the bridge, not Rust-only timings.

### Read and bridge diagnostic A/B

Every IndexedDB strategy returned the same record (parity passed). On the 547-row, 6,794,559-byte detail store, worker keyed get measured 92.2 ms p50 / 94.1 ms max; main-thread keyed get 91.7 / 119.0 ms; main-thread key-range `getAll` 87.4 / 110.7 ms; bounded `getAll(range, 32)` scan 3,278.1 / 3,338.6 ms; and full-store `getAll` plus filter 792.8 / 878.0 ms. The bounded scan made 18 calls, scanned 547 rows, cloned 6,794,576 bytes overall, and capped its largest individual batch clone at 719,150 bytes. Keep worker keyed get as production; neither scanning strategy is a latency improvement.

The diagnostic-only bridge test kept 16-row frames and compared 1, 2, 4, and unbounded in-flight calls on the same 111 records. All modes passed parity. End-to-end batch p50/max were: concurrency 1, write 168.2/374.1 ms and read 147.9/208.6 ms; concurrency 2, 70.4/140.5 and 71.2/93.5 ms; concurrency 4, 54.7/96.4 and 49.1/57.5 ms; unbounded, 71.7/98.7 and 67.5/87.9 ms. PSS deltas during these short mode runs were +37,264, +33,248, +11,890, and +31,118 KiB, respectively. Four in-flight calls are the best measured candidate for a production pipeline change, including lower measured PSS growth in this run, but remain diagnostic only; production behavior was restored to unbounded after the experiment. Adopt only in a subsequent implementation and final validation cycle.

### Pages, artwork, user flow, and memory

Hidden DOM mount/layout p50/max remained under 100 ms for all 11 page workloads: Shows 4.7/6.3 ms; Movies 5.1/5.6; Shows watchlist 12.4/12.7; Discover 2.5/2.6; details Episodes 70.4/74.9 and 72.5/74.8; Overview 30.2/31.4; Ratings 62.3/67.7; Cast shell 24.5/30.3; Statistics 13.1/13.3; Profile 30.7/31.4. These are hidden mount/layout timings, not display-paint guarantees. The saved-artwork workload had 69 hits of 240 requests; progressive completion was 537.9 ms p50, so the 100 ms artwork gate is not met.

The opt-in real detail flow recorded a warm in-memory open, not a process-cold/IndexedDB-cold measurement: data-ready-to-presented frame 112 ms, first visible artwork decode 973.2 ms, and 20 touch-scroll frame-gap samples capped at 16.569 ms. Six tab paints were recorded. Their first-presented-frame values were 26–269.9 ms; one Episodes render-work sample was 127.8 ms. This warm trace cannot validate the earlier eager-image scheduling change against process-cold artwork behavior. The process-cold evidence in the Phase 0 section remains the applicable cold-open sample.

Benchmark cleanup verified true: all 256 temporary Rust benchmark keys were removed, all 111 temporary IndexedDB benchmark records were removed, and Rust cache stats were zero entries / zero used bytes afterward. Saved production details remained at 547 rows. The benchmark's internal PSS snapshots were 435,759 KiB before and 341,053 KiB after the run (including cleanup/GC effects; not a controlled optimization delta). An independent post-run Android `dumpsys meminfo` measured 279,634 KiB total PSS, 45,944 KiB native heap private dirty, and 218,740 KiB total private dirty. Device: realme RMX3242, Android 13. The installed APK's packaged `app.js` hash matched the built source.

`npm test` passed 355/355. `npx cap sync android` and the Java 17 `./gradlew assembleDebug` build passed. `git diff --check` and JavaScript syntax checks passed. No data representation or production IndexedDB strategy change was made; the visible-image eager-activation fix remains in place. No files were staged or committed.

**Phase 6 verification is complete, performance acceptance is not.** Rust beats JavaScript for these sampled workloads, but JavaScript batch reads/writes, Rust batch tail latency, cold detail presentation, and artwork delay remain over the requested 100 ms target. The diagnostic bridge A/B identifies concurrency 4 as a promising next implementation experiment, but this run leaves it unadopted per the one-final-benchmark review checkpoint. Keep ScreenMark work scoped here and do not port it to SavePoint. A follow-up optimization cycle is required before claiming the goal's performance gate has passed.

## Four-frame production pipeline follow-up — 2026-11-30

The earlier bridge experiment was adopted: normal Android binary batch reads and writes now cap in-flight 16-row calls at four. The Settings A/B restores four after each explicit 1/2/4/unbounded diagnostic. A functional adapter test checks that both ordinary batch writes and reads reach four concurrent requests and preserve all 129 test records. `npm test` passed 356/356; the Java 17 Android debug build and install passed; packaged `app.js` SHA-256 matched the source.

The final nine-pass Settings run after that change (343.1 seconds, same 111 production rows and full selection) confirmed parity and cleanup. Its alternating bridge diagnostic measured four in-flight calls at 47.2 ms write p50 / 82.0 ms max and 36.4 ms read p50 / 68.6 ms max. Other diagnostics were slower: concurrency 1 p50 163.9/102.5 ms, concurrency 2 p50 62.8/53.8 ms, and unbounded p50 62.6/45.1 ms (write/read respectively). Four had the lowest measured p50 and maximum across both operations. PSS deltas varied by mode and do not establish a memory improvement. Full-record parity passed for all modes.

The primary Rust benchmark block later in the same long Settings run was slower (batch write 169.4 ms p50 / 199.8 max; read 144.1 / 194.9). Its bridge diagnostic phase breakdown showed only 7–21 ms of measured native work but 99–168 ms attributed to WebView wait. An immediate alternating adapter-vs-direct comparison on the same production records, after restarting the app process, returned wrapper p50 47.9 ms write / 43.0 ms read and direct p50 47.6 / 34.3 ms. Each path had one large scheduling outlier (wrapper write 341.8 ms, direct read 251.5 ms). Thus the four-frame code path is active and substantially faster under isolated same-record comparison, but the full-run tail remains variable; do not claim all end-to-end Rust batch passes meet 100 ms yet.

The final Settings run's JavaScript p50s were 293.7 ms write and 383.0 ms read; single write/read p50s were 93.3/90.4 ms. Rust single write/read were 9.7/8.8 ms. Page hidden DOM mount maxima remained below 100 ms (largest Episodes maximum 76.4 ms); artwork progressive completion was 347.6 ms. Rust cleanup verified: zero entries / zero used bytes after removing 256 temporary entries; all 547 saved detail records remained. Independent post-run device PSS was 214,347 KiB (native heap private dirty 41,900 KiB). The retained latest user-flow trace is still an older uncontrolled warm in-memory open, so it does not measure the current APK's process-cold behavior.

### IndexedDB batch-read experiment

On identical production IDs, full-value parity passed for worker structured-clone transfer, worker JSON-text transfer, and direct main-thread IndexedDB reads. For a 111-record, 1,268,663-byte sample, worker structured-clone p50/max was 308.6/341.8 ms, worker JSON text 292.9/308.9 ms, and main-thread reads 175.5/227.8 ms. A size sweep (16, 32, 64, 111 records) also favored main-thread batch reads, but remained 143.5–191.5 ms at p50. A concurrent animation-frame check showed worker reads causing 98–127 ms maximum frame gaps while main-thread reads caused 32–75 ms. Based on both latency and frame evidence, `SplitAppIDB.getDetailsBatch` now calls the page-side asynchronous IDB core directly to avoid returning the full object graph through a worker clone. Single-title reads and other database operations remain in the worker. The Settings run after this change improved JavaScript batch read p50 from 383.0 to 210.7 ms, still above target.

This historical run did not pass the 100 ms gate. Its status is superseded by the final paused comparison below.

## Final verification after direct batch-read change — 2026-11-30

After the main-thread batch-read change, `npm test` passed 358/358. `npx cap sync android` and the Java 17 `./gradlew assembleDebug` build passed; the APK was installed and the packaged `app.js` hash matched its source. The detailed Settings benchmark ran once on the realme RMX3242 / Android 13 with 611 library items, 111 full production records (1,167,106 bytes), 9 passes, 128-record batch, 16 single-title sample, 240 artwork requests, all 12 page workloads, all three cache modes, all five operation groups, direct Android binary transport, and diagnostics. Duration was 335.0 seconds.

| Cache path | Batch write p50 / max | Batch read p50 / max | Single write p50 | Single read p50 |
| --- | ---: | ---: | ---: | ---: |
| JavaScript + IndexedDB | 346.6 / 762.9 ms | 210.7 / 252.8 ms | 110.5 ms | 86.9 ms |
| Rust binary bridge, production concurrency 4 | 169.4 / 247.8 ms | 140.0 / 164.4 ms | 4.9 ms | 6.6 ms |
| Combined | — | 145.2 / 207.4 ms | — | 7.1 ms |

The JavaScript batch read path improved 45% at the p50 from the previous 383 ms run, but writes remain noisy and slow. Rust remains faster than JavaScript across both batch and single-title operations, but this full-run Rust block still misses 100 ms. The same run's alternating pipeline diagnostic reported four-call p50 56.2 ms write / 41.1 ms read and max 315.0 / 62.0 ms. The write maximum is an isolated long-tail outlier; do not claim all calls met 100 ms. Full-record parity passed. Matched same-record batch p50s were JavaScript 407.4 ms write / 281.0 ms read and Rust 172.7 / 148.1 ms.

IndexedDB A/B parity passed. Worker key-get was 88.3 ms p50 / 156.7 ms max, main key-get 91.5/114.0, key-range getAll 86.8/105.1, bounded count-32 scan 2,749.4/3,052.9, and full-store getAll/filter 596.1/713.5 ms. Keep single-record worker get; the two scanning approaches remain unfit for production reads.

All selected page workloads completed. Hidden DOM mount maxima remained below 100 ms (largest Episodes max 73.5 ms). The 240-entry artwork test completed progressively in 281.8 ms p50. A fresh verified process-cold trace used force-stop PID 8981 → PID 10209 with IndexedDB retained. App state had the full detail in memory, so that trace did not measure an IndexedDB or Rust read: first content frame 379.7 ms, data-ready-to-presented-frame 159.7 ms, first visible artwork decode 1,214.5 ms. Episodes and Overview first presented frames were 174.6 and 245.3 ms; render work was 60.0 and 140.7 ms. No physical scroll was recorded in this cold trace. The 100 ms cold-content and artwork goals remain unmet.

Benchmark cleanup verified true: all 256 temporary Rust entries and 111 IndexedDB benchmark rows were removed. Rust stats after the run showed zero entries / zero used bytes and durable detail count remained 547. Internal PSS was 251,895 KiB before and 271,629 KiB after. Independent Android `dumpsys meminfo` measured 239,200 KiB total PSS and 39,476 KiB native heap private dirty. The keep-awake edge-tap loop and five-minute PSS monitor remain running.

**Status at that time:** the Rust bridge cap and JavaScript batch-read path were implemented and verified. The under-100 ms gate had not passed. See the final paused status below for the latest comparable benchmark.

## Latest verification after eager online-image race — 2026-11-30

The current source and installed APK remain the state described by this run. `frontend/app.js` SHA-256 is `6cd2243d8aaccf0ee30639217a47edda0102fafbd78d1bc5d813739189704da1` in both the working source and `android/app/src/main/assets/public/app.js`. `git diff --check`, `node --check frontend/app.js`, and `node --check frontend/backend/idb-store.js` passed. The latest `npm test` run passed 359/359 after adding a regression check for eager detail images racing online URL loading against IndexedDB artwork lookup. `npx cap sync android` and Java 17 `./gradlew assembleDebug` passed after this source change and the resulting APK was installed. No files were staged or committed.

The one detailed Settings benchmark for this implementation cycle ran for 349.5 seconds on the realme RMX3242 / Android 13 with a 611-item library, 111 complete production detail records (1,167,106 bytes), and 547 durable detail rows. It used 9 passes, 128-record batch, 16 single-title sample, 240 artwork entries, all 12 page workloads, all three cache modes, all five operation groups, direct Android binary transport, and diagnostics. Full-record parity passed for JavaScript, Rust, and combined paths.

| Cache path | Batch write p50 / max | Batch read p50 / max | Single write p50 | Single read p50 |
| --- | ---: | ---: | ---: | ---: |
| JavaScript + IndexedDB | 276.8 / 425.4 ms | 276.7 / 307.1 ms | 93.8 ms | 89.1 ms |
| Rust binary bridge, production concurrency 4 | 168.9 / 184.6 ms | 151.1 / 211.3 ms | 9.7 ms | 10.2 ms |
| Combined | — | 147.6 / 166.1 ms | — | 10.9 ms |

The diagnostic-only bridge concurrency comparison measured concurrency 1 at 213.1/377.7 ms write and 146.0/223.5 ms read; concurrency 2 at 100.8/124.7 and 71.1/103.8; concurrency 4 at 60.4/77.0 and 41.7/204.3; and unbounded at 59.5/127.5 and 55.8/99.2. The production default remains four in-flight calls based on the prior controlled comparison and functional adapter coverage; this run shows variable tails, so the default does not guarantee every batch under 100 ms. IndexedDB strategies all preserved full-value parity: worker key-get 90.0/98.6 ms, main key-get 88.5/113.0, range getAll 87.3/88.4, bounded count-32 scan 3,203.8/3,386.6, full-store getAll/filter 720.9/859.3. Keep the worker keyed single-record path and the direct asynchronous main-thread batch route; neither scanning strategy is suitable.

All selected page workloads completed without errors; hidden DOM mount maxima were at most 74.7 ms and are not visible-paint evidence. The saved-artwork benchmark progressive-completion p50 was 576.3 ms. Benchmark cleanup was verified: 256 temporary Rust entries and 111 temporary IndexedDB rows were removed; Rust cache stats were zero entries / zero bytes and 547 saved detail records remained. Internal PSS before/after was 386,650 / 273,243 KiB (not a controlled memory delta); an independent Android snapshot measured total PSS 224,118 KiB and native heap private dirty 43,192 KiB.

A subsequent verified process-cold trace had a force-stop and distinct PID transition (10209 → 11314), but the detail data was already full in JavaScript memory, so it does not measure a cold database read. First content frame was 387.1 ms, data-ready-to-presented frame 162.9 ms, and first visible artwork decode 1,547.2 ms; Overview and Episodes first presented frames were 276.3 and 177.1 ms, with render work 117.2 and 88.7 ms. The new eager-image code races the online URL against IndexedDB only when online and not local-only. The device reported no network connectivity during this trace, so this run does not establish that the online race improved artwork latency; the measured artwork target remains unmet. No causal gain is claimed from comparison with prior traces because cache state and conditions differ.

The terminal ADB daemon could not be started in the current sandbox (`could not install *smartsocket* listener: Operation not permitted`), preventing a fresh independent device snapshot now. The independent PSS and device details above were captured during the benchmark run. The 5-minute edge-tap keep-awake loop and PSS monitor were previously confirmed running; their continued process state cannot be rechecked while ADB is unavailable. **Performance acceptance remains not passed**: JS and Rust batch reads/writes, artwork, and visible detail presentation exceed 100 ms in this run. Keep ScreenMark active and do not port to SavePoint.

The full `npm test` command was rerun after the latest source change: 51 test files passed and `tests/server.test.js` failed. Running that file alone reproduced the failure in all 11 cases before their assertions because Node could not bind `127.0.0.1` (`listen EPERM: operation not permitted`). This is the sandbox's network-listener restriction; it did not expose a server assertion failure. `git diff --check` and both JavaScript syntax checks passed again. Treat the suite as not fully green until `tests/server.test.js` can run in an environment that permits localhost sockets.

## Historical Rust baseline comparison — 2026-11-30 (paused)

The user has paused optimization and asked for documentation updates. The historical reference from `z/CONTINUE-HERE.md` is batch write 77.4 ms p50 / 164.2 max, batch read 77.8 / 105.0, single write 8.5 / 42.3, and single read 6.4 / 49.6. This section preserves the comparison evidence and does not claim the baseline goal is fully met.

### Latest all-workload Settings result

The same Settings selection ran for 350.0 s on the realme RMX3242 / Android 13: 611 library items, 111 full details / 1,167,106 bytes, 547 durable detail rows, nine passes, all 12 page workloads, all three modes, all five operation groups, direct binary transport, and 240 artwork entries. Full-record parity passed for JavaScript, Rust and combined modes.

| Path | Batch write p50 / max | Batch read p50 / max | Single write p50 / max | Single read p50 / max |
|---|---:|---:|---:|---:|
| JavaScript + IndexedDB | 278.7 / 354.2 ms | 274.9 / 302.1 ms | 93.4 / 120.8 ms | 89.4 / 100.5 ms |
| Rust main block | 162.7 / 176.5 ms | 198.6 / 241.8 ms | 10.9 / 25.0 ms | 11.3 / 49.5 ms |
| Combined | — | 153.0 / 219.6 ms | — | 9.9 / 112.8 ms |

The main Rust block is slower than the historical reference. In this same run the embedded, alternating bridge diagnostic found four in-flight 16-row frames fastest and lowest-tail among its tested production settings: write 61.4 / 92.8 ms and read 47.3 / 70.1 ms. Other tested medians/maxima were concurrency 1 write 214.3/467.6 and read 154.2/210.3; concurrency 2 write 75.5/129.6 and read 74.9/83.9; unbounded write 96.6/135 and read 72.4/171.1. After the diagnostic, production concurrency was restored to four. This comparison ran after page/artwork workloads but before the sequential IndexedDB and main Rust sections, so it does not replace the main full-run result.

### Same-record transport A/B

The device runner then sampled 111 real full-detail records / 1,268,551 bytes over nine passes with complete parity and cleanup. The automatic production adapter (binary with Capacitor fallback) measured batch write 50.5 ms p50 / 106.1 max and batch read 50.4 / 81.7. The lower-level direct path measured 47.7 / 95.1 write and 62.7 / 65.1 read at 16-row frames / four in flight. Eight frames measured 49.0 / 100.6 write and 56.7 / 87.6 read; 32-row frames 72.4 / 99.0 and 74.6 / 88.7; 64-row frames 126.8 / 141.4 and 77.5 / 93.1; eight-row frames had 75.1 ms write p50 with >100 ms maxima; two in-flight frames measured 136.3 / 146.1 write and 106.9 / 120.7 read; unbounded measured 52.3 / 98.6 and 48.2 / 87.3. All runs used full-record read parity, removed 111 temporary Rust rows, and ended at zero cache entries. Keep 16 rows/four in flight: four was best across p50 and maximum in the complete Settings A/B; the lower-level isolated run had order-dependent variation and does not justify switching production to unbounded.

A separate nine-pass single-operation A/B used the same 16 full production rows / 214,394 bytes. Binary direct p50/max was 7.5/29.9 ms for writes and 8.1/19.8 ms for reads, compared with Capacitor JSON at 15.7/92.0 and 18.3/112.3 ms. All 144 writes and reads per mode passed; cleanup left zero Rust entries/bytes. Direct single write beats the historical p50/max; direct single read improves the maximum but its 8.1 ms p50 remains above the old 6.4 ms p50. These are isolated serial calls and are not interchangeable with the full Settings main-block values.

## Small-record synchronous bridge and final comparable benchmark — 2026-11-30

The Android source was rebuilt and installed before measurement. For individual records no larger than 64 KiB, the adapter can use a capability-gated synchronous JavaScriptInterface into the Rust cache. Larger records retain the asynchronous direct binary WebMessage route; unavailable direct transport retains the existing fallback. Reads use an atomic Rust size-bounded operation, so an oversized entry is not copied onto the UI thread. A frame-responsiveness check found no synchronous-read animation-frame gaps above 20 ms.

The final comparable full Settings benchmark used a realme RMX3242 / Android 13, 611 library items, 111 production full-detail records / 1,167,106 bytes, nine measured passes, 16 single-title samples, 240 artwork entries, all 12 page workloads, three modes, five operation groups, direct transport, and no diagnostics. It ran for 47.4 seconds. Full-record parity passed for JavaScript and Rust; cleanup removed 111 temporary Rust entries and 111 IndexedDB rows, left zero Rust entries/bytes, and preserved 547 durable detail rows.

| Rust operation | p50 / max | Historical p50 / max | Comparison |
|---|---:|---:|---|
| Batch write | 79.6 / 112.4 ms | 77.4 / 164.2 ms | p50 +2.2 ms; max −51.8 ms |
| Batch read | 71.4 / 87.8 ms | 77.8 / 105.0 ms | both lower |
| Single write | 4.4 / 10.3 ms | 8.5 / 42.3 ms | both lower |
| Single read | 4.6 / 17.1 ms | 6.4 / 49.6 ms | both lower |

The latest pipeline diagnostic (diagnostics enabled, no pages) tested concurrency 1/2/4/8/unbounded. Eight inflight frames had the lowest p50s in that run: write 45.4/96.2 ms and read 43.2/69.6 ms. This is a diagnostic context and should not be substituted for the full Settings result. The isolated single-call A/B measured direct binary write 4.0/48.5 ms and read 3.2/176.5 ms; the read had one long-tail outlier. Capacitor JSON control p50s were 13.4 ms write and 14.4 ms read. These isolated results do not replace the full Settings benchmark either.

**Status:** The historical baseline is close but not fully beaten in the comparable full Settings run because batch-write p50 is 2.2 ms above reference. The 100 ms target is also not fully met. The user considers the current result sufficient for now and asked to stop improvements and update the documentation. No further optimization is active; do not port to SavePoint. The ADB watcher session handles are unverified and must not be assumed active.

## Earlier unmeasured single-operation route note (superseded)

The current source adds binary WebMessage operations for single detail reads and writes. Android handles only records up to 64 KiB inline on the callback/UI thread; larger records and callbacks arriving off the UI thread go through the serialized executor. A revision-aware Rust size probe lets a matching miss or small hit use the inline route without changing cache statistics. Capacitor JSON remains the fallback when direct transport is unavailable or fails.

The earlier note described the implementation before its device validation; the subsequent section above supersedes that status. Rust unit tests, focused adapter/benchmark tests, JS syntax checks, Android Java 17 build/install, package/source hash, and `git diff --check` passed for the measured build.

Historical diagnostic runs above have their own PSS and cleanup details; do not combine their memory snapshots with the final comparable run. No files were staged or committed.
