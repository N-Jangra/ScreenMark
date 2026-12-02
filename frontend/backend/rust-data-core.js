// Android-only, optional cache for serialized details that the UI has released.
// IndexedDB remains authoritative; browser builds and unavailable ABIs use IDB.
(() => {
  const warned = new Set();
  const transportUsage = { lastRead: "none", synchronousReads: 0, directReads: 0, capacitorReads: 0 };
  const now = () => typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
  async function gzipBase64(value) {
    if (typeof CompressionStream !== "function" || typeof TextEncoder !== "function" || typeof btoa !== "function") return null;
    const bytes = await new Response(new Blob([value]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    const data = new Uint8Array(bytes); let binary = "";
    for (let offset = 0; offset < data.length; offset += 0x8000) binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
    return btoa(binary);
  }
  async function ungzipBase64(value) {
    if (typeof DecompressionStream !== "function" || typeof atob !== "function") throw new Error("Gzip response is unsupported by this WebView");
    const binary = atob(value), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  }
  const bridge = () => window.Capacitor?.Plugins?.RustDataCore;
  const warnOnce = (operation, error) => {
    if (warned.has(operation)) return;
    warned.add(operation);
    console.warn(`Rust detail cache ${operation} failed; using IndexedDB`, error);
  };
  const revisionOf = (item, details) => {
    // metadataFetchedAt is persisted on the compact library row in both apps;
    // the full details record can carry an older fetchedAt. Prefer the shared
    // row timestamp so a cold-start lookup uses the same revision as the write.
    const fetched = Number(item?.metadataFetchedAt || item?.fullDetailsAt || item?.facts?.fetchedAt || details?.fetchedAt || details?.facts?.fetchedAt) || 0;
    const changed = Number(item?.updatedAt) || 0;
    return fetched ? `${fetched}:${changed}` : "";
  };
  async function configure(mode = "auto") {
    const plugin = bridge(); if (!plugin?.configure) return { available: false, budgetBytes: 0 };
    try { return await plugin.configure({ mode }); }
    catch (error) { warnOnce("configuration", error); return { available: false, budgetBytes: 0 }; }
  }
  async function getDetails(item, transport = "auto", onTiming = null) {
    const plugin = bridge(), revision = revisionOf(item, item?.cachedDetails);
    if (!item?.id || !revision || !plugin?.getDetail) return null;
    if (transport !== "capacitor" && directTransportAvailable()) {
      try {
        const synchronous = await getDetailSync(item, revision, onTiming);
        if (synchronous.available) { transportUsage.lastRead = "synchronous"; transportUsage.synchronousReads++; return synchronous.value; }
        const direct = await getDetailDirect(item, revision, onTiming);
        if (direct.available) { transportUsage.lastRead = "direct"; transportUsage.directReads++; return direct.value; }
      } catch (error) {
        warnOnce("direct-read", error);
        if (transport === "direct") throw error;
      }
    } else if (transport === "direct") throw new Error("Experimental binary Rust transport is unavailable in this WebView");
    try {
      transportUsage.lastRead = "capacitor"; transportUsage.capacitorReads++;
      let callMs = 0, nativeMs = 0;
      const callStarted = now();
      const result = await plugin.getDetail({ key: String(item.id), revision });
      callMs = now() - callStarted; nativeMs = Number(result?.nativeMs) || 0;
      if (!result?.available || !result.hit || typeof result.json !== "string") {
        onTiming?.(Object.freeze({ serializationMs: 0, nativeMs, webviewOverheadMs: Math.max(0, callMs - nativeMs), decodeMs: 0, calls: 1 }));
        return null;
      }
      const parsedAt = now();
      const value = JSON.parse(result.json);
      onTiming?.(Object.freeze({ serializationMs: 0, nativeMs, webviewOverheadMs: Math.max(0, callMs - nativeMs), decodeMs: now() - parsedAt, calls: 1 }));
      return value && typeof value === "object" && !Array.isArray(value) && !value.compact ? value : null;
    } catch (error) { warnOnce("read", error); return null; }
  }
  async function putDetails(item, details = item?.cachedDetails, transport = "auto", onTiming = null) {
    const plugin = bridge(), revision = revisionOf(item, details);
    if (!item?.id || !details || details.compact || !revision || !plugin?.putDetail) return false;
    if (transport !== "capacitor" && directTransportAvailable()) {
      try {
        const synchronous = await putDetailSync(item, revision, details, onTiming);
        if (synchronous.available) return synchronous.value;
        const direct = await putDetailDirect(item, revision, details, onTiming, synchronous.json, synchronous.serializationMs);
        if (direct.available) return direct.value;
      } catch (error) {
        warnOnce("direct-write", error);
        if (transport === "direct") throw error;
      }
    } else if (transport === "direct") throw new Error("Experimental binary Rust transport is unavailable in this WebView");
    try {
      const started = now(), serializeStarted = now();
      const json = JSON.stringify(details);
      const serializationMs = now() - serializeStarted;
      if (typeof json !== "string" || json.length > 4 * 1024 * 1024) return false;
      const callStarted = now();
      const result = await plugin.putDetail({ key: String(item.id), revision, json });
      const callMs = now() - callStarted, nativeMs = Number(result?.nativeMs) || 0;
      onTiming?.(Object.freeze({ serializationMs, nativeMs, webviewOverheadMs: Math.max(0, callMs - nativeMs), decodeMs: 0, calls: 1, totalMs: now() - started }));
      return Boolean(result?.available && result?.cached);
    } catch (error) { warnOnce("write", error); return false; }
  }
  const utf8Size = value => {
    let bytes = 0;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      if (code < 0x80) bytes++;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) { bytes += 4; index++; }
      else bytes += 3;
    }
    return bytes;
  };
  const quotedJsonSize = value => {
    let bytes = 2;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      if (code === 0x22 || code === 0x5c) bytes += 2;
      else if (code < 0x20) bytes += code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 2 : 6;
      else if (code < 0x80) bytes++;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) { bytes += 4; index++; }
      else bytes += 3;
    }
    return bytes;
  };
  async function putDetailsBatch(rows = [], onProgress = () => {}, onTiming = null, transport = "auto") {
    if (transport !== "capacitor" && directTransportAvailable()) {
      try {
        const direct = await putDetailsBatchDirect(rows, onProgress, onTiming);
        if (direct) return direct;
      } catch (error) {
        warnOnce("direct-batch-write", error);
        if (transport === "direct") throw error;
      }
    } else if (transport === "direct") throw new Error("Experimental binary Rust transport is unavailable in this WebView");
    const plugin = bridge(); if (!plugin?.putDetailBatch) return [];
    const timing = { serializationMs: 0, nativeMs: 0, webviewOverheadMs: 0, decodeMs: 0, calls: 0 };
    const prepareStarted = now();
    const input = rows.map(row => {
      const item = row?.item, details = row?.details, revision = revisionOf(item, details);
      if (!item?.id || !details || typeof details !== "object" || Array.isArray(details) || details.compact || !revision) return null;
      const json = JSON.stringify(details);
      if (typeof json !== "string") return null;
      const bytes = utf8Size(json);
      if (bytes > 4 * 1024 * 1024) return null;
      return { key: String(item.id), revision, json, bytes };
    });
    timing.serializationMs += now() - prepareStarted;
    const output = new Array(input.length).fill(false);
    const maxBatchBytes = 3800 * 1024; // Leave headroom under the Android/JNI 4 MiB request cap.
    let start = 0;
    while (start < input.length) {
      const batch = []; let size = 2, end = start;
      while (end < input.length && batch.length < 256) {
        const row = input[end];
        if (row) {
          const bytes = quotedJsonSize(row.key) + quotedJsonSize(row.revision) + row.bytes + 40 + String(end).length + (batch.length ? 1 : 0);
          if (batch.length && size + bytes > maxBatchBytes) break;
          if (bytes > maxBatchBytes) { end++; continue; }
          size += bytes; batch.push({ index: end, row });
        }
        end++;
      }
      if (batch.length) {
        try {
          // Embed each already-serialized detail value directly to avoid
          // escaping the full detail payload as a nested JSON string.
          const packStarted = now();
          const rowsJson = `[${batch.map(({ index, row }) => `{"index":${index},"key":${JSON.stringify(row.key)},"revision":${JSON.stringify(row.revision)},"details":${row.json}}`).join(",")}]`;
          timing.serializationMs += now() - packStarted;
          const callStarted = now();
          // Compression helps the WebView bridge for large payloads, but its
          // startup/encode cost can outweigh the smaller transfer on medium
          // batches. Keep those as plain JSON and compress only large writes.
          const compressed = rowsJson.length > 512 * 1024 ? await gzipBase64(rowsJson) : null;
          const useCompressed = compressed && compressed.length < rowsJson.length * 0.8;
          const result = await plugin.putDetailBatch(useCompressed ? { rowsGzip: compressed } : { rows: rowsJson });
          const callMs = now() - callStarted, nativeMs = Number(result?.nativeMs) || 0;
          timing.nativeMs += nativeMs; timing.webviewOverheadMs += Math.max(0, callMs - nativeMs); timing.calls++;
          const decodeStarted = now();
          const resultJson = typeof result?.resultsGzip === "string" ? await ungzipBase64(result.resultsGzip) : result?.results;
          const values = result?.available && typeof resultJson === "string" ? JSON.parse(resultJson) : [];
          batch.forEach((entry, index) => { output[entry.index] = Boolean(values[index]); });
          timing.decodeMs += now() - decodeStarted;
        } catch (error) { warnOnce("batch-write", error); }
      }
      onProgress(Math.min(input.length, end), input.length);
      if (end === start) end++;
      start = end;
    }
    onTiming?.(Object.freeze({ ...timing }));
    return output;
  }
  async function getDetailsBatch(items = [], onProgress = () => {}, onTiming = null, transport = "auto") {
    if (transport !== "capacitor" && directTransportAvailable()) {
      try {
        const direct = await getDetailsBatchDirect(items, onProgress, onTiming);
        if (direct) return direct;
      } catch (error) {
        warnOnce("direct-batch-read", error);
        if (transport === "direct") throw error;
      }
    } else if (transport === "direct") throw new Error("Experimental binary Rust transport is unavailable in this WebView");
    const plugin = bridge(); if (!plugin?.getDetailBatch) return new Array(items.length).fill(null);
    const timing = { serializationMs: 0, nativeMs: 0, webviewOverheadMs: 0, decodeMs: 0, calls: 0 };
    const input = items.map(item => ({ key: String(item?.id || ""), revision: revisionOf(item, item?.cachedDetails) }));
    const output = new Array(items.length).fill(null);
    let start = 0;
    while (start < input.length) {
      const batch = input.slice(start, start + 256);
      try {
        const packStarted = now(), rowsJson = JSON.stringify(batch);
        timing.serializationMs += now() - packStarted;
        const callStarted = now();
        const result = await plugin.getDetailBatch({ rows: rowsJson });
        const callMs = now() - callStarted, nativeMs = Number(result?.nativeMs) || 0;
        timing.nativeMs += nativeMs; timing.webviewOverheadMs += Math.max(0, callMs - nativeMs); timing.calls++;
        const decodeStarted = now();
        const resultJson = typeof result?.resultsGzip === "string" ? await ungzipBase64(result.resultsGzip) : result?.results;
        const values = result?.available && typeof resultJson === "string" ? JSON.parse(resultJson) : [];
        values.forEach((row, index) => { const value = row?.details; if (value && typeof value === "object" && !Array.isArray(value) && !value.compact && start + index < output.length) output[start + index] = value; });
        timing.decodeMs += now() - decodeStarted;
      } catch (error) { warnOnce("batch-read", error); }
      start += batch.length;
      onProgress(start, input.length);
    }
    onTiming?.(Object.freeze({ ...timing }));
    return output;
  }
  const directPending = new Map();
  let directSequence = 0;
  let directBoundEndpoint = null;
  let directSyncToken = null;
  let directSyncTokenPromise = null;
  let directWriteChunkRows = 16;
  let directReadChunkRows = 16;
  // Eight in-flight frames beat the historical batch p50/max on the same
  // production-record device A/B while retaining bounded memory growth.
  // The Settings diagnostic can temporarily compare other bounded counts.
  const directProductionMaxInFlight = 8;
  let directMaxInFlight = directProductionMaxInFlight;
  async function runDirectGroups(groups, operation) {
    let next = 0;
    const workerCount = Math.min(groups.length, directMaxInFlight || groups.length);
    return Promise.all(Array.from({ length: workerCount }, async () => {
      const results = [];
      while (next < groups.length) {
        const index = next++;
        results[index] = await operation(groups[index]);
      }
      return results;
    })).then(parts => parts.flat());
  }
  function directTransportAvailable() { return typeof window.RustDataCoreDirect?.postMessage === "function"; }
  function installDirectReplyHandler() {
    const endpoint = window.RustDataCoreDirect;
    if (!endpoint || directBoundEndpoint === endpoint) return endpoint;
    directBoundEndpoint = endpoint;
    endpoint.onmessage = event => {
      const frame = event?.data;
      if (!(frame instanceof ArrayBuffer) || frame.byteLength < 12) return;
      const view = new DataView(frame), id = view.getUint32(0, true), pending = directPending.get(id);
      if (!pending) return;
      directPending.delete(id); clearTimeout(pending.timer);
      try {
        const body = new TextDecoder().decode(new Uint8Array(frame, 12));
        // Successful batch replies are always JSON arrays; only the small
        // error envelope is an object. Avoid parsing multi-megabyte read
        // responses here because the caller must parse them into JS records.
        if (pending.operation === 0 && body.startsWith('{')) {
          pending.resolve({ json: body, nativeMs: view.getFloat64(4, true), totalMs: now() - pending.started });
        } else if (body.startsWith('{')) {
          const parsed = JSON.parse(body);
          pending.reject(new Error(String(parsed?.error || "Invalid direct Rust response")));
        } else if (body.startsWith('[')) {
          pending.resolve({ json: body, nativeMs: view.getFloat64(4, true), totalMs: now() - pending.started });
        } else pending.reject(new Error("Invalid direct Rust response frame"));
      } catch (error) { pending.reject(error); }
    };
    return endpoint;
  }
  function directBatchRequest(operation, json) {
    const endpoint = installDirectReplyHandler();
    if (!endpoint || typeof endpoint.postMessage !== "function") return Promise.resolve(null);
    const bodyBytes = utf8Size(json);
    if (bodyBytes > 4 * 1024 * 1024) return Promise.resolve(null);
    const id = (directSequence = (directSequence + 1) >>> 0) || (directSequence = 1);
    const frame = new Uint8Array(5 + bodyBytes), view = new DataView(frame.buffer);
    view.setUint32(0, id, true); frame[4] = operation;
    const destination = frame.subarray(5), encoded = new TextEncoder().encodeInto(json, destination);
    if (encoded.read !== json.length || encoded.written !== bodyBytes) return Promise.resolve(null);
    const started = now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { directPending.delete(id); reject(new Error("Direct Rust transport timed out")); }, 30000);
      directPending.set(id, { resolve, reject, timer, started, operation });
      try { endpoint.postMessage(frame.buffer); }
      catch (error) { directPending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  async function ensureDirectSyncToken() {
    if (directSyncToken && typeof window.RustDataCoreSync?.getDetail === "function") return directSyncToken;
    if (!directTransportAvailable() || typeof window.RustDataCoreSync?.getDetail !== "function") return null;
    if (!directSyncTokenPromise) directSyncTokenPromise = directBatchRequest(0, "").then(request => {
      const token = request ? JSON.parse(request.json)?.token : null;
      if (typeof token === "string" && token.length >= 32) directSyncToken = token;
      return directSyncToken;
    }).catch(() => null).finally(() => { directSyncTokenPromise = null; });
    return directSyncTokenPromise;
  }
  function parseSyncResponse(response) {
    if (typeof response !== "string") return null;
    const separator = response.indexOf("\n");
    return separator < 0 ? null : { nativeMs: Number(response.slice(0, separator)) || 0, value: response.slice(separator + 1) };
  }
  async function getDetailSync(item, revision, onTiming) {
    const token = await ensureDirectSyncToken();
    if (!token) return { available: false, value: null };
    const callStarted = now(), response = window.RustDataCoreSync.getDetail(token, String(item.id), revision), callMs = now() - callStarted;
    if (response === "LARGE\n") return { available: false, value: null };
    const decoded = parseSyncResponse(response);
    if (!decoded) return { available: false, value: null };
    const decodeStarted = now(), value = JSON.parse(decoded.value), decodeMs = now() - decodeStarted;
    onTiming?.(Object.freeze({ serializationMs: 0, nativeMs: decoded.nativeMs, webviewOverheadMs: Math.max(0, callMs - decoded.nativeMs), decodeMs, calls: 1, totalMs: callMs + decodeMs }));
    return { available: true, value: value && typeof value === "object" && !Array.isArray(value) && !value.compact ? value : null };
  }
  async function putDetailSync(item, revision, details, onTiming) {
    const token = await ensureDirectSyncToken();
    if (!token) return { available: false, value: false };
    const serializeStarted = now(), json = JSON.stringify(details), serializationMs = now() - serializeStarted;
    if (typeof json !== "string") return { available: false, value: false };
    if (utf8Size(json) > 64 * 1024) return { available: false, value: false, json, serializationMs };
    const callStarted = now(), response = window.RustDataCoreSync.putDetail(token, String(item.id), revision, json), callMs = now() - callStarted;
    const decoded = parseSyncResponse(response);
    if (!decoded) return { available: false, value: false };
    const value = decoded.value === "true";
    onTiming?.(Object.freeze({ serializationMs, nativeMs: decoded.nativeMs, webviewOverheadMs: Math.max(0, callMs - decoded.nativeMs), decodeMs: 0, calls: 1, totalMs: serializationMs + callMs }));
    return { available: true, value };
  }
  async function getDetailDirect(item, revision, onTiming) {
    const serializeStarted = now(), json = JSON.stringify([[String(item.id), revision]]), serializationMs = now() - serializeStarted;
    const request = await directBatchRequest(4, json);
    if (!request) return { available: false, value: null };
    const decodeStarted = now(), values = JSON.parse(request.json), value = values?.[0];
    const decodeMs = now() - decodeStarted;
    onTiming?.(Object.freeze({ serializationMs, nativeMs: request.nativeMs, webviewOverheadMs: Math.max(0, request.totalMs - request.nativeMs - decodeMs), decodeMs, calls: 1, totalMs: request.totalMs + serializationMs }));
    return { available: true, value: value && typeof value === "object" && !Array.isArray(value) && !value.compact ? value : null };
  }
  async function putDetailDirect(item, revision, details, onTiming, serializedDetails = null, priorSerializationMs = 0) {
    const serializeStarted = now(), json = typeof serializedDetails === "string"
      ? `[[${JSON.stringify(String(item.id))},${JSON.stringify(revision)},${serializedDetails}]]`
      : JSON.stringify([[String(item.id), revision, details]]), serializationMs = priorSerializationMs + now() - serializeStarted;
    const request = await directBatchRequest(3, json);
    if (!request) return { available: false, value: false };
    const decodeStarted = now(), values = JSON.parse(request.json), value = Boolean(values?.[0]);
    const decodeMs = now() - decodeStarted;
    onTiming?.(Object.freeze({ serializationMs, nativeMs: request.nativeMs, webviewOverheadMs: Math.max(0, request.totalMs - request.nativeMs - decodeMs), decodeMs, calls: 1, totalMs: request.totalMs + serializationMs }));
    return { available: true, value };
  }
  async function putDetailsBatchDirect(rows = [], onProgress = () => {}, onTiming = null) {
    if (!directTransportAvailable()) return null;
    const started = now(), input = rows.map((row, index) => {
      const item = row?.item, details = row?.details, revision = revisionOf(item, details);
      if (!item?.id || !details || typeof details !== "object" || Array.isArray(details) || details.compact || !revision) return null;
      return { index, key: String(item.id), revision, details };
    });
    const output = new Array(input.length).fill(false);
    const validRows = input.filter(Boolean), groups = [];
    if (validRows.length >= directWriteChunkRows * 2) {
      for (let start = 0; start < validRows.length; start += directWriteChunkRows) groups.push(validRows.slice(start, start + directWriteChunkRows));
    } else if (validRows.length) groups.push(validRows);
    let serializationMs = 0, nativeMs = 0, decodeMs = 0, completed = 0;
    const parts = await runDirectGroups(groups, async group => {
      const serializeStarted = now(), json = JSON.stringify(group.map(({ key, revision, details }) => [key, revision, details]));
      serializationMs += now() - serializeStarted;
      const request = await directBatchRequest(1, json);
      if (!request) return null;
      const decodeStarted = now(), values = JSON.parse(request.json);
      group.forEach((row, index) => { output[row.index] = Boolean(values[index]); });
      nativeMs += request.nativeMs; decodeMs += now() - decodeStarted;
      completed += group.length; onProgress?.(completed, validRows.length);
      return true;
    });
    if (parts.some(part => !part)) return null;
    onTiming?.(Object.freeze({ serializationMs, nativeMs, webviewOverheadMs: Math.max(0, now() - started - serializationMs - nativeMs - decodeMs), decodeMs, calls: groups.length }));
    return output;
  }
  async function getDetailsBatchDirect(items = [], _onProgress = () => {}, onTiming = null) {
    if (!directTransportAvailable()) return null;
    const started = now(), input = items.map(item => [String(item?.id || ""), revisionOf(item, item?.cachedDetails)]);
    const groups = [];
    if (input.length >= directReadChunkRows * 2) {
      for (let start = 0; start < input.length; start += directReadChunkRows) groups.push({ start, rows: input.slice(start, start + directReadChunkRows) });
    } else if (input.length) groups.push({ start: 0, rows: input });
    const output = new Array(items.length).fill(null);
    let serializationMs = 0, nativeMs = 0, decodeMs = 0, completed = 0;
    const parts = await runDirectGroups(groups, async group => {
      const serializeStarted = now(), rowsJson = JSON.stringify(group.rows);
      serializationMs += now() - serializeStarted;
      const request = await directBatchRequest(2, rowsJson);
      if (!request) return null;
      const decodeStarted = now(), values = JSON.parse(request.json);
      values.forEach((value, index) => { if (value && typeof value === "object" && !Array.isArray(value) && !value.compact && group.start + index < output.length) output[group.start + index] = value; });
      nativeMs += request.nativeMs; decodeMs += now() - decodeStarted;
      completed += group.rows.length; _onProgress?.(completed, input.length);
      return true;
    });
    if (parts.some(part => !part)) return null;
    onTiming?.(Object.freeze({ serializationMs, nativeMs, webviewOverheadMs: Math.max(0, now() - started - serializationMs - nativeMs - decodeMs), decodeMs, calls: groups.length }));
    return output;
  }
  async function removeDetailsBatch(keys = []) {
    const plugin = bridge(); if (!plugin?.removeDetailBatch) return 0;
    let removed = 0;
    for (let start = 0; start < keys.length; start += 128) {
      try {
        const result = await plugin.removeDetailBatch({ keys: JSON.stringify(keys.slice(start, start + 128).map(String)) });
        const values = result?.available && typeof result.results === "string" ? JSON.parse(result.results) : [];
        removed += values.filter(Boolean).length;
      } catch (error) { warnOnce("batch-remove", error); }
    }
    return removed;
  }
  async function removeDetail(itemId) {
    const plugin = bridge(); if (!plugin?.removeDetail || itemId == null) return false;
    try { const result = await plugin.removeDetail({ key: String(itemId) }); return Boolean(result?.available && result?.removed); }
    catch (error) { warnOnce("remove", error); return false; }
  }
  async function clear() {
    const plugin = bridge(); if (!plugin?.clear) return false;
    try { const result = await plugin.clear(); return Boolean(result?.available); }
    catch (error) { warnOnce("clear", error); return false; }
  }
  async function stats() {
    const plugin = bridge(); if (!plugin?.stats) return { available: false };
    try { return await plugin.stats(); }
    catch (error) { warnOnce("stats", error); return { available: false }; }
  }
  async function memoryStats() {
    const plugin = bridge(); if (!plugin?.memoryStats) return null;
    try { return await plugin.memoryStats(); } catch (_) { return null; }
  }
  function fallbackTransferSanitize(value) {
    if (Array.isArray(value)) return value.map(fallbackTransferSanitize);
    if (typeof value === "string") return /^blob:/i.test(value) ? "" : value;
    if (!value || typeof value !== "object") return value;
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (["localThumbnailData", "localPortraitData", "localLandscapeData", "localImageData", "localImageFiles", "thumbnailPath", "thumbnailMime", "localImageFingerprint"].includes(key)) continue;
      out[key] = fallbackTransferSanitize(child);
    }
    return out;
  }
  async function sanitizeTransferRecords(records) {
    const input = Array.isArray(records) ? records : [];
    const output = new Array(input.length);
    const plugin = bridge();
    const nativeRecord = value => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      const { transferImages, ...metadata } = value;
      return metadata;
    };
    const byteLength = value => {
      const json = JSON.stringify(value) || "null";
      return typeof TextEncoder === "function" ? new TextEncoder().encode(json).length : json.length * 3;
    };
    let start = 0;
    while (start < input.length) {
      let end = start, size = 2;
      while (end < input.length && end - start < 8) {
        const rowSize = byteLength(nativeRecord(input[end])) + 1;
        if (end > start && size + rowSize > 700 * 1024) break;
        if (rowSize > 700 * 1024) break;
        size += rowSize; end++;
      }
      if (end === start) { output[start] = fallbackTransferSanitize(input[start]); start++; continue; }
      const batch = input.slice(start, end);
      const nativeJson = JSON.stringify(batch.map(nativeRecord));
      let cleaned = null;
      if (plugin?.sanitizeTransferRecord && byteLength(batch.map(nativeRecord)) <= 1024 * 1024) {
        try {
          const result = await plugin.sanitizeTransferRecord({ json: nativeJson });
          if (result?.available && result.processed && typeof result.json === "string") {
            const parsed = JSON.parse(result.json);
            if (Array.isArray(parsed) && parsed.length === batch.length) {
              cleaned = parsed.map((row, index) => batch[index]?.transferImages && typeof batch[index].transferImages === "object"
                ? { ...row, transferImages: batch[index].transferImages } : row);
            }
          }
        } catch (error) { warnOnce("transfer-sanitize", error); }
      }
      for (let index = 0; index < batch.length; index++) output[start + index] = cleaned ? cleaned[index] : fallbackTransferSanitize(batch[index]);
      start = end;
    }
    return output;
  }
  const isEmptyTransferField = (_field, value) => value == null || value === "" || value === 0 || value === false || (Array.isArray(value) && !value.length) || (typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length);
  function fallbackTransferPatch(pair, fields) {
    const patch = {};
    for (const field of fields) if (isEmptyTransferField(field, pair?.existing?.[field]) && !isEmptyTransferField(field, pair?.incoming?.[field])) patch[field] = pair.incoming[field];
    return Object.keys(patch).length ? patch : null;
  }
  async function planTransferPatches(pairs, fields) {
    const input = Array.isArray(pairs) ? pairs : [], selectedFields = Array.isArray(fields) ? fields.map(String) : [], output = new Array(input.length), plugin = bridge();
    const project = value => Object.fromEntries(selectedFields.filter(field => value && Object.prototype.hasOwnProperty.call(value, field)).map(field => [field, value[field]]));
    let start = 0;
    while (start < input.length) {
      let end = start, size = 2;
      while (end < input.length && end - start < 8) {
        const pair = input[end], row = { existing: project(pair?.existing), incoming: project(pair?.incoming), fields: selectedFields };
        const rowSize = (JSON.stringify(row) || "null").length + 1;
        if (end > start && size + rowSize > 700 * 1024) break;
        if (rowSize > 700 * 1024) break;
        size += rowSize; end++;
      }
      if (end === start) { output[start] = fallbackTransferPatch(input[start], selectedFields); start++; continue; }
      const batch = input.slice(start, end), payload = batch.map(pair => ({ existing: project(pair?.existing), incoming: project(pair?.incoming), fields: selectedFields }));
      let planned = null;
      if (plugin?.planTransferPatches) {
        try {
          const result = await plugin.planTransferPatches({ json: JSON.stringify(payload) });
          if (result?.available && result.processed && typeof result.json === "string") {
            const parsed = JSON.parse(result.json);
            if (Array.isArray(parsed) && parsed.length === batch.length && parsed.every(row => row == null || (row && typeof row === "object" && !Array.isArray(row)))) planned = parsed;
          }
        } catch (error) { warnOnce("transfer-patch-plan", error); }
      }
      for (let index = 0; index < batch.length; index++) output[start + index] = planned ? planned[index] : fallbackTransferPatch(batch[index], selectedFields);
      start = end;
    }
    return output;
  }
  window.SplitAppRustDataCore = Object.freeze({ configure, getDetails, putDetailsBatch, getDetailsBatch, putDetails, getDetailsBatchDirect, putDetailsBatchDirect, directTransportAvailable, getDiagnostics() { return { ...transportUsage }; }, removeDetail, removeDetailsBatch, clear, stats, memoryStats, revisionOf, sanitizeTransferRecords, planTransferPatches, setDirectChunkRowsForBenchmark(writeValue, readValue = writeValue) { const writeRows = Number(writeValue), readRows = Number(readValue); if (![4, 8, 16, 32, 64, 128, 256].includes(writeRows) || ![4, 8, 16, 32, 64, 128, 256].includes(readRows)) throw new RangeError("Unsupported benchmark chunk size"); directWriteChunkRows = writeRows; directReadChunkRows = readRows; }, setDirectPipelineForBenchmark(value) { const count = Number(value); if (![0, 1, 2, 4, 8].includes(count)) throw new RangeError("Unsupported benchmark pipeline concurrency"); directMaxInFlight = count; } });
})();
