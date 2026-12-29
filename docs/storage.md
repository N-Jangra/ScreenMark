# ScreenMark storage

## Native detail cache

On ARM64 Android, the optional Rust data core keeps a small FIFO cache of serialized detail records that the WebView has released from memory. Cache hits do not update eviction order; the cache is disposable and IndexedDB remains authoritative. Every cache row includes the detail revision; a mismatch is a miss. JavaScript still performs network requests and IndexedDB reads and writes. Native cache errors, misses, unsupported ABIs, and browser use fall back to IndexedDB. The native payload excludes images: image Blobs stay in IndexedDB or the selected Storage Access Framework folder. The cache budget follows Library memory mode (Automatic up to 8 MiB, Low 3 MiB, Minimum 1 MiB, Off 0), with hard caps of 4 MiB per record and 16 MiB total. Source and build commands are in [rust-data-core](../rust-data-core/README.md).

## Poster backfill after reconnect

The cache builder always uses the canonical poster URL even when a visible list row already has a local `blob:` URL. On Android, startup and each online transition resume a two-worker backfill for saved detail artwork. Poster and backdrop rows are saved in both their list cache and the separate detail-art store; episode stills remain in the dedicated episode thumbnail path instead of consuming detail-art capacity. **Posters and covers only** still stores posters and backdrops. If an image has no local Blob/file and the device is offline, the app cannot recreate its pixels; it retries the saved source after connectivity returns.

When opening a saved title, the detail loader hydrates the cover and backdrop first, then reads gallery artwork. Episode stills use their dedicated Blob URL hydrator and are excluded from the gallery's base64 conversion pass, so a long season list does not delay the hero artwork or duplicate stills in a large in-memory data URL map.

## Artwork cache separation and folder packs (schema version 10)

List posters and episode stills use the `thumbs` cache without a user-facing count cap. Cache hits are read-only and do not write a usage timestamp. Detail posters, backdrops and gallery images use the separate `detail-art` store, keyed by title and source URL, so scrolling through the list cannot evict the artwork needed by an opened detail page. The detail-art target is 4,000 records or 192 MiB, and individual images above 8 MiB are rejected. Detail-art rows record which folder pack verified their bytes; trimming requires that same folder to be currently selected and accessible. Rows from another folder, or any rows when no valid folder is selected, stay in IndexedDB. Replacing a cache row clears its persisted marker until the replacement is written to the pack. Folder-backed cache misses refill through one title-scoped pack read. Browser/WebView origin storage remains subject to independent eviction, as reported in Storage settings. On upgrade/open, detail hydration also searches the legacy thumbnail `sig` index and promotes matching Blobs, which repairs old positional-key links.

Per-title `art.pack` files use checksummed SPK1 records and an `art.index` lookup table. Android stores the index as `art.index.json` and lookups accept both names. A pack is written only for titles with three or more artwork files (series); one-picture titles keep their single image file. `SplitAppBackend.backfillArtPacks` builds packs for existing folders without deleting legacy files; it runs from Settings → Storage → Artwork packs and once automatically when the app is idle. Folder sync never prunes `art.pack`. Identical repeated appends are skipped and every written key is checked against its requested signature and checksum; changed versions append, and dead records compact through a verified temporary pack when they exceed 8 MiB and one third of the pack. The previous pack is kept until the rewritten index is read back and validated. Lazy migration requires native key/signature verification, repairs missing or signature-mismatched keys in an existing partial pack, and writes persisted cache Blobs from pack-read bytes. Native migration caps each legacy image stream at 16 MiB, batches up to 4 MiB of image bytes per append, and returns only verified keys/signatures. Current folder sync also writes legacy `.image-N` files for prior-version compatibility, so pack integration has not yet reduced total production write-call count.

## Portable storage and durability

Local-only artwork repair does not delete unreferenced folder files when
IndexedDB blobs are missing. A full sync prunes stale artwork only after it
has written a complete, non-empty replacement set. Detail loading rebuilds
incomplete references from existing `.thumbnail` and `.image-N` files.

The Android BackupFolder bridge exposes `probeSeekableRead` for the device-only
folder-pack spike. It opens a selected SAF document descriptor, seeks to a
nonzero byte offset, and reads a short sample. The selected RMX3242 provider
passed this probe. Current sync writes both per-title packs and legacy image
files for prior-version compatibility. Production read/write comparisons,
movie/game cases, first-open rendering and the poster-atlas comparison remain
open; see the [pending list](../../pending.md).

IndexedDB is WebView origin storage, not a file in `/sdcard/Android/data`. On Android it is stored inside the app's private WebView profile, under `app_webview/Default/IndexedDB/https_localhost_0.indexeddb.leveldb` (plus a sibling `.blob` directory for large values). For the installed debug test package, ADB can inspect it with `adb shell run-as com.cuemark.screenmark.test ls app_webview/Default/IndexedDB`; production uses `com.cuemark.screenmark` instead of the `.test` suffix. This is a LevelDB database, not one portable SQLite/JSON file, and the app should access it through IndexedDB. Startup makes a best-effort request for Chromium persistent-storage status; the tested Android WebView returned `false` from `navigator.storage.persisted()`, so this request does not guarantee protection from storage pressure. In addition to the internal Keystore-backed records, Android now keeps an encrypted per-title recovery mirror under `/sdcard/Android/data/<package>/files/CueMark/ScreenMark/` (`records/*.enc`, `meta.enc`, and any legacy `state.enc`). The first full startup backfills every library record from IndexedDB in small background batches; later title changes/deletions update individual files atomically. If IndexedDB and the internal record store are empty, the app can recover titles and metadata from this mirror. Inspect the test mirror with `adb shell ls -la /sdcard/Android/data/com.cuemark.screenmark.test/files/CueMark/ScreenMark`. App-specific storage survives cache clearing, but Android removes it when app data is cleared or the app is uninstalled. The selected Storage Access Framework folder is the user-visible portable database/artwork mirror; artwork blobs remain in IndexedDB and/or that selected folder. Export a `.json.gz` backup or password-protected `.sqx` transfer file for device migration/recovery. `.sqx` derives an AES-256-GCM key with PBKDF2-SHA-256 (310,000 iterations) and authenticates chunks independently; keep the password.

An `.sqx` transfer contains every library title with its source links and saved details, preferences, history, and artwork found in the IndexedDB image stores or selected folder. This includes cached galleries and episode stills that never reached the selected folder. Images not yet cached or mirrored cannot be embedded without downloading them. Imports remap the embedded image paths and restore preferences and activity history; sender folder URIs are discarded because SAF grants are device-local. Save `.sqx` through Android's Save As picker, share it directly from ScreenMark, or send it from a file manager to another device and import it from Settings → Backups. Android shows an export progress/completion notification when notifications are allowed.

- **Library:** titles live in IndexedDB (`screenmark_library`: `items`, `meta`, `details`, `images`, `thumbs` and `detail-art` stores) and are written per changed title by a data worker. Full provider details are held separately from list records; `images` indexes artwork URLs, while `thumbs` and `detail-art` hold image Blobs and pack-persistence metadata. The `items` store uses its ID key for normal edits and a compound `metadataSource` / `category` / `providerId` index for direct provider-link lookups. Schema version 6 adds the provider-link index, version 7 adds the artwork catalog, version 8 adds the separate full-detail store, and version 9 adds insertion timestamps. Artwork trim only removes rows marked persisted in the folder pack. Unused indexes and the obsolete share/PDF cache were removed in earlier upgrades. If the data worker stops or times out, queued operations are replayed in order by the main-thread fallback after its change-detection cache is reloaded. `localStorage` (`splitapp_screenmark_v1`) keeps only a small startup mirror of preferences and history.
- **Startup:** the library appears straight from IndexedDB; the folder database and encrypted store are reconciled in the background and changes made meanwhile win. If the selected Android folder is missing, ScreenMark asks you to choose a folder again.
- **Metadata refresh:** when online metadata is enabled, the app checks titles with a saved provider and ID on startup and resume. The configured daily, weekly or monthly interval decides which saved details need refreshing; `never` disables automatic refresh. Requests run only while the app is visible and online, use the configured one-to-three workers, and failed automatic requests back off for six hours. A restored queued entry whose title no longer has an enabled, usable source is marked skipped instead of being retried indefinitely. Manual refresh and retry remain available.
- **Images:** **Settings → Metadata & Storage → Image storage** controls saved image copies: save all images, save title covers and backdrops, or keep images online only. With **Save all images**, Android stores posters, portrait covers, backdrops, screenshots, poster galleries and episode stills as image blobs in IndexedDB. Collection and watchlist images, detail galleries, profile covers and episode pages look up those blobs before using online URLs. A background startup pass fills missing images for older saved titles; new titles cache their artwork as part of the resumable detail sync. The selected folder can also hold a portable copy of saved artwork. In browsers, image URLs still use normal HTTP loading, while full detail pages can restore artwork blobs from IndexedDB. If a metadata source has no still for an episode, ScreenMark tries to match the series to one exact TVmaze title/year result and fills only episodes with matching season and episode numbers. A series poster or backdrop is never stored as an episode still. Newly added titles appear on **Sync status** during detail and image sync; the compact overlay shows the active title and episode/season counts. Failed image downloads and writes remain retryable. **Posters and covers only** and **Online only** do not download episode stills. **Clear all temporary cache** removes WebView and response caches but preserves saved artwork in IndexedDB; **Clear image cache** removes those persistent image blobs. Deleted-title blobs are pruned on Android startup.
- **Export and backups:** Settings → Backups streams the library in chunks to a JSON file or password-protected `.sqx` file. Transfers embed cached artwork from IndexedDB and selected-folder files, notes, saved metadata, preferences and activity history; restore merges titles into the current library. Images not already cached/mirrored are omitted. The Android share action streams the encrypted transfer into a temporary share file in bounded chunks before opening the system chooser. Daily folder TAR backups include the portable database and saved image files. Restore accepts the archive's root database file or the mirrored `database.json` inside the folder tree. TAR paths use PAX support through Apache Commons Compress, and file contents stream from Android's Storage Access Framework instead of being buffered into a second full in-memory copy. The optional Android `.sqdb` background backup contains the current encrypted per-title records and metadata and can be imported on the same installation.
- **Android:** the app bridge uses the `EncryptedStore` Capacitor plugin to save library items and metadata. The local storage value is maintained as a browser-compatible mirror. Each encrypted native item/meta record is atomically mirrored into app-specific external files and can recover an empty IndexedDB/internal record store. Notes are kept in IndexedDB, encrypted item records, folder snapshots, and exports. A chosen backup folder is usable only when Android grants and persists both read and write access; the app validates the picker result before saving it.
- **Metadata cache:** responses use the Cache Storage namespace `splitapp_screenmark_metadata`; API-key-bearing requests are not cached.
- **Secrets:** API keys are stored in this app's preferences. Do not commit personal API keys or `.env` files.

Opening a title's details (or refreshing metadata) saves the provider response in `cachedDetails` and a compact `facts` summary on the item. Under the user-selected folder root, the portable folder tree stores movies at `screenmark-db/movies/<metadata-source>/<item-id>/` and series at `screenmark-db/series/<metadata-source>/<item-id>/`. On the device recorded in `pack-device-baseline.md`, that selected root was named `ScreenMarkTest`, making the full observed prefix `ScreenMarkTest/screenmark-db/`; the user-selected root can differ. The source folder uses the provider key (such as `tmdb` or `tvmaze`), or `manual` for entries without a metadata source. Each title folder contains an `index.json`, saved images and, after current-source sync/migration, `art.pack` plus `art.index`. Packs are source-integrated but their creation on the updated device build remains unverified. Existing `shows/`, direct category folders, and `titles/` folders are recognized during startup sync and migrated after the new copy is safely written. The root database JSON and TAR backup remain complete portable snapshots.

The three apps use separate storage keys and separate cache names.

## Backups and restore (0.1.5)

Backup JSON never contains temporary `blob:` image links (they are dropped on export), and the browser export reads each title's full details first. Backup JSON is `version: 2` (top-level `index`, a `backupRef` per title with source, source id, category, title and year). Exports are gzip-compressed (`.json.gz`) in the browser and in the Android app; the Android app also offers `.sqx`, which encrypts the compressed stream in authenticated chunks using a PBKDF2-derived AES-256-GCM key. On Android, **Encrypted transfer file → Create** opens Save As; **Share encrypted transfer → Share** stages bounded chunks and opens Android's share chooser without a location picker. Artwork reads use small, low-memory-aware parallel groups, and the native chooser grants its FileProvider URI through `ClipData`. Restore detects the format by content, matches existing titles by source + source id then by title and year, rebuilds the metadata link from `backupRef`, restores included image paths, preferences and activity history, and queues titles for sync. CSV exports include `Source`, `SourceID`, `ID`, dates and tracking fields; TXT is `Title (Year)`.

## Transfers: progress, notifications and images (0.1.12)

- Imports report bytes read, then titles saved and images cached; the percentage drives the floating progress button, the live progress page and the Android notification (`ShareIntent` plugin, `kind: "import"`). Exports reuse the button and page but keep their own notification.
- Importing writes, per image: the artwork cache row, episode still rows (`cachedDetails.episodesById.<id>.image`) and the grid poster row (`<id>:p`, signature = `thumbSigOf(item)`). Without the poster row imported posters only survive until the next restart.
- Titles are decoded and saved three at a time (two on low-memory devices).
- An ongoing notification is cancelled when the activity is destroyed, swept on launch and expires after two minutes without updates.

## Achievements page performance (0.1.12)

- `entries()` caches its last result keyed by the library array, its length, the sum of `updatedAt` stamps and the favourite count; a changed library recomputes. The profile, the achievements page, award checks and shares all share that result.
- Badge placeholders are static (no `ach-shimmer` animation), `.ach-section` and grid tiles use `content-visibility:auto`, and badge images are `loading="lazy" decoding="async"`.

## Profile sections, swipes and achievements (0.2.0)

- Hidden profile sections are stored in `localStorage` as `screenmark_profile_hidden_sections` (an array of section keys). They are left out of the profile page but stay in the reorder sheet.
- Touch swipes on Discover and Statistics (and the watchlists) are judged from the last touch position, because Android cancels the touch pointer once it starts scrolling; only a cancelled mouse drag drops a swipe.
- Achievement badge lists use opacity instead of per-image shadow and grey filters, have no loading shimmer, isolate each scrolling row and skip off-screen grids, which keeps the page responsive on phones.


## Artwork cache policy (0.2.3)

There is no user-facing image count cap. List thumbnails and full detail artwork stay in IndexedDB for offline use until they are verified in the selected folder's pack. Detail-art cleanup can remove only rows verified in the currently selected, accessible folder, oldest-added first; fresh, unverified, other-folder and no-folder rows are protected. The detail-art safety budget remains 4,000 records or 192 MiB, applied to eligible rows only. Missing source images can be downloaded again when online, while missing folder-backed images refill through a title pack read.
# Memory and detail retention (0.2.1)

List artwork thumbnails use the uncapped IndexedDB thumbnail store. Full detail payloads and gallery artwork remain in separate persistent IndexedDB stores. Opening a title hydrates its full details; after five minutes idle, the in-memory item returns to a compact detail summary while the persisted row remains available for local rehydration. The currently open detail is retained until the user leaves it.

## Artwork storage settings

Settings → Storage → Artwork storage controls how artwork is kept in the selected folder. **Artwork files**: *Images and packs* (default), *Images only* (no packs) or *Packs only* (no new gallery image files; the poster thumbnail stays a file). **Stored image size**: 500, 800, 1000 or 1280 px for backdrops, screenshots and gallery pictures (posters stay 500 px). Switching deletes nothing and sizes apply to artwork saved from now on. Folder Sync Delay defaults to 5 seconds.

## Artwork folder check

Settings → Storage → Artwork folder → "Check artwork folder" lists the title folders and reports how many titles have a pack, picture files only, only a poster thumbnail or nothing, how much space each kind uses, a per-category breakdown and the five largest titles. It only lists folders and file sizes; it never writes or deletes.

## Storage page wording (0.2.4)

Settings → Storage lists Storage health after Storage breakdown. The Image cache note states the real behaviour: with a storage folder selected a verified copy is also saved there, so automatic cleanup may free the cached copy and reload it from the folder; without a folder the cache is the only offline copy, kept by automatic cleanup but removed by "Clear image cache".

## Thumbnails refresh and artwork names (0.2.5)

- Profile ⋯ → Refresh thumbnails opens a page that runs four steps: posters, episode stills, folder save and series art packs. It opens idle; Start, Pause, Resume and Stop control it.
- Picture files are named `.image-<hash of source URL>` so a changed episode list never shifts them. Old `.image-N` files stay and are still read through `index.json`.
- Art packs are written by one queue, one append or migrate at a time. Only series get a pack; movies keep a `.thumbnail` file.

## Backups and restore (0.2.7)

- Backups include the custom status list.
- Restoring onto an existing title brings back its watched episodes, status, notes, review, rewatch count and history, without overwriting tracked data.
- An empty Discover result does not replace saved shelves.

## Secrets, backups and widget data (0.2.6)

- API keys and cookies are left out of the folder database and plain backups; password-protected transfers still carry them.
- Folder restore reads `.json` and gzip-compressed `.json.gz` backups.
- The widget keeps a small summary (status counts, monthly counts and up to four titles) in the app's private preferences. It is not shown while App lock is on.
- Android system backup is off.
