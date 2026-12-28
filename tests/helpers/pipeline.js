// Runs the real frontend/backend/app.js in Node against an in-memory storage folder, database and downloader.
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.join(__dirname, "..", "..");
const BACKEND = path.join(ROOT, "frontend", "backend", "app.js");
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const appConfig = () => {
  const sandbox = {};
  new Function("window", fs.readFileSync(path.join(ROOT, "frontend", "app-config.js"), "utf8"))(sandbox);
  return sandbox.APP_CONFIG;
};

// A folder is a flat map of "a/b/file" -> { data, base64 }. A file or folder URI is "mem://" + its path.
function createFolder({ latency = 0 } = {}) {
  const files = new Map(), packs = new Map(), downloads = [], calls = [];
  const uri = "mem://";
  let open = null;
  const rel = value => String(value || "").replace(/^mem:\/\//, "");
  const join = (...parts) => parts.flat().filter(Boolean).join("/");
  const put = (name, data, base64 = false) => files.set(name, { data, base64, at: Date.now() });
  const methods = {
    async listFiles({ uri: at }) {
      const prefix = rel(at) ? `${rel(at)}/` : "", seen = new Map();
      for (const [name, file] of files) {
        if (!name.startsWith(prefix)) continue;
        const [head, ...rest] = name.slice(prefix.length).split("/");
        if (seen.has(head)) continue;
        seen.set(head, { name: head, uri: `mem://${prefix}${head}`, size: rest.length ? 0 : file.data.length, lastModified: file.at, isDirectory: rest.length > 0 });
      }
      return { files: [...seen.values()] };
    },
    async readFile({ uri: at }) {
      const file = files.get(rel(at)); if (!file) throw new Error(`No file ${rel(at)}`);
      return { content: file.base64 ? Buffer.from(file.data, "base64").toString("utf8") : file.data };
    },
    async readBinaryFile({ uri: at }) {
      const file = files.get(rel(at)); if (!file) throw new Error(`No file ${rel(at)}`);
      return { base64Content: file.base64 ? file.data : Buffer.from(file.data, "utf8").toString("base64") };
    },
    async writeNestedFile({ uri: at, dirPath, fileName, content }) { put(join(rel(at), dirPath || [], fileName), content); },
    async writeNestedBinaryFile({ uri: at, dirPath, fileName, base64Content }) { put(join(rel(at), dirPath || [], fileName), base64Content, true); },
    async writeFile({ uri: at, fileName, content }) { put(join(rel(at), fileName), content); },
    async deleteFile({ uri: at }) { const name = rel(at); for (const key of [...files.keys()]) if (key === name || key.startsWith(`${name}/`)) files.delete(key); },
    async hasPersistedFolder() { return { valid: true }; },
    async rememberFolder() {},
    async getRememberedFolder() { return { uri }; },
    async pickFolder() { return { uri }; },
    async downloadImage({ url }) { downloads.push(url); return { base64Content: PIXEL, mimeType: "image/png" }; },
    async packAppend({ dirPath, entries }) {
      const key = join(dirPath), pack = packs.get(key) || new Map(); packs.set(key, pack);
      entries.forEach(entry => pack.set(entry.packKey || entry.key, entry));
      put(join(dirPath, "art.pack"), [...pack.keys()].join("\n"));
      return { success: true, entries: entries.map(entry => ({ packKey: entry.packKey, signature: entry.signature, verified: true })) };
    },
    async packMigrate({ dirPath, refs }) { return methods.packAppend({ dirPath, entries: refs }); },
    async packRead() { return { entries: [] }; },
    // Export: the "Save as" document and the backup-folder stream both end up as one file.
    async createDocument({ fileName }) { open = { name: fileName, chunks: [] }; return { uri: `mem://${fileName}` }; },
    async beginFolderExport({ fileName }) { open = { name: fileName, chunks: [] }; return { uri: `mem://${fileName}` }; },
    async writeDocumentChunk({ content, base64 }) { open.chunks.push(Buffer.from(content, base64 ? "base64" : "utf8")); },
    async closeDocument() { if (open) put(open.name, Buffer.concat(open.chunks).toString("base64"), true); open = null; }
  };
  // Every call takes `latency` ms, like Android's storage framework, so overlapping writes really do overlap.
  const plugin = Object.fromEntries(Object.entries(methods).map(([name, fn]) => [name, async args => {
    calls.push(name); if (latency) await sleep(latency); return fn(args || {});
  }]));
  const names = () => [...files.keys()].sort();
  return { uri, plugin, files, packs, downloads, calls, names, put, read: name => files.get(name)?.data };
}

function createDatabase() {
  const data = { items: new Map(), history: [], preferences: {}, thumbs: new Map(), art: new Map(), details: new Map() };
  const keep = item => { data.items.set(String(item.id), structuredClone(item)); if (item.cachedDetails && !item.cachedDetails.compact) data.details.set(String(item.id), structuredClone(item.cachedDetails)); };
  const read = (store, pairs) => pairs.filter(([key, signature]) => store.get(key)?.signature === signature).map(([key]) => [key, store.get(key).blob]);
  const api = {
    async loadAll() { return { empty: !data.items.size, items: structuredClone([...data.items.values()]), history: data.history, preferences: data.preferences }; },
    async save({ items = [], history = [], preferences = {} }) { data.items.clear(); items.forEach(keep); data.history = history; data.preferences = preferences; },
    async saveSome({ changed = [], removedIds = [], history, preferences }) { changed.forEach(keep); removedIds.forEach(id => data.items.delete(String(id))); if (history) data.history = history; if (preferences) data.preferences = preferences; },
    async getDetails(id) { return structuredClone(data.details.get(String(id))); },
    compactDetails: details => details,
    async getThumbs(pairs) { return read(data.thumbs, pairs); },
    async putThumbs(rows) { rows.forEach(([key, signature, blob]) => data.thumbs.set(key, { signature, blob })); },
    async getDetailArtwork(pairs) { return read(data.art, pairs); },
    async putDetailArtwork(rows) { rows.forEach(([key, signature, blob]) => data.art.set(key, { signature, blob })); },
    async trimDetailArtwork() { return 0; },
    async getMetaValue(key) { return data.meta?.[key]; },
    async setMetaValue(key, value) { (data.meta ||= {})[key] = value; }
  };
  return { data, api };
}

// Loads a fresh copy of the backend. `folder: null` behaves like a phone with no folder chosen.
function startBackend({ folder = createFolder(), database = createDatabase(), local = new Map(), chosen = true } = {}) {
  const network = [], secure = { items: new Map(), meta: "" };
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("window", globalThis);
  define("FileReader", class { readAsDataURL(blob) { blob.arrayBuffer().then(bytes => { this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString("base64")}`; this.onload?.(); this.onloadend?.(); }, error => { this.error = error; this.onerror?.(); }); } });
  define("localStorage", { getItem: key => local.has(key) ? local.get(key) : null, setItem: (key, value) => { local.set(key, String(value)); }, removeItem: key => { local.delete(key); } });
  define("fetch", async url => { network.push(String(url)); throw new Error("offline"); });
  define("APP_CONFIG", appConfig());
  define("SplitAppIDB", database.api);
  define("SplitAppArtPack", { verifiedMigrationEntries: (_, result) => result?.entries || [] });
  define("Capacitor", { isNativePlatform: () => true, Plugins: { BackupFolder: folder.plugin, EncryptedStore: {
    async setItem({ id, data }) { secure.items.set(id, data); }, async deleteItem({ id }) { secure.items.delete(id); },
    async setMeta({ data }) { secure.meta = data; }, async getMeta() { return { exists: Boolean(secure.meta), data: secure.meta }; },
    async getItems() { return { exists: false }; }
  } } });
  const storageKey = `splitapp_${globalThis.APP_CONFIG.key}_v1`;
  if (chosen) local.set(`${storageKey}_folder_uri`, folder.uri); else folder.plugin.getRememberedFolder = async () => ({ uri: "" });
  delete require.cache[BACKEND];
  require(BACKEND);
  return { backend: globalThis.SplitAppBackend, folder, database, local, network, secure, storageKey, config: globalThis.APP_CONFIG };
}

const episode = (number, image = `https://img.test/e${number}.jpg`) => ({ id: `ep${number}`, season: 1, number, title: `Episode ${number}`, image });
const movie = (id, extra = {}) => ({ id, title: `Movie ${id}`, category: "movie", status: "Completed", progress: 0, updatedAt: 1, image: `https://img.test/${id}.jpg`, ...extra });
const series = (id, episodes = [episode(1), episode(2), episode(3)], extra = {}) => ({ id, title: `Series ${id}`, category: "series", status: "Watchlist", progress: 0, updatedAt: 1, image: `https://img.test/${id}.jpg`,
  cachedDetails: { sections: [{ title: "Episode guide", kind: "episodes", items: episodes }] }, ...extra });

// Waits until the folder stops changing (saves queue several background writes).
async function settle(folder, quiet = 60) {
  let before = -1;
  while (before !== folder.calls.length) { before = folder.calls.length; await sleep(quiet); }
}

// The app always loads before it saves; that is also what makes the folder active.
async function openApp(options) { const app = startBackend(options); await app.backend.load(); await settle(app.folder); return app; }

module.exports = { openApp, createFolder, createDatabase, startBackend, movie, series, episode, settle, sleep, PIXEL };
