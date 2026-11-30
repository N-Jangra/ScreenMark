// Data worker: IndexedDB operations run here, off the UI thread.
importScripts("idb-store.js");
const core = self.SplitAppIDBCore;
self.onmessage = async event => {
  const { id, op, args = [] } = event.data || {};
  try {
    let result;
    if (op === "getThumbsProgressive" || op === "getThumbsProgressiveUrls") {
      result = await core[op](...args, (key, value, size) => self.postMessage({ id, progress: op === "getThumbsProgressiveUrls" ? { key, url: value, size } : { key, blob: value } }));
    }
    else if (typeof core[op] === "function") result = await core[op](...args);
    else throw new Error(`Unknown data worker op: ${op}`);
    self.postMessage({ id, ok: true, result: op === "open" ? null : result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
