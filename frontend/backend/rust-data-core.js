// Android-only, optional cache for serialized details that the UI has released.
// IndexedDB remains authoritative; browser builds and unavailable ABIs use IDB.
(() => {
  const warned = new Set();
  const bridge = () => window.Capacitor?.Plugins?.RustDataCore;
  const warnOnce = (operation, error) => {
    if (warned.has(operation)) return;
    warned.add(operation);
    console.warn(`Rust detail cache ${operation} failed; using IndexedDB`, error);
  };
  const revisionOf = (item, details) => {
    const fetched = Number(details?.fetchedAt || details?.facts?.fetchedAt || item?.metadataFetchedAt || item?.fullDetailsAt) || 0;
    const changed = Number(item?.updatedAt) || 0;
    return fetched ? `${fetched}:${changed}` : "";
  };
  async function configure(mode = "auto") {
    const plugin = bridge(); if (!plugin?.configure) return { available: false, budgetBytes: 0 };
    try { return await plugin.configure({ mode }); }
    catch (error) { warnOnce("configuration", error); return { available: false, budgetBytes: 0 }; }
  }
  async function getDetails(item) {
    const plugin = bridge(), revision = revisionOf(item, item?.cachedDetails);
    if (!item?.id || !revision || !plugin?.getDetail) return null;
    try {
      const result = await plugin.getDetail({ key: String(item.id), revision });
      if (!result?.available || !result.hit || typeof result.json !== "string") return null;
      const value = JSON.parse(result.json);
      return value && typeof value === "object" && !Array.isArray(value) && !value.compact ? value : null;
    } catch (error) { warnOnce("read", error); return null; }
  }
  async function putDetails(item, details = item?.cachedDetails) {
    const plugin = bridge(), revision = revisionOf(item, details);
    if (!item?.id || !details || details.compact || !revision || !plugin?.putDetail) return false;
    try {
      const json = JSON.stringify(details);
      if (typeof json !== "string" || json.length > 4 * 1024 * 1024) return false;
      const result = await plugin.putDetail({ key: String(item.id), revision, json });
      return Boolean(result?.available && result?.cached);
    } catch (error) { warnOnce("write", error); return false; }
  }
  async function removeDetail(itemId) {
    const plugin = bridge(); if (!plugin?.removeDetail || itemId == null) return false;
    try { const result = await plugin.removeDetail({ key: String(itemId) }); return Boolean(result?.available && result?.removed); }
    catch (error) { warnOnce("remove", error); return false; }
  }
  async function stats() {
    const plugin = bridge(); if (!plugin?.stats) return { available: false };
    try { return await plugin.stats(); }
    catch (error) { warnOnce("stats", error); return { available: false }; }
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
    let start = 0;
    while (start < input.length) {
      let end = start, size = 2;
      while (end < input.length && end - start < 8) {
        const rowSize = (JSON.stringify(nativeRecord(input[end])) || "null").length + 1;
        if (end > start && size + rowSize > 700 * 1024) break;
        size += rowSize; end++;
      }
      const batch = input.slice(start, end);
      const nativeJson = JSON.stringify(batch.map(nativeRecord));
      let cleaned = null;
      if (plugin?.sanitizeTransferRecord && nativeJson.length <= 1024 * 1024) {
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
  window.SplitAppRustDataCore = Object.freeze({ configure, getDetails, putDetails, removeDetail, stats, revisionOf, sanitizeTransferRecords, planTransferPatches });
})();
