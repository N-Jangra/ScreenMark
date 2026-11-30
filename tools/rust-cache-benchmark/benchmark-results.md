# Device benchmark — 2026-11-21

Device: RMX3242, Android device connected over ADB. APK package: `com.cuemark.screenmark.rusttest`, target SDK 34. Rust core built in release mode for `aarch64-linux-android`; APK contains `lib/arm64-v8a/libscreenmark_rust_cache.so`.

## Workload and controls

- 1,200 poster entries × 48 KiB each; 80 detail entries × 128 KiB each.
- Hard cache budgets: 24 MiB images + 8 MiB details. Both implementations retain 512 image entries and 64 detail entries, exactly 32 MiB of payload.
- Eight passes. Each item is inserted and touched. The hot-set case also touches 300 of the last 512 retained image keys on every other pass.
- Data is synthetic and offline. JS and Rust use the same payload sizes, insertion order, budgets, and access sequence. Timings cover cache operations and per-entry byte copies, not image decoding, IndexedDB/file IO, JNI transfer of real images, or UI drawing.
- Five runs per case were captured in the device apps. The first Rust sample was cold; subsequent runs were warm. JS ran in ScreenMark’s real WebView through the local DevTools socket. The corrected JS run had 512 / 64 entries and 33,554,432 bytes retained.

## Timings

| Implementation | Normal samples (ms) | Median | Hot-set samples (ms) | Median |
|---|---:|---:|---:|---:|
| Rust JNI cache | 81.83, 59.36, 62.55, 62.15, 62.43 | 62.43 | 67.61, 64.85, 65.73, 66.06, 68.31 | 66.06 |
| JavaScript Map baseline | 928.8, 696.8, 813.9, 1295.3, 1051.7 | 928.8 | 957.0, 1122.1, 1079.4, 1206.5, 925.1 | 1079.4 |

On this synthetic cache workload, Rust’s measured median was about 14.9× faster for the normal case and 16.3× for the hot-set case. A separate cold JS run measured 1424.2 ms. Results vary with device thermal state, garbage collection, and WebView startup.

## Memory observations

- Rust reported exactly 32 MiB cached payload across 512 posters and 64 details. A cold Rust process was about 36,985 KiB PSS; after the final repeated cache runs it was about 79,076 KiB PSS, with native heap allocation around 57 MiB. This is process-level overhead in addition to the logical payload, not evidence that the Rust version uses less memory.
- The retained JS payload was also exactly 32 MiB. ScreenMark’s main process and isolated WebView renderer have separate memory accounting, and their PSS varied substantially during app startup, image rendering, and benchmark runs. The available device measurements are too noisy to claim a lower total app memory footprint for Rust.
- Rust makes the byte cap explicit and enforceable in the cache core. It does not reduce the minimum bytes needed to retain the same payload, and a production Capacitor bridge may add copies.

## Outcome

This is evidence that a focused Rust cache core can be much faster for this byte-buffer workload on this device. It does not justify porting ScreenMark’s JS logic or replacing Capacitor wholesale. The test omits the costly parts of the real path: blob/object-URL ownership, IndexedDB reads/writes, cache-to-WebView transfer, decoded bitmap memory, and on-screen image lifetime. Next decision should be based on profiling those real paths and a plugin prototype that avoids copying image bytes across JNI.
