(() => {
  const pending = new Map(); let sequence = 1;
  function readFrame({ uri, dirPath, keys }) {
    const bridge = window.ScreenMarkArtPackDirect;
    if (!bridge?.postMessage || !Array.isArray(keys) || !keys.length) return Promise.reject(new Error("Binary artwork bridge unavailable"));
    const id = sequence = (sequence + 1) >>> 0 || 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("Artwork bridge timed out")); }, 30000);
      pending.set(id, { resolve, reject, timer });
      const body = new TextEncoder().encode(JSON.stringify({ uri, dirPath, keys }));
      const frame = new Uint8Array(4 + body.length); new DataView(frame.buffer).setUint32(0, id, true); frame.set(body, 4);
      try { bridge.postMessage(frame.buffer); } catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  const bridge = window.ScreenMarkArtPackDirect;
  if (bridge) bridge.onmessage = event => {
    const frame = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : null;
    if (!frame || frame.length < 12) return;
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength), id = view.getUint32(0, true), length = view.getUint32(4, true), item = pending.get(id);
    if (!item) return;
    clearTimeout(item.timer); pending.delete(id);
    if (length !== frame.length - 8 || length < 4) { item.reject(new Error("Invalid artwork bridge frame")); return; }
    const metadataLength = view.getUint32(8, true);
    if (metadataLength > length - 4) { item.reject(new Error("Invalid artwork metadata length")); return; }
    try {
      const metadata = JSON.parse(new TextDecoder().decode(frame.subarray(12, 12 + metadataLength)));
      if (metadata.error) throw new Error(metadata.error);
      const bytes = frame.subarray(12 + metadataLength), entries = (metadata.entries || []).map(row => {
        if (!Number.isInteger(row.offset) || !Number.isInteger(row.length) || row.offset < 0 || row.length < 0 || row.offset + row.length > bytes.length) throw new Error("Invalid artwork byte range");
        return { ...row, blob: new Blob([bytes.slice(row.offset, row.offset + row.length)], { type: row.mime || "application/octet-stream" }) };
      });
      item.resolve({ entries });
    } catch (error) { item.reject(error); }
  };
  async function read({ uri, dirPath, keys }) {
    const requested = [...new Set((keys || []).map(String))], entries = new Map();
    let remaining = requested, frames = 0;
    while (remaining.length) {
      const response = await readFrame({ uri, dirPath, keys: remaining });
      frames++;
      for (const entry of response.entries) entries.set(String(entry.key), entry);
      const next = remaining.filter(key => !entries.has(key));
      if (next.length === remaining.length) throw new Error("Artwork frame could not fit the next image");
      remaining = next;
    }
    return { entries: requested.map(key => entries.get(key)).filter(Boolean), frames };
  }
  window.SplitAppArtPackBridge = { read };
})();
