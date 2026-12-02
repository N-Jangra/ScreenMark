// ScreenMark's append-only, self-describing folder artwork pack format.
// The same format is implemented separately in SavePoint's backend.
(root => {
  "use strict";

  const MAGIC = [0x53, 0x50, 0x4b, 0x31]; // SPK1
  const VERSION = 1;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const asBytes = value => value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  const concat = parts => {
    const length = parts.reduce((sum, part) => sum + part.byteLength, 0), output = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
    return output;
  };
  const crc32 = bytes => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const readU32 = (view, offset) => {
    if (offset < 0 || offset + 4 > view.byteLength) throw new RangeError("Truncated SPK1 length field");
    return view.getUint32(offset, true);
  };
  const writeU32 = (view, offset, value) => view.setUint32(offset, Number(value) >>> 0, true);

  function encodeRecord(entry, payload) {
    const bytes = asBytes(payload), header = {
      key: String(entry?.key || ""),
      sig: String(entry?.sig || ""),
      mime: String(entry?.mime || "application/octet-stream"),
      kind: String(entry?.kind || "other"),
      ...(entry?.season == null ? {} : { season: Number(entry.season) }),
      ...(entry?.number == null ? {} : { number: Number(entry.number) })
    };
    if (!header.key || !header.sig) throw new TypeError("SPK1 records require a key and signature");
    // Android's org.json (the native writer) escapes '/' as '\\/'. Do the same so records are byte-identical across both writers; readers accept either.
    const headerBytes = encoder.encode(JSON.stringify(header).replace(/\//g, "\\/"));
    if (headerBytes.byteLength > 1024 * 1024) throw new RangeError("SPK1 header is too large");
    const body = new Uint8Array(16 + headerBytes.byteLength + bytes.byteLength), view = new DataView(body.buffer);
    body.set(MAGIC, 0);
    writeU32(view, 4, headerBytes.byteLength);
    body.set(headerBytes, 8);
    const dataLengthOffset = 8 + headerBytes.byteLength;
    writeU32(view, dataLengthOffset, bytes.byteLength);
    const dataOffset = dataLengthOffset + 4;
    body.set(bytes, dataOffset);
    writeU32(view, dataOffset + bytes.byteLength, crc32(body.subarray(0, dataOffset + bytes.byteLength)));
    return body;
  }

  function scanPack(input, { allowTruncatedTail = false } = {}) {
    const bytes = asBytes(input), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), entries = Object.create(null);
    let offset = 0, truncatedTail = false;
    while (offset < bytes.byteLength) {
      const recordStart = offset;
      if (offset + 8 > bytes.byteLength) { truncatedTail = true; break; }
      if (MAGIC.some((byte, index) => bytes[offset + index] !== byte)) throw new Error(`Invalid SPK1 magic at byte ${offset}`);
      const headerLength = readU32(view, offset + 4), headerStart = offset + 8, dataLengthOffset = headerStart + headerLength;
      if (headerLength > 1024 * 1024 || dataLengthOffset + 4 > bytes.byteLength) { truncatedTail = true; break; }
      let header;
      try { header = JSON.parse(decoder.decode(bytes.subarray(headerStart, dataLengthOffset))); }
      catch (error) { if (allowTruncatedTail && dataLengthOffset >= bytes.byteLength) { truncatedTail = true; break; } throw new Error(`Invalid SPK1 header at byte ${recordStart}: ${error.message}`); }
      if (!header || typeof header.key !== "string" || !header.key || typeof header.sig !== "string") throw new Error(`Invalid SPK1 record metadata at byte ${recordStart}`);
      const length = readU32(view, dataLengthOffset), dataOffset = dataLengthOffset + 4, recordEnd = dataOffset + length + 4;
      if (recordEnd > bytes.byteLength) { truncatedTail = true; break; }
      const expectedCrc = readU32(view, recordEnd - 4), actualCrc = crc32(bytes.subarray(recordStart, recordEnd - 4));
      if (expectedCrc !== actualCrc) throw new Error(`SPK1 checksum mismatch for ${header.key}`);
      entries[header.key] = { ...header, offset: recordStart, dataOffset, length, crc32: expectedCrc };
      offset = recordEnd;
    }
    if (truncatedTail && !allowTruncatedTail) throw new Error("SPK1 has a truncated final record");
    return { version: VERSION, entries, validBytes: offset, truncatedTail };
  }

  function appendRecords(existingPack, additions) {
    const old = scanPack(existingPack || new Uint8Array(), { allowTruncatedTail: true });
    const prefix = asBytes(existingPack || new Uint8Array()).subarray(0, old.validBytes), records = [];
    for (const entry of additions || []) {
      const record = encodeRecord(entry, entry.bytes), next = scanPack(record).entries[String(entry.key)], previous = old.entries[String(entry.key)];
      if (previous && previous.sig === next.sig && previous.crc32 === next.crc32) continue;
      records.push(record);
    }
    const pack = concat([prefix, ...records]);
    return { pack, index: scanPack(pack) };
  }

  function encodeIndex(index) {
    return JSON.stringify({ version: VERSION, entries: index?.entries || {} });
  }

  function readRecords(input, index, keys) {
    const bytes = asBytes(input), scanned = scanPack(bytes), selected = [];
    for (const key of keys || []) {
      const entry = index?.entries?.[String(key)] || scanned.entries[String(key)];
      if (!entry) continue;
      const actual = scanned.entries[String(key)];
      if (!actual || actual.sig !== entry.sig || actual.offset !== Number(entry.offset) && Number.isFinite(Number(entry.offset))) continue;
      selected.push({ key: String(key), sig: actual.sig, mime: actual.mime, kind: actual.kind, season: actual.season, number: actual.number, bytes: bytes.slice(actual.dataOffset, actual.dataOffset + actual.length) });
    }
    return selected;
  }

  function compactPack(input, index, liveKeys) {
    const live = new Set((liveKeys || Object.keys(index?.entries || {})).map(String));
    const records = readRecords(input, index, [...live]);
    return appendRecords(new Uint8Array(), records.map(record => ({ ...record, bytes: record.bytes })));
  }

  function verifiedMigrationEntries(entries, migration) {
    if (migration?.success !== true || !Array.isArray(migration.verifiedRecords)) return [];
    const verifiedSignatures = new Map(migration.verifiedRecords.map(record => [String(record?.key || ""), String(record?.sig || "")]));
    return (entries || []).filter(entry => {
      const key = String(entry?.packKey || "");
      return Boolean(key) && verifiedSignatures.get(key) === String(entry?.signature || "");
    });
  }

  root.SplitAppArtPack = Object.freeze({ version: VERSION, crc32, encodeRecord, scanPack, appendRecords, encodeIndex, readRecords, compactPack, verifiedMigrationEntries });
})(typeof window !== "undefined" ? window : globalThis);
