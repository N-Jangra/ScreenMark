"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync("frontend/backend/art-pack.js", "utf8");
const context = { TextEncoder, TextDecoder, Uint8Array, DataView, JSON, Object, Array, String, Number, TypeError, RangeError, Error, globalThis: {} };
vm.runInNewContext(source, context);
const pack = context.globalThis.SplitAppArtPack;

test("SPK1 appends records, rebuilds the index, and reads requested keys with checksums", () => {
  const first = pack.appendRecords(null, [{ key: "poster", sig: "sig-a", mime: "image/webp", kind: "poster", bytes: new Uint8Array([1, 2, 3]) }]);
  const second = pack.appendRecords(first.pack, [{ key: "ep:1:2", sig: "sig-b", mime: "image/webp", kind: "thumbnail", season: 1, number: 2, bytes: new Uint8Array([9, 8]) }]);
  assert.deepEqual(Object.keys(second.index.entries).sort(), ["ep:1:2", "poster"]);
  assert.deepEqual([...pack.readRecords(second.pack, second.index, ["ep:1:2"])[0].bytes], [9, 8]);
  assert.equal(JSON.parse(pack.encodeIndex(second.index)).version, 1);
});

test("SPK1 append is idempotent for identical records and replaces changed bytes", () => {
  const entry = { key: "art:poster", sig: "same-source", mime: "image/webp", kind: "poster", bytes: new Uint8Array([1, 2, 3]) };
  const first = pack.appendRecords(null, [entry]);
  const repeated = pack.appendRecords(first.pack, [entry]);
  assert.equal(repeated.pack.byteLength, first.pack.byteLength, "a repeated folder sync does not grow the pack");
  assert.equal(repeated.index.entries[entry.key].offset, first.index.entries[entry.key].offset);

  const replacement = pack.appendRecords(repeated.pack, [{ ...entry, bytes: new Uint8Array([9, 8, 7, 6]) }]);
  assert.ok(replacement.pack.byteLength > repeated.pack.byteLength);
  assert.deepEqual([...pack.readRecords(replacement.pack, replacement.index, [entry.key])[0].bytes], [9, 8, 7, 6]);
  assert.equal(replacement.index.entries[entry.key].offset, first.pack.byteLength);
});

test("legacy migration eligibility requires a verified pack key and matching signature", () => {
  const entries = [
    { key: "poster", packKey: "poster-key", signature: "poster-sig" },
    { key: "gallery", packKey: "gallery-key", signature: "gallery-sig" },
    { key: "missing", packKey: "missing-key", signature: "missing-sig" }
  ];
  const migration = { success: true, verifiedRecords: [
    { key: "poster-key", sig: "poster-sig" },
    { key: "gallery-key", sig: "stale-gallery-sig" },
    { key: "unrelated-key", sig: "missing-sig" }
  ] };
  assert.deepEqual(pack.verifiedMigrationEntries(entries, migration).map(entry => entry.key), ["poster"]);
  assert.equal(pack.verifiedMigrationEntries(entries, { ...migration, success: false }).length, 0);
});

test("Android pack append compares existing signature and record checksum before writing", () => {
  const native = fs.readFileSync("android/app/src/main/java/com/cuemark/screenmark/BackupFolderPlugin.java", "utf8");
  assert.match(native, /previous\.optString\("sig"\)\.equals\(sig\) && previous\.optLong\("crc32", -1\) == recordCrc/);
  assert.match(native, /Appended pack record failed signature\/checksum verification/);
  assert.match(native, /actual\.optLong\("crc32", -1\) != expectedCrc/);
  assert.doesNotMatch(native, /Math\.toIntExact/);
  assert.match(native, /checkedPackRecordLength\(long offset, long dataOffset, int dataLength\)/);
  assert.match(native, /if \(!records\.isEmpty\(\)\)\s*\{\s*try \(OutputStream out = getContext\(\)\.getContentResolver\(\)\.openOutputStream\(packUri/);
  assert.match(native, /deadBytes <= 8L \* 1024 \* 1024 \|\| deadBytes \* 3 <= packBytes\.length/);
  assert.match(native, /DocumentsContract\.renameDocument\(getContext\(\)\.getContentResolver\(\), tempUri, "art\.pack"\)/);
});

test("native legacy migration returns only records verified against pack and index", () => {
  const native = fs.readFileSync("android/app/src/main/java/com/cuemark/screenmark/BackupFolderPlugin.java", "utf8");
  assert.match(native, /JSArray verifiedRecords = new JSArray\(\)/);
  assert.match(native, /JSONObject current = existing\.entries\.optJSONObject\(key\);\s*if \(fileName\.isEmpty\(\) \|\| current != null && current\.optString\("sig"\)\.equals\(sig\)\) continue;/);
  assert.match(native, /Migrated pack record failed verification: " \+ expected\.getString\("key"\)\)/);
  assert.match(native, /readOptionalDocumentBounded\(image, PACK_MAX_MIGRATION_IMAGE_BYTES\)/);
  assert.match(native, /PACK_MAX_MIGRATION_IMAGE_BYTES = 16 \* 1024 \* 1024/);
  assert.match(native, /PACK_MAX_MIGRATION_BATCH_BYTES = 8 \* 1024 \* 1024/);
  assert.match(native, /batchBytes \+ bytes\.length > PACK_MAX_MIGRATION_BATCH_BYTES/);
  assert.match(native, /appendAndVerifyMigrationBatch\(tree, path, directory, additions, verifiedRecords\)/);
  assert.match(native, /private byte\[\] readOptionalDocumentBounded\(Uri uri, int maxBytes\)[\s\S]*?buffer\.size\(\) \+ count > maxBytes/);
  assert.match(native, /put\("verifiedRecords", verifiedRecords\)/);
  const backend = fs.readFileSync("frontend/backend/app.js", "utf8");
  assert.match(backend, /const verifiedEntries = window\.SplitAppArtPack\?\.verifiedMigrationEntries\(artworkEntries, migration\) \|\| \[\]/);
  assert.match(backend, /const migrationEntries = artworkEntries\.filter\(entry => missingPackedKeys\.has\(entry\.stableKey\)\)/);
  assert.doesNotMatch(backend, /!files\.some\(file => file\.name === "art\.pack" && file\.uri\) && indexedImageFiles\.length && plugin\.packMigrate/);
  assert.match(backend, /const request = \{ uri, dirPath: itemFolderPath\(item\), keys: verifiedEntries\.map\(entry => entry\.packKey\) \};\s*let packed;\s*try \{ packed = window\.SplitAppArtPackBridge\?\.read \? await window\.SplitAppArtPackBridge\.read\(request\) : await plugin\.packRead\(request\); \}/);
  assert.match(backend, /String\(row\.sig \|\| row\.signature \|\| ""\) !== String\(entry\.signature\)/);
  assert.match(backend, /for \(const entry of missingPacked\) \{\s*const row = byPackKey\.get\(entry\.packKey\);\s*if \(!row \|\| String\(row\.sig \|\| row\.signature \|\| ""\) !== String\(entry\.signature\)\) continue;/);
  assert.match(backend, /detailRows\.push\(\[entry\.stableKey, entry\.signature, blob, entry\.itemId, \{ persisted: true, folderId: artworkFolderId\(uri\) \}\]\)/);
  assert.doesNotMatch(backend, /const blob = cached\.get\(entry\.stableKey\) \|\| cached\.get\(entry\.key\);\s*if \(!blob\) continue;\s*detailRows\.push/);
});

test("ScreenMark device spike exercises production SPK1 pack APIs and validates the native file", () => {
  const spike = fs.readFileSync("tests/device/pack-spike.cdp.js", "utf8");
  assert.match(spike, /plugin\.packAppend\(/);
  assert.match(spike, /SplitAppArtPack\.scanPack\(nativePackBytes\)/);
  assert.match(spike, /probeSeekableRead\(\{ uri: packUri \}\)/);
  assert.match(spike, /SplitAppArtPackBridge\?\.read/);
  assert.doesNotMatch(spike, /setUint32\(4, sourceBlobs\.length/);
  assert.match(spike, /rPackBinaryBridgeFrames: packBridgeFrames/);
  assert.match(fs.readFileSync("frontend/backend/art-pack-bridge.js", "utf8"), /frames\+\+;[\s\S]*return \{ entries: requested\.map\(key => entries\.get\(key\)\)\.filter\(Boolean\), frames \}/);
});

test("ScreenMark Storage does not expose image-cache count caps", () => {
  const settings = fs.readFileSync("frontend/pages/settings.js", "utf8");
  assert.doesNotMatch(settings, /<h2>Image cache limit<\/h2>/);
  assert.match(settings, /Artwork is cached on this device so titles look right offline/);
});

test("SPK1 index rebuild keeps complete records before a truncated tail", () => {
  const full = pack.appendRecords(null, [
    { key: "a", sig: "a", bytes: new Uint8Array([1]) },
    { key: "b", sig: "b", bytes: new Uint8Array([2, 3]) }
  ]).pack;
  const scan = pack.scanPack(full), firstRecordLength = scan.entries.b.offset;
  const truncated = full.slice(0, firstRecordLength + 5);
  const rebuilt = pack.scanPack(truncated, { allowTruncatedTail: true });
  assert.deepEqual(Object.keys(rebuilt.entries), ["a"]);
  assert.equal(rebuilt.truncatedTail, true);
  assert.equal(rebuilt.validBytes, firstRecordLength);
});

test("SPK1 rejects checksum corruption and compacts only live keys", () => {
  const source = pack.appendRecords(null, [
    { key: "old", sig: "1", bytes: new Uint8Array([1]) },
    { key: "new", sig: "2", bytes: new Uint8Array([2]) }
  ]);
  const compacted = pack.compactPack(source.pack, source.index, ["new"]);
  assert.deepEqual(Object.keys(compacted.index.entries), ["new"]);
  const corrupt = source.pack.slice(); corrupt[corrupt.length - 1] ^= 0xff;
  assert.throws(() => pack.scanPack(corrupt), /checksum mismatch/);
});

test("pack checksum matches the standard CRC-32 used by java.util.zip.CRC32 on Android", () => {
  assert.equal(pack.crc32(new TextEncoder().encode("123456789")) >>> 0, 0xCBF43926, "the CRC-32 check value");
  assert.equal(pack.crc32(new Uint8Array(0)) >>> 0, 0);
  const built = pack.appendRecords(null, [{ key: "k", sig: "s", mime: "image/webp", kind: "poster", bytes: new Uint8Array([1, 2, 3, 4]) }]);
  assert.ok(Number.isInteger(built.index.entries.k.crc32), "each record carries a checksum in the index");
});

test("a changed title signature must miss: the pack reports the stored signature and migration rejects a mismatch", () => {
  const built = pack.appendRecords(null, [{ key: "art:p", sig: "https://old/poster.jpg", mime: "image/webp", kind: "poster", bytes: new Uint8Array([5, 6]) }]);
  const stored = pack.readRecords(built.pack, built.index, ["art:p"])[0];
  assert.equal(stored.sig, "https://old/poster.jpg");
  assert.notEqual(stored.sig, "https://new/poster.jpg", "a caller comparing the current signature sees a miss");
  const migration = { success: true, verifiedRecords: [{ key: "art:p", sig: "https://old/poster.jpg" }] };
  assert.equal(pack.verifiedMigrationEntries([{ packKey: "art:p", signature: "https://new/poster.jpg" }], migration).length, 0);
  assert.equal(pack.verifiedMigrationEntries([{ packKey: "art:p", signature: "https://old/poster.jpg" }], migration).length, 1);
  assert.equal(pack.readRecords(built.pack, built.index, ["art:missing"]).length, 0, "an unknown key is a miss, not an error");
});

test("the folder readers compare the stored signature before using a pack record", () => {
  const backend = fs.readFileSync("frontend/backend/app.js", "utf8");
  assert.match(backend, /String\(row\.sig \|\| row\.signature \|\| ""\) !== String\(entry\.signature\)/);
});

test("record headers escape '/' like Android's org.json, so JavaScript and native packs are byte-identical", () => {
  const record = pack.encodeRecord({ key: "k", sig: "https://example.com/a.jpg", mime: "image/webp", kind: "poster" }, new Uint8Array([1]));
  const text = new TextDecoder().decode(record);
  assert.ok(text.includes("image\\/webp") && text.includes("https:\\/\\/example.com\\/a.jpg"));
  assert.equal(JSON.parse(text.slice(text.indexOf("{"), text.indexOf("}") + 1)).mime, "image/webp", "readers still parse it");
  const built = pack.appendRecords(null, [{ key: "k", sig: "https://example.com/a.jpg", mime: "image/webp", kind: "poster", bytes: new Uint8Array([1]) }]);
  assert.equal(pack.readRecords(built.pack, built.index, ["k"])[0].mime, "image/webp");
});
