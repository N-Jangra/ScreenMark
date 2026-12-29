# ScreenMark architecture

How ScreenMark stores, caches and moves its data, and why it is built this way. Paths are relative to the app folder (`z/ScreenMark`). This describes the code as it is; it does not contain measurements.

## 1. Goals and shape

ScreenMark is a web app (`frontend/`) packaged for Android with Capacitor. It is offline-first: the library lives on the device and works without a network.

Three ideas drive the design:

1. **One durable source of truth.** IndexedDB holds the library. Nothing else is required for correctness.
2. **A disposable fast layer.** An optional native Rust cache keeps full detail records in memory. It can be thrown away and rebuilt at any time.
3. **Always a fallback.** Every fast path (Rust, direct binary transport, worker) falls back to a slower path that always works, so the app never depends on the native pieces.

## 2. Layers

| Layer | Files | What it does |
|---|---|---|
| UI and orchestration | `frontend/app.js`, `frontend/pages/*.js`, `frontend/components/*.js` | Routing, rendering, user actions, the in-memory library, cache-mode choice, detail loading |
| Durable storage | `frontend/backend/idb-store.js` | IndexedDB schema, transactions, compact rows, full details, artwork and thumbnails |
| Worker adapter | `frontend/backend/data-worker.js` and the worker facade at the end of `idb-store.js` | Runs IndexedDB work off the main thread and returns results by request ID |
| Rust adapter | `frontend/backend/rust-data-core.js` | Serialises details, builds revisions, picks a transport, decodes replies, falls back |
| Android host | `android/app/src/main/java/com/cuemark/screenmark/MainActivity.java`, `android/app/src/main/java/com/cuemark/shared/RustDataCorePlugin.java` | Registers the plugin and the trusted WebView message listener; runs native calls on one executor |
| Native cache | `rust-data-core/src/lib.rs` | In-memory cache, byte accounting, revisions, eviction, transfer-record tools |
| Settings page | `frontend/pages/settings.js`, `frontend/app.js` | Detail cache mode, Device benchmark UI and runner |
| Device runner | `tests/device/` | Scripts that drive the app on a phone for repeatable checks |

## 3. Durable data (IndexedDB)

Database `screenmark_library`, schema version 10. IndexedDB is authoritative: if the Rust cache is empty, absent or wrong, the app reads here.

| Store | Contents | Why it exists |
|---|---|---|
| `items` | Compact library rows (indexed by status, category, source/category/provider, update time) | Fast lists and lookups without provider payloads |
| `details` | Full provider detail object per title, keyed by ID | Heavy data kept apart from the list |
| `meta` | History, preferences and library snapshot | Small shared state |
| `thumbs` | Device-local thumbnail Blobs, with `at`, `sig` and `persisted` metadata | Quick list posters; trim selects only rows verified in the selected folder pack |
| `images` | Persistent full-detail images, indexed by item, kind, source | Offline detail artwork |
| `detail-art` | Detail poster, backdrop and gallery artwork cache, indexed by item and time | Bounded, separate cache for detail pictures

**Compact rows vs full details.** The library list uses small `items` rows. The large provider payload (`cachedDetails`) is stored separately in `details`. `loadAll()` reads the compact rows first so lists paint immediately, then hydrates details in bounded batches by direct key lookup (default batch of 48) instead of scanning the store. `save()` tracks row changes and detail changes separately, so editing a rating or status does not rewrite a large unchanged provider payload. User library and detail records keep default durability. Re-creatable thumbnail, Discover artwork and detail-art cache writes request relaxed durability with a fallback for unsupported browsers; user rows, details, preferences and history keep the default.

**Why:** lists stay fast and memory stays low, because the heavy data is only loaded for the titles that need it. When Rust or combined detail-cache mode is selected, startup compaction is enabled for every non-empty library. JavaScript mode retains the existing library-memory thresholds. Compact episode sections carry per-season counts and episode IDs, so achievement totals do not depend on the handful of compact episode rows. The benchmark recommends from single-title reads and reports when compaction is not applicable.

When diagnostics are enabled, the benchmark reports a sampled distribution of full-detail record sizes, including p50, p90, p95, maximum and counts above the 64 KiB synchronous bridge limit and the 4 MiB native entry cap. This is not a library census. Production batch pre-warming and split section storage remain off pending real-device read-frequency and size evidence.

Settings → Storage shows the WebView persistent-storage request result and `navigator.storage.estimate()` usage/quota when available. It does not claim those estimates include data held in a selected Storage Access Framework folder.

Cast & Crew sections are fetched only while online and are not copied into the library artwork store. Offline Cast & Crew, person and character routes show an explicit connection-needed state with retry.

Discover suggestion shelves use separate IndexedDB metadata records keyed by source, category, enabled-source set and API-key presence. They refresh after 24 hours but remain available stale offline, with the last-updated date; the former single localStorage slot is migrated when possible. Shelf artwork uses a separate IndexedDB Blob pool capped at 256 images and 48 MiB; URLs are fetched in small batches while online, reused locally on later visits, and failures leave the normal image fallback in place. Android uses native HTTP when WebView fetch is blocked by CORS.

**Worker.** In the page, every store call goes to a worker (`data-worker.js`). Diffing, serialising and IndexedDB transactions happen off the main thread, so scrolling is not blocked. If workers are unavailable the same code runs in-thread.

**Images.** Posters and gallery pictures are stored as Blobs and shown through object URLs. The UI owns and revokes those URLs; an object URL is only a handle, not a saved copy.

## 4. The Rust detail cache

A small Android-only native library (`libcuemark_data_core.so`, arm64-v8a) keeps the raw JSON bytes of full detail records in memory.

How it works (`rust-data-core/src/lib.rs`):

- Entries live in a `HashMap` keyed by title ID, with a `VecDeque` recording insertion order.
- Eviction is **FIFO**, bounded by payload bytes and by entry count. Reading an entry does not change its eviction order, so reads are cheap and predictable.
- Each entry carries a **revision** string. A read only hits if the revision matches.
- Nothing is written to disk. The cache is volatile by design.

| Limit | Value |
|---|---|
| Maximum cache payload | 16 MiB |
| Starting budget | 8 MiB |
| Maximum entries | 256 |
| Maximum one detail record | 4 MiB |
| Maximum batch input or output | 4 MiB |
| Maximum standalone transfer record | 1 MiB |
| Maximum key / revision length | 512 / 256 bytes |

**Budget.** `RustDataCorePlugin.configure()` sets the budget from the Library memory setting: `off` = 0, `minimum` = 1 MiB, `low` = 3 MiB, `auto` = the device's Android memory class divided by 64, clamped to 1-8 MiB. The library caps any budget at 16 MiB. These limits count payload bytes only, not total app memory.

**Revision.** The adapter builds it as `<metadata fetched time>:<updated time>` (from the item's `metadataFetchedAt` / `fullDetailsAt` or the details' own fetched time, and `updatedAt`). If the title is refreshed or edited, the revision changes and the old cached copy simply misses. Stale provider data is never served as current.

**Why a separate cache at all.** Parsing and holding large JSON in the WebView costs time and memory. Native memory is held outside the JavaScript heap, can be capped precisely, and can be dropped under memory pressure without risking user data.

## 5. Cache modes

The setting **Settings → Device → Detail cache mode** has three values:

| Mode | Meaning |
|---|---|
| `javascript` (default) | IndexedDB and the JavaScript in-memory copy only. No native calls. |
| `rust` | Use the native cache first for details, with IndexedDB as the durable fallback. |
| `combined` | Use Rust and also keep recently opened details in the JavaScript cache. |

Read logic (`getWarmRustDetails` / `loadDetails` in `frontend/app.js`):

1. The app keeps a bounded set of IDs it believes are warm in Rust (at most 256). This is only a hint.
2. For a warm ID it asks Rust; the revision is checked natively. A miss removes the ID from the hint set.
3. On a miss or any error the app reads IndexedDB, then (when the mode allows) writes the result back into Rust.
4. When the provider data is refreshed, IndexedDB is written first (durable), then Rust is updated.
5. Switching modes updates what is kept in JavaScript memory: `rust` releases hydrated details held in JavaScript, `javascript` drops the JavaScript-held details cache and stops using Rust, so IndexedDB is the only source.

In `rust` mode ScreenMark also releases hydrated details held in JavaScript memory (`releaseHydratedDetails(0)`), relying on Rust and IndexedDB. In `combined` mode it keeps a few recently opened details in JavaScript, based on the Library memory setting (`auto` 2, `low` 1, `minimum` 0, `off` 6). Idle hydrated details are also released after five minutes.

## 6. Moving data between JavaScript and Rust

Rust runs inside the Android process, so it cannot push data to the WebView. The adapter has two channels and picks one per call.

### Capacitor plugin (JSON)

`RustDataCorePlugin` exposes plugin methods such as `putDetail`, `getDetail`, `putDetailBatch`, `getDetailBatch`, `removeDetailBatch`, `sanitizeTransferRecord`, `planTransferPatches`, `stats` and `memoryStats`. Data travels as JSON strings through Capacitor's bridge. This path works everywhere the plugin exists and is the compatibility fallback and reference.

### Direct binary WebMessage

`MainActivity`/`RustDataCorePlugin` register an AndroidX `WebMessageListener` named `RustDataCoreDirect` for the trusted `https://localhost` main frame only. The page sends an `ArrayBuffer`; the listener validates it and calls Rust directly.

| Frame | Layout |
|---|---|
| Request | 4-byte little-endian request ID, 1-byte operation, then UTF-8 JSON body |
| Reply | 4-byte request ID, 8-byte float64 native time, then UTF-8 JSON body or a small error object |

- Frames are capped at 4 MiB plus the 5-byte header; malformed or oversized frames are ignored.
- Batch calls are chunked (default 16 rows per frame). Batches use compact tuples `[key, revision, details]` to avoid repeating field names.
- Batch requests are issued with **bounded concurrency**: up to 8 frames in flight (`runDirectGroups`), so a large batch keeps the native side busy without queueing unbounded memory.
- **Merit:** it skips the Capacitor JSON envelope and its extra conversion, and replies carry the native elapsed time so costs can be attributed.

In `auto` transport mode the adapter tries direct first and falls back to Capacitor if direct is missing or errors. Forcing a transport surfaces errors instead of falling back (used for testing).

### Small single-record path (ScreenMark)

For one record up to 64 KiB, ScreenMark uses a synchronous Java-to-Rust call through the `RustDataCoreSync` JavaScript interface, protected by a per-session token that the page first obtains over the direct channel (`ensureDirectSyncToken`). Larger records, or calls that are not on the UI thread, use the asynchronous direct frames. Reads use `nativeGetDetailSize` / `nativeGetDetailSmall`, which check the size atomically without changing cache counters.

**Merit:** small lookups avoid an asynchronous round trip, while large records stay off the UI thread.

All native calls run on one executor thread (`CueMark-RustDataCore`), so cache operations are serialised and need no locks in the page. More threads would add contention without removing the JSON cost.

## 7. Backup and restore helpers in Rust

Two pure functions run in the same library and are used by backup export and restore (`sanitizeTransferRecords`, `planTransferPatches` in `frontend/backend/rust-data-core.js`):

- **`sanitize_transfer_record`** removes device-bound thumbnail paths and stale `blob:` URLs from small JSON records while keeping portable image attachments.
- **`plan_transfer_patches`** compares an existing record with an incoming one and returns only the fields that are empty and can be filled; existing values are kept.

They process small bounded batches (1 MiB per record). **Why:** these steps touch every record in a library, and doing them natively keeps big restores from blocking the UI. If Rust is unavailable the JavaScript implementation is used.

## 7b. Episode lists and thumbnails (ScreenMark)

Series details render lazily: only the selected season is mounted, in chunks of 24 episodes, with a "Load next" button for more. Other seasons stay as unmounted templates.

For an opened season, `queueEpisodeThumbnailCache()` first hydrates local pictures (`hydrateEpisodeThumbnailCache()`), then requests any that are missing when online. Only the requested season's keys are read. `getThumbsProgressive()` reads them in one read-only transaction and hands each Blob to the UI as soon as it resolves, so thumbnails appear one by one instead of waiting for the whole set. `getThumbsProgressiveUrls()` (object URLs created in the worker) is kept as an alternative for comparison.

**Why:** large series can have hundreds of episodes; loading one season in small chunks keeps memory and decode work bounded.


## 8. Device benchmark

When diagnostics are enabled, the Results view also reports the native Rust cache counters and a bounded in-memory log of detail reads (source, bytes, elapsed time and revision presence), plus Rust bypass reasons. ScreenMark includes compact-row count and `slimMin` applicability. Cache and page measurements retain per-pass values and show p50, p95 and max; each result compares against the preceding run on a matching device profile and flags p50 changes of at least 10%. The result records the actual last Rust read transport and Android battery state when the WebView exposes it. The combined path includes a synthetic process-cold flow that omits the in-memory detail and measures Rust miss, IndexedDB fallback and Rust refill. These diagnostics do not modify library records. Rust and combined cache modes compact every non-empty library; JavaScript mode keeps its original memory thresholds. Compact episode sections include per-season episode IDs so achievements remain accurate. Mode suggestions use single-title reads and are suppressed when compaction is not applicable. Batch pre-warm is not enabled without device instrumentation evidence.



Settings → Device → Device benchmark is a built-in tool that measures the real library on the real device, so the cache mode can be chosen from evidence instead of guessing. This section describes what it does, not any results.

**Configure tab.** Choose:
- operation groups: batch writes, batch reads, single-title writes, single-title reads, page and artwork rendering;
- the pages or functions to render;
- the cache paths to compare: JavaScript + IndexedDB, Rust cache, Rust + JavaScript;
- the number of passes, batch sample size, single-title sample size, the saved artwork sample size (24-240 entries),, and the Rust transport.

The selection is copied when a run starts, so changing a control during a run does not change that run.

**How a run works** (`runDetailCacheBenchmark` in `frontend/app.js`):
1. Builds a sample from the user's real saved details (not synthetic data).
2. Runs one untimed warm-up per selected path, then the measured passes.
3. Records the median (p50) and the maximum, because a single average hides spikes.
4. Checks **parity**: records read back from each path must equal what was written, or the run fails.
5. Writes test entries under temporary keys, then **cleans up** Rust and IndexedDB entries it created and reports whether cleanup was verified. Existing library data is not modified.
6. Stores the result locally under `<storageKey>_detail_cache_benchmark_v1` with the selection under `<storageKey>_detail_cache_benchmark_selection_v1`.

**Results tab.** Shows page timings split into template time and hidden-DOM mount plus forced layout (it does not measure screen paint), cache path timings, the Rust native versus JavaScript/transport split, throughput, and memory figures when Android reports them. A mode suggestion is shown only when all three paths ran with at least three passes on the same device; partial runs give no suggestion.

**Cache mode tab.** Switches the active mode immediately.

**Merits:** decisions use the user's own data and device; parity and cleanup checks keep the test honest and harmless; p50 plus max shows both typical and worst-case behaviour.

## 9. Why this design

| Choice | Advantage |
|---|---|
| IndexedDB as the only durable store | One place to back up, restore and migrate; works in a browser; the native pieces can fail without data loss |
| Compact rows plus separate details | Fast list rendering and low memory; big payloads loaded only when needed |
| Worker for storage | Main thread stays free for scrolling and input |
| Rust as an optional, volatile cache | Holds large JSON outside the JavaScript heap, with exact byte and entry limits; safe to wipe |
| FIFO eviction, reads do not reorder | Simple, predictable, and reads stay cheap |
| Revision check on every read | Prevents stale provider data from being shown |
| Direct binary WebMessage with chunked tuple frames | Avoids the Capacitor JSON envelope; bounded frame size protects memory; native time is reported per call |
| Capacitor JSON and IndexedDB fallbacks | The app works on every device and in a browser |
| Trusted-origin, size-checked listener | Only the app's own page can call the native cache, and bad frames are dropped |
| Built-in benchmark with parity and cleanup | Evidence-based mode choice without touching real data |

## 10. Limits and trade-offs

- The Rust library is **arm64-v8a only**. Other ABIs and browsers use IndexedDB.
- The cache is **volatile**: it is empty after the app process restarts and refills on use.
- Byte limits count payload bytes, not the library's own bookkeeping; process memory is the practical signal.
- JSON is still parsed and serialised on both sides. The direct path removes envelope overhead but not the JSON itself.
- Default mode is `javascript`; Rust is opt-in so the proven path stays the default.

## 11. Where to look

- Storage code: `frontend/backend/idb-store.js`, `frontend/backend/data-worker.js`
- Rust adapter: `frontend/backend/rust-data-core.js`
- Native plugin and listener: `android/app/src/main/java/com/cuemark/shared/RustDataCorePlugin.java`
- Native cache: `rust-data-core/src/lib.rs` (build notes in `rust-data-core/README.md`)
- Packaging: [packaging.md](packaging.md); storage details: [storage.md](storage.md); data shapes: [db-schema.md](db-schema.md)

## Animation preview and update check (0.2.7)

- `frontend/components/motion-studio.js` renders the preview on the Animations page and applies the chosen speed.
- `frontend/pages/updates.js` reads the latest GitHub release and downloads through the native `Updater` plugin, or links to the APK in a browser.

## Companion features (0.2.6)

- `frontend/components/companion.js` builds the reminder list and the widget data from the library and sends both to the native `Companion` plugin, 2.5 seconds after a change and when the app is hidden. Unchanged data is not sent again.
- `CompanionPlugin` schedules one WorkManager job per reminder (at most 60) and stores the widget data in the `companion` preferences.
- `CompanionWidget` draws the whole card into one bitmap at the widget's current size, so ring, bars and chart need no extra layouts. The density is capped at 2.5 to stay within the widget memory limit.
- `AppLock` uses `androidx.biometric`, locks again after 30 seconds in the background and marks the window secure.
- The Java files under `com/cuemark/shared/` are copies in both apps; change both.
