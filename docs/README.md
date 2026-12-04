# ScreenMark documentation

These guides describe the current ScreenMark source tree. Current 0.2.5 changes and validation status are in the [changelog](../CHANGELOG.md); remaining device and product gates are tracked in the [pending list](../../pending.md).

- [App walkthrough](app-walkthrough.md) — current pages, status behavior and main settings.
- [Metadata sources](metadata.md) — provider coverage, API keys and source behavior.
- [Data schema](db-schema.md) — stored library, history, and preferences.
- [Storage](storage.md) — browser mirror and Android encrypted storage.
- [Architecture](arch.md) — storage, Rust detail cache, transports, benchmark logic and why it is built this way.
- [Packaging](packaging.md) — step-by-step APK build, including the Rust library.
- [Rust data core](../rust-data-core/README.md) — bounded native cache, ABI fallback and build/test commands.
- [Performance and benchmark report](phase1-decision.md) — Phase 0–6 measurement evidence, cache and bridge decisions, latest production-record results, and acceptance status.
- [File layout](file-schema.md) — this app's source tree.
- [Requirements](requirements.md) — development and Android build requirements.
- [Test suite](../tests/README.md) — automated server, metadata-provider, IndexedDB and detail-placeholder renderer coverage (`npm test`).
- [Changelog](../CHANGELOG.md) — current 0.2.5 release notes and earlier history.

Start with the [README](../README.md) for setup and project overview. The README links back to this index and the main user and technical guides.
