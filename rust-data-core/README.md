# ScreenMark Rust data core

This crate is part of ScreenMark. It builds the optional ARM64 JNI detail cache and transfer-record sanitizer. JavaScript and Android continue to own network fetches, gzip/encryption streams, file pickers, SAF reads/writes, and IndexedDB transactions. The Rust cache contains only revision-tagged serialized detail records and can be cleared or rebuilt at any time.

For backup export and restore, Rust removes device-bound thumbnail paths and stale `blob:` URLs from small JSON record batches. The portable `transferImages` attachment is kept outside the JNI payload; batches above 1 MiB fall back to the same JavaScript sanitizer. `serde_json` validates and rewrites the record structure. File and image bytes remain in IndexedDB or the selected Android folder.

The detail cache enforces a 16 MiB hard ceiling, 4 MiB per record, and 256 records. Android configures a smaller budget from Library memory: Automatic is capped at 8 MiB, Low is 3 MiB, Minimum is 1 MiB, and Off is zero. A missing library, unsupported ABI, cache miss, stale revision, oversized transfer batch, or native call error falls back to IndexedDB or the JavaScript transfer sanitizer.

On Android, the JavaScript adapter transfers cache batches through the binary Capacitor plugin in 16-record frames, with at most four frames in flight. This limits bridge scheduling pressure while retaining the existing record format. IndexedDB remains authoritative; the native cache is disposable. The latest production-record Settings benchmark found Rust faster than JavaScript + IndexedDB, but Rust batch medians were still 151–169 ms and did not meet the 100 ms target. See the [full ScreenMark performance report](../docs/phase1-decision.md) for the test setup, read-strategy comparison, tails, artwork and screen-flow results. Those results are measurements from one Android device, not guarantees.

Build and test from this app directory:

```sh
cargo test --offline --manifest-path rust-data-core/Cargo.toml
ANDROID_HOME="$HOME/Android/Sdk" ./rust-data-core/build-android.sh
```

The current binary targets `aarch64-linux-android` (Android API 24+). Other ABIs use the IndexedDB-only path until they have a separately built and device-tested library.
