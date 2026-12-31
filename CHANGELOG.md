# Changelog — ScreenMark

All notable changes are recorded here. The project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-31

### Changed

- MyAnimeList (Jikan) is now **MyAnimeList (Tenrai)**. Titles saved from it and its settings carry over.
- Bloom glows on bars and icons only, no longer on text.

### Removed

- The Franchises section on Profile.

### Fixed

- Spacing below Description on the Add form, and no card inside a card around the minutes and runtime fields.
- MyAnimeList works again: the public Jikan API closed on 1 October 2026, and the source now reads from Tenrai (api.tenrai.org).
- MyAnimeList searches and titles also load through AniList when the server answers with an error, not only when it cannot be reached, and the wait before switching is shorter.
- Removed the extra space above and below the search bar on the Shows, Movies and favorites pages.
- The underline of the open tab no longer blinks when an episode or season is marked, or when a page is redrawn.
- Version metadata is 1.0.0 (Android versionCode 10000).

## [0.2.7] — 2026-12-29

### Added

- **Animation preview.** The Animations page has a live preview with a speed slider (25–300%) and a Replay button, a new **Tab switch** option (Underline grows, Fade, Pop, Glow flash or None) and two more screen transitions, Lift up and Reveal.

### Changed

- **Check for updates** was redesigned: one status card with the installed version, a download progress bar, full-width buttons, clearer offline and error messages and a link to all releases.
- Bloom now also glows on the top bars and the section sliders, with a stronger glow.
- Choosing **Watchlist** for a series or movie with watched episodes now asks before erasing them.
- Completed series get new-season reminders and widget entries.

### Fixed

- A status you set by hand on a series stays; it is no longer moved by the idle rule.
- Restoring a backup onto titles already in the library brings back watched episodes, status, notes, review, rewatch count and history without overwriting what you have tracked.
- Backups include your custom statuses.
- An empty Discover result no longer replaces saved shelves.
- IMDb ratings on Discover shelves are no longer halved.
- Quick setup search says at once that you are offline.
- The downloaded update APK is saved in the phone's Downloads folder (Android 10 and newer), and is deleted the next time the app starts once that version is installed.
- Version metadata is 0.2.7 (Android versionCode 226).

## [0.2.6] — 2026-12-29

### Added

- Settings → Lock & reminders: **App lock** asks for your fingerprint or screen lock when the app opens and after 30 seconds away. While it is on, screenshots are blank and the widget hides your list.
- **Release reminders**: a notification at about 9 am on the day a saved title or episode comes out, when the source gave a full date.
- **Home-screen widget** with a ring of your statuses, the next episode of each series in progress, and, at larger sizes, a chart of titles added in the last six months.
- **Franchises**: a Franchise or series field on Add / Edit, a Franchises section on Profile with completed counts, and names from TMDB when details are fetched again.
- Profile ⋯ → **Check for updates** reads the latest GitHub release and can download the APK and open Android's installer.
- Settings → Appearance → **Bloom** (off by default).
- Recently deleted: Select all, bulk restore and bulk delete.
- Loading placeholders for pages that are waiting for data, and motion for tab switches and search results.
- Tests that run the storage code against a fake folder and database, and `scripts/device-sweep.js` checks for blank pictures and unwanted picture downloads, with an `--offline` option.
- Metadata Sync and Refresh status show how many shows or movies are up to date out of the whole library, and list the titles that cannot sync with the reason.

### Changed

- One press effect for buttons, and each page transition runs once in the right direction.
- Android phone backup is turned off (`allowBackup`), so system backup and device transfer no longer carry app data.
- API keys and cookies are no longer written to the folder database or plain backups. On a new device, use a password-protected transfer or enter them again.
- Password-protected transfers use a new format that older builds cannot open. Old files still open.
- A stricter Content-Security-Policy.
- Clear tracked data and Factory reset save a safety backup first.
- The Rust data core was rebuilt.

### Fixed

- An uploaded cover could be lost after a restart.
- The app could open empty while the library was still loading.
- The daily folder backup was rarely written.
- Pressing Back during an import's duplicate review hung the import.
- Poster grids rebuilt every card on each update; Shows, Movies and favourites now scroll far more smoothly.
- Search no longer redraws the page on every letter.
- Text on white, maroon and navy accent colours is readable.
- Bulk status changes now follow the same rules as changing a single title.
- Version metadata is 0.2.6 (Android versionCode 225).

## [0.2.5] — 2026-12-04

### Added

- Profile ⋯ → Refresh thumbnails opens a Thumbnails page. It starts idle with a Start button; Pause, Resume and Stop control a run. Four progress bars (Posters, Episode stills, Saved to folder, Series art packs) and an Activity log show what is happening.
- The Thumbnails job downloads every missing list poster, caches every episode still of every show, saves each series' pictures to its folder as one art pack with a `.thumbnail` file, and builds the packs with the Artwork page's pack builder. Movies get a thumbnail file and never a pack.
- After a CSV / JSON import the same job starts once the new titles' details have downloaded. A pending marker in the database makes it start again after a restart until a run finishes.
- A poster found only in the folder is now used for the list thumbnail.

### Changed

- Artwork file names come from a hash of the picture's source URL (`.image-<hash>`), not its list position, so refreshing an episode list no longer shifts them. Existing `.image-N` files are kept and keep working through the saved index; nothing is renamed or deleted.
- Every art pack append / migrate goes through one writer queue, one at a time.
- New list posters are saved at 342 px. The code that asked image hosts for smaller poster versions was removed.
- Opening a saved title no longer downloads its details again; Refresh, pull-to-refresh or the scheduled sync does.
- Profile: more space between sections and shelves, a larger Add manually button with room below it, and poster titles that no longer touch the progress bar.
- Metadata Sync → Refresh status and the Thumbnails page use the same full-width top bar as Achievements.

### Fixed

- Changing a title's poster in Details now updates its thumbnail on Shows, Movies, watchlist, In progress and Profile without a restart. "Use automatic cover" restores the source's own poster everywhere.
- Edit profile: a long title in the picker no longer makes the page wider than the screen.
- Add title: the Cancel / Save title bar stays at the bottom of the page and no longer covers the last fields.

## [0.2.4] — 2026-12-03

### Added

- Quick setup shows saved titles on every step: with an empty search box each step lists the Discover shelves already saved on the device. When nothing is saved for a category and the device is online it loads the trending shelves once and keeps them for offline use. Offline, a note explains that only saved titles are shown and that search needs a connection.
- Multi-select on Shows and Movies: the status sheet shows an icon for every status, with centred rows and labels. The heart in the bottom bar is filled when every selected title is a favorite and an outline when any is not, and tapping it adds or removes all of them accordingly.
- The device Back button and Back gesture now switch multi-select off first instead of leaving the page.
- Settings → Storage: the Image cache text now says what is actually kept. A selected folder holds a verified copy, so cleanup may free the cached copy; without a folder the cache is the only offline copy and "Clear image cache" removes it.
- Artwork storage options ("Artwork files", "Stored image size") have their own icon and a short description for every choice in the picker.

### Changed

- Swipe-to-change-tab on a detail page now only starts from the Overview / Episodes / Cast & Crew bar or the content below it, so scrolling the Continue tracking rail or touching the banner no longer switches tabs.
- Settings → Storage lists Storage health directly after Storage breakdown.
- Cast & Crew offline and error states show the message and the retry button together in one card.
- Backups: "Repair saved images" spans the full width of the folder card.
- Device benchmark: "Direct Android binary" is available on Android (the page was not told it was running on Android), and the transport select has a calmer focus ring and more space below it.

### Fixed

- Choosing a title in the profile cover / profile photo picker no longer says "No saved image copy" when the title has saved artwork or packs: the picker re-reads the title's artwork after it has loaded instead of remembering an empty answer.
- Statistics: removed the explanatory line under the Series time and Movie time cards.

## [0.2.3] — 2026-12-02

### Added

- Per-title SPK1 artwork pack codec and focused tests, with Android append, keyed-read and lazy legacy-migration APIs. Production folder sync batches title art, cache misses refill through a raw-byte ArrayBuffer WebMessage channel (with Capacitor fallback), and migration uses the same stable keys as the loader. Cache replacements lose the persisted marker until the updated bytes are verified in the pack. `.image-N` files remain as fallback pending native-device verification. The current JDK 17 / Gradle 8.2.1 debug build succeeds; ADB smoke validation remains pending.
- Lazy migration returns only native-verified pack keys/signatures; persisted cache rows are rebuilt from those exact pack bytes, never from a stale IndexedDB blob or a separately reread legacy file. Ordinary pack refills also validate the returned signature before marking a cache row persisted.
- Lazy migration also repairs missing or signature-mismatched keys when a partial `art.pack` already exists, instead of leaving those legacy files as a permanent fallback.
- Folder migration now attempts to read reused legacy image files into the production pack append with a 16 MiB per-image read bound, so available artwork can gain verified pack records without redownloading. The host regression checks the code path; SAF read/write success remains a device/provider gate.
- Native legacy pack migration now bounds each image stream to 16 MiB, appends in batches capped at 4 MiB of image bytes, and verifies each signature plus its published index entry before returning it as migrated.
- Repeated pack appends skip an unchanged latest record; every written key is checked against the requested signature and checksum before success. Replacements trigger verified dead-record compaction above the size and ratio thresholds, with the previous pack retained until the rewritten index is read back and validated. Folder sync still writes legacy image files for prior-version compatibility.
- Pack seek reads use explicit range bounds compatible with the Android API 22 minimum; invalid or oversized record ranges fail before allocation or seek.
- Both device spike runners now use production SPK1 records, native `packAppend` / `packRead`, record byte/checksum parity, and a seek probe against the temporary production pack. Their read reports separate Capacitor calls from binary WebMessage frame counts; the earlier simplified-fixture timings are preliminary and need a clean rerun.
- Artwork trimming now removes only rows marked persisted after verification against the selected folder pack. Count-cap settings were removed; without a verified folder copy, cached artwork is retained for offline use. Without a selected folder, app-level trimming keeps the only saved artwork copy; browser/WebView origin-storage eviction remains possible.
- ScreenMark detail-art persisted markers now carry the folder identity verified by the pack. Automatic detail-art trimming requires that same folder to be selected and accessible; rows from another folder and rows without a valid selected folder are retained.
- Folder-backed list hydration now stores bounded session object URLs rather than per-row base64 data URLs; the background cache warmer can read those Blob URLs into IndexedDB. Deferred `data-lazy-src` references keep their URLs alive until activation, including in the backend fallback cache.
- Storage health, Discover caching and Cast & Crew offline states are implemented; cast/person fields and nested raw payloads are removed from portable storage while the current online response remains available in memory. The earlier series fixture showed a preliminary single-file I/O win, but production SPK1 timing remains unverified; per-title pack source integration is present. Poster atlas work, the remaining pack comparisons, device validation and the B-1 process-kill check remain open. Step 11 production pre-warming stays gated on device read-frequency evidence. Step 12's sampled size diagnostics are implemented; section storage awaits real-device data. RMX3242 airplane-mode checks verified Shows/Movies shelves, Discover artwork and the Cast & Crew connection-needed state. Storage reported persistence not granted (268.1 MB used / 66,042 MB quota; 19.8 MB app estimate, 611 entries).

### Fixed

- Episode rows now carry their episode kind in the general artwork cache candidate set, so the non-episode gallery hydration pass skips them as intended.
- Compact season summaries now use the same episode eligibility and season keys as the full achievement path, and survive compaction of an already compact row.
- Benchmark suggestions now distinguish the selected mode's current compaction from Rust/combined candidate applicability, so a JavaScript-mode library can still receive an evidence-based Rust recommendation when saved details would compact after switching.

- Device benchmark reports p50/p95/max, compares against the preceding run on the same device profile with a 10% change flag, records the actual Rust read transport and available battery state, and labels the synthetic cold read-through flow.
- Rust cache mode now enables compact startup rows at any library size; JavaScript mode keeps the existing memory thresholds. Compact episode data includes per-season ID summaries so achievements retain accurate season counts.
- Benchmark mode suggestions use single-title reads and show when compaction makes Rust inapplicable.
- Relaxed IndexedDB durability applies only to re-creatable thumbnail and artwork cache writes; detail records retain default durability because some may be user supplied.
- Device benchmark Results now shows native Rust cache counters, the latest 100 opt-in detail reads with source, byte count, elapsed time and revision presence, bypass reasons, and current compaction applicability.
- Optional diagnostics report sampled full-detail size distribution, including p50/p90/p95/max and the count/share above the 64 KiB synchronous-read limit; the sample is not a library census. Device and product gates are tracked in [`../pending.md`](../pending.md).
- Storage settings report whether WebView persistent storage was granted and show the browser's origin-storage usage and quota estimate.
- The initial RMX3242 ScreenMark pack spike used a simplified fixture, not production SPK1 records or native pack APIs; its 14.8x median refill result is preliminary and does not pass the production decision gate. Updated runners now exercise production `packAppend` / `packRead`, validate checksummed native records and probe the actual pack file; the device rerun, movie/game, production-render and atlas comparisons remain open.
- Local-only folder artwork repair keeps files whose IndexedDB blobs or complete references are missing. The detail loader rebuilds partial title references from folder filenames; full sync prunes stale files only after a complete, non-empty artwork set is written.
- Offline Cast & Crew, person and character routes explain that an internet connection is needed and offer retry; these people records remain online-only.
- Discover suggestion shelves are stored separately by source and category in versioned IndexedDB records, refresh after 24 hours, and remain visible offline with their last-updated date. Upgrade migration preserves older date-stamped localStorage shelves as stale data and removes the legacy key only after IndexedDB storage succeeds.
- Discover shelf artwork is cached in a separate 256-image / 48 MiB IndexedDB pool, with native HTTP fallback on Android when WebView CORS blocks image reads.
- Rust and combined modes compact list details at every non-empty library size; JavaScript mode keeps existing thresholds. Compact episode rows include season ID summaries, preserving completed-season achievement counts.
- Mode recommendations use single-title reads and are suppressed when compaction means the Rust cache cannot affect this library.
- Android and package version metadata updated to 0.2.3 (Android versionCode 222).

### Added (2026-12-02)

- Settings → Storage → Artwork folder: "Check artwork folder" is a read-only scan (folder listings only, nothing written or deleted) that reports titles with a pack, with picture files only, with only a poster thumbnail and with no artwork files, the space used by packs, picture files and thumbnails, a per-category breakdown and the five largest titles. On the test device it listed all titles in about 20 s.
- `scripts/device-sweep.js` now sweeps every route by default (including a Details page for the first title) and was run end to end on the test device.
- Tests: CRC-32 parity with the standard check value used by `java.util.zip.CRC32`, and a "changed signature must miss" test for pack reads and migration. `tests/README.md` now lists every test file.
- `npm run lint` (ESLint, undefined-name check only) runs automatically before `npm test`. `scripts/device-sweep.js` (`npm run sweep:device`) opens each route on an attached device over DevTools and reports JS errors and new app-log errors.
- Settings → Storage → Artwork packs: a "Build artwork packs" button (with progress and Stop) runs `SplitAppBackend.backfillArtPacks`, which builds `art.pack` for existing title folders from their legacy image files. It is additive (no legacy file is deleted, complete packs are skipped) and pauses while the app is hidden, while you scroll or tap, and during a metadata refresh. The same run starts once automatically about a minute after start-up when the app is idle, is retried a few times if busy, and is remembered once finished. On the test device it built 46 packs (all with 3 or more pictures), skipped 381 one-picture titles and had no failures.

### Changed (2026-12-02)

- Returning to a list from a title now draws the windowed grid once for the remembered scroll position instead of drawing the top and redrawing it, and repaints already-held posters after the move. Measured on device: the render that blocked the page on a deep return fell from about 900 ms to about 640 ms in SavePoint (and 820–940 ms to 620–750 ms in ScreenMark); a 20-round open/back loop averaged 585 ms (worst 717 ms) in SavePoint, down from 717 ms (worst 947 ms), with flat memory.
- The folder write delay adapts to the last write: the next write waits at least 1.5x as long as the last one took (up to 30 s), so a burst of edits cannot keep a long write running back to back. A small library keeps the 5 s default; ScreenMark's 10 MB database, which takes about 19 s to stream, now waits about 30 s between writes.

- Settings → Storage → Artwork storage: **Artwork files** (Images and packs / Images only / Packs only) and **Stored image size** (500, 800, 1000 or 1280 px for backdrops, screenshots and gallery pictures; posters stay 500 px). Images only never writes packs; Packs only stops writing new gallery image files (the poster thumbnail stays a file) and counts packed pictures as present; switching never deletes anything, and size applies to artwork saved from now on.
- Folder sync delay defaults to 5 seconds (new 5 s option; the old 30 s default moves to 5 s once).
- The artwork pack build re-runs once automatically when the artwork format changes.
- A pack is written only for titles with three or more artwork files (series). One-picture titles, mostly movies, keep their single image file: a pack would add two files and no faster read. The rule applies to folder sync, lazy migration and the backfill.
- About fallback version is `0.2.3`; unused `addLabel` and `discoverNoun` config keys were removed.

### Fixed (2026-12-02)

- Settings → Device → Device benchmark threw on a fresh install: the page read the saved benchmark result without checking that one exists (found while building the demo, which starts with no saved result). It now handles a missing result.

- The JavaScript pack codec used by the tests and the device spike now escapes `/` in record headers like Android's `org.json`, so JavaScript and native packs are byte-identical; this was the cause of the production pack spike's "file size or record count differs" failure. The native writer is unchanged. The spike then passed on device (parity, seek probe and cleanup verified).
- Coming back from a title with a list scrolled deep could leave the windowed grid drawn for the top of the page; Back now redraws it for the restored position.
- The pack index created as `art.index` is stored by Android as `art.index.json`; lookups for the old name missed it, so native migration failed its post-write verification even though the pack was written. Both names are now matched.
- Folder sync could delete saved artwork files when it saw an incomplete picture list; pruning now needs a complete candidate list and a full-artwork setting.
- Folder sync pruned `art.pack` as an "unlisted artwork" file on every title refresh, so packs were deleted (and rewritten only for titles that still qualified). Pruning no longer touches `art.pack`.
- A refreshed title's mirror failure called an undefined `recordLog` in the backend; it now logs through the console.

### Removed (2026-12-02)

- Unused Android code: the home-screen widget (plugin, provider, layout and manifest receiver), the inbound text share filter and `getInitialShare`/`shareText`/`shareFile`, and the unused encrypted-store methods (`getMirrorLocation`, `getState`, `setState`, `clearLegacyState`); `importPackedState` and `clearWebViewCache` are used and stay.
- The dead thumbnail-limit path (`trimThumbs`, `setThumbLimit`, `scheduleThumbTrim`, the `imageCacheMaxEntries` preference) and the unreachable `loadMoreCollection` handler.
- About 35 KB of CSS rules whose classes no markup uses, and unused code: `needsDetails`, `yearOf`, `sourceOf`, `moreTotal`, the empty favorites-picker candidate list, `folderArtPackMarker`, and exports with no reader. Android template example tests were deleted.

## [0.2.2] — 2026-12-01

### Added

- Device benchmark page with Configure, Results and Cache mode tabs: choose operation groups, pages and cache paths, run them on the device, and compare JavaScript + IndexedDB, Rust cache and Rust + JavaScript timings with a suggested mode.
- Direct binary WebMessage route for bulk Rust detail-cache reads and writes, with batch put/get/remove and size-bounded reads in the native core, a Capacitor JSON fallback, and an optional gzip comparison.
- Device settings group with the Detail cache mode picker and a link to the benchmark; each picker option has its own icon and description.
- Multi-select on the Series and Movies lists: hold a poster to start, then change status, toggle favorite, delete (to Recently deleted) or finish from a bottom bar; selected posters are blurred with a large centred tick.
- Metadata Sync actions are a single clean list with icons, and the Shows / Movies tabs match the Statuses and Sync pages.
- New tests for scoped saves, benchmark writes, metadata-sync categories and the Statistics time summary; a production benchmark script for the Rust cache.

### Changed

- Achievement targets were lowered across 25 badge families (for example Binge master 3000 → 750 episodes, Endgame 500 → 150 titles, Cinema buff 400 → 100 movies) so they are reachable for typical libraries.
- Genre and year achievements now read the same fields as Statistics and Profile, so Genre loyalist, Genre passport, Genre cartographer, Time machine and similar badges count correctly.
- Pull to refresh is now an icon-only indicator with no text or progress line.
- Statistics, Achievements, Metadata Sync, Sync and Statuses top bars and tab bars are full-width and sticky.
- App Info and Metadata Sync cards have consistent spacing and padding.
- Settings index no longer shows a separate Device benchmark card; Device opens the Detail cache mode and benchmark options.
- Statistics no longer shows the Shows / Movies tabs twice, and Series time and Movie time have a single divider.
- Removed the Timeline page, its route, menu links and code from the app.
- Toasts sit above the floating Filters pill or filter bar so they no longer overlap.

### Fixed

- Returning to Discover from a title restores the previous search results instead of showing an empty list.
- The Change poster picker lists every locally saved picture for the title, not only a fixed set of slots.

## [0.2.1] — 2026-11-21

### Fixed

- Keep deferred title, episode, and profile artwork on saved local copies while offline; failed local lookups now leave the image placeholder instead of requesting a remote URL.
- Refresh selected-folder title image references when the root database has a non-empty but incomplete list, so missing poster paths resolve from the per-title index offline.
- After the library is fully restored, mirror artwork already available in IndexedDB into the selected folder and relink existing image-only title folders in a local-only background pass.
- Add selected-folder artwork repair to copy existing IndexedDB artwork into per-title folders, relink artwork-only folders, and rebuild missing indexes without fetching images online.
- Include locally selected profile avatar and background images in portable backups and restore them from backup files.
- Ensure artwork found only in IndexedDB or the selected title folder is embedded in `.sqx` transfers for offline restore.
- Restrict the Change cover picker to art already saved in IndexedDB or the selected database folder. It no longer displays remote-only images or tells users to open a title online to populate the picker.
- Plan per-title restore patches through bounded Rust batches; existing title values are kept and only empty fields are filled from the transfer.
- Hydrate the profile page's visible posters and selected avatar/background from IndexedDB or the selected folder on demand, without using remote images.
- Read the IndexedDB thumb cache before selected-folder artwork so profile cards can reuse images already shown offline on detail pages.
- Bound profile image hydration to four visible titles and two concurrent local reads to avoid large-library memory spikes; apply the same local-only hydration in Edit profile.
- Rebuild selected-folder title indexes for artwork-only legacy directories, reusing existing hidden artwork files.
- Retry linking stable artwork filenames into indexes after the standard folder sync pass.
- Resolve profile editor title previews from IndexedDB or the selected-folder copy only; do not load remote images in the offline picker.
- Mirror URL-only saved artwork into the selected folder after consulting IndexedDB first, and keep each stored image's MIME extension in its filename.
- Rewrite `.nomedia` during every selected-folder sync so mirrored artwork remains hidden from gallery apps.
- Sanitize device-local paths and stale blob URLs through the bounded Rust transfer bridge during backup export and restore; portable image attachments stay intact.
- Hydrate saved detail covers and backdrops before converting the full gallery, so series with many episode stills show their local hero artwork promptly. Gallery art loads afterward; episode thumbnails stay on their separate Blob URL path rather than being copied into large base64 detail payloads.
- Keep the canonical poster URL when a hydrated local `blob:` cover is attached to the in-memory title, so cache backfill can still persist the poster for later detail/offline use.
- Resume bounded artwork backfill when Android regains connectivity; do not duplicate episode stills in the detail-art cache, and keep cover/backdrop persistence enabled in Posters and covers only mode.
- Reopen an expired list poster from the selected title's saved folder before the detail screen falls back to a remote URL.
- Reattach locally cached gallery and episode artwork by source URL as well as its positional detail path, so shifted section indexes do not hide valid saved images. TVmaze poster lookups also match the same asset across its `original_untouched` and `medium_*` URL variants.
- Keep detail posters, backdrops and gallery artwork in a byte- and row-bounded IndexedDB store separate from list thumbnails. Migrate recoverable legacy Blobs by source signature and remove detail art when its library title is deleted; trim older additions first.
- Newly fetched detail metadata now queues its poster, backdrop, and gallery artwork for persistent local caching immediately. Previously the first detail fetch saved image URLs but only queued episode stills, leaving detail posters and screenshots unavailable offline until a later open or background sync.
- Removed an unused image lookup that generated keys for a Blob cache path the app never writes; detail images now use the same `artworkCacheEntries` keys as cache writes and hydration.
- Detail posters now use the same IndexedDB signature as the shared list-poster cache. Artwork download URLs remain separate from the cache identity, so a poster saved from a folder or earlier cache fill is found when its detail page opens offline.
- Android now checks a folder-backed local poster after an IndexedDB cache miss before trying a remote URL. This avoids slow or missing artwork when the device has no usable internet but still reports itself online.
- Favorite setup opens consistently from the empty state; favorite cards expose a direct toggle control.
- Moving a title to Watchlist clears progress and the stale last-progress timestamp.
- Profile editing adds focused random-from-selection and random-from-this-title choices and persists photo and cover selections.
- Detail pages support touch swipes across overview, episode/media, ratings, cast and achievement sections.
- Artwork cache URLs are safely revoked with recoverable sources and offline artwork fallbacks.
- Discover caches provider shelves for a day and preserves search results when returning from detail pages.
- Movies and Shows sync lightweight provider metadata first, then refresh full details in the background.
- Delete waits for durable persistence before leaving the current screen; year and populated-source filters are available on movie/show collections and favorites.
- Achievement sharing has native and fallback transports; back links have no underline across app pages.
- Offline collection refresh no longer jumps back to the top; Change Cover prioritizes saved local images.
- Added a configurable limit for cached thumbnails and episode stills, with an unlimited option. Full detail galleries and selected-folder artwork stay separate; cache trimming removes older additions first.
- Movie and series Favorites progress bars render at their saved widths without fill animations.
- Achievement targets are recalibrated: Show vault 100, Television archive 150, Binge master 2,000, Television titan 3,000, Pilot machine 150, Every decade 6, Time skipper 10 years, Era collector 20 years, Every year 40 years, Wild taste 10, World mapper 25, and Atlas complete 50.
- Show and movie metadata sync can be managed separately; each run only refreshes its selected media type.
- Discover requires a firmer horizontal swipe so vertical scrolling does not switch pages accidentally.
- Shows and Movies collections scroll without blinking, and their progress bars remain static.
- Achievement badge grids use three columns on phones and wider screens.
- Artwork cache hits use read-only IndexedDB transactions; bounded artwork caches evict oldest-added entries first.
- Rust detail-cache hits no longer change eviction order; the disposable native cache uses FIFO while IndexedDB remains authoritative, including in browser builds.

### Changed

- Added the optional ARM64 Rust detail cache as a bounded, revision-checked FIFO read-through layer. IndexedDB remains durable and is used when the native cache is absent or misses.
- Large detail payloads are released from the in-memory item after five idle minutes; full details stay in IndexedDB and rehydrate when reopened. Profile shelves reuse their sorted title rows until library data changes.
- Profile edit choices now use compact phone-friendly two-column controls with room above the bottom navigation.

## [0.2.0] — 2026-11-18


### Added

- Profile: each row in Reorder profile sections has an eye button to hide or show that section on the profile (stored locally; hidden sections stay in the reorder list).
- Discover and Statistics: swipe left or right to switch between Shows and Movies.
- Discover shelves from TMDB that mirror themoviedb.org's home page: What's popular, Popular streaming, On TV, In theaters, Coming soon to theaters, For rent and Free to watch (Movies and TV) next to Trending and Latest (needs a TMDB API key; streaming, rent and free lists use US availability).
- Discover shelves from Rotten Tomatoes' home page (Movies in Theaters, Free To Watch, Limited Releases Now Playing, Coming Soon To Theaters, New to Rent/Buy at Home, Latest Certified Fresh, RT Recommends and more), with Tomatometer scores on the tiles; Shows get the shelves that contain series. Text-only lists without posters are skipped.
- Discover shelves from Kitsu that mirror kitsu.app/explore/anime: Trending this week, Top airing, Top upcoming, Highest rated and Most popular (anime movies on the Movies tab, TV anime on Shows).
- Discover shelves from IMDb's home page, best effort: they are read only with the IMDb session the app keeps for the IMDb source and are left out when IMDb answers with its bot-check page.

### Changed

- Source options: the Show / Hide text button next to an API key (for example OMDb) is now an eye icon that switches to a crossed-out eye while the key is visible.
- Opening animation page: the round Reset and Save buttons sit at the end of the page content instead of floating over the style cards.
- Version metadata is 0.2.0 (Android versionCode 200).

### Fixed

- Swipes now work on phones: a touch pointer cancelled by scrolling no longer discards the swipe (this also fixes the watchlist Ongoing / Upcoming swipe).
- Achievements page is lighter on phones: no per-badge shadow or grey filters in lists, no loading shimmer, isolated scrolling rows and off-screen grids skipped.

## [0.1.12] — 2026-11-17

### Added

- Opening animation studio (Settings → Animations → Opening animation, laid out like SavePoint's): choose A Episode stack (the original intro), B Stack draw, C Fan flip or D Card deal from swipeable cards, preview them on a live stage, set the logo size (50–130%) and whether "ScreenMark" shows under the logo, try it with Test boot (browser full-screen mode on the web), then Save with the round button above the bottom bar. The choice and layout are stored in their own entries and applied at the next launch; reduced motion keeps the static mark.
- Import and export progress button with a full progress page laid out like SavePoint's (icon, step, live bar, percentage); it opens from the floating button and follows the transfer live.
- Android notification progress for imports (reading → saving → complete/failed).
- Image viewer controls: rotate, download, copy, share, close and an image counter, matching SavePoint.
- Sync page offers Clear updated, Clear failed and Clear all.

### Fixed

- Profile → Add manually did nothing useful (it landed on Discover) because the Add page had dropped out of the app's page list; it opens the Add page again.
- Add title page: the bottom bar is hidden, Cancel / Save title sit flush at the bottom (full width, above the phone's bottom safe area) instead of floating with a gap, and the Type card no longer touches the top bar.
- TVMaze cast profiles stayed on the loading skeleton: the Guest appearances list referenced an undefined variable. Cast and character pages now check the source named by the person id rather than the parent title's source, and IMDb/Rotten Tomatoes cast fall back to a basic profile instead of an error. Profile fact pills share one style.
- Change cover rows no longer overlap when the list is longer than the sheet, and the picker shows on-device copies so it works offline.
- Rotten Tomatoes cast and crew now open a full profile (portrait, birthday, birthplace, highest/lowest rated, biography and movie credits that open their own pages, and a Photos gallery shown first, whole, and opening in the image viewer; credits whose image is Rotten Tomatoes' placeholder use the real poster from the page when it has one, otherwise no image) loaded from the person's Rotten Tomatoes page; before they only showed a name and picture.
- IMDb titles keep IMDb profile links for the cast IMDb lists when the catalogue (TVmaze) supplies a fuller cast; the catalogue profile is used only if IMDb blocks the profile request. If IMDb blocks the title itself, the title loads through the catalogue but its people are still looked up on IMDb by name: the profile links to their IMDb page and is labelled "IMDb (via TVmaze)" when IMDb's own page is blocked.
- OMDb cast, directors and writers (which OMDb only provides as names) now open real profiles, found by name through TMDB when a key is saved or TVmaze otherwise; if nothing matches, a basic profile explains why.
- Detail-page tags are outlined pills like the Links, sitting directly on the page with no card around them.
- Imported posters vanished after a restart because the grid poster cache row (`<id>:p`) was never written; imports now write it. Imports decode and save several titles at once.
- Closing the app during an export no longer leaves a permanent notification (cancelled on destroy, swept on launch, expires if the process dies).
- "Load more" no longer flashes empty tiles: cached posters paint synchronously on re-render, the next batch is requested about 1800px ahead and virtual grids rebuild before the drawn edge.
- Achievement share is an icon in the top bar.
- Achievements page is lighter and no longer laggy: the badge calculation is cached until the library changes, badge placeholders no longer run endless shimmer animations, and off-screen sections and tiles are skipped by layout and painting.
- Grouping by status (eye button) on Shows and Movies orders sections In Progress, On Hold, Completed, Dropped, Watchlist (custom statuses follow On Hold).

### Changed

- The launch intro and the new opening animations play as muted MP4/WebM video with a still poster while loading (smoother on phones; the GIFs are no longer bundled and the poster is the fallback). Opening animation files total about 0.5 MB.
- Bump Android and app version metadata for this release.

## [0.1.11] — 2026-11-15

### Fixed

- Folder selection now persists only Android's actually granted read/write permissions and reports unavailable grants cleanly instead of throwing from the picker callback.
- Deleting a title from its details page or collection action sheet now adds it to Recently deleted, alongside the main delete confirmation flow.
- Fixed Export List encrypted-transfer and share actions so tapping them opens password confirmation and the Android save/share flow.
- Request Android notification permission before opening the destination picker; show live backup/transfer progress and completion notifications when permitted, and explain when notifications are disabled.
- Replaced unsupported Android WebView password prompts with an in-app password dialog for encrypted transfer export and import.
- Fixed a ScreenMark image-routing error caused by reading dynamically compiled inline `onerror` handlers; proxy fallback now uses a capturing event listener.
- User-cancelled Android storage-folder selection is logged as a warning; existing matching log entries are also displayed with the corrected severity.
- Encrypted mirror recovery keeps deletion markers until replacement records are published; encrypted backup replacement clears stale mirror records before committing the new snapshot.
- Large chunked exports now stream from their temporary file to Downloads instead of loading the entire file into memory.

### Changed

- Sync status now has matching empty states across ScreenMark and SavePoint. Artwork-download jobs provide Pause/Resume, Clear sync, and icon-only failed-row retries; unfinished download work stays paused after restart, while active requests finish before the queue stops.

## [0.1.10] — 2026-11-15

### Added

- Added password-protected `.sqx` transfer exports. Android compresses and encrypts bounded chunks with AES-GCM and a PBKDF2-derived password key; import decrypts and decompresses the file as streams.
- Transfer files include saved artwork from IndexedDB image stores and the selected folder, then restore it without sender-device folder URIs. Imported backup preferences and activity history are restored with the library.
- Startup makes a best-effort request for persistent IndexedDB storage. Chromium may deny it; Android’s encrypted title mirror provides separate library and metadata recovery.
- Android offers a direct share-sheet action for encrypted transfers, so nearby sharing and installed file-sharing apps can receive the file.
- Android backfills the full IndexedDB title list into Keystore-encrypted per-title records under app-specific `Android/data/<package>/files/CueMark/ScreenMark/` in bounded background batches; an empty IndexedDB/internal item store can recover from those files.

### Changed

- Custom status rename and removal actions now use accessible Save and Remove icons. Android library exports show a persistent, permission-aware notification with progress and success/failure status.
- Android requests notification permission before opening the backup destination picker so progress can appear as soon as file writing begins.
- Clarified that `.sqx` contains the library, source links, saved details, settings, history, and cached artwork, and can be shared directly or sent from a file manager for import on another device.
- Documented that IndexedDB lives in WebView origin storage rather than a visible file under `Android/data`. The separate encrypted app-files mirror survives cache clearing; use a transfer file for cross-device moves and recovery after uninstall or clear-data.
- Added the Android chunked ShareIntent bridge used by encrypted transfer sharing and other image shares. Artwork reads during export now run in low-memory-aware parallel batches, metadata refresh no longer waits on each debounced local/native mirror write, and the status manager uses accessible icon-only Hide/Show and Add controls.

### Fixed

- Fixed the Export List encrypted transfer and share buttons: their local settings handler had stopped clicks before the app-wide handler received them.
- Cross-device transfer imports preserve source artwork URLs and write embedded art directly into the destination's existing IndexedDB thumbnail keys, including episode artwork. This avoids retaining base64 image payloads on each library item.
- Transfer exports now also read the current per-image IndexedDB keys used for cached galleries and episode stills, alongside legacy poster and episode-thumbnail keys; this covers artwork that exists only in the WebView database and never reached the selected folder.
- Android share chooser intents now include explicit `ClipData` URI grants; this avoids FileProvider access failures in sharing targets. Old temporary share-cache files are pruned when a new transfer begins.

## [0.1.9] — 2026-11-15

### Added

- Profile shows player level and three recent badges linking to Achievements.
- Added a Statuses page in Settings: add your own status options, rename or remove them, and hide built-in ones you do not use. Each custom status gets its own Profile shelf that opens a page listing those titles.
- Added 30-day Recently deleted, Help & FAQ, and What's new after app updates.
- Rebuilt Achievements into categories (Collection, Watching, Finishing, Favourites, Discovery, Artwork), each with a swipeable row and a **View all** grid that greys out locked badges. Every bronze, silver and gold rank is now its own achievement with its own page showing goal, rarity, XP and unlock date.
- Added 32 achievements: Medal Kings (bronze, silver and gold sets), Badge Collector (1 to 200 unlocked), top-rank badge families, and level milestones. Levels and ranks use military-style insignia; the Levels page shows the next two levels and locks the rest.
- Badge images load with placeholders, and any badge can be shared as a rendered PNG card.
- Statistics now includes breakdowns by genre and release decade.
- Details supports a where-to-watch link and rewatch counter.
- Shows and Movies watchlists have a fourth **Large** view (two big poster tiles per row with sharp corners, no title text, a thin progress bar and the check button); the view button cycles List, Posters, Cards, Large.

### Changed

- Removed the Critic's corner and Seasoned critic achievements, since ScreenMark has no rating feature.
- Quick Setup disables titles already in your library on every step, including search results and trending suggestions.
- Recently deleted shows each title as a card with its poster (with a loading placeholder), days left, and clear Restore and Delete forever buttons.
- Completed Quick Setup picks now mark movie runtime or all known series episodes watched, including after metadata loads.
- Profile photo and background pickers list only titles with matching artwork.
- Watchlist poster tiles (Posters, Cards, Large) and the Profile poster rows now have sharp corners, matching the Shows and Movies library pages.
- The watchlist Posters view is now poster-only like Large: no episode pill, title or episode count, just the poster, a thin progress bar and the check button.
- Android metadata refresh uses up to three parallel workers on capable devices while retaining lower limits for constrained devices and networks.

### Fixed

- Statuses page: Shows / Movies tabs sit at the top, and renamed custom statuses no longer lose their name when the page redraws.
- Profile: the Achievements summary lines up with the other shelves.

## [0.1.8] — 2026-11-14

Version code 108. This release adds rank-based achievement medals, player levels, local SVG artwork, and unlock popups.

### Added

- Added multi-rank achievement medals, player levels, local SVG artwork, and unlock popups.
- Rebuilt Achievements as Reddit-style sections: each achievement shows its bronze, silver and gold ranks with earned, in-progress and locked states, and opens a detail page with the full rank ladder.
- Redrew all badge artwork as a consistent hexagon emblem set with metal ranks, and redesigned the player-level header.
- Added 13 new achievements (Loved and finished, Series starter, Marathon run, Double life, Fresh premiere, Classic collector, Decade diver, Grand library, Show closer, Cinema buff, Completionist, Genre loyalist, Seasoned critic).

### Changed

- Added 5 more achievements (Favourite vault, Season collector, Long-runner fan, Endgame, Pilot hunter).
- Added 5 more achievements (Genre cartographer, Cover wall, Time machine, Film library, Series library); the top player level is now above 40.
- Added a Levels page (Achievements → Levels) listing every level, its name and the XP it needs, and a progress ring around the level hexagon.
- Opening Achievements always starts at the top of the page.
- Tidied the profile options menu (Reorder profile sections now matches the other rows) and the Reorder profile page, and refined the rank 3 badge artwork.

### Removed

- Removed the per-episode rating achievement; no achievement counts episode or season ratings.

### Fixed

- Replaced poster blob URLs remain tracked while visible and are reclaimed after detachment without scanning the full cache.
- Native image-fallback URLs are evicted only after their images leave the DOM and are released when the app unloads.
- When a poster cache misses offline, load the selected folder copy before falling back to an unavailable remote URL.

## [0.1.7] — 2026-11-14

Version code 107. This release includes achievements, cast-reference improvements, and fixes from the current worktree.

### Fixed

- Rotten Tomatoes cast cards preserve IMDb person links and portraits so cast pages can load available biography and credits.
- Changing Discover between Shows and Movies preserves the visible search text and resubmits that query for the selected category.
- Added offline achievements and linked badge detail pages from Profile.
- New and existing Add entries have a bottom Cancel/Save action dock; edits also retain Delete.
- Quick Setup, discovery search continuity, artwork handling, and prior-season completion behavior received fixes and regression coverage.

## [0.1.6] — 2026-11-10

Version code 106. Release notes cover the current 0.1.6 worktree changes.

### Changed

- Compact in-memory details for very large libraries (off by default; switch on with the `splitapp_screenmark_v1_slim_min` setting in browser storage, e.g. `1500`). Titles keep only what list pages need (genres, fields, a short episode schedule) in memory; the full details stay in the database and are read back when a title is opened, and a save never overwrites stored details with the compact copy. In a 3,000-title dummy library (heavy details) the page heap dropped from about 640 MB to about 38 MB (compact titles are about 7 KB each against 200 KB). A huge library is also not re-read from the folder database at launch when that file is exactly the one this app last wrote (same title count and size).
- The folder database (`database.json`) is written title by title through new native stream calls (`openFolderStream` / `writeFolderStream` / `closeFolderStream`) for large or compact libraries, and snapshots, folder item files and backups read each title's full details back one at a time.
- Settings → Memory now offers Automatic, Low memory, Minimum and Full details. The choices control when library detail records are compacted and how many poster URLs are retained; full details remain in storage and are loaded on demand.
- Android folder reads and writes use bounded chunks. Completed database files are published through temporary files and rename where supported; large backups are parsed incrementally from their stream, including gzip content.
- Series, Movies and Favorites draw only rows close to the viewport while preserving the full scroll height. Poster URLs use a bounded cache; visible posters are kept while off-screen entries can be released and read again.
- Android launch state distinguishes a task dismissed from Recents from a process restored after ordinary backgrounding. A dismissed task starts at the home list; a background restore can keep its page and scroll position. WebView renderer exit is logged and the activity schedules recovery when resumed.
- Profile photo and cover editing includes drag, zoom and a crop preview. The cover frame follows the responsive profile hero shape used by the app; saved artwork fills the target region without leaving blank edges.
- Episodes after the last announced air date display TBD and cannot be marked watched. Undated gaps between dated episodes and wholly undated guides remain usable.
- Newly added metadata-backed movies and series enter a resumable library sync queue. Series fetch and save their complete episode guide without requiring a season to be opened; with **Save all images**, episode stills then download in small batches and Sync status shows episode and season progress. Work resumes while ScreenMark is open and online, and failed detail or artwork work can be retried.
- A compact sync overlay stays visible across screens, follows the active title
  and episode/season thumbnail progress, opens Sync status when tapped, and
  offers Retry for failed work. The main app and the Android `.test` package use
  the same frontend and queue behavior; the separate Kotlin package is not the
  load-test app.
- Episode-artwork sync now reports failed image downloads and IndexedDB writes as incomplete, leaving the title available for retry instead of marking a partially cached guide as synced.
- The background sync popup uses SavePoint's radial progress indicator while retaining the active title, season and image count, plus retry and dismiss actions.
- A completed sync popup stays dismissed after its automatic hide, even when later progress updates repaint the status.
- Progress reads the thumbnail worker's actual season counters. A missing device thumbnail-cache API is reported as a retryable failure rather than a successful offline sync.
- New library rows and full episode guides are written to IndexedDB before thumbnail work begins, independent of the slower native snapshot queue. Library sync skips optional TVmaze recommendation pages while retaining the complete episode guide and episode stills. Season progress counts every season when an image batch crosses a season boundary.
- Episode stills from saved guides are downloaded into the persistent artwork cache after detail sync or when opening a saved series. Cached stills are linked back to episodes by stable episode ID, so episodes that have never been scrolled into view can still show their thumbnail offline. This follows the selected Image storage setting; Online only and Posters and covers only do not download stills.
- Related title, episode, cast, character and person detail pages now use a nested Back history, returning through the detail pages before leaving for the originating collection. The walkthrough documents the history and the difference between clearing temporary cache and clearing saved artwork.
- Timeline no longer shows the "Collection activity / Recent activity" summary block; the filters and the list start right under the header.
- Discover's empty state is presented as a centered, full-width card with a clear next action, matching the page's loading and results surfaces.
- Source health: a source that fails three times in a row is paused (2 minutes, growing to 15), so one dead catalog stops slowing searches; the Test button on a source page bypasses the pause.
- Grid posters stored in the app database are shrunk to a 420 px WebP (new covers only), so big grids read and decode faster; the detail page still uses the full artwork.
- Background poster caching yields between batches, and collection search reuses lowercase title keys.
- The detail delete dialog is moved into the visible document layer before opening, so a dialog rendered from a hidden tab can be seen and used. Confirming deletion waits for the dialog's navigation entry to close before returning to the collection.
- Folder database indexing avoids creating metadata-only per-title mirror folders when no artwork needs offline files. Episode artwork also gets a stable id-based lookup so removing optional cast sections does not shift its stored image path.
- `npm run test:browser` runs a headless Chrome load comparison using 3,000 generated dummy titles; focused coverage also lives in `tests/folder-stream.test.js`, `tests/backup-stream.test.js`, `tests/source-health.test.js`, and the browser/device fixtures.
- Metadata Sources drops its helper line ("Enable sources and drag to reorder.") so the list starts higher.
- Android now persists title posters, portrait covers, backdrops, screenshots, poster galleries, and episode stills in IndexedDB. Existing saved titles backfill missing art after startup; new titles save art in the background as part of sync.
- Android collection, watchlist, detail, profile, and episode views resolve saved image blobs before remote URLs, so cached artwork remains visible offline after the temporary WebView cache is cleared.
- **Clear all temporary cache** now preserves persistent IndexedDB artwork. **Clear image cache** remains the action that removes saved image blobs.
- The device offline validation added coverage for artwork key retention, gallery lookup, background backfill, and temporary-cache semantics.
- The background sync popup is now a small floating radial progress button (percentage ring that turns green when finished and red on failure) like SavePoint's; the Sync status page was rebuilt with a progress hero, Synced / Remaining / Failed cards, Retry and Clear finished actions, and a title list. The ring counts partly downloaded titles (episode stills done out of total) instead of showing 0% until a title finishes.
- Watchlist cards restore each series' next-episode still from the device cache (and download it in the background when it is missing, then redraw the card), including right after marking an episode watched.
- Episode detail pages with no still use the series backdrop (or the poster) behind the title; the episode list shows a quiet placeholder icon instead of an empty block.
- Backups no longer include temporary `blob:` image links, and the browser JSON export loads each title's full details before writing it.
- Source options pages drop the grey helper lines and get more even spacing under the header.

## [0.1.5] — 2026-11-09

Version code 105 (117 automated tests). Highlights: Quick setup that works on a fresh install and fills in full details, a sync status page, much more reliable backups and restore, a two-step profile picture picker, a lazy online-only Cast & Crew tab, gzip-compressed backups on browser and Android, a database artwork index, a full review of every metadata source (IMDb, Jikan, Kitsu, TheTVDB, TMDB, AniList), fixes to the bottom bar / default status / automatic completion settings, and performance work.

### Added

- Artwork catalog in the app database (IndexedDB `images` store, schema version 7): one row per poster, background, logo, thumbnail or screenshot, indexed by title, title + kind and source, so titles with hundreds of pictures are queried without loading the whole record. It is kept in sync on every save and filled from the existing library on upgrade.
- Backups (`version: 2`) now include a top-level `index` and a `backupRef` on every title with its source, source id, category, title and year. CSV exports gain `Source`, `SourceID` and `ID` columns.
- Edit profile: the library picker is a two-step flow. Choose **Picked below**, pick a series or movie (with search), then pick one of its posters, thumbnails, backgrounds or screenshots. The exact picture is remembered (`profileAvatarPinnedImage` / `profileCoverPinnedImage`) and prefers the on-device copy so it shows offline.
- Episode ratings, the rating breakdown and the rating count are saved explicitly in each title's `facts` (`episodeRatings`, `ratingBreakdown`, `ratingCount`) in IndexedDB, folder JSON and exports.

- Sync status page (`#sync`) for newly added titles, Quick setup and backup restore: progress bar, per-title Queued / Syncing / Synced / Not synced list with errors, Retry failed and Clear finished; it survives restarts and resumes unfinished work. Series show episode-still and season progress while full image storage is enabled.
- Restore sync: restored titles with a source and id download through the queue, and names-only titles (TXT, CSV, old backups) are matched to a source by exact title and year first.
- Compressed backups: JSON can be saved as `.json.gz` in the browser and the importer opens `.json`, `.json.gz` and `.sqdb`. CSV exports carry year, status, progress, goal, favorite, review, source, source id, id and dates; TXT is `Title (Year)`.
- MyAnimeList (Jikan) mirror through AniList, new sections for Jikan (staff, pictures, recommendations, episode ratings) and a developer source probe (`tests/tools/`).

### Changed

- Newly added source-linked titles load full details (episodes, ratings, posters, backgrounds, screenshots) two at a time through the background queue and save their artwork. Series episode stills are cached after the episode guide is saved, without waiting for a season menu to open. Quick setup uses the same queue; finishing with more than 8 picks opens Sync status.
- Cast & Crew is lazy: the tab appears only while online (and the source is enabled), loads from the source when you tap it with a placeholder skeleton and a Try again button, and is never written to the database or backups. It disappears when offline.
- Opening a title that only has lightweight details refreshes it once automatically instead of needing pull-to-refresh.
- Restoring a backup matches titles by source + source id first (then by title) and rebuilds the metadata link from the backup, so restored titles sync with their source.
- Restore primes the device artwork cache directly from the restored data in one batched write, and the background artwork fill uses larger batches, so posters in Watchlist, Profile, Series/Movies and Favorites appear quickly.

### MyAnimeList (Jikan) unreachable

- When `api.jikan.moe` cannot be reached (connect timeout on some networks, including the phone's), searches, Discover shelves and title pages now fall back to AniList, which carries every title's MyAnimeList id: titles keep their MAL id and link, details show "MyAnimeList (via AniList)", and Source → Test explains that the host is unreachable and the mirror is used. Jikan requests time out after 8 seconds, and one failure pauses direct Jikan calls for 3 minutes so screens do not keep waiting. If AniList does not know the title either, the error says so plainly.

### Settings review (Appearance, Animations, Tracking)

- **Bottom bar on phones:** the low-end profile (always on in the Android app) forced the bar solid, so Bar background Glass / Transparent and the transparency slider did nothing on mobile. The bar now follows your choice; Glass keeps a light blur, and the slider sets the tint (Glass) or opacity (Transparent). Measured on a phone-sized low-end profile: Solid is opaque, Glass is a blurred 55% tint, Transparent follows the slider from 0 to 100%.
- **Bar style Underline** only removed the icon highlight; it now draws an accent line under the active item.
- **Show sidebar** says it applies to tablets and wide windows (phones always use the bottom bar).
- **Default Status** only offers Watchlist and Completed: a new title with no progress cannot stay In Progress, On Hold or Dropped, so the other options silently reverted. The manual Add form also ignores a saved default that does not exist for the chosen category.
- **Automatic Completion** now governs series as well as movies: Automatic completes a fully watched series, Ask prompts, Manual leaves the status alone (series were always completed regardless).
- Reviewed and confirmed working: text size, theme, date format, accent colour, bar labels, motion speed, reduce motion, screen / sheet transitions, tap feedback, progress animation and style, placeholder shimmer / pulse / off, preview and reset.

### Metadata sources (full review of every source)

- **IMDb:** the exact IMDb id now decides which TVmaze show supplies the episode guide (it used to search by title and could pick a different show), the short IMDb cast (a few names, no roles) is replaced by the full cast with roles, characters, crew and artwork from the catalogue that shares the id (TVmaze, TMDB or OMDb), and when IMDb answers with a bot check the title, episodes and cast still load from that catalogue. Blocked IMDb episode and person pages fall back to the saved guide / OMDb / TMDB.
- **MyAnimeList (Jikan):** adds staff, pictures, recommendations and episode ratings, a runtime, a request queue that respects the 3 requests/second limit, a fast failure with a clear message while `api.jikan.moe` is unreachable (it times out from some networks), and series search that includes ONA / OVA releases.
- **Kitsu:** characters and staff were never shown (the join records were read instead of the characters / people they point to); they now load with their roles. Trending and popular shelves were empty because Kitsu cut its page size to 20. Character and person pages list their anime credits. Runtime is read from the episode length.
- **TheTVDB:** the popularity score was shown as a rating (184.2 for Inception); it is gone. Directors / writers / producers are in Staff instead of Cast, specials no longer inflate the episode guide (80 instead of 62), person pages list their credits, empty rating tables are hidden, and Discover gets Top and New shelves from its filter endpoint.
- **TMDB:** series runtime falls back to the latest episode or the guide median, big films keep the 60 key crew instead of 700+, and characters get their own page (played by / appears in) instead of opening the actor.
- **AniList:** voice actor and staff pages list their voice roles and staff credits.
- **OMDb, Rotten Tomatoes, AniList, Kitsu:** titles with only a cover and banner get a Posters gallery; ratings tables with no ratings are hidden for every source.
- **All sources:** a dropped connection (`fetch failed`) is retried twice and one flaky TMDB season no longer fails a whole title; a developer probe (`tests/tools/probe-sources.js`) checks search, details, cast, characters, episodes and every linked page against live APIs with keys from the environment.

### Backup compression

- The Android app now compresses exports too: library exports and the automatic safety backups are written as streamed gzip (`.json.gz`, about 10x smaller, never held in memory) through the native plugin, which can now write binary chunks and picks a gzip file type. WebViews without compression keep writing plain `.json`.
- Import decides by content, not file name: a plain JSON called `.gz` or a gzip called `.json` both open, empty files and damaged / truncated compressed backups give clear messages, and the file picker lists gzip files. Folder recovery reads compressed backup copies and the backup detection recognises `.json.gz`.

### Performance

- Grid and list posters request smaller TMDB (`w342`) and TVmaze (`medium_portrait`) renditions instead of the full-size artwork, with a one-time fallback to the original if the host does not have it; detail pages, heroes and landscape art keep full size. Image hosts (TMDB, TVmaze, AniList) are preconnected.

- Series, Movies and Favorites (and Watchlist / Profile) were rebuilt every 300 ms during a background metadata refresh and every 1.5 s while Quick setup / restore downloads ran, which restarted every poster's image loading and made even 10 titles lag. Only the Sync status and Settings pages re-render during those jobs now.
- Poster progress bars on those pages no longer wait up to 4 seconds when a title has no picture yet or its picture is deferred: they show immediately, with a 1.5 s safety limit.

- Logs and library history are cached in memory and written once per burst (adding 30 titles used to parse and rewrite up to 2000 stored rows 30 times); the settings pages read the cache and nothing parses them on ordinary renders.
- Identical in-flight metadata requests share one network call, transient 429 / 502 / 503 / 504 responses retry once, and pull-to-refresh now refreshes the response cache (it used to skip writing it).
- Details pages no longer rebuild the watched-episode array on every render, and unused per-render work (per-season upcoming scans, unused statistics and timeline lookups, a document-wide DOM scan) was removed.
- The mutation-revision map no longer grows for the whole session; dead code and a duplicate settings key were removed after a static lint pass (no undefined variables remain).

### Fixed

- Discover search placeholders now look like the results that replace them: one shelf per source (source name header and a rail of cards) when searching all sources, and one three-column grid with the source name when a single source is selected. They used to be a generic grid unlike the page.
- Sync status page (new additions, Quick setup and restore): it updates as title and episode-artwork progress changes, keeps its list across navigation and restarts, resumes unfinished work on launch, hides the empty "No refresh history" box while downloads exist, goes back to the library, and has Retry failed and Clear finished buttons.
- Backup formats: **CSV** now exports year, status, progress, goal, favorite, review, source, source id, id and dates (not just names) and imports them back; **TXT** exports `Title (Year)` and reads that form; **JSON** can be saved gzip-compressed (`.json.gz`, about 10x smaller in browsers) and the importer opens `.json`, `.json.gz` and `.sqdb`.
- Restore now syncs: every restored title with a source and id is downloaded through the queue (progress on Metadata Sync → Refresh status), and names-only titles (TXT, CSV or old backups) are first matched to a source by an exact title (+ year) search, with a clear "No exact match" status and Retry when none is found.
- Quick setup shows "Please wait while the sources load data…" with a spinner above the loading placeholders.
- Thumbnails after a restore: posters kept in memory were written to the cache with an empty signature (ignored, then cleaned up as stale) because the folder write assigns the real one later. They are now held (up to 300) until the folder write finishes, then stored with the correct signature; no more slow re-reads of those files.
- The artwork catalog skips titles whose pictures did not change, so progress and status updates no longer delete and rewrite hundreds of image rows.
- Adding a title from Discover or Quick setup matches an existing title by source and source id first, so the same title is not added twice under a different spelling or year.
- The Quick setup wizard now opens on a fresh install, including after the first storage-folder choice, instead of only from Profile ⋮ → Quick setup.
- Cast / Characters / Staff **Full list** and **Collapse** now work: the expanded list wraps into a grid and Collapse returns to the sideways rail.
- A page whose script did not register no longer throws `SplitAppPages[page] is not a function`; the app logs it and falls back to Watchlist.
- Cast & Crew rails scroll sideways again: the tab panel grid stopped its children from shrinking, so the rail stretched to its full width instead of scrolling.

## [0.1.4] — 2026-11-09

### Added

- Quick setup wizard for fresh installs: pick series you already watched, series you want to watch, movies you already watched and movies you want to watch from trending titles or search. It is also available from Profile ⋮ → Quick setup.
- Edit profile page (pencil badge on the avatar): choose the profile photo and background cover from library posters/backdrops, your own photo or none, with random/newest picks, per-source filters and change intervals (every launch, hourly, daily, weekly or manual). Library pickers page and lazy-load.
- Discover Grid / List / Cards view toggle; Cards prefer landscape backdrops (TMDB, AniList, Kitsu, TVmaze background images) with posters as the fallback.
- Discover suggestion shelves from MyAnimeList (Jikan) and Kitsu, with the contributing source names shown when several sources supply a shelf.
- Favorites pages with no favorites open a quick-setup style picker that lists the titles already in your local library (series or movies) with local search; picked titles become favorites. The Profile favorites boxes are tall "Add favorites" boxes that open it, and Later returns to Profile.
- Favorites, Series and Movies collections load more titles automatically as you scroll.
- Library posters show a shimmer placeholder until the thumbnail is ready, then the progress bars animate up to their values; the animation replays when the status grouping (eye button) or filters change. Reduced motion turns it off.

### Changed

- Discover Shows / Movies tabs are always visible above the search bar, Shows first, styled like the Watchlist tabs.
- Watchlist tab limits: Watching shows the 50 most recent, Not started yet the 30 most recently added and Haven't watched for a long time the 20 most recent.
- Profile menu is a compact bottom sheet (Timeline, Quick setup, Sources, Settings, About); the "My Profile" heading and tracked-title count were removed.
- Nav bar background Solid, Glass and Transparent are now visibly distinct; Transparent starts at 30%.
- Discover grid text lines up with the posters, shelves share a 20 px inset, and tapping a title opens its details. "You might also like" is a left-aligned swipeable poster rail.
- Setting a movie to Completed fills its runtime (and Watchlist clears it); vertical episode-rating columns are compact.
- Statistics → Activity page and its Profile menu entry were removed; Timeline covers it.
- Opening a saved title refreshes it from its source at most once a day (pull-to-refresh or Refresh forces it), and a refresh now writes only the fields that changed, leaves your status, progress and notes alone, and shows an "Updated from …" note listing what changed.

### Fixed

- Mobile Watchlist swipe between tabs works from anywhere (including over tiles) and cast / crew rails scroll sideways.
- Quick setup's Next / Skip / Finish button stays pinned to the bottom of the screen.
- Animation settings now also drive the library poster placeholders and progress bars (Animate progress, Progress style, Loading placeholders, Placeholder animation) and the Profile ⋮ sheet (Sheets and dialogs).
- Faster first thumbnails on Watchlist pages (visible cards load at high priority and off-screen cards skip rendering).

## [0.1.3] — 2026-11-08

### Added

- Appearance now offers a charcoal Dark theme alongside System, Light and AMOLED. Bottom navigation adds filled-pill and minimal active states, names-only labels, and more per-destination icon choices.
- Settings → Animations adds Slow motion, Zoom page transitions, Scale sheets and dialogs, Fade tap feedback, Smooth/Snappy/Spring progress styles, and Shimmer/Soft pulse/Static placeholders. Choices persist, reset to defaults, and respect reduced-motion and low-resource settings.
- A Node test suite for every local HTTP route, built-in metadata search and detail dispatch, custom-source mapping, and IndexedDB/data-worker operations (`npm test`).
- Source-specific detail navigation for series, movies, episodes, cast and related titles, keeping supported content in ScreenMark's shared UI.
- AniList anime series load paginated episode data by AniList's MyAnimeList ID through Tenrai, with paced/retried requests and alternate-title, year-aware TVmaze fallback when no Tenrai guide is available.
- Bounded metadata refresh concurrency with automatic checks for saved titles and retry/resume handling.
- Metadata sync progress uses compact local records, resumes legacy interrupted entries, and preserves completed history when no refresh is due.
- IndexedDB thumbnail cleanup and bounded object URL caching.
- Thumbnail downloads enforce a streaming byte limit before buffering, cap both output dimensions, and release decoded bitmap resources after processing.
- Lazy image reads from the saved Android folder can request a 16 MB cap; archive and migration reads remain unbounded so large backup data is preserved.
- Library, collection, watchlist and detail posters now load local cached thumbnails on demand, with visible artwork placeholders until the image is ready or when it is unavailable.
- Lazy metadata, gallery, episode and match artwork uses asynchronous decoding and hides broken images while preserving the surrounding placeholder surface.
- Large collections and watchlist sections render in 100-title batches, with per-filter paging and cached collection sorting to keep large libraries responsive.
- Library ID lookups build their in-memory index once per array revision, avoiding repeated full scans for missing IDs during details and sync work.
- Startup reconciliation merges scoped item changes without serializing an extra full-library copy; IndexedDB upgrade blocking now fails clearly and releases stale connections on version changes.
- Removed obsolete animation and navigation preferences, kept the supported lightweight transition controls, and restored the Theme picker in Appearance.
- Fixed startup overriding the saved theme; new installs default to Light and Appearance choices now persist across reloads.
- Metadata sync progress counts now update incrementally instead of rescanning every queued title after each response, avoiding quadratic progress bookkeeping on large libraries.
- Large metadata refresh checkpoints are stored in 256-entry chunks and write only dirty chunks; the sync status page reads cached counters and the existing library index instead of rescanning the full queue and library on each progress render.
- Restored refresh entries whose metadata source was disabled are recorded as skipped, so restart recovery finishes cleanly without retrying a stale provider request indefinitely.
- Removed 806 CSS rules whose required class names no longer occur in the live HTML/JS, including retired home/collection, purchase-panel, and previous sync-status styles; runtime-generated detail/status classes remain protected. Removed unused discovery API exports and unused backend folder-helper wrappers.
- Metadata, saved-folder import, artwork hydration and folder-mirroring workers now claim queue jobs with constant-time cursors rather than repeated array front-removal.
- Concurrent workers recheck cursor bounds after idle/network waits to prevent duplicate or out-of-range claims at the end of a queue.
- Verified overlapping IndexedDB scoped/full write ordering in an isolated browser context; removed unused settings-template arguments and data.

### Changed

- Background source refresh now omits cast, recommendation and gallery payloads and avoids recommendation fan-out; interactive detail pages retain those sections.
- Detail loading reserves correctly shaped synopsis, facts, artwork and episode placeholders only where data is missing; shimmer is enabled by default and respects motion and low-end settings.
- Movie details now group content into Overview, Details, Media, Ratings and Cast & Crew tabs when each section has data; the movie tab row scrolls horizontally on narrow screens instead of compressing labels.
- Detail screens no longer wait for Android folder-image reads before starting the provider load or rendering; local artwork merges in as a background update, and visible episode/cast images are prioritized when a detail panel opens.
- Cast, character and episode routes now render page-shaped loading skeletons immediately, preserving the portrait/credit list, character appearances, episode still/synopsis/cast and saved-series guide positions while provider data loads. Loading status remains available to assistive technology; placeholders honor the existing shimmer and reduced-motion settings.
- Fixed the JS Android launch intro replaying twice: the GIF now plays its 3.43-second sequence once, then waits for startup readiness and the existing 500 ms gap before revealing app data. Android's separate system launch splash remains unchanged.
- Discover now holds complete card-shaped placeholders through poster, type/rating badges, title, year, genre chips and add-control positions during both suggestions and search. Loaded cards show up to two available genres and keep a neutral artwork placeholder visible until each poster loads; failed requests clear skeletons instead of leaving placeholders stuck on screen.
- Watchlist Poster mode now uses a portrait poster grid like the Shows and Movies pages, with the next season/episode badge, watched count and progress bar over the series poster. It uses the title poster rather than the next episode still.
- Android's native WebView edge-stretch effect is disabled so fixed bottom navigation stays pinned during pull-to-refresh; the app's custom refresh gesture still moves only page content.
- Light theme now honors the selected Default or custom accent instead of replacing it with a fixed violet CSS value.
- Light theme Profile filters, season/episode cards, and Watchlist refresh indicators now use light surfaces and readable filter-chip contrast.
- Library edits compare only editable fields, retain the existing ID-to-position index on same-position replacement, and skip persistence for no-op edits. Metadata sync comparison no longer deep-clones the full provider payload before serializing it.
- Metadata provider responses and cached JSON are streamed and capped at 12 MB before parsing or caching, limiting oversized-payload memory spikes on low-memory devices.
- Startup reconciliation now tracks scoped item and preference mutations instead of serializing a duplicate copy of every library record on the UI thread; imports and history clearing use incremental persistence.
- Startup now waits for the initial library restore, plays the complete intro animation (including its configured repeat), and holds the finished mark for 500 ms before showing app data. A stalled GIF falls back to the static mark without bypassing the data-ready check.
- Detail skeletons now use one subtle animated sweep per placeholder section instead of animating every bar; cold series expose the Episodes tab and skeleton immediately, empty Synopsis placeholders do not duplicate the empty overview card, and shimmer-off/reduced-motion/low-resource settings suppress the sweep.
- Removed the app-wide floating Add button; manual entry now starts from the Add manually button in the Profile header, keeping library and detail pages clear.
- Library persistence writes changed records incrementally through a data worker, with smaller database indexes and bounded background artwork hydration.
- Removed the remaining dashboard-only CSS selectors and layout rules after removing the Dashboard renderer; shared Discover and details styling remains active.
- Removed a persisted share/PDF cache that had no reader; the IndexedDB upgrade reclaims its old blobs.
- Removed stale Search, Explore and mixed-fetch CSS hooks alongside the deleted page and fetch modules.
- Removed the unreferenced search-result rerender helper after confirming no active page calls it.
- Android storage operations close streams and cursors reliably; scheduled encrypted backups honor a configurable retention limit.
- Daily TAR backups use Apache Commons Compress for PAX-compatible long UTF-8 paths, stream each file, and can be restored from the archive through the native storage plugin.
- TAR backup creation no longer sends a second full database JSON string across the WebView bridge.
- Metadata requests enforce HTTPS, reject redirects, and use source-specific provider settings; the local preview proxy restricts origins, destinations, and response sizes.
- Custom metadata sources in localhost preview use their own HTTPS endpoint directly and its CORS policy instead of being sent to the fixed-provider proxy allowlist.
- Low-resource Android devices use shorter visual work and reduced metadata/artwork concurrency.
- Legacy Dashboard and Search hashes route directly to Discover; Android back uses Shows Watchlist as the app home.

### Fixed

- Add/Edit title now uses a full-width, safe-area-aware sticky header aligned with Settings subpages.
- Clearing Library history now explains that Timeline and Statistics → Activity use the same saved activity records and asks for confirmation; a late journal read can no longer restore cleared entries.
- Simplified per-source options hints, removed blank helper rows, and replaced the full device User-Agent placeholder with a short default label.

- Cleaned up Metadata Sources by removing repeated instructions, tightening the empty custom-source state, and using the app’s active theme text, surface, border and accent colors.

- Unified settings and subsettings switches across Light, Dark and AMOLED: matched track/thumb sizing, theme-token off/on colors, and consistent focus/disabled states. Removed the superseded source-specific and dark-only switch overrides.

- Light theme controls now use light surfaces for Profile filters, season/episode cards, and the Watchlist pull-to-refresh indicator; profile filter text no longer uses a dark-only shadow.

- Light theme's Default accent now uses the same gold as AMOLED instead of switching to indigo; the Light, System and AMOLED theme previews match.
- Appearance option popups now give the heading and unselected options the same theme surface; the low-memory Android header override no longer makes the heading a different shade.
- Mobile series/movie details and Episode, Cast and Character pages place Back and action controls over the hero artwork in theme-matched floating surfaces, including Android low-end styling.
- Discover search now uses a real search form: the on-screen Search button and Android keyboard action submit through the same handler and the keyboard closes after submission. Improved narrow-width control sizing and input focus feedback, and made duplicate-submit protection specific to query, type, and source.
- Appearance accent colors now carry through Shows, Movies, Details, Watchlists, Profile, Discover, Statistics and Settings. Legacy page tokens, selected controls, progress indicators and gradients follow the chosen accent in both Light and dark themes.
- Removed an unreferenced legacy Backups redirect page. The frontend integrity tests now verify local app-shell assets, script syntax, and runtime-file reachability.
- Upcoming episodes can no longer be marked watched from detail, season, or progress controls; earlier-episode auto-marking skips unaired episodes, and the Upcoming tab filters watched episodes immediately without a refresh.
- Startup now validates persisted JSON shapes and waits for IndexedDB restoration before saving migrations, preserving the library when the local mirror is malformed; thumbnail cache reads reject stale signatures and non-Blob records.
- TAR restore accepts both the root-level ScreenMark database entry and the mirrored `database.json` inside the current folder tree.
- Pending IndexedDB operations are replayed in order through the main-thread fallback when the data worker fails or times out, instead of being dropped.
- Reduced Motion and Motion Off use the static app mark and skip animated playback while retaining the startup data-ready check.
- Restoring an encrypted backup replaces the previous item set so deleted titles cannot reappear from stale records.
- Empty-library encrypted backups restore correctly, and monthly automatic metadata refresh timers are split below the browser timeout limit instead of overflowing.
- Background sync resumes safely after connectivity, visibility or metadata-mode changes.
- The empty Statistics state now links to the current Shows Watchlist route.
- Details and episode loading use local cached records and safe placeholders while source requests are pending or unavailable.
- Watchlist and Upcoming cards use shared image handling for remote URL routing, local thumbnail cache hydration and image failure placeholders across list, poster and card layouts; local artwork begins loading earlier near the viewport.
- Route transitions no longer compete between base and motion stylesheets; route, sheet, press and progress motion use consistent easing while honoring reduced-motion and low-resource preferences.
- Detail-page Light theme styling keeps title, movie, episode, cast and character screens consistent: artwork fades blend into light surfaces, episode overlay copy and badges remain legible, portrait framing uses restrained shadows, and floating controls follow active theme tokens.
- Device review improved Light theme contrast for accent-colored text on Upcoming and detail pages by using the theme's contrast-adjusted accent text color while preserving accent fills.
- AniList character links in staff biographies open an in-app character profile with an overview and related titles; biography links and emphasis render as formatted content.
- Unaired next episodes show a “Caught up” control on watchlists, and unaired episode rows show a day countdown instead of a tracking checkbox. Tapping “Caught up” explains that the next episode has not aired.
- Discover search input and submit controls now share a consistent height, and the search field no longer shows a nested browser-default border.
- Removed stale frontend page and icon references no longer included in the app shell.

### Removed

- The unreachable legacy Dashboard renderer and its script include; Dashboard and Search hashes remain supported aliases to Discover.
- Collection and title sharing controls, PDF generation, and the Android ShareIntent bridge.

## [0.1.2] — 2026-11-07

### Added

- Dedicated Shows and Movies library pages, favorites pages, and separate watchlist/upcoming pages for each media type.
- Search results grouped by metadata source, with a source-specific View all page.
- Profile shortcuts for settings, metadata sources, statistics, activity, timeline and app information.
- Pull-to-refresh on Discover and both watchlists, with content that follows the drag beneath the sticky search or watchlist tabs.

### Changed

- Shows and Movies are available directly from the bottom navigation; the old Dashboard and Explore destinations were removed.
- Discover now keeps its type selector in the expanding search header and marks source headings with the same accent used for category headings.
- Unsearched Discover suggestions no longer repeat the same catalog title across Latest, Trending and genre shelves.
- Watchlists distinguish currently watching titles from titles that have not been started, show the next aired episode to track, and keep each page's view choice separate.
- Collection sharing from Shows and Movies now creates one PDF for the full collection, with a short contents preview and Save and Share actions; image pages and page-count controls were removed.
- Details status choices now follow media type and episode progress: series offer Watchlist and Completed before tracking starts, then In Progress, On Hold, Dropped and Completed; movies offer Watchlist, Dropped and Completed.
- Watching an episode moves its series to In Progress, completing all known episodes marks it Completed, and inactivity moves unfinished series to On Hold after 7 days and Dropped after 30 days.
- Profile statistics use four separate cards, and the stats rail spacing and card sizing were refined.
- App Info and collection share sheets now use the current dark surfaces, accent color and compact mobile layout.
- Folder-backed libraries now store title mirrors under `movies/<source>/<item-id>/` and `series/<source>/<item-id>/`. Sync, artwork indexing and archive fingerprints use layout version 3; older `shows/`, direct-category and `titles/` folders migrate after a successful write.
- Library title identity keeps category, metadata source, normalized title and year distinct, allowing same-name entries from different sources.
- Streamlined Settings → Animations around current page, sheet and dialog transitions, tap feedback, progress updates and optional loading motion.
- Replaced the web, PWA and Android launcher branding and splash artwork with the selected Episode Stack icon; the startup overlay now plays its matching intro animation and falls back to the static mark for reduced motion.
- Reduced default and low-end-device motion work: card entrance cascades, navigation bounce and shimmer are off by default; low-end Android skips decorative motion and blur, and page transitions avoid a forced layout pass.
- Added a theme-aware Default accent choice that matches Discover and watchlists: gold on dark themes and indigo on light themes.
- Refined Settings option sheets so long lists scroll within the sheet, keep the header visible, and use a matching close animation.
- Smoothed watchlist episode updates with position-aware movement when titles change status groups.
- Watchlist poster view shows watched/total episode counts and a progress strip for series.
- Watchlist pages open on Watchlist by default; horizontal swipes in blank content space switch between Watchlist and Upcoming.

### Removed

- Mix fetch and its merged cross-source detail flow; metadata sources now remain separate throughout discovery and tracking.

### Fixed

- Saved series details open on Episodes when an episode guide is available, instead of defaulting to Overview.
- Statistics Activity returns to Profile from its back control.
- Watchlist details links continue to work after an episode is marked watched and the card updates in place.
- Pull-to-refresh feedback stays below the sticky tabs while the content moves with the pull, reports restore failures accurately, and returns the content to its resting position after refresh.
- Discover search places the clear control before the Search button.
- Aligned Statistics overview and Activity headers with a shared topbar layout.
- Replaced fallback circle icons on Metadata sync settings with refresh icons and clarified their descriptions.
- Reduced compositing overhead on the episode tracking carousel by removing persistent per-card GPU layer hints.
- Fixed Settings picker options extending below the visible sheet on smaller screens.

## [0.1.1] — 2026-11-07

Follow-up release focused on provider detail pages, discovery, library tracking and settings.

### Added

- Expanded TMDB, OMDb, IMDb and Rotten Tomatoes title and episode details, including season and episode guides, per-episode ratings, cast and crew, and source screenshots where available.
- IMDb cast and crew links now open the matching IMDb profile, with IMDb search as a fallback when a profile ID is missing.
- Rotten Tomatoes and IMDb source sessions on Android, plus image proxy support for additional provider hosts in local preview.
- Discover catalogue filters for sort order, year and genre, with add buttons that reflect titles already in the library.
- Compact shared cast and crew rows with portraits, names and roles.
- Mix fetch preserves each matched source's title rating and displays available ratings as provider-labeled badges.
- Adding a series through metadata search or Discover now opens its library details on the Episodes tab when a guide is available.

### Changed

- Updated detail pages with a merged season and episode list, easier season and episode tracking, and lazy-loaded long episode rating grids.
- Refreshed dashboard, Discover, Timeline, Statistics and settings layouts; improved empty-state colors and saved-title indicators.
- Reduced motion friction in the tracking episode rail and made metadata source ordering usable by drag and drop on Android.
- Updated appearance, navigation, backup, metadata and dashboard settings to match current app behavior.
- Unified provider links across title, episode, cast and person pages as a Links heading with rounded source pills.
- Mix detail merging now combines duplicate episode guides by season and episode number while keeping unmatched episodes and filling missing episode data from other sources.
- Tightened Export, Import, metadata source and custom-source settings layouts for mobile; removed repeated add-form actions when the sticky header already provides them.

### Fixed

- IMDb cast and crew links with absolute URLs no longer get a duplicated IMDb domain.
- Episode pages from IMDb, TMDB and Rotten Tomatoes now use provider episode details and the shared episode layout.
- Timeline activity now includes watched-episode changes, and long vertical rating grids load additional rows as needed.
- Discover add actions correctly identify titles already saved to the library.
- Corrected several narrow-screen settings and import/export layout issues.

See the [app walkthrough](docs/app-walkthrough.md), [metadata guide](docs/metadata.md) and [storage guide](docs/storage.md) for current behavior.

## [0.1.0] — 2026-10-29

First tracked release: a local-first tracker for **movies and TV series** that runs in a browser and as an Android app (Capacitor), built on the interface and metadata work first made for SavePoint.

### How the app works

- **Library:** each title is a *Movie* (progress in minutes) or a *TV series* (progress in episodes) with status, rating, notes and favorite. For a series with a saved episode guide, the watched ✓ boxes are the progress.
- **Screens:** Home, Discover, Explore (Timeline, Statistics, sources, Mix fetch), Details, Add, Settings — see [docs/app-walkthrough.md](docs/app-walkthrough.md). Deep links for every screen, including `#details?id=<id>`, `#details/<source>/<id>/<name>` and `&ref=episode|person|character/<id>`.
- **Data:** JSON under `splitapp_screenmark_v1`; on Android items and metadata also live in an encrypted native store with an optional shared-folder database and daily TAR backups. The browser keeps a trimmed copy of saved details.

### Added

- **Interface:** iOS-style cards, sheets and pills; phone bottom bar, tablet rail, desktop sidebar; Light, Dark and other themes with per-theme text contrast; in-app confirmation sheets; pull to refresh; new ScreenMark logo and launch screen.
- **Home:** All / Movies / TV series toggle with counts, status pills, ♥ Favorites filter, "Continue watching" hero with Resume, "Airing next", and series cards with an episode-aware line and one-tap ✓.
- **Details:** tabs (Episodes, Overview, Ratings, Cast & Crew); one progress card (count, time left, Mark all watched, Next, quick adjust); season pills with a per-episode checklist (watching an episode checks the earlier ones; season and whole-series checks ask first); episode ratings grid (horizontal or vertical); screenshots, posters, trailer card or YouTube search; Edit / Favorite / Delete in the header; "You might also like".
- **In-app TVmaze pages:** person, character and episode pages with Back — a person's series and guest appearances, Prev / Next episode, Watched toggle, and your own star rating and reaction per episode.
- **Metadata:** TVmaze, AniList, OMDb, TMDB, TheTVDB, IMDb and Rotten Tomatoes (IMDb and Rotten Tomatoes are unofficial and may be blocked). Per-source options page: enable, domain and alternative domains, user agent, cookies, API key. Custom JSON sources and Mix fetch (beta).
- **Settings:** Animations page (speed, easing, transitions, card entrance, sheets, press and hover effects, preview, reset); Date format; Icon style (inside boxes or inline); Image storage (save all, covers only, or online only); Metadata & Storage; Backups & sync; Logcat.
- **Discover / Explore / Timeline / Statistics:** restyled with sub-page headers, a "sources active" chip, subtitles and a "Manage all" link; Statistics shows watch time, activity and ratings.
- **Storage:** IndexedDB library store with a data worker; the library appears straight from IndexedDB at launch and the folder sync runs in the background. Saves write only the titles that changed.
- **Artwork:** on-device cover cache (IndexedDB) with online-first fallback; the saved folder only fills the cache in the background.
- **Export:** Android's Save as screen with chunked writes, so large libraries export without crashing; Backup Before Destructive Actions saves quietly into the backup folder.
- **Statistics:** an overview plus four sub-pages — Watch time, Library breakdown, Activity (selectable days) and Ratings (histogram, highest rated, and a Not rated yet list you can rate from).
- **Timeline:** rebuilt with All time / This week / This month filters, month sections and one card per day.
- **Discover:** source chips (All sources, each source, manage) and a "sources active" chip that opens Metadata Sources.
- **App Info:** redesigned page showing the installed version, stat tiles and grouped lists; ⋮ menu gains Edit entry, which opens the title's details in edit mode.

### Changed

- Dashboard views reduced to List, Compact list, Poster grid, Detailed grid, Compact grid, Large poster grid and Timeline.
- Fresh installs start on the Light theme with TVmaze and AniList on (OMDb, TMDB and TheTVDB need a key; IMDb and Rotten Tomatoes start off).
- Wikidata is no longer a source.
- Import List keeps the backup's dates and writes history so imported titles show on Timeline and Statistics.
- Removed settings that did nothing: Backup Password Reminder, Maximum Backup Size, Validate Backup Location, Restore Preview, Metadata Retry Limit, Metadata Sync Frequency, Metadata Sync Workers, Thumbnail Cleanup, Thumbnail Quality, Metadata Thumbnails, Image Cache Limit, Storage Warning Limit and Backup Storage Limit.
- Content now ends just above the bottom bar instead of leaving dead space; the Statistics top bar says "Statistics".
- Settings and Storage pages use a sampled size estimate and remembered cache sizes instead of serialising the whole library.

### Fixed

- Episode thumbnail sync no longer copies the Jikan series cover onto every episode. Missing stills are filled only from one exact TVmaze title/year match and matching season/episode numbers; native stills keep priority. Synced local stills now appear on episode detail pages, including offline, instead of falling back to the series poster.
- Android: startup now asks for the storage folder whenever none is chosen (or the old one is gone) instead of silently running without one.
- Covers saved in the chosen storage folder now load on start, so they still show offline after the app cache is cleared (previously they only came from the cache or the internet).
- Backup import file picker being blocked; Discover rows clipped on tablets; Details header not spanning the page; empty Timeline text showing raw placeholders; Metadata & Storage missing from the Settings index; renamed titles keeping the old name on Details.
- A change made while the storage folder was still loading at startup could be overwritten; it now wins.
- ⋮ → View Details no longer fails intermittently; Add no longer opens pre-filled from the last edited title and its results collapse after a match is used.

### Known limitations

- OMDb, TMDB and TheTVDB need your own API key. Browsers cannot send a custom user agent or cookies; they work in the Android app and the local preview server, and a custom domain works in the Android app only.
- Custom sources accept JSON only; in a PC browser the API must allow cross-origin requests.
- JSON import restores titles only. Exports and folder backups are not encrypted.
- Without a saved episode guide, a series falls back to a plain progress counter.
