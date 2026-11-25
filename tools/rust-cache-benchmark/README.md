# ScreenMark Rust cache MVP

This is a standalone Android benchmark app with package ID `com.cuemark.screenmark.rusttest`. It isolates two data-management paths that are practical candidates for native/Rust code: a byte-bounded in-memory poster cache with LRU eviction, and a separate byte-bounded recently used details cache. Artwork stays synthetic and offline so network and decoder variability do not dominate cache measurements.

## Current harness

- Rust core: `rust-cache/` (`ImageCache`, `DetailCache`, JNI entry points).
- Android app: `android/`; native screen has a normal and hot-set benchmark.
- JS comparison: `web-benchmark.html`; open it in the ScreenMark WebView or a local browser and run the matching workload.
- Workload: 1,200 × 48 KiB poster payloads, 80 × 128 KiB details, 8 rounds; Rust limits are 24 MiB posters and 8 MiB details. Both benchmarks share deterministic payloads and access order.

## Build

```sh
cd android
ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018" ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The app records elapsed cache-operation time and retained cache bytes/counts. Use `adb shell dumpsys meminfo com.cuemark.screenmark.rusttest` for process PSS and compare it with ScreenMark's JS page after the same workload. Run each case after force-stop/cold start at least five times; compare medians. A Rust core benchmark alone does not show the cost of JNI, Android allocation, WebView, UI rendering, image decode, or persistent storage, so it cannot establish that replacing the production cache is an improvement.

## First MVP boundaries

The prototype tests cache policy and data ownership rather than replacing Capacitor or moving DOM/image display into Rust. The current Rust JNI workload allocates synthetic byte buffers to measure cache behavior; integration with ScreenMark would need a plugin/bridge and a production storage contract. Compare device RSS/PSS and UI responsiveness, not only native function time.
