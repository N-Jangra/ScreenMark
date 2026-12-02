# Automated backend tests

Run from the ScreenMark repository root:

```sh
npm test
```

The test runner uses Node's built-in `node:test`, plus `fake-indexeddb` to run the app's real IndexedDB implementation without a browser. Provider and proxy upstreams are mocked; the suite makes no live metadata requests.

## Coverage

- `frontend-integrity.test.js`: every local asset referenced by `index.html` exists, every linked script plus the IndexedDB worker parses, and all frontend runtime files are reachable from the app shell or an explicit worker/manifest reference.
- `server.test.js`: app-shell/static-file routes, content types, 404s, traversal and symlink protection, localhost CORS preflight, proxy URL/host/method validation, allowed GET and provider-specific POST forwarding, request/response byte caps, and upstream failures.
- `providers.test.js`: search request/response mapping for TVmaze, AniList, TMDB, TheTVDB, OMDb, IMDb and Rotten Tomatoes; custom-source search/details mapping; HTTPS, credentials, invalid JSON and response-size validation.
- `details.test.js`: title detail dispatch and shared response schema for each built-in provider, plus invalid, unsupported and disabled source identities.
- `details-page.test.js`: cold movie/series skeleton placement, duplicate Synopsis avoidance and initial Episodes-tab visibility, plus loading layouts for cast, character and episode reference pages.
- `discover-page.test.js`: genre-chip mapping, escaped result cards, full card-shaped loading placeholders, and native form submission shared by the Search button and Android keyboard with responsive control styling.
- `splash.test.js`: the launch GIF has no repeat extension and the one-play delay retains the 500 ms post-animation gap.
- `android-splash.test.js`: Android uses a blank matching-color system splash with no animated app icon, leaving the JS intro as the only branded opening animation.
- `android-overscroll.test.js`: the Android WebView edge-stretch is disabled, root overscroll chaining is blocked, and app pull-to-refresh still moves only its content.
- `theme-colors.test.js`: Light and AMOLED CSS do not override the dynamic Default or custom accent selected in Appearance.
- `watchlist-poster.test.js`: poster-grid markup, portrait art, episode/progress overlays and responsive poster CSS.
- `upcoming-episodes.test.js`: date-only air-date handling, immediate Upcoming filtering after marking, and disabled watch controls for unaired episodes.
- `database.test.js`: current version 8 schema and legacy-detail migration, separate full-detail storage, compact-detail hydration, load/save/saveSome behavior, changed and removed records, malformed metadata repair, blocked-upgrade recovery, artwork Blob/signature queries and cleanup, data-worker dispatch, and the public API fallback when workers are unavailable.

The fixture tests verify request shapes and app-side mapping. They do not establish current availability, credentials, rate limits or response compatibility of live external providers.
- `release-0-1-5.test.js`: Quick setup downloads on the sync page, the two-step Edit profile picker, backup source/id references and restore matching, fresh-install wizard and download queue wiring, the missing-page fallback, cast persistence and Full list styles, and 0.1.5 version consistency.
- `details-page.test.js` also covers the lazy Cast & Crew tab and the sideways-scroll CSS; `database.test.js` also covers the IndexedDB artwork catalog (`images` store, added in version 7) and separate detail store (added in version 8).
- `backup-compression.test.js`: native export streams valid gzip as base64 chunks and restores the same library, plain-text fallback, failed writes, import by content for plain / gzip / mislabeled files, and clear messages for empty, truncated and corrupt backups.
- `jikan-source.test.js`: Jikan v4 search, details, person / character / episode pages from fixtures, the breaker, and the AniList mirror when the host is unreachable.
- `imdb-source.test.js`: exact TVmaze lookup by IMDb id, full cast enrichment, the blocked-page fallback and the blocked episode fallback.
- `sources-review.test.js`: Kitsu page limits, TheTVDB shelves / staff / specials / rating, TMDB character pages and runtime, empty rating tables, and opt-in redirects.

### Other test files

Each file's own `test(...)` titles are the full description; these are the first two per file.

- `achievements.test.js`: requested achievement thresholds stay at the reduced collection, watching and discovery goals; Achievements count local watched progress and expose linked badge detail pages (+3 more).
- `add-header-layout.test.js`: Add header stretches past the shared child max-width and matches settings subpage geometry; Add page always renders bottom Cancel and Save actions, with Delete only while editing.
- `animation-settings.test.js`: Animation settings expose every implemented motion and loading style; Motion preference values are normalized, applied to CSS hooks and restored by reset (+2 more).
- `art-pack-backfill.test.js`: art pack backfill is exported and additive; pack index lookup matches the provider-renamed art.index.json (+4 more).
- `art-pack.test.js`: SPK1 appends records, rebuilds the index, and reads requested keys with checksums; SPK1 append is idempotent for identical records and replaces changed bytes (+7 more).
- `artwork-idb-link.test.js`: detail artwork restores by URL when its old positional thumbnail key changed; artwork candidate cache reuses stable item entries and invalidates on detail changes (+9 more).
- `backup-stream.test.js`: streams items out of a backup split into tiny chunks, with strings that contain braces and quotes; reads a gzip-compressed backup and a bare item list wrapped in an object (+2 more).
- `cover-picker-local-art.test.js`: Change cover paints available art immediately and checks IndexedDB before the selected folder; profile title art uses deferred per-image loading without full-page hydration rerenders (+2 more).
- `custom-source-theme.test.js`: custom source page controls and cards follow the active theme.
- `detail-header-glass.test.js`: mobile title, movie, episode, cast and character controls float over the hero.
- `discover-art-runtime.test.js`: Discover migrates a stale legacy shelf with its date and removes it only after IndexedDB save; Discover upgrades a versionless IndexedDB shelf before removing its legacy copy (+5 more).
- `episode-thumbnails.test.js`: metadata cache downloads every episode still without opening or scrolling the episode list; episode progress stays below complete until the final IndexedDB image write resolves (+27 more).
- `export-notifications.test.js`: native library exports publish permission-aware progress and completion notifications; encrypted export settings buttons are handled before the settings click is stopped.
- `favorites-controls.test.js`: Series Favorites has a working, accessible remove-heart on saved favorites; empty Series Favorites picker keeps add-hearts on local library candidates (+2 more).
- `folder-artwork-mirror.test.js`: selected-folder artwork mirroring does not discard URL-only saved titles; folder mirror cache lookup accepts a matching URL-signature cache row (+7 more).
- `folder-hydration-memory.test.js`: folder list hydration retains managed Blob URLs, not base64 data URLs.
- `folder-stream.test.js`: the streamed database holds every title with its full stored details and parses back; streaming is used for large or compact libraries only, and always closes its files (+2 more).
- `history-activity-scope.test.js`: clearing library history explains that Statistics Activity uses those records.
- `light-theme-surfaces.test.js`: Light theme profile controls and detail cards use light surface tokens; Light theme watchlist refresh indicator uses a light surface.
- `lint-guard.test.js`: npm test runs the undefined-name lint first; backend code never calls page-script helpers that are not in its scope.
- `metadata-sources-ui.test.js`: Metadata Sources page keeps only concise, actionable helper text; Metadata source cards and controls use active theme tokens.
- `metadata-sync-categories.test.js`: sync status does not show a completed media tab as still saving the other media queue; metadata sync settings show separate Shows and Movies actions and status (+1 more).
- `metadata-sync-performance.test.js`: metadata network workers do not wait for each debounced native/local persistence write; metadata sync terminal state is checkpointed synchronously after rows are finalized (+2 more).
- `offline-collection-scroll.test.js`: late native restore preserves scroll position on movies, shows and favorite grids.
- `performance-benchmark-writes.test.js`: detail-size diagnostics show the sampled share above the sync-read limit; device benchmark repeats IndexedDB and Rust cache writes for the selected passes (+11 more).
- `profile-collection-search.test.js`: profile collection search state is applied to both series and movie lists.
- `profile-shuffle-controls.test.js`: profile editor exposes selected-title and single-title shuffle pools; profile editor title artwork resolves from local copies only on Android (+10 more).
- `release-0-1-12.test.js`: 0.1.12 changelog and docs notes remain; a TVMaze person page with guest appearances renders instead of throwing (+21 more).
- `release-0-2-0.test.js`: 0.2.0 release notes remain archived; leaving the empty favorites picker replaces its temporary setup history entry (+6 more).
- `release-0-2-1.test.js`: 0.2.1 release notes remain in history.
- `rust-data-core.test.js`: direct Android Rust batches pass UTF-8 byte arrays through JNI without Java String conversion; Rust detail cache round-trips Unicode JSON using a stable revision (+16 more).
- `scoped-save-performance.test.js`: library mutations do not schedule whole-library diagnostic serialization; scoped writes pass indexed changed rows and avoid scanning the full ScreenMark library.
- `scroll-restore-grid.test.js`: a windowed grid is redrawn for the restored scroll position after Back.
- `settings-toggle-theme.test.js`: all settings and subsettings switches share theme-token styling; switch track and thumb dimensions remain consistent across themes.
- `source-health.test.js`: a source that fails three times in a row is paused, other sources keep working, and success resets it; an empty result is not a failure.
- `source-options-ui.test.js`: source options omit helper text and empty help rows; source options do not expose the full device User-Agent in its placeholder.
- `statistics-time-summary.test.js`: Statistics Shows selector displays only tracked series time with its data-derived duration; Statistics Movies selector displays only completed movie time with its data-derived duration.
- `status-manager-actions.test.js`: status manager uses accessible icon-only show/hide and add actions with one-pass title counts.
- `storage-cache-limit-ui.test.js`: image cache policy explains offline retention and persisted-only cleanup; Storage reports browser persistence and origin quota instead of hiding the request result.
- `trash-lifecycle.test.js`: all title deletion entry points move the full item into Recently deleted before removing it; Recently deleted renders restore and permanent-delete actions handled by the page.
