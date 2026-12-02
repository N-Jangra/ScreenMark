# Packaging ScreenMark as an APK

This guide builds the Android APK, including the optional ARM64 Rust detail cache. The Rust library is optional at run time: on devices or browsers without it the app falls back to IndexedDB.

## Run it locally in a browser (no APK)

Use this to try changes quickly before packaging. The dev server also proxies metadata requests, so searches work in the browser.

```bash
cd z/ScreenMark
npm install          # first time only
npm run serve        # same as: node dev-server.js
```

Open the address it prints, normally <http://127.0.0.1:3000>. It starts at port 3000 and uses the next free port if that is busy; set `PORT=4000 npm run serve` to choose one.

If a live server extension or `npm run serve` does not work:

- Do not open `frontend/index.html` straight from disk for metadata searches; browsers block those requests from `file://`. Use the dev server instead.
- If the port is taken, run `PORT=4000 npm run serve`.
- If `npm run serve` fails, run `npm install` again and check that `node --version` is 18 or newer (the build tools use Node 20.11).
- As a last resort, from `frontend/` run `python3 -m http.server 8080` and open <http://127.0.0.1:8080>. Pages load, but metadata searches that need the proxy will not work.
- The Rust cache and Android folder features only run in the APK. In a browser the app uses IndexedDB.

## 1. What the build does

`python3 compile_apk.py` runs these steps in order:

1. Builds the ARM64 Rust library into `android/app/src/main/jniLibs/arm64-v8a/libcuemark_data_core.so` when the Rust sources are newer than that file (see step 4).
2. Downloads and unpacks Node, a JDK and the Android command-line tools into `build_env/` the first time (internet needed once).
3. Runs `npm install` and `npx cap sync` to copy `frontend/` into the Android project.
4. Runs Gradle (`assembleRelease`, or `assembleDebug` with `--debug`).
5. Copies the APK to `dist/screenmark-<version>-release.apk` (or `-debug.apk`, or `-release-unsigned.apk` when no keystore is set up).

## 2. Prerequisites

- Linux x86_64 shell with `python3`, `bash`, `curl` and internet access for the first build.
- For rebuilding Rust (optional, only needed after changing `rust-data-core/src`):
  - Rust with `cargo` and the Android target: `rustup target add aarch64-linux-android`.
  - Android NDK `27.2.12479018` installed under `~/Android/Sdk/ndk/` (or point `ANDROID_NDK_HOME` or `ANDROID_HOME` at it). Install it with `sdkmanager "ndk;27.2.12479018"`.
- For a signed release: `android/keystore.properties` (git-ignored) pointing at your release keystore:

```properties
storeFile=/absolute/path/to/release.keystore
storePassword=...
keyAlias=...
keyPassword=...
```

## 3. Quick start

```bash
cd z/ScreenMark
npm test                          # optional: run the test suite
python3 compile_apk.py            # signed release APK into dist/
```

Other forms:

```bash
python3 compile_apk.py --debug            # debug APK, no keystore needed
python3 compile_apk.py --version 0.2.2    # set the version name before building
python3 compile_apk.py --rust             # always rebuild the Rust library first
python3 compile_apk.py --skip-rust        # never rebuild Rust; package the existing .so
```

If you do not pass `--version`, the version stays whatever `android/app/build.gradle` says (`versionName` and `versionCode`). `--version` rewrites both.

## 4. Rust library

By default (`auto`) `compile_apk.py` rebuilds Rust only when `rust-data-core/src/**/*.rs`, `Cargo.toml` or `Cargo.lock` is newer than the packaged `.so`. If cargo or the NDK is missing it prints a warning and packages the existing `.so` instead; `--rust` turns that warning into an error.

To build it by hand:

```bash
cargo test --offline --manifest-path rust-data-core/Cargo.toml
ANDROID_HOME="$HOME/Android/Sdk" ./rust-data-core/build-android.sh
```

The script cross-compiles for `aarch64-linux-android` (arm64-v8a only) and copies the library into `jniLibs`. Commit the updated `.so` with your Rust changes so other machines package the same binary.

## 5. Check the result

```bash
ls -lh dist/screenmark-*-release.apk
unzip -l dist/screenmark-<version>-release.apk | grep libcuemark_data_core.so   # confirms Rust is inside
~/Android/Sdk/build-tools/<version>/apksigner verify --verbose dist/screenmark-<version>-release.apk
```

Install on a connected phone with `adb install -r dist/screenmark-<version>-release.apk`. Open Settings → Device → Device benchmark to confirm the Rust cache is available on the device.

## 6. Troubleshooting

- **`release-unsigned` APK:** `android/keystore.properties` is missing or wrong, so Gradle could not sign it. Add the file and rebuild.
- **"Rust build needs cargo ... NDK":** install the target and NDK from step 2, or use `--skip-rust` to package the committed library.
- **Gradle lock or stale daemon errors:** the script stops old daemons and builds with `--no-daemon`; if it still fails, delete `android/.gradle` and rerun.
- **Rust cache unavailable on the device:** the device is not arm64, or the APK was built without the `.so`. The app keeps working through IndexedDB.
- **Old web files in the APK:** `npx cap sync` is part of the build; run `python3 compile_apk.py` again rather than only Gradle so `frontend/` is copied.
