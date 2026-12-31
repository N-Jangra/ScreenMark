# ScreenMark 1.0.0

ScreenMark is a local-first tracker for **movies and TV series**. It runs as a browser single-page app and as a Capacitor Android app, with an iOS-style interface that adapts from phones to tablets and desktops, and keeps its library in an app-specific storage namespace.

Rust and combined detail-cache modes use compact startup rows at any non-empty library size; JavaScript mode keeps the current memory thresholds. Compact season ID summaries preserve full achievement grouping, including across repeated compaction. The benchmark recommends from single-title reads, separates current-mode compaction from Rust/combined candidate applicability, and suppresses suggestions when no saved detail can use the native cache. Opt-in diagnostics include a sampled full-detail size distribution; it is not a complete library census. Storage settings report WebView persistence status and origin-storage usage/quota. Production batch pre-warming and split section storage await real-device evidence. IndexedDB requests relaxed durability only for re-creatable thumbnail and artwork caches; user library and detail records retain default durability. Per-title SPK1 packs use batched folder writes and a raw-byte WebMessage read channel with Capacitor fallback; the current JDK 17 / Gradle 8.2.1 debug build succeeds; device validation remains pending, and legacy `.image-N` files stay available until migration is verified. Artwork trim removes only entries verified in the selected pack; without a folder, it does not evict the only app-managed artwork copy. Browser/WebView origin storage can still be evicted independently.

## Android screenshots

Captured from the original Android app (`com.cuemark.screenmark`). Device status and gesture bars are cropped from the images.

<p align="center">
  <picture>
    <source media="(max-width: 767px)" srcset="example/screens-narrow.png">
    <img src="example/screens-wide.png" alt="ScreenMark screens: Home / Shows, Movies, Discover, Profile, Statistics (Profile → Stats), Quick setup" width="100%">
  </picture>
</p>

## What it does

- Track movies (minutes watched) and TV series (episodes watched) with status, rating, progress and total.
- Profile shows player level and recent achievement badges; Achievements are grouped into categories with View all grids, one page per bronze/silver/gold achievement, Medal Kings, Badge Collector and level insignia, and badges can be shared as an image. Help/What's new are also available.
- Add, rename or hide status options in Settings (custom statuses get their own Profile shelf), restore recently deleted titles for 30 days, link streaming destinations, and log rewatches.
- Separate Shows and Movies libraries, Favorites pages, and Watchlist / Upcoming pages for each type; each library supports filters and progress indicators.
- Watchlists offer List, Posters and Cards views; Posters uses portrait cover art with a season/episode badge and a colored watched-progress bar for series.
- **Quick setup** walks a fresh install through four steps (series watched, series to watch, movies watched, movies to watch) and is available later from Profile ⋮ → Quick setup. Empty Favorites pages offer the same style of picker, listing titles from your local library.
- Newly added source-linked titles sync their full details in the background. Series episode guides and, with **Save all images**, original episode stills are saved without opening each season; episode pages resolve saved stills from IndexedDB after the temporary WebView cache is cleared, so they remain available offline. A persistent sync overlay shows the active title and episode-artwork progress and opens Sync status.
- **Sync status** (`#sync`) separates new-title detail downloads from saved-metadata refreshes. Both queues can be paused or resumed. Unfinished download jobs stay paused after an app restart; Clear sync removes their history and stops queued work. Failed rows offer icon-only Retry buttons. The empty state uses the same layout as SavePoint.
- Discover offers Grid, List and Cards views (Cards prefer landscape backdrops, with posters as fallback) and shows suggestion shelves (mirroring each source's own home page for TMDB, Rotten Tomatoes and Kitsu) from TVmaze, TMDB, AniList, MyAnimeList (Tenrai) and Kitsu, labelled with their sources.
- Discover movies and series across TVmaze, AniList, MyAnimeList (Tenrai), Kitsu, TMDB, TheTVDB, IMDb, Rotten Tomatoes and OMDb. Search results are grouped by source, with a dedicated View all results page for each provider.
- Without a search query, Discover shows suggestion shelves without repeating a catalog title across categories.
- Discover shelves are saved per source and media category in IndexedDB, refresh after 24 hours, and remain visible offline with a last-updated date. Legacy date-stamped shelves migrate into versioned IndexedDB records without losing stale offline data. Shelf poster/backdrop artwork is cached separately (up to 256 images / 48 MiB) and reused locally on later visits.
- Pull-to-refresh is available on Discover, Show and Movie watchlists, with content moving below the sticky controls during the drag. Android's native edge stretch is disabled so the fixed bottom bar stays in place. Watchlist status changes animate nearby cards into their new positions.
- Appearance includes System, Light, Dark and AMOLED themes, a gold Default accent, and custom colors applied throughout Shows, Movies, Details, Watchlists, Profile, Discover, Settings and shared navigation. Title, movie, episode, cast and character details use theme-aware text, surfaces, artwork fades and controls. Bottom navigation offers icon highlight, underline, filled pill and minimal styles, three label layouts, and expanded per-page icon choices. Long Settings option sheets scroll within the screen and follow the selected motion style.
- Source-backed Details pages: season and episode guides, cast and crew, ratings, screenshots and provider links; AniList anime episode guides use the AniList-to-MyAnimeList ID with Tenrai data and a title-matched TVmaze fallback. AniList, Tenrai and Kitsu anime entries use ScreenMark detail layouts, including in-app episode, cast/person and character pages where the source provides those records. Shared Links pills appear on title, episode and cast/person pages. Episode tracking updates Statistics activity, blocks tracking before air time and shows when a series is caught up.
- Detail navigation keeps a stack across related title, episode, cast, character and person pages. Back returns to the previous detail page before leaving for the original library or collection.
- Details status choices follow episode progress: series offer Watchlist and Completed before tracking starts, then In Progress, On Hold, Dropped and Completed; movies offer Watchlist, Dropped and Completed. Unfinished series move to On Hold after 7 inactive days and Dropped after 30 days. Details supports a where-to-watch URL and a rewatch counter.
- Profile includes an **Add manually** action beside the profile identity, an edit badge on the avatar that opens **Edit profile** (profile photo and background cover chosen from your library posters/backdrops, your own photo, or none, with random/newest picks and change schedules), plus separate series time, episodes watched, movie time and movies watched cards. Statistics provides a Shows / Movies overview with watch-time, progress, genre, release decade and collection charts, and an Activity view grouped by day.
- Lightweight motion controls for reduced motion and speed, Slide/Fade/Zoom page transitions, Slide/Fade/Scale sheets, Shrink/Fade tap feedback, Smooth/Snappy/Spring progress, and Shimmer/Soft pulse/Static loading placeholders. Detail skeletons reserve space only for missing sections; each section uses one subtle sweep, with the shimmer preference on by default for new installs. Motion Off, reduced-motion preferences and low-resource Android settings disable decorative animation and blur while keeping ordinary scrolling native.
- Watchlist and Upcoming artwork uses shared remote/local image handling, including local thumbnail cache reads, image proxy routing and placeholder fallback across list, poster and card views.
- Startup keeps the opening animation visible through its complete playback, waits until the initial library restore is ready, then holds the finished mark for 500 ms before revealing app data. Reduced-motion settings use the static mark. **Settings → Animations → Opening animation** offers four launch animations (Episode stack, Stack draw, Fan flip, Card deal) on a live stage with a logo-size slider, a show-app-name toggle, Test boot and Save; animations play as muted video with a still poster while loading.
- Favorites (♥) from Details or the ⋮ menu, with dedicated favorites pages.
- Metadata sources stay separate. Titles are identified by category, source, normalized name and year, so same-name entries from different catalogs can coexist.
- **Custom sources:** add any JSON search API on a guided page.
- Export (Android Save As screen, streamed and gzip-compressed as `.json.gz`) and import JSON, `.json.gz`, password-protected `.sqx`, encrypted `.sqdb`, CSV or TXT. `.sqx` contains the complete library, source links, saved details, preferences, history, and cached artwork from IndexedDB and the selected folder. It uses chunked AES-GCM encryption with a password-derived key; share it directly from ScreenMark or from a file manager, then import it on the receiving device. Android shows progress and completion notifications when notifications are allowed. IndexedDB is WebView origin storage, not a regular file under `Android/data`; startup makes a best-effort persistent-storage request (the tested Android WebView denied it). Android also keeps Keystore-encrypted recovery records internally and atomically mirrors the full title list under `/sdcard/Android/data/<package>/files/CueMark/ScreenMark/` in small background batches. If IndexedDB and the internal records are empty, titles and metadata can be recovered from this mirror. It survives cache clearing, but app-data clearing or uninstall removes it; export `.sqx` for cross-device migration or uninstall recovery. Artwork remains in IndexedDB and, when configured, the selected folder. Local-only repair preserves folder files when their IndexedDB blobs are absent, and detail loading rebuilds incomplete references from folder filenames. Full sync prunes stale artwork only after a complete replacement set is written.

- Imports and exports show a floating percentage button that opens a live progress page (same layout as SavePoint) and post Android notification progress; the image viewer has rotate, download, copy and share.

## New in 1.0.0

- **MyAnimeList (Tenrai)** replaces MyAnimeList (Jikan), whose public API closed on 1 October 2026. Saved titles and settings carry over.
- Bloom glows on bars and icons only, so text stays crisp.
- Shows, Movies and favorites sit closer to their search bar, and the open tab's underline no longer blinks.
- Better spacing on the Add form.
- The Franchises section was removed from Profile. The Franchise or series field stays on Add / Edit.

Full list: [changelog](CHANGELOG.md).

## New in 0.2.7

- **Animation preview** with a speed slider, Replay and a Tab switch option.
- **Check for updates** has a new layout.
- Statuses you set by hand stay, and restores bring back your tracked progress.
- New-season reminders for completed series.

Full list: [changelog](CHANGELOG.md).

## New in 0.2.6

- **App lock** and **release reminders** under Settings → Lock & reminders.
- **Home-screen widget** with a status ring, next episodes and a six-month chart. Resize it to see the chart.
- **Franchises** on Profile, grouping related movies and series.
- **Check for updates** in the Profile ⋯ menu.

Full list: [changelog](CHANGELOG.md).

## Metadata providers

- TVmaze (series), AniList, MyAnimeList through Tenrai, and Kitsu (anime series and movies), The Movie Database and TheTVDB (movies and series; free API key), OMDb (movies and series; free API key), IMDb and Rotten Tomatoes (movies and series; unofficial, no key, may be blocked).

Cast, crew and character cards open a profile for every source (Rotten Tomatoes and OMDb people are resolved from their pages or by name; see [metadata](docs/metadata.md#cast-crew-and-character-pages-by-source-0112)). These pages need an internet connection and include an offline message with retry. Cast details stay in the live session and are removed from portable saves; episode and title details remain available offline.


Per-title SPK1 artwork packs provide keyed reads and writes. Legacy migration marks cache rows persisted only after native key/signature verification and rebuilds them from the pack bytes; it also repairs missing or signature-mismatched keys in an existing partial pack and attempts to read reused destination legacy image files into the pack without redownloading them. Native migration bounds each legacy image read to 16 MiB, appends in batches capped at 4 MiB of image bytes, and verifies each signature and published index entry. Ordinary refills validate the returned signature. Folder sync currently also writes legacy image files for prior-version compatibility, so pack integration has not yet reduced production write-call count. Identical appends and checksums are verified, and stale records are compacted after verified publication. SAF provider behavior remains a device check. See [storage](docs/storage.md) and [0.2.3 release notes](CHANGELOG.md).

The app lists them under **Settings → Metadata Sources**. TMDB, TheTVDB and OMDb need their own API keys. IMDb and Rotten Tomatoes use user-initiated provider pages and may ask for a session or block requests. Online discovery needs an internet connection.

## Project layout

- `frontend/index.html` — app shell and script/style entry point.
- `frontend/pages/` — one renderer per app screen.
- `frontend/components/` — shared frontend components.
- `frontend/styles/` — CueMark theme and detail-page styles.
- `frontend/backend/` — single maintained copy of the app storage, metadata, and detail modules; Capacitor packages it directly.
- `dev-server.js` — local preview server and restricted HTTPS metadata proxy.
- `android/` — Capacitor Android project.

## Documentation

- [Documentation index](docs/README.md) — guides and technical references.
- [App walkthrough](docs/app-walkthrough.md) — navigation, pages and settings.
- [Metadata sources](docs/metadata.md) — providers, API keys and fetching behavior.
- [Storage](docs/storage.md) — IndexedDB, local artwork, bounded native cache and backups.
- [Rust data core](rust-data-core/README.md) — native cache design, limits and build commands.
- [Performance and benchmark report](docs/phase1-decision.md) — measured JavaScript/IndexedDB and Rust read/write timings, device-flow timings and the current 100 ms target status.
- [Data schema](docs/db-schema.md) and [file layout](docs/file-schema.md).
- [Release notes](CHANGELOG.md) — current 1.0.0 release notes.
- The sibling Kotlin Android test app and its device load-test results are documented in `../ScreenMark-kot/KOTLIN-PORT-REPORT.md`.
- [Frontend module map](frontend/README.md).

## Run locally

From this directory:

```sh
npm install
npm run serve
```

Open the local URL printed by the server. For Android, run `npm run cap:sync` before opening or building the project. `capacitor.config.json` sets `frontend/` as the web directory, so the same source files power preview and Android.

## Tests

Run `npm test` for the Node test suite. It exercises the local static-file/CORS/proxy routes, mocked search and detail calls for each metadata provider, custom-source mapping, metadata request validation, cold movie/series placeholder placement, and every IndexedDB store and worker operation. Provider requests use fixtures; this suite does not contact live metadata services.

`npm run lint` checks for undefined names and runs automatically before `npm test`. With a device attached and the app running, `npm run sweep:device` (needs `npm i`) opens each route over DevTools and reports JS errors and new app-log errors.

## App identity

- Package: `screenmark`
- Storage key: `splitapp_screenmark_v1` (IndexedDB database `screenmark_library`)
- Android application ID: `com.cuemark.screenmark`

## Release build

`python3 compile_apk.py` builds a signed release APK into `dist/screenmark-<version>-release.apk` (signed when `android/keystore.properties` exists). Use `--version 1.0.0` to set the version or `--debug` for a debug APK next to the script. Rust cache mode uses compact startup rows at any library size; JavaScript mode keeps its existing thresholds. Compact season summaries preserve completed-season achievements. IndexedDB uses relaxed durability only for re-creatable detail and artwork cache writes. The Device benchmark Results view also shows native Rust cache counters, opt-in detail-read instrumentation, compaction applicability, p50/p95/max, the sampled count and share of records above the 64 KiB synchronous-read limit, a prior same-profile run comparison, the actual Rust read transport and battery state when available; mode suggestions use single-title reads and evaluate whether Rust/combined would compact saved details, independently of the current JavaScript-mode threshold. An earlier folder-pack spike reported a 14.8x median improvement using a simplified fixture; it did not validate production SPK1 or native pack APIs. Updated device runners exercise the production codec and `packAppend` / `packRead`, probe the actual temporary pack and report bridge frames per read; the rerun and native-device validation remain pending. Storage no longer exposes count-cap options. ScreenMark detail-art eviction is scoped to the currently selected folder whose pack verified each row; no-folder and folder-switch states retain cached artwork. See [`z/plan2.md`](../plan2.md) for the current gate and the [pending verification list](../pending.md). Without `--version` it keeps the version in `android/app/build.gradle`.

A 1.0.0 release build writes `dist/screenmark-1.0.0-release.apk`.
