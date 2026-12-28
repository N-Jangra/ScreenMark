// ScreenMark's app-specific state and Android encrypted-storage bridge.
(() => {
  "use strict";
  const app = window.APP_CONFIG;
  const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const isLibraryItem = value => isRecord(value) && value.id != null && String(value.id) !== "";
  const storageKey = `splitapp_${app.key}_v1`;
  const folderUriKey = `${storageKey}_folder_uri`;
  const databaseFileName = `${app.key}_database.json`;
  const folderTreeName = `${app.key}-db`;
  const folderLayoutMarker = "source-folders-v3.json";
  const folderItemHashKey = `${storageKey}_folder_item_hashes_v2`;
  const folderImageHashKey = `${storageKey}_folder_image_hashes_v2`;
  const folderArchiveHashKey = `${storageKey}_folder_archive_hashes_v2`;
  const folderImageUrls = new Map();
  function folderImageUrl(key, sig, blob) {
    if (window.SplitAppThumbUrls?.create) {
      const url = window.SplitAppThumbUrls.create(key, sig, blob);
      return window.SplitAppThumbUrls.has?.(url) ? url : "";
    }
    const cacheId = `${key}|${sig}`;
    if (folderImageUrls.has(cacheId)) return folderImageUrls.get(cacheId);
    const url = URL.createObjectURL(blob); folderImageUrls.set(cacheId, url);
    if (folderImageUrls.size > 256) {
      for (const [oldKey, oldUrl] of folderImageUrls) {
        if (folderImageUrls.size <= 192) break;
        if ([...(window.document?.images || [])].some(image => image.currentSrc === oldUrl || image.src === oldUrl || image.dataset?.lazySrc === oldUrl)) continue;
        URL.revokeObjectURL(oldUrl); folderImageUrls.delete(oldKey);
      }
    }
    return url;
  }
  const isFolderImageUrlAvailable = url => Boolean(window.SplitAppThumbUrls?.has?.(url) || [...folderImageUrls.values()].includes(String(url || "")));
  window.addEventListener?.("pagehide", () => { folderImageUrls.forEach(url => URL.revokeObjectURL(url)); folderImageUrls.clear(); });
  const itemIds = new Set();
  async function mapLimited(rows, limit, callback) {
    const output = new Array(rows.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(rows.length, Math.max(1, Number(limit) || 1)) }, async () => {
      while (true) { const index = next++; if (index >= rows.length) return; output[index] = await callback(rows[index], index); }
    }));
    return output;
  }
  // In-memory titles can carry compact details (see idb-store.js). Anything written out (snapshots, folder files, backups)
  // must carry the full stored details, so those paths read them back from the database one title at a time.
  const isCompactItem = item => Boolean(item?.cachedDetails?.compact);
  async function detailedItem(item) {
    if (!isCompactItem(item)) return item;
    try {
      const full = await window.SplitAppIDB?.getDetails?.(item.id);
      if (full && !full.compact) return { ...item, cachedDetails: full };
    } catch (_) {}
    return item;
  }
  async function detailedItems(items) {
    if (window.SplitAppIDB?.getDetailsBatch) {
      const compactIndexes = [];
      items.forEach((item, index) => { if (isCompactItem(item)) compactIndexes.push(index); });
      if (!compactIndexes.length) return items;
      try {
        const details = await window.SplitAppIDB.getDetailsBatch(compactIndexes.map(index => items[index].id));
        const fullByIndex = new Map(compactIndexes.map((index, position) => [index, details[position]]));
        return items.map((item, index) => {
          const full = fullByIndex.get(index);
          return full && !full.compact ? { ...item, cachedDetails: full } : item;
        });
      } catch (_) {}
    }
    return Promise.all(items.map(detailedItem));
  }
  // Compact in-memory details switch on at this many titles. Off (Infinity) unless set: localStorage `<app>_slim_min`.
  const slimMinItems = () => { try { const value = Number(localStorage.getItem(`${storageKey}_slim_min`)); return value > 0 ? value : Infinity; } catch (_) { return Infinity; } };
  // API keys and source cookies belong to this device: they are left out of the folder database and plain backups.
  // Only the password-protected transfer carries them.
  function withoutSecrets(preferences) {
    const copy = { ...(preferences || {}) };
    delete copy.apiKeys;
    if (copy.sourceOptions) copy.sourceOptions = Object.fromEntries(Object.entries(copy.sourceOptions).map(([key, { cookies, ...rest } = {}]) => [key, rest]));
    if (Array.isArray(copy.customSources)) copy.customSources = copy.customSources.map(({ apiKey, ...rest }) => rest);
    return copy;
  }
  // Loading preferences that were saved without secrets must not wipe the ones this device already has.
  function keepSecrets(incoming, current) {
    if (!incoming || "apiKeys" in incoming) return incoming;
    const merged = { ...incoming, apiKeys: { ...(current?.apiKeys || {}) } };
    const options = { ...(incoming.sourceOptions || {}) };
    for (const [key, value] of Object.entries(current?.sourceOptions || {})) if (value?.cookies) options[key] = { cookies: value.cookies, ...options[key] };
    merged.sourceOptions = options;
    if (Array.isArray(incoming.customSources)) merged.customSources = incoming.customSources.map(row => {
      const apiKey = (current?.customSources || []).find(known => known.id === row.id)?.apiKey;
      return apiKey ? { apiKey, ...row } : row;
    });
    return merged;
  }

  const itemSnapshots = new Map(); // id -> compact fingerprint (never retain a second copy of every metadata record)
  const itemDetailsRefs = new Map(); // detect cachedDetails replacement before records cross into the IDB worker
  let activeFolderUri = "";
  let activeFolderSnapshots = 0;
  let folderWriteQueue = Promise.resolve();
  let pendingFolderSync = null;
  let folderSyncDrain = null;

  function snapshotFingerprint(value) {
    let first = 0x811c9dc5, second = 0x9e3779b9;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ (code + index), 0x85ebca6b);
    }
    return `${value.length}:${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
  }
  const SNAPSHOT_FULL_DETAILS_LIMIT = 1500;
  async function writeItemSnapshots(rows, plugin, { includeDetails = true } = {}) {
    const saved = [];
    for (let offset = 0; offset < rows.length; offset += 16) {
      const batch = await Promise.all(rows.slice(offset, offset + 16).map(async item => {
        const id = String(item.id), snapshot = includeDetails ? await detailedItem(item) : item, portable = portableItem(snapshot);
        // The encrypted per-title store is a recovery index for very large
        // libraries. Keep those rows small; full details remain in IndexedDB,
        // the portable folder database and exports, and can be fetched again
        // if those primary stores need recovery.
        if (!includeDetails) delete portable.cachedDetails;
        const data = JSON.stringify(portable);
        return { id, data, fingerprint: snapshotFingerprint(data) };
      }));
      const changed = batch.filter(row => itemSnapshots.get(row.id) !== row.fingerprint);
      await Promise.all(changed.map(row => plugin.setItem({ id: row.id, data: row.data })));
      saved.push(...batch.map(row => [row.id, row.fingerprint]));
    }
    return saved;
  }
  async function deleteItemSnapshots(ids, plugin) {
    for (let offset = 0; offset < ids.length; offset += 64) {
      await Promise.all(ids.slice(offset, offset + 64).map(id => plugin.deleteItem({ id: String(id) })));
    }
  }

  function discardRemovedFields(data) {
    delete data.preferences.defaultCategory;
    return data;
  }

  // With IndexedDB healthy, localStorage keeps only the small boot-time mirror
  // (preferences + history); games live in IndexedDB.
  let idbHealthy = Boolean(window.SplitAppIDB);
  function writeMirror(data) {
    const mirror = idbHealthy ? { ...data, items: [] } : data;
    try { localStorage.setItem(storageKey, JSON.stringify(mirror)); }
    catch (error) { console.warn("Could not write the local mirror", error); }
  }

  function readMirror() {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    }
    catch (_) { return {}; }
  }

  function itemDirectoryName(item) {
    const id = String(item?.id || "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 100);
    return id || `item_${String(item?.title || "untitled").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 70)}`;
  }

  function categoryFolderName(item) { return item?.category === "series" ? "series" : "movies"; }
  function itemSourceFolderName(item) {
    const raw = String(item?.metadataSource || item?.source || "manual").trim().toLowerCase();
    return raw.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "manual";
  }
  // A pack pays off when a title has several pictures (a series: poster, backdrop, many stills). A one-picture title (most movies)
  // would only gain two extra files and no faster read, so it keeps its single image file and gets no pack.
  const MIN_PACK_FILES = 3;
  function itemFolderPath(item) {
    return [folderTreeName, categoryFolderName(item), itemSourceFolderName(item), itemDirectoryName(item)];
  }
  function itemFolderIndexKey(item) { return `${categoryFolderName(item)}/${itemSourceFolderName(item)}/${itemDirectoryName(item)}`; }
  function categoryFolderKind(name) { return name === "shows" || name === "series" ? "series" : name === "movies" ? "movie" : ""; }

  // Accept both the old category/<title> tree and the new category/<source>/<title> tree.
  async function listCategoryItemFolders(plugin, directory) {
    const children = (await plugin.listFiles({ uri: directory.uri }))?.files || [];
    const rows = [];
    for (const child of children.filter(file => file.uri)) {
      const childFiles = (await plugin.listFiles({ uri: child.uri }))?.files || [];
      // A title folder can be left with only its artwork when an earlier sync
      // was interrupted before writing index.json. Recognize it as a title so
      // syncFolderTree can rebuild the index and relink those stable filenames.
      const hasIndex = childFiles.some(file => file.name === "index.json" && file.uri);
      const hasArtwork = childFiles.some(file => file.uri && (isArtworkFileName(file.name) || file.name === "art.pack"));
      if (hasIndex || hasArtwork) {
        rows.push({ folder: child, files: childFiles, categoryName: directory.name, sourceName: "", legacy: true });
        continue;
      }
      for (const titleFolder of childFiles.filter(file => file.uri)) {
        const files = (await plugin.listFiles({ uri: titleFolder.uri }))?.files || [];
        rows.push({ folder: titleFolder, files, categoryName: directory.name, sourceName: child.name, sourceFolder: child, legacy: false });
      }
    }
    return rows;
  }

  function portableItem(item, { includeImageData = false } = {}) {
    const copy = { ...item };
    if (!includeImageData) {
      delete copy.localThumbnailData;
      delete copy.localPortraitData;
      delete copy.localLandscapeData;
      delete copy.localImageData;
    }
    // Image bytes belong in adjacent files in the selected folder. Provider
    // detail payloads can contain data URLs several levels below `image`; strip
    // those too so database.json and index.json stay small and portable.
    const imageKey = /(image|thumbnail|backdrop|cover|poster|artwork)/i;
    const stripInlineImages = value => {
      if (Array.isArray(value)) return value.map(stripInlineImages);
      if (!value || typeof value !== "object") return value;
      const result = {};
      for (const [key, child] of Object.entries(value)) {
        if (!includeImageData && imageKey.test(key) && typeof child === "string" && /^data:image\//i.test(child)) {
          result[key] = "";
        } else {
          result[key] = stripInlineImages(child);
        }
      }
      return result;
    };
    Object.assign(copy, stripInlineImages(copy));
    // Cast is a live source view: keep it in the current in-memory response only.
    // Persist the overview and complete episode/season guide for offline use, but
    // never serialize people records (including nested raw provider payloads).
    if (copy.facts) {
      copy.facts = { ...copy.facts };
      delete copy.facts.cast;
    }
    if (copy.cachedDetails) {
      copy.cachedDetails = { ...copy.cachedDetails };
      delete copy.cachedDetails.raw;
      if (copy.cachedDetails.facts) {
        copy.cachedDetails.facts = { ...copy.cachedDetails.facts };
        delete copy.cachedDetails.facts.cast;
      }
      if (Array.isArray(copy.cachedDetails.sections)) {
        copy.cachedDetails.sections = copy.cachedDetails.sections
          // Keep an empty placeholder in the same section slot. localImageFiles
          // may still contain legacy positional paths, and removing people
          // sections would shift every following season's image indexes.
          .map(section => !section ? section
            : section.kind === "people" || /^(cast|characters|staff|crew|people|guest cast|guest crew)(?:\b|\s)/i.test(section.title || "")
              ? { ...section, items: [] }
              : section.kind === "episodes" ? { ...section, items: (section.items || []).map(({ raw, ...episode }) => episode) } : section);
      }
      if (Array.isArray(copy.cachedDetails.fields)) copy.cachedDetails.fields = copy.cachedDetails.fields.filter(field => !/^cast|^actors?$/i.test(String(field?.label || "").trim()));
    }
    // A cover the user uploaded has no other copy, so it stays in the database.
    if (!includeImageData && /^data:image\//i.test(item.image || "")) copy.image = item.uploadedCover ? item.image : "";
    return copy;
  }

  function hasPersistedCast(item) {
    const details = item?.cachedDetails;
    if (Array.isArray(item?.facts?.cast) && item.facts.cast.length) return true;
    if (!details) return false;
    if (details.raw != null || (Array.isArray(details.facts?.cast) && details.facts.cast.length)) return true;
    if ((details.fields || []).some(field => /^cast|^actors?$/i.test(String(field?.label || "").trim()))) return true;
    return (details.sections || []).some(section => ((section?.kind === "people" || /^(cast|characters|staff|crew|people|guest cast|guest crew)(?:\b|\s)/i.test(section?.title || "")) && (section.items || []).length > 0) || (section?.kind === "episodes" && (section.items || []).some(row => row?.raw != null)));
  }

  // Settings → Metadata & Storage → Image storage: "all" saves every image, "posters" only covers and backdrops, "online" none.
  let imageStorage = "all";
  function setImageStorage(mode) { imageStorage = ["all", "posters", "online"].includes(mode) ? mode : "all"; }
  // Artwork storage settings (Settings -> Storage): which files hold the artwork in the selected folder, and how large pictures are
  // kept. "images" = per-picture files only, "packs" = one pack per title (the poster thumbnail stays a file), "both" = both.
  let artworkFormat = "both", artworkMaxEdge = 500;
  function setArtworkFormat(value) { artworkFormat = ["images", "packs", "both"].includes(value) ? value : "both"; }
  function setArtworkMaxEdge(value) { const edge = Number(value); artworkMaxEdge = [500, 800, 1000, 1280].includes(edge) ? edge : 500; }
  // Posters and list art stay at the standard size; backdrops, screenshots and gallery pictures follow the chosen size.
  const artworkEdgeFor = candidate => candidate?.paths?.some(path => path.length === 1 && path[0] === "image") ? 342 : artworkMaxEdge;
  function collectImageCandidates(item) {
    if (imageStorage === "online") return [];
    const candidates = collectAllImageCandidates(item);
    return imageStorage === "posters" ? candidates.filter(candidate => candidate.paths.some(path => !path.includes("sections"))) : candidates;
  }
  function collectAllImageCandidates(item) {
    const candidates = [];
    const bySource = new Map();
    const add = (path, source) => {
      if (typeof source !== "string" || !source) return;
      if (!/^https?:\/\//i.test(source) && !/^data:image\//i.test(source)) return;
      let candidate = bySource.get(source);
      if (!candidate) {
        candidate = { source, paths: [] };
        bySource.set(source, candidate);
        candidates.push(candidate);
      }
      if (!candidate.paths.some(existing => existing.length === path.length && existing.every((part, index) => part === path[index]))) candidate.paths.push(path);
    };
    const customPoster = /^https?:\/\//i.test(String(item.customCover || "")) ? item.customCover : "";
    add(["image"], customPoster || item.image || item.cachedDetails?.portraitImage || item.localPortraitData || item.localThumbnailData);
    add(["backdrop"], item.localLandscapeData || item.backdrop || item.cachedDetails?.landscapeImage || item.cachedDetails?.backgroundImage);
    const imageKey = /(image|thumbnail|backdrop|cover|poster|artwork)/i;
    const visit = (value, path = []) => {
      if (Array.isArray(value)) {
        value.forEach((entry, index) => visit(entry, [...path, index]));
        return;
      }
      if (!value || typeof value !== "object") return;
      Object.entries(value).forEach(([key, child]) => {
        if (["localThumbnailData", "localPortraitData", "localLandscapeData", "localImageData", "localImageFiles"].includes(key)) return;
        const childPath = [...path, key];
        if (key === "image" && path.length === 0) return;
        if (typeof child === "string" && imageKey.test(key)) {
          add(childPath, child);
          // Section indexes change when optional cast/people sections are
          // omitted from portable folder backups. Persist a second, stable key
          // for episode art so offline season rows survive that compaction.
          if (key === "image" && path[0] === "cachedDetails" && path[1] === "sections" && path[3] === "items") {
            const section = item.cachedDetails?.sections?.[Number(path[2])];
            const episode = section?.kind === "episodes" ? section.items?.[Number(path[4])] : null;
            if (episode?.id != null) add(["cachedDetails", "episodesById", String(episode.id), "image"], child);
          }
        }
        else if (child && typeof child === "object") visit(child, childPath);
      });
    };
    visit(item);
    return candidates;
  }
  const imageHash = value => {
    const text = String(value || ""); let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    return `${text.length}:${(hash >>> 0).toString(16)}`;
  };
  const artworkFolderId = uri => uri ? String(uri) : "";
  const trimPersistedArtworkForFolder = async uri => {
    if (!uri || uri !== activeFolderUri) return 0;
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    try {
      const grant = await plugin?.hasPersistedFolder?.({ uri });
      if (!grant?.valid) { if (activeFolderUri === uri) activeFolderUri = ""; return 0; }
    } catch (_) { return 0; }
    const folderId = artworkFolderId(uri);
    return folderId ? await window.SplitAppIDB?.trimDetailArtwork?.(4000, 192 * 1024 * 1024, folderId) || 0 : 0;
  };
  const imageCacheRef = (item, path, source) => ({ key: `${String(item.id)}:image:${imageHash(JSON.stringify(path))}`, sig: imageHash(source) });

  function itemFingerprint(item) {
    // Portable JSON deliberately omits inline image bytes. Include their
    // sources separately so replacing an uploaded cover (whose `image` field
    // is also stripped from JSON) invalidates the folder mirror hash.
    const value = JSON.stringify({
      item: portableItem(item),
      images: collectImageCandidates(item).map(candidate => ({ paths: candidate.paths, source: candidate.source }))
    });
    let first = 0x811c9dc5, second = 0x9e3779b9;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ (code + index), 0x85ebca6b);
    }
    return `${value.length}:${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
  }

  function folderIndexItem(item) {
    const copy = portableItem(item);
    if (copy.cachedDetails && !copy.cachedDetails.compact) copy.cachedDetails = window.SplitAppIDB?.compactDetails?.(copy.cachedDetails) || copy.cachedDetails;
    return copy;
  }
  function hasSavedArtwork(item) {
    if (item?.thumbnailPath || (Array.isArray(item?.localImageFiles) && item.localImageFiles.length)) return true;
    return [item?.localThumbnailData, item?.localPortraitData, item?.localLandscapeData, item?.localImageData, item?.image, item?.backdrop]
      .some(value => typeof value === "string" && /^data:image\//i.test(value));
  }

  function imageFingerprint(candidates) {
    const value = JSON.stringify(candidates.map(candidate => ({ paths: candidate.paths, source: candidate.source })));
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
    return `${value.length}:${(hash >>> 0).toString(16)}`;
  }

  // One pack writer: every pack append / migrate runs through this queue, one at a time, so sync, open and the Artwork page never interleave writes.
  let packWriterTail = Promise.resolve();
  function packWriter(task) {
    const run = packWriterTail.then(task, task);
    packWriterTail = run.catch(() => {});
    return run;
  }
  function artworkExtension(mimeType) {
    const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
    return ({ "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/avif": "avif", "image/gif": "gif" })[mime] || "bin";
  }
  function artworkMimeType(fileName) {
    const extension = String(fileName || "").split(".").pop().toLowerCase();
    return ({ webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", avif: "image/avif", gif: "image/gif" })[extension] || "application/octet-stream";
  }
  // File names come from the picture's source URL, not its list position, so a refreshed episode list never shifts them.
  function artworkStem(candidate) {
    if (candidate.paths.some(path => path.length === 1 && path[0] === "image")) return ".thumbnail";
    let hash = 0x811c9dc5;
    const text = String(candidate.source || "");
    for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193) >>> 0; }
    return `.image-${hash.toString(16).padStart(8, "0")}`;
  }
  function isArtworkFileName(name) { return name === "art.pack" || /^\.(?:thumbnail|image-[0-9a-f]+)(?:\.[a-z0-9]+)?$/i.test(String(name || "")); }
  function isThumbnailFileName(name) { return /^\.thumbnail(?:\.[a-z0-9]+)?$/i.test(String(name || "")); }

  function relinkExistingArtwork(candidates, files) {
    const localImageFiles = [];
    for (const [candidateIndex, candidate] of candidates.entries()) {
      const stem = artworkStem(candidate);
      const savedFile = files.find(file => file.uri && file.name.startsWith(`${stem}.`) && isArtworkFileName(file.name));
      if (savedFile) localImageFiles.push({ paths: candidate.paths, fileName: savedFile.name, mimeType: artworkMimeType(savedFile.name) });
    }
    return localImageFiles;
  }

  async function recoverArtworkOnlyFolder(item, plugin, folder, files) {
    if (!item?.id || !plugin?.readBinaryFile || !folder?.uri) return null;
    const index = files.find(file => file.name === "index.json" && file.uri);
    if (index) return null;
    const artworkFiles = files.filter(file => file.uri && isArtworkFileName(file.name));
    if (!artworkFiles.length) return null;
    const candidates = collectImageCandidates(item);
    const refs = relinkExistingArtwork(candidates, artworkFiles);
    if (!refs.length) return null;
    const complete = refs.length === candidates.length;
    if (complete) {
      item.localImageFiles = refs;
      const thumbnail = refs.find(ref => isThumbnailFileName(ref.fileName));
      item.thumbnailPath = thumbnail ? `${itemFolderPath(item).join("/")}/${thumbnail.fileName}` : "";
      item.thumbnailMime = thumbnail?.mimeType || "";
      try {
        await plugin.writeNestedFile({ uri: folder.uri, fileName: "index.json", content: JSON.stringify(folderIndexItem(item)) });
      } catch (_) {}
    }
    return refs;
  }

  function hasCompleteArtworkRefs(refs, candidates) {
    if (!Array.isArray(refs) || !Array.isArray(candidates) || refs.length !== candidates.length) return false;
    const fileNames = new Set();
    const pathKey = paths => JSON.stringify((Array.isArray(paths) ? paths : [])
      .map(path => Array.isArray(path) ? path.map(String) : [])
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
    return refs.every((ref, index) => {
      const fileName = String(ref?.fileName || "");
      if (!fileName || fileNames.has(fileName) || pathKey(ref.paths) !== pathKey(candidates[index]?.paths)) return false;
      fileNames.add(fileName);
      return true;
    });
  }

  function readFolderImageHashes(uri) {
    try {
      const value = JSON.parse(localStorage.getItem(folderImageHashKey) || "{}");
      return value && typeof value === "object" && value[uri] && typeof value[uri] === "object" ? value[uri] : {};
    } catch (_) { return {}; }
  }

  function folderArchiveFingerprint(data) {
    // Incremental hash: the whole library is never turned into one string.
    let hash = 0x811c9dc5, length = 0;
    const feed = value => { length += value.length; for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193); };
    feed(String(folderLayoutMarker));
    for (const item of data.items || []) feed(`${String(item?.id || "")}:${itemFingerprint(item)};`);
    feed(JSON.stringify(Array.isArray(data.history) ? data.history : []));
    feed(JSON.stringify(data.preferences && typeof data.preferences === "object" ? data.preferences : {}));
    return `${length}:${(hash >>> 0).toString(16)}`;
  }

  function portableData(data) {
    return {
      items: Array.isArray(data.items) ? data.items.map(portableItem) : [],
      history: Array.isArray(data.history) ? data.history : [],
      preferences: withoutSecrets(data.preferences && typeof data.preferences === "object" ? data.preferences : {})
    };
  }

  // The browser keeps a trimmed copy of saved details (localStorage is small); the Android database and folder keep everything.
  function trimDetails(details) {
    if (!details || !Array.isArray(details.sections)) return details;
    const limit = { screenshots: 6 };
    const sections = details.sections.filter(section => !/^(posters|you might also like|cast|characters|staff|crew|people|guest cast|guest crew)(?:\b|\s)/i.test(section.title || "") && section.kind !== "people").map(section => {
      const key = Object.keys(limit).find(name => new RegExp(`^${name}`, "i").test(section.title || ""));
      if (key) return { ...section, items: section.items.slice(0, limit[key]) };
      return section;
    });
    const copy = { ...details, sections, trimmed: true };
    delete copy.raw;
    if (copy.facts) { copy.facts = { ...copy.facts }; delete copy.facts.cast; }
    if (Array.isArray(copy.fields)) copy.fields = copy.fields.filter(field => !/^cast|^actors?$/i.test(String(field?.label || "").trim()));
    return copy;
  }
  function browserData(data) {
    return {
      items: Array.isArray(data.items) ? data.items.map(item => {
        const copy = { ...item };
        delete copy.localImageData;
        delete copy.localThumbnailData;
        if (copy.cachedDetails) copy.cachedDetails = trimDetails(copy.cachedDetails);
        if (copy.facts) { copy.facts = { ...copy.facts }; delete copy.facts.cast; }
        delete copy.localPortraitData;
        delete copy.localLandscapeData;
        return copy;
      }) : [],
      history: Array.isArray(data.history) ? data.history : [],
      preferences: data.preferences && typeof data.preferences === "object" ? data.preferences : {}
    };
  }

  function readFolderHashes(uri) {
    try {
      const value = JSON.parse(localStorage.getItem(folderItemHashKey) || "{}");
      return value && typeof value === "object" && value[uri] && typeof value[uri] === "object" ? value[uri] : {};
    } catch (_) { return {}; }
  }

  async function listFolderTreeItems(uri, { hydrate = true } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!uri || !plugin?.listFiles) return [];
    const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
    const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
    if (!tree) return [];
    const treeFiles = (await plugin.listFiles({ uri: tree.uri }))?.files || [];
    const categoryDirs = treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri);
    if (!categoryDirs.length) return [];
    const gameFolders = (await Promise.all(categoryDirs.map(directory => listCategoryItemFolders(plugin, directory)))).flat();
    const queue = gameFolders.filter(row => row.folder?.uri);
    const items = [];
    let queueIndex = 0;
    const worker = async () => {
      while (queueIndex < queue.length) {
        const row = queue[queueIndex++], folder = row.folder;
        try {
          const files = row.files || (await plugin.listFiles({ uri: folder.uri }))?.files || [];
          const index = files.find(file => file.name === "index.json" && file.uri);
          if (!index) continue;
          const parsed = JSON.parse((await plugin.readFile({ uri: index.uri })).content || "{}");
          if (!parsed || typeof parsed !== "object" || parsed.id == null) continue;
          const item = parsed;
          if (item.cachedDetails && !item.cachedDetails.compact) item.cachedDetails = window.SplitAppIDB?.compactDetails?.(item.cachedDetails) || item.cachedDetails;
          if (hydrate && typeof item.thumbnailPath === "string" && item.thumbnailPath) {
            const thumbnailName = item.thumbnailPath.split("/").pop();
            const thumbnail = files.find(file => file.name === thumbnailName && file.uri);
            if (thumbnail && plugin.readBinaryFile) {
              try {
                const { base64Content } = await plugin.readBinaryFile({ uri: thumbnail.uri, maxBytes: 16 * 1024 * 1024 });
                if (base64Content) {
                  const binary = atob(base64Content), bytes = new Uint8Array(binary.length);
                  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                  const blob = new Blob([bytes], { type: item.thumbnailMime || "image/webp" });
                  item.localPortraitData = item.localThumbnailData = folderImageUrl(`${String(item.id)}:p`, String(item.localImageFingerprint || item.thumbnailPath || ""), blob);
                }
              } catch (error) { console.warn(`Could not read local artwork for ${item.title || item.id}`, error); }
            }
          }
          items.push(item);
        } catch (error) { console.warn(`Could not read ScreenMark item folder ${folder.name}`, error); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
    const byId = new Map();
    items.forEach(item => { const key = String(item.id), old = byId.get(key); if (!old || (Number(item.updatedAt) || 0) > (Number(old.updatedAt) || 0)) byId.set(key, item); });
    return [...byId.values()];
  }

  // Listing the movie/show folders through Android's storage framework is slow (one call per
  // directory level, especially for large libraries), and every artwork batch used to repeat it. Cache the
  // index for a short time and drop it whenever we write to the folder.
  let gamesIndexCache = null;
  const parentListings = new Map();
  function invalidateGamesIndex() { gamesIndexCache = null; parentListings.clear(); }
  function getGamesIndex(plugin, uri) {
    if (gamesIndexCache && gamesIndexCache.uri === uri && Date.now() - gamesIndexCache.at < 600000) return gamesIndexCache.promise;
    const promise = (async () => {
      const root = (await plugin.listFiles({ uri }))?.files || [];
      const tree = root.find(file => file.name === folderTreeName && file.uri);
      const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
      const categoryDirs = treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri);
      const entries = (await Promise.all(categoryDirs.map(directory => listCategoryItemFolders(plugin, directory)))).flat();
      const index = new Map();
      entries.forEach(row => {
        const { folder, categoryName, sourceName, legacy } = row;
        if (!folder?.uri) return;
        const kind = categoryFolderKind(categoryName), category = kind === "series" ? "series" : kind === "movie" ? "movies" : "titles";
        if (sourceName && !legacy) index.set(`${category}/${sourceName}/${folder.name}`, folder);
        else {
          index.set(`${categoryName}/${folder.name}`, folder);
          if (kind) index.set(`${category}/${folder.name}`, folder);
          if (categoryName === "titles") { index.set(`titles/${folder.name}`, folder); index.set(folder.name, folder); }
        }
      });
      return index;
    })();
    gamesIndexCache = { uri, at: Date.now(), promise };
    promise.then(() => { if (gamesIndexCache?.promise === promise) gamesIndexCache.ready = true; }, () => { if (gamesIndexCache?.promise === promise) gamesIndexCache = null; });
    return promise;
  }

  // Resolve one current-layout title folder by its known path. Detail views
  // should not enumerate every provider/category folder just to open one image.
  async function findItemFolder(plugin, uri, item) {
    // Fast path: the cached folder index already knows the current layout's folder, so skip listing every level (slow on large libraries).
    // Only when that index is already built: building it lists every title folder, which takes minutes on a slow device and used to
    // hold up opening a single title.
    if (gamesIndexCache?.ready && gamesIndexCache.uri === uri) { try { const quick = (await gamesIndexCache.promise).get(itemFolderIndexKey(item)); if (quick?.uri) return quick; } catch (_) {} }
    // Walk the known path instead: three short listings (the parent listings are reused for a minute), not one per title.
    const listParent = async directoryUri => {
      const hit = parentListings.get(directoryUri);
      if (hit && Date.now() - hit.at < 60000) return hit.files;
      const files = (await plugin.listFiles({ uri: directoryUri }))?.files || [];
      parentListings.set(directoryUri, { at: Date.now(), files });
      return files;
    };
    const root = await listParent(uri);
    let directory = root.find(file => file.name === folderTreeName && file.uri);
    if (directory) {
      for (const name of itemFolderPath(item).slice(1)) {
        const entries = await listParent(directory.uri);
        directory = entries.find(file => file.name === name && file.uri);
        if (!directory) break;
      }
      if (directory?.uri) return directory;
    }
    // Older folder layouts do not include the metadata-source directory.
    const folders = await getGamesIndex(plugin, uri);
    const id = itemDirectoryName(item), category = categoryFolderName(item);
    return folders.get(itemFolderIndexKey(item)) || folders.get(`${category}/${id}`)
      || folders.get(`${category === "series" ? "shows" : "movies"}/${id}`)
      || folders.get(`titles/${id}`) || folders.get(id) || null;
  }

  // Fills in object URLs for saved folder artwork without retaining base64 data URLs on every library row.
  async function hydrateThumbnails(items, onBatch) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!Array.isArray(items) || !plugin?.listFiles || !plugin?.readBinaryFile) return 0;
    const uri = await getFolderUri({ prompt: false });
    if (!uri) return 0;
    const hasLocalUrl = value => Boolean(value) && (!/^blob:/i.test(String(value)) || isFolderImageUrlAvailable(value));
    const queue = items.filter(item => isLibraryItem(item) && ((!hasLocalUrl(item.localPortraitData) && !hasLocalUrl(item.localThumbnailData)) || (!hasLocalUrl(item.localLandscapeData) && (item.backdrop || item.cachedDetails?.landscapeImage))) && (item.thumbnailPath || item.posterBackfill || (Array.isArray(item.localImageFiles) && item.localImageFiles.length)));
    let done = 0;
    let queueIndex = 0;
    const worker = async () => {
      while (queueIndex < queue.length) {
        const item = queue[queueIndex++], id = itemDirectoryName(item), category = categoryFolderName(item);
        let folder = null;
        try { folder = await findItemFolder(plugin, uri, item); } catch (_) {}
        if (!folder) continue;
        try {
          const files = (await plugin.listFiles({ uri: folder.uri }))?.files || [];
          const name = item.thumbnailPath ? String(item.thumbnailPath).split("/").pop() : ".thumbnail";
          // A title saved without a .thumbnail file still gets a list poster from its first saved picture.
          const thumbnail = files.find(file => file.name === name && file.uri) || (item.posterBackfill ? files.find(file => /^\.thumbnail\.\w+$/i.test(file.name) && file.uri) || files.find(file => /^\.image-0\.\w+$/i.test(file.name) && file.uri) : null);
          const { base64Content } = thumbnail ? await plugin.readBinaryFile({ uri: thumbnail.uri, maxBytes: 16 * 1024 * 1024 }) : {};
          if (base64Content) {
            const binary = atob(base64Content), bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
            const blob = new Blob([bytes], { type: item.thumbnailMime || "image/webp" });
            const key = `${String(item.id)}:p`, sig = String(item.localImageFingerprint || item.thumbnailPath || item.customCover || item.image || "");
            item.localPortraitData = item.localThumbnailData = folderImageUrl(key, sig, blob);
          }
          const landscapeRef = (Array.isArray(item.localImageFiles) ? item.localImageFiles : []).find(image => (Array.isArray(image?.paths) ? image.paths : []).some(path => Array.isArray(path) && path.some(part => /backdrop|landscapeImage|backgroundImage/i.test(String(part)))));
          if (landscapeRef) {
            const landscapeFile = files.find(file => file.name === landscapeRef.fileName && file.uri);
            const landscape = landscapeFile ? await plugin.readBinaryFile({ uri: landscapeFile.uri, maxBytes: 16 * 1024 * 1024 }) : {};
            if (landscape.base64Content) {
              const binary = atob(landscape.base64Content), bytes = new Uint8Array(binary.length);
              for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
              const blob = new Blob([bytes], { type: landscapeRef.mimeType || "image/webp" });
              const key = `${String(item.id)}:l`, sig = String(item.localImageFingerprint || item.thumbnailPath || item.customCover || item.image || "");
              item.localLandscapeData = folderImageUrl(key, sig, blob);
            }
          }
          if (base64Content || item.localLandscapeData) { done += 1; if (done % 6 === 0) onBatch?.(done); }
        } catch (error) { console.warn(`Could not read saved artwork for ${item.title || item.id}`, error); }
      }
    };
    const lowMemory = Boolean(window.Capacitor?.isNativePlatform?.())
      || (Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 2);
    await Promise.all(Array.from({ length: lowMemory ? 2 : 4 }, () => worker()));
    return done;
  }

  function artworkSignatureKey(source) {
    try {
      const url = new URL(String(source));
      if (!/(^|\.)tvmaze\.com$/i.test(url.hostname)) return url.href;
      url.pathname = url.pathname.replace(/(\/uploads\/images\/)[^/]+(\/)/i, "$1:variant:$2");
      return url.href;
    } catch (_) { return String(source); }
  }

  function artworkSignatureVariants(source) {
    const value = String(source), variants = new Set([value]);
    const match = value.match(/^(https?:\/\/(?:[^/]+\.)?tvmaze\.com\/uploads\/images\/)([^/]+)(\/.*)$/i);
    if (match) for (const size of ["original_untouched", "medium_portrait", "medium_landscape"]) variants.add(`${match[1]}${size}${match[3]}`);
    return [...variants];
  }

  async function loadItemImages(item, options = {}) {
    // Details can be compacted in the live library while the full episode
    // guide remains in IndexedDB. Recover it before resolving an episode URL
    // against the per-title folder, especially for legacy artwork-only folders.
    if (item?.cachedDetails?.compact && typeof detailedItem === "function") item = await detailedItem(item);
    // The title in the list can hold a shortened episode list that is not marked compact. A lookup for an episode still or a gallery
    // picture needs the stored full guide, otherwise those pictures are unknown here and their tiles stay empty.
    if (!options.cacheOnly && !options.coreOnly && item?.id != null && window.SplitAppIDB?.getDetails) {
      try { const full = await window.SplitAppIDB.getDetails(item.id); if (full && !full.compact && JSON.stringify(full.sections || "").length > JSON.stringify(item.cachedDetails?.sections || "").length) item = { ...item, cachedDetails: full }; } catch (_) {}
    }
    const result = {};
    const onlySource = typeof options.source === "string" ? options.source : "";
    const onlySources = new Set(Array.isArray(options.sources) ? options.sources.map(String) : []);
    const hasSourceFilter = Boolean(onlySource || onlySources.size);
    let artworkEntries = [];
    const cached = new Map();
    let folderPlugin = null, folderUri = "", folderFiles = [], folder = null;
    const referencedPaths = new Set((Array.isArray(item?.localImageFiles) ? item.localImageFiles : [])
      .flatMap(ref => Array.isArray(ref?.paths) ? ref.paths : [])
      .map(path => JSON.stringify((Array.isArray(path) ? path : []).map(String))));
    const missingArtworkRefs = !options.cacheOnly && collectAllImageCandidates(item).some(candidate => candidate.paths.some(path => !referencedPaths.has(JSON.stringify(path.map(String)))));
    // A non-empty root list can still be stale or incomplete (for example it
    // can contain gallery files but omit `.thumbnail.webp`). Read the title
    // index whenever any current image path is missing from those references.
    const needFolderRefs = !options.cacheOnly && (hasSourceFilter || missingArtworkRefs || !Array.isArray(item?.localImageFiles) || !item.localImageFiles.length);
    if (needFolderRefs) {
      if (item?.cachedDetails?.compact && typeof detailedItem === "function") item = await detailedItem(item);
      folderPlugin = window.Capacitor?.Plugins?.BackupFolder;
      folderUri = await getFolderUri({ prompt: false });
      if (folderUri && folderPlugin?.listFiles) {
        folder = await findItemFolder(folderPlugin, folderUri, item);
        folderFiles = folder ? (await folderPlugin.listFiles({ uri: folder.uri }))?.files || [] : [];
        const index = folderFiles.find(file => file.name === "index.json" && file.uri);
        if (index && folderPlugin.readFile) {
          try {
            const saved = JSON.parse((await folderPlugin.readFile({ uri: index.uri }))?.content || "null");
            if (saved && String(saved.id) === String(item.id)) {
              // The folder's per-title index keeps only a short episode list; never let it replace a fuller guide already in hand.
              const sectionSize = details => JSON.stringify(details?.sections || "").length;
              if (!item.cachedDetails || !saved.cachedDetails || sectionSize(saved.cachedDetails) >= sectionSize(item.cachedDetails)) item.cachedDetails = saved.cachedDetails || item.cachedDetails;
              item.image ||= saved.image || "";
              item.backdrop ||= saved.backdrop || "";
              item.customCover ||= saved.customCover || "";
              // The per-title index is the source of truth for filenames in
              // this folder. The root database can keep older image-N links
              // after an artwork reindex, so refresh even non-empty refs.
              if (Array.isArray(saved.localImageFiles)) item.localImageFiles = saved.localImageFiles;
              if (Object.prototype.hasOwnProperty.call(saved, "thumbnailPath")) item.thumbnailPath = saved.thumbnailPath || "";
              if (Object.prototype.hasOwnProperty.call(saved, "thumbnailMime")) item.thumbnailMime = saved.thumbnailMime || "";
              if (Object.prototype.hasOwnProperty.call(saved, "localImageFingerprint")) item.localImageFingerprint = saved.localImageFingerprint || "";
              if (item?.cachedDetails?.compact && saved.cachedDetails && !saved.cachedDetails.compact) item.cachedDetails = saved.cachedDetails;
            }
          } catch (_) {}
        }
      }
    }
    const isCoreArt = entry => entry.key.endsWith(":p") || entry.paths.some(path => path.some(part => /backdrop|landscapeImage|backgroundImage/i.test(String(part))));
    const isEpisodeStill = entry => entry.kind === "episode";
    artworkEntries = artworkCacheEntries(item).filter(entry => {
      if (onlySource && entry.signature !== onlySource || onlySources.size && !onlySources.has(entry.signature)) return false;
      if (options.coreOnly) return isCoreArt(entry);
      if (options.skipCore && isCoreArt(entry)) return false;
      if (options.skipEpisodeStills && isEpisodeStill(entry)) return false;
      return true;
    });
    // Blobs are keyed through artworkCacheEntries in the thumbs store. The
    // separate `images` store is only a URL catalog, not the image Blob cache.
    const refs = artworkEntries.flatMap(entry => entry.paths.map(path => ({ path, candidate: entry, key: entry.key, stableKey: entry.stableKey, sig: entry.signature })));
    const cachedBySignature = new Map();
    if (artworkEntries.length && window.SplitAppIDB?.getDetailArtwork) {
      try {
        const hits = await window.SplitAppIDB.getDetailArtwork(artworkEntries.map(entry => [entry.stableKey, entry.signature]));
        hits.forEach(([key, blob]) => cached.set(key, blob));
      } catch (error) { console.warn(`Could not read saved detail artwork for ${item.title || item.id}`, error); }
    }
    if (refs.length && window.SplitAppIDB?.getThumbs) {
      try {
        const hits = await window.SplitAppIDB.getThumbs(artworkEntries.map(entry => [entry.key, entry.cacheSignature || entry.signature]));
        hits.forEach(([key, blob]) => cached.set(key, blob));
        const missing = artworkEntries.filter(entry => !cached.has(entry.stableKey) && !cached.has(entry.key));
        if (missing.length && window.SplitAppIDB.getThumbsBySignature) {
          const lookupSignatures = [...new Set(missing.flatMap(entry => artworkSignatureVariants(entry.signature)))];
          const signatureHits = await window.SplitAppIDB.getThumbsBySignature(lookupSignatures);
          signatureHits.forEach(([signature, blob]) => cachedBySignature.set(artworkSignatureKey(signature), blob));
        }
        const recovered = new Map(), base64ByBlob = new Map();
        const resolvedRefs = refs.map(ref => ({ ref, blob: cached.get(ref.stableKey) || cached.get(ref.key) || cachedBySignature.get(artworkSignatureKey(ref.sig)) })).filter(row => row.blob);
        // Several paths can point at one cached image. Convert each unique
        // Blob once and keep only a small number of conversions in flight so
        // profile-cover never serializes a whole episode gallery at once.
        for (let offset = 0; offset < resolvedRefs.length; offset += 8) {
          await Promise.all(resolvedRefs.slice(offset, offset + 8).map(async ({ ref, blob }) => {
            if (!base64ByBlob.has(blob)) base64ByBlob.set(blob, blobAsBase64(blob));
            if (!cached.has(ref.stableKey)) recovered.set(ref.stableKey, [ref.stableKey, ref.sig, blob, ref.candidate.itemId]);
            const dataUrl = `data:${blob.type || "image/webp"};base64,${await base64ByBlob.get(blob)}`;
            if (!result[`imageUrl:${ref.candidate.signature}`]) result[`imageUrl:${ref.candidate.signature}`] = dataUrl;
            if (!result[ref.path.join(".")]) result[ref.path.join(".")] = dataUrl;
          }));
        }
        if (recovered.size && window.SplitAppIDB.putDetailArtwork) await window.SplitAppIDB.putDetailArtwork([...recovered.values()]);
      } catch (error) { console.warn(`Could not read cached artwork for ${item.title || item.id}`, error); }
    }
    // Let the detail screen paint its cover/backdrop before gallery conversion.
    // Episode stills use the Blob URL hydrator, avoiding a large base64 copy here.
    if (options.coreOnly) return result;
    const episodeRows = (options.skipEpisodeStills ? [] : (item?.cachedDetails?.sections || []).filter(section => section?.kind === "episodes").flatMap(section => section.items || []))
      .filter(episode => episode?.id != null && /^https:\/\//i.test(String(episode.image || "")) && (!onlySource || episode.image === onlySource) && (!onlySources.size || onlySources.has(String(episode.image || ""))));
    if (episodeRows.length && window.SplitAppIDB?.getThumbs) {
      const unique = new Map(episodeRows.map(episode => [String(episode.id), episode]));
      const pairs = [...unique].map(([id, episode]) => [`${app.key}:episode:${String(item.id)}:${id}`, String(episode.image)]);
      try {
        const hits = new Map(await window.SplitAppIDB.getThumbs(pairs));
        for (const [id, episode] of unique) {
          const blob = hits.get(`${app.key}:episode:${String(item.id)}:${id}`);
          const path = `cachedDetails.episodesById.${id}.image`;
          if (blob && !result[path]) result[path] = `data:${blob.type || "image/webp"};base64,${await blobAsBase64(blob)}`;
        }
      } catch (error) { console.warn(`Could not read cached episode artwork for ${item.title || item.id}`, error); }
    }
    const plugin = options.cacheOnly ? null : folderPlugin || window.Capacitor?.Plugins?.BackupFolder;
    const uri = options.cacheOnly ? "" : folderUri || await getFolderUri({ prompt: false });
    if (uri && plugin?.listFiles && plugin?.readBinaryFile) {
      if (!folder) folder = await findItemFolder(plugin, uri, item);
      const files = folderFiles.length ? folderFiles : folder ? (await plugin.listFiles({ uri: folder.uri }))?.files || [] : [];
      const missingPacked = artworkEntries.filter(entry => !cached.has(entry.stableKey) && !cached.has(entry.key));
      const missingPackedKeys = new Set(missingPacked.map(entry => entry.stableKey));
      if (folder && missingPacked.length && plugin.packRead) {
        try {
          const request = { uri, dirPath: itemFolderPath(item), keys: missingPacked.map(entry => entry.packKey) };
          let packed;
          try { packed = window.SplitAppArtPackBridge?.read ? await window.SplitAppArtPackBridge.read(request) : await plugin.packRead(request); }
          catch (_) { packed = await plugin.packRead(request); }
          const byPackKey = new Map((packed?.entries || []).map(row => [String(row.key), row]));
          const refill = [];
          for (const entry of missingPacked) {
            const row = byPackKey.get(entry.packKey);
            if (!row || String(row.sig || row.signature || "") !== String(entry.signature)) continue;
            if (!row?.blob && !row?.base64Content) continue;
            const blob = row.blob || await (await fetch(`data:${row.mime || "application/octet-stream"};base64,${row.base64Content}`)).blob();
            cached.set(entry.stableKey, blob); missingPackedKeys.delete(entry.stableKey); refill.push([entry.stableKey, entry.signature, blob, entry.itemId, { persisted: true, folderId: artworkFolderId(uri) }]);
          }
          if (refill.length && window.SplitAppIDB?.putDetailArtwork) { await window.SplitAppIDB.putDetailArtwork(refill); await trimPersistedArtworkForFolder(uri); }
        } catch (error) { console.warn(`Could not refill title art from the pack for ${item.title || item.id}`, error); }
      }
      const indexedImageFiles = Array.isArray(item?.localImageFiles) ? item.localImageFiles : [];
      const candidates = collectImageCandidates(item);
      const migrationEntries = artworkEntries.filter(entry => missingPackedKeys.has(entry.stableKey));
      if (folder && item.category === "series" && migrationEntries.length && indexedImageFiles.length >= 3 && plugin.packMigrate && artworkFormat !== "images" && !options.cacheOnly) {
        const migrationSources = new Set(migrationEntries.map(entry => entry.signature));
        const migrationRefs = indexedImageFiles.flatMap(imageRef => {
          const candidate = candidates.find(row => row.paths.some(path => imageRef.paths?.some(saved => saved.length === path.length && saved.every((part, index) => String(part) === String(path[index])))));
          const entry = candidate && artworkCacheEntries(item).find(row => row.signature === candidate.source);
          return entry && migrationSources.has(entry.signature) ? [{ fileName: imageRef.fileName, packKey: entry.packKey, signature: entry.signature, mimeType: imageRef.mimeType, kind: entry.kind, season: entry.season, number: entry.number }] : [];
        });
        try {
          const migration = await packWriter(() => plugin.packMigrate({ uri, dirPath: itemFolderPath(item), refs: migrationRefs }));
          const verifiedEntries = window.SplitAppArtPack?.verifiedMigrationEntries(artworkEntries, migration) || [];
          if (verifiedEntries.length) {
            const detailRows = [], thumbRows = [];
            const request = { uri, dirPath: itemFolderPath(item), keys: verifiedEntries.map(entry => entry.packKey) };
            let packed;
            try { packed = window.SplitAppArtPackBridge?.read ? await window.SplitAppArtPackBridge.read(request) : await plugin.packRead(request); }
            catch (_) { packed = await plugin.packRead(request); }
            const packedByKey = new Map((packed?.entries || []).map(row => [String(row.key), row]));
            for (const entry of verifiedEntries) {
              const row = packedByKey.get(entry.packKey);
              if (!row || String(row.sig || row.signature || "") !== String(entry.signature)) continue;
              const blob = row.blob || (row.base64Content
                ? await (await fetch(`data:${row.mime || "application/octet-stream"};base64,${row.base64Content}`)).blob()
                : null);
              if (!blob) continue;
              cached.set(entry.stableKey, blob);
              detailRows.push([entry.stableKey, entry.signature, blob, entry.itemId, { persisted: true, folderId: artworkFolderId(uri) }]);
              thumbRows.push([entry.key, entry.cacheSignature || entry.signature, blob, { persisted: true }]);
            }
            if (detailRows.length) { await window.SplitAppIDB?.putDetailArtwork?.(detailRows); await trimPersistedArtworkForFolder(uri); }
            if (thumbRows.length) await window.SplitAppIDB?.putThumbs?.(thumbRows);
          }
        }
        catch (error) { console.warn(`Could not migrate legacy artwork pack for ${item.title || item.id}`, error); }
      }
      if (folder && files.length && !item.localImageFiles?.length) {
        await recoverArtworkOnlyFolder(item, plugin, folder, files);
      }
      const indexedCandidateRefs = indexedImageFiles.filter(image => image && (!Array.isArray(image.paths) || !image.paths.some(path => String(path?.[0]) === "savedArtwork")));
      const savedArtworkRefs = indexedImageFiles.filter(image => image && Array.isArray(image.paths) && image.paths.some(path => String(path?.[0]) === "savedArtwork")
        && files.some(file => file.name === image.fileName && file.uri));
      const refsComplete = hasCompleteArtworkRefs(indexedCandidateRefs, candidates)
        && indexedCandidateRefs.every(ref => files.some(file => file.name === ref.fileName && file.uri));
      const folderImageRefs = [
        ...(refsComplete ? indexedCandidateRefs : relinkExistingArtwork(candidates, files)),
        ...savedArtworkRefs
      ];
      const selectedPaths = hasSourceFilter ? new Set([
        ...artworkEntries.flatMap(entry => entry.paths.map(path => path.join("."))),
        ...episodeRows.map(episode => `cachedDetails.episodesById.${episode.id}.image`),
        ...episodeRows.flatMap(episode => (item.cachedDetails?.sections || []).flatMap((section, sectionIndex) => section?.kind === "episodes" ? (section.items || []).flatMap((row, rowIndex) => row?.id === episode.id ? [`cachedDetails.sections.${sectionIndex}.items.${rowIndex}.image`] : []) : []))
      ]) : null;
      for (const image of folderImageRefs) {
      if (selectedPaths && !(image.paths || []).some(path => selectedPaths.has(path.join(".")))) continue;
      const episodeImage = (image.paths || []).some(path => path.includes("episodesById") || (path[0] === "cachedDetails" && path[1] === "sections" && item.cachedDetails?.sections?.[Number(path[2])]?.kind === "episodes" && path.includes("items")));
      if (options.skipEpisodeStills && episodeImage) continue;
      const file = files.find(entry => entry.name === image.fileName && entry.uri);
      if (!file) continue;
      try {
        const value = await plugin.readBinaryFile({ uri: file.uri, maxBytes: 16 * 1024 * 1024 });
        if (!value?.base64Content) continue;
        const dataUrl = `data:${image.mimeType || "image/jpeg"};base64,${value.base64Content}`;
        for (const path of image.paths || []) {
          if (!result[path.join(".")]) result[path.join(".")] = dataUrl;
          const candidate = collectAllImageCandidates(item).find(entry => entry.paths.some(entryPath => entryPath.length === path.length && entryPath.every((part, index) => String(part) === String(path[index]))));
          if (candidate && !result[`imageUrl:${candidate.source}`]) result[`imageUrl:${candidate.source}`] = dataUrl;
        }
      } catch (error) { console.warn(`Could not read local image ${image.fileName}`, error); }
      }
    }
    return result;
  }

  function decodeImageBlob(blob) {
    if (typeof createImageBitmap === "function") return createImageBitmap(blob);
    const objectUrl = URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(objectUrl); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error("Image could not be decoded")); };
      image.src = objectUrl;
    });
  }

  function blobAsBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
      reader.onerror = () => reject(reader.error || new Error("Image could not be encoded"));
      reader.readAsDataURL(blob);
    });
  }

  async function makeThumbnail(source, edge = 342) {
    if (typeof source !== "string" || !source) return null;
    if (/^http:\/\//i.test(source)) return null;
    if (!/^https:\/\//i.test(source) && !/^data:image\//i.test(source)) return null;
    try { const parsed = new URL(source); if (parsed.username || parsed.password) return null; } catch (_) { if (!/^data:image\//i.test(source)) return null; }
    let requestTimer;
    try {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      if (controller) requestTimer = setTimeout(() => controller.abort(), 10000);
      const response = await fetch(source, controller ? { signal: controller.signal, credentials: "omit", redirect: "error" } : { credentials: "omit", redirect: "error" });
      if (!response.ok) throw new Error(`Image request failed (${response.status})`);
      const maxBytes = 16 * 1024 * 1024;
      const responseType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
      if (responseType && !responseType.startsWith("image/")) throw new Error("The source did not return an image.");
      const declaredSize = Number(response.headers.get("content-length")) || 0;
      if (declaredSize > maxBytes) throw new Error("Image response is too large.");
      let original;
      if (response.body?.getReader) {
        const reader = response.body.getReader(), chunks = [];
        let size = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) { await reader.cancel(); throw new Error("Image response is too large."); }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
        original = new Blob(chunks, { type: response.headers.get("content-type") || "application/octet-stream" });
      } else {
        original = await response.blob();
        if (original.size > maxBytes) throw new Error("Image response is too large.");
      }
      let output = original;
      try {
        const canvas = document.createElement("canvas");
        let bitmap;
        try {
          bitmap = await decodeImageBlob(original);
          const width = bitmap.width || bitmap.naturalWidth || 1;
          const height = bitmap.height || bitmap.naturalHeight || 1;
          const scale = Math.min(1, edge / width, edge / height);
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Canvas is unavailable");
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        } finally { if (typeof bitmap?.close === "function") bitmap.close(); }
        output = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.88)) || original;
      } catch (_) { output = original; }
      return { base64Content: await blobAsBase64(output), mimeType: output.type || original.type || "image/jpeg" };
    } catch (error) {
      const match = source.match(/^data:([^;,]+);base64,(.*)$/s);
      if (match) {
        if (match[2].length > Math.ceil(16 * 1024 * 1024 * 4 / 3) + 4) throw new Error("Image response is too large.");
        return { base64Content: match[2], mimeType: match[1] };
      }
      const plugin = window.Capacitor?.Plugins?.BackupFolder;
      if (/^https?:\/\//i.test(source) && plugin?.downloadImage) {
        const image = await plugin.downloadImage({ url: source, maxDimension: edge });
        if (image?.base64Content) return image;
      }
      throw error;
    } finally { if (requestTimer) clearTimeout(requestTimer); }
  }

  // Cache episode stills only for the season the user opens. Fetching a full
  // guide at once can overwhelm slower devices and delay the open season.
  const episodeImageJobs = new Map();
  const episodeThumbKey = (itemId, episodeId) => `${app.key}:episode:${String(itemId)}:${String(episodeId)}`;
  const comparableArtworkUrl = value => {
    try {
      const url = new URL(String(value || ""));
      url.hash = ""; url.search = "";
      if (url.hostname === "image.tmdb.org") url.pathname = url.pathname.replace(/\/t\/p\/(?:original|w\d+)\//, "/t/p/{size}/");
      return url.href;
    } catch (_) { return String(value || ""); }
  };
  async function cacheEpisodeThumbnails(item, onProgress = () => {}, selectedSeason = null) {
    if (!item?.id || imageStorage !== "all" || !window.SplitAppIDB?.getThumbs || !window.SplitAppIDB?.putThumbs) return { cached: 0, skipped: true };
    const id = String(item.id), seasonFilter = selectedSeason == null ? "" : String(selectedSeason), jobKey = `${id}:${seasonFilter}`;
    const active = episodeImageJobs.get(jobKey);
    if (active) { active.listeners.add(onProgress); return active.promise; }
    const urls = new Map(), episodeSeasons = new Map();
    const seriesArtwork = new Set([
      item.image, item.customCover, item.backdrop, item.cachedDetails?.image,
      item.cachedDetails?.portraitImage, item.cachedDetails?.landscapeImage,
      item.cachedDetails?.backgroundImage
    ].filter(value => /^https:\/\//i.test(String(value || ""))).map(comparableArtworkUrl));
    for (const section of item.cachedDetails?.sections || []) {
      if (section?.kind !== "episodes") continue;
      for (const episode of section.items || []) {
        const season = String(episode.season ?? section.season ?? section.title?.match(/season\s*(\d+)/i)?.[1] ?? "?");
        if (seasonFilter && season !== seasonFilter) continue;
        const url = String(episode?.image || "");
        if (episode?.id != null && /^https:\/\//i.test(url) && !seriesArtwork.has(comparableArtworkUrl(url))) {
          const id = String(episode.id);
          urls.set(id, url);
          episodeSeasons.set(id, season);
        }
      }
    }
    const listeners = new Set([onProgress]), report = value => listeners.forEach(listener => { try { listener(value); } catch (_) {} });
    const task = (async () => {
      let cached = 0, completed = 0, failed = 0;
      const downloadThumbnail = source => {
        let timer;
        return Promise.race([
          makeThumbnail(source),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Artwork image timed out.")), 30000); })
        ]).finally(() => clearTimeout(timer));
      };
      const seasonOf = episodeId => episodeSeasons.get(episodeId) || "?";
      const entries = [...urls].map(([episodeId, url]) => [episodeThumbKey(id, episodeId), url, episodeId]);
      const seasons = new Set(entries.map(([, , episodeId]) => seasonOf(episodeId)));
      const seasonsDone = new Set();
      report({ status: "images", total: entries.length, completed: 0, failed: 0, seasons: seasons.size, seasonsDone: 0, season: "", cached: 0 });
      // Keep the image preparation and IndexedDB transaction bounded. A six
      // image batch used to report all of its rows complete before the Blob
      // write had committed, so the last visible counter could sit at 100%
      // while the item was still running. Smaller commits also reduce peak
      // base64/Blob memory on WebView devices with large episode guides.
      const batchSize = 8;
      for (let offset = 0; offset < entries.length; offset += batchSize) {
        const batch = entries.slice(offset, offset + batchSize);
        let already;
        try { already = new Map(await window.SplitAppIDB.getThumbs(batch.map(([key, url]) => [key, url]))); }
        catch (_) {
          failed += batch.length;
          completed += batch.length;
          report({ status: "images", total: entries.length, completed, failed, seasons: seasons.size, seasonsDone: seasonsDone.size, season: seasonOf(batch.at(-1)?.[2]), cached });
          continue;
        }
        const writes = [];
        const outcomes = await mapLimited(batch, 6, async ([key, signature, episodeId]) => {
          if (already.has(key)) return { cached: 1 };
          try {
            const image = await downloadThumbnail(signature);
            if (!image?.base64Content) return { failed: 1 };
            const binary = atob(image.base64Content), bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
            return { write: [key, signature, new Blob([bytes], { type: image.mimeType || "image/webp" }), { persisted: false }] };
          } catch (_) { return { failed: 1 }; }
        });
        outcomes.forEach(outcome => { cached += outcome.cached || 0; failed += outcome.failed || 0; if (outcome.write) writes.push(outcome.write); });
        const activeSeason = seasonOf(batch.at(-1)?.[2]);
        if (writes.length) report({ status: "saving", total: entries.length, completed, failed, seasons: seasons.size, seasonsDone: seasonsDone.size, season: activeSeason, cached });
        if (writes.length) {
          try { await window.SplitAppIDB.putThumbs(writes); cached += writes.length; }
          catch (_) { failed += writes.length; }
        }
        completed += batch.length;
        const remainingSeasons = new Set(entries.slice(offset + batchSize).map(([, , episodeId]) => seasonOf(episodeId)));
        new Set(batch.map(([, , episodeId]) => seasonOf(episodeId))).forEach(season => {
          if (!remainingSeasons.has(season)) seasonsDone.add(season);
        });
        report({ status: "images", total: entries.length, completed, failed, seasons: seasons.size, seasonsDone: seasonsDone.size, season: activeSeason, cached });
        if (offset + batchSize < entries.length) await new Promise(resolve => setTimeout(resolve, 0));
      }
      // IndexedDB is the durable image cache used by the sync status. Folder
      // mirroring is recovery work and must not hold a completed image counter
      // open while SAF enumerates folders in the background.
      if (cached && typeof activeFolderUri !== "undefined" && activeFolderUri) syncFolderArtwork(item).catch(error => console.warn("Could not mirror episode artwork to the selected folder", error));
      return { cached, total: entries.length, failed };
    })().finally(() => episodeImageJobs.delete(jobKey));
    episodeImageJobs.set(jobKey, { promise: task, listeners });
    return task;
  }

  // Persist the rest of a title's artwork beside episode stills. Keys are
  // stable per title and source URL in a byte-bounded detail-art store. The
  // older thumbs keys remain populated for list posters and migration reads.
  async function cacheArtwork(item, onProgress = () => {}) {
    if (!item?.id || imageStorage === "online" || !window.SplitAppIDB?.getThumbs || !window.SplitAppIDB?.putThumbs || !window.SplitAppIDB?.getDetailArtwork || !window.SplitAppIDB?.putDetailArtwork) return { cached: 0, skipped: true };
    const entries = artworkCacheEntries(item).filter(entry => {
      const coreArt = entry.key.endsWith(":p") || entry.paths.some(path => path.some(part => /backdrop|landscapeImage|backgroundImage/i.test(String(part))));
      const episodeStill = entry.paths.some(path => path.includes("episodesById") || (path[0] === "cachedDetails" && path[1] === "sections" && item.cachedDetails?.sections?.[Number(path[2])]?.kind === "episodes" && path.includes("items")));
      return (imageStorage === "all" || coreArt) && !episodeStill;
    });
    let cached = 0, failed = 0;
    const downloadThumbnail = source => {
      let timer;
      return Promise.race([
        makeThumbnail(source),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Artwork image timed out.")), 30000); })
      ]).finally(() => clearTimeout(timer));
    };
    for (let offset = 0; offset < entries.length; offset += 6) {
      const batch = entries.slice(offset, offset + 6);
      let existing, detailExisting;
      try {
        [existing, detailExisting] = await Promise.all([
          window.SplitAppIDB.getThumbs(batch.map(entry => [entry.key, entry.cacheSignature || entry.signature])).then(rows => new Map(rows)),
          window.SplitAppIDB.getDetailArtwork(batch.map(entry => [entry.stableKey, entry.signature])).then(rows => new Map(rows))
        ]);
      }
      catch (_) {
        failed += batch.length;
        onProgress({ status: "artwork", total: entries.length, completed: Math.min(offset + batch.length, entries.length), cached, failed });
        continue;
      }
      const writes = [], detailWrites = [];
      const outcomes = await mapLimited(batch, 3, async entry => {
        const cacheSignature = entry.cacheSignature || entry.signature;
        const oldBlob = existing.get(entry.key), savedDetail = detailExisting.get(entry.stableKey);
        if (savedDetail) {
          return { cached: 1, write: oldBlob ? null : [entry.key, cacheSignature, savedDetail] };
        }
        if (oldBlob) return { cached: 1, detailWrite: [entry.stableKey, entry.signature, oldBlob, entry.itemId] };
        try {
          const image = await downloadThumbnail(entry.signature);
          if (!image?.base64Content) return { failed: 1 };
          const binary = atob(image.base64Content), bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
          const blob = new Blob([bytes], { type: image.mimeType || "image/webp" });
          return { write: [entry.key, cacheSignature, blob, { persisted: false }], detailWrite: [entry.stableKey, entry.signature, blob, entry.itemId, { persisted: false }] };
        } catch (_) { return { failed: 1 }; }
      });
      outcomes.forEach(outcome => { cached += outcome.cached || 0; failed += outcome.failed || 0; if (outcome.write) writes.push(outcome.write); if (outcome.detailWrite) detailWrites.push(outcome.detailWrite); });
      if (writes.length) {
        try { await window.SplitAppIDB.putThumbs(writes); cached += writes.length; }
        catch (_) { failed += writes.length; }
      }
      if (detailWrites.length) {
        try { await window.SplitAppIDB.putDetailArtwork(detailWrites); }
        catch (_) { failed += detailWrites.length; }
      }
      onProgress({ status: "artwork", total: entries.length, completed: Math.min(offset + batch.length, entries.length), cached, failed });
      if (offset + batch.length < entries.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (cached && typeof activeFolderUri !== "undefined" && activeFolderUri) syncFolderArtwork(item).catch(error => console.warn("Could not mirror title artwork to the selected folder", error));
    return { cached, total: entries.length, failed };
  }

  function artworkCacheEntries(item) {
    if (!item?.id) return [];
    const details = item.cachedDetails, sections = details?.sections, sectionItems = sections?.map(section => section?.items);
    const state = [item.id, item.updatedAt, item.metadataFetchedAt, item.image, item.customCover, item.backdrop, item.localLandscapeData, item.localPortraitData, item.localThumbnailData, item.localImageFingerprint, item.thumbnailPath, details, details?.fetchedAt, details?.portraitImage, details?.landscapeImage, details?.backgroundImage, sections, sections?.length];
    const cache = artworkCacheEntries.cache || (artworkCacheEntries.cache = new WeakMap());
    const previous = cache.get(item);
    if (previous && previous.state.every((value, index) => value === state[index]) && previous.sectionItems?.length === sectionItems?.length && previous.sectionItems?.every((value, index) => value === sectionItems[index])) return previous.entries;
    const id = String(item.id), primary = String(/^https?:\/\//i.test(String(item.customCover || "")) ? item.customCover : item.image || item.cachedDetails?.portraitImage || item.localPortraitData || item.localThumbnailData || ""), used = new Set();
    const entries = collectAllImageCandidates(item).filter(candidate => /^https:\/\//i.test(candidate.source)).map(candidate => {
      const hasImagePath = candidate.paths.some(path => path.length === 1 && path[0] === "image");
      const isPrimaryPoster = hasImagePath && candidate.source === primary;
      const detailPath = candidate.paths.find(path => !(path.length === 1 && path[0] === "image"));
      let key = isPrimaryPoster ? `${id}:p`
        : `${app.key}:art:${id}:${(detailPath || ["alternate", candidate.source]).map(part => encodeURIComponent(String(part))).join(".")}`;
      if (used.has(key)) {
        let hash = 0x811c9dc5;
        for (let index = 0; index < candidate.source.length; index++) hash = Math.imul(hash ^ candidate.source.charCodeAt(index), 0x01000193);
        key = `${key}:alt:${(hash >>> 0).toString(16)}`;
      }
      used.add(key);
      const cacheSignature = isPrimaryPoster
        ? String(item.localImageFingerprint || item.thumbnailPath || (/^https?:\/\//i.test(String(item.customCover || "")) ? item.customCover : "") || item.image || item.cachedDetails?.portraitImage || candidate.source)
        : candidate.source;
      let hashA = 0x811c9dc5, hashB = 0x9e3779b9;
      for (let index = 0; index < candidate.source.length; index++) {
        const code = candidate.source.charCodeAt(index);
        hashA = Math.imul(hashA ^ code, 0x01000193);
        hashB = Math.imul(hashB ^ (code + index), 0x85ebca6b);
      }
      const stableKey = `${app.key}:detail-art:${id}:${candidate.source.length}:${(hashA >>> 0).toString(16)}${(hashB >>> 0).toString(16)}`;
      const episodePath = candidate.paths.find(path => path[0] === "cachedDetails" && path[1] === "episodesById");
      const sectionPath = candidate.paths.find(path => path[0] === "cachedDetails" && path[1] === "sections" && path[3] === "items");
      const episodeSection = sectionPath && sections?.[Number(sectionPath[2])]?.kind === "episodes" ? sections[Number(sectionPath[2])] : null;
      const episode = (episodePath && details?.episodesById?.[episodePath[2]])
        || (episodeSection ? episodeSection.items?.[Number(sectionPath[4])] : null);
      const isEpisode = Boolean(episode || candidate.paths.some(path => path[0] === "cachedDetails" && path[1] === "sections" && path[3] === "items" && sections?.[Number(path[2])]?.kind === "episodes"));
      const sectionSeason = String(episodeSection?.title || "").match(/season\s*(\d+)/i)?.[1];
      const packSeason = episode?.seasonNumber ?? episode?.season ?? episodeSection?.season ?? sectionSeason ?? "?";
      const packKey = episode?.id != null ? `ep:${id}:${String(packSeason)}:${String(episode.episodeNumber ?? episode.number ?? episode.id)}`
        : `art:${id}:${imageHash(candidate.source)}`;
      return { key, packKey, kind: isEpisode ? "episode" : isPrimaryPoster ? "poster" : "art", season: episode?.seasonNumber ?? episode?.season, number: episode?.number ?? episode?.episodeNumber, stableKey, itemId: id, signature: candidate.source, cacheSignature, paths: candidate.paths.filter(path => key === `${id}:p` || !(path.length === 1 && path[0] === "image")) };
    });
    cache.set(item, { state, sectionItems, entries });
    return entries;
  }

  async function cachedImageForFolder(item, candidate) {
    const id = String(item?.id || ""), paths = candidate.paths || [];
    const episodePath = paths.find(path => path[0] === "cachedDetails" && path[1] === "episodesById" && path[3] === "image");
    let episodeId = episodePath?.[2];
    if (episodeId == null) {
      const sectionPath = paths.find(path => path[0] === "cachedDetails" && path[1] === "sections" && path[3] === "items" && path[5] === "image");
      const section = sectionPath && item.cachedDetails?.sections?.[Number(sectionPath[2])];
      const episode = section?.kind === "episodes" ? section.items?.[Number(sectionPath[4])] : null;
      if (episode?.id != null) episodeId = String(episode.id);
    }
    const requests = [];
    if (episodeId != null && window.SplitAppIDB?.getThumbs) requests.push([`${app.key}:episode:${id}:${episodeId}`, candidate.source]);
    const artEntries = artworkCacheEntries(item).filter(entry => entry.signature === candidate.source);
    for (const entry of artEntries) requests.push([entry.key, entry.cacheSignature || entry.signature]);
    for (const path of paths) {
      const ref = imageCacheRef(item, path, candidate.source);
      requests.push([ref.key, ref.sig]);
    }
    if (requests.length && window.SplitAppIDB?.getThumbs) {
      try {
        const hits = await window.SplitAppIDB.getThumbs(requests);
        if (hits.length) {
          const blob = hits[0][1];
          return { base64Content: await blobAsBase64(blob), mimeType: blob.type || "image/webp" };
        }
      } catch (_) {}
    }
    if (artEntries.length && window.SplitAppIDB?.getDetailArtwork) {
      try {
        const hits = await window.SplitAppIDB.getDetailArtwork(artEntries.map(entry => [entry.stableKey, entry.signature]));
        if (hits.length) {
          const blob = hits[0][1];
          return { base64Content: await blobAsBase64(blob), mimeType: blob.type || "image/webp" };
        }
      } catch (_) {}
    }
    return null;
  }

  // Hashing one title's artwork can take tens of milliseconds; not while a finger is moving the page.
  let lastInputAt = 0;
  ["touchstart", "touchmove", "wheel", "scroll"].forEach(type => window.addEventListener?.(type, () => { lastInputAt = Date.now(); }, { passive: true, capture: true }));
  const waitForQuietInput = async () => { while (Date.now() - lastInputAt < 600) await new Promise(resolve => setTimeout(resolve, 200)); };
  async function removeItemFolders(ids, uri) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!uri || !plugin?.listFiles || !plugin?.deleteFile) return;
    const list = async target => ((await plugin.listFiles({ uri: target }))?.files || []).filter(file => file.uri);
    const names = new Set(ids.map(id => itemDirectoryName({ id })));
    const tree = (await list(uri)).find(file => file.name === folderTreeName);
    if (!tree) return;
    // Only folders carrying a title index are touched, so a user's own files stay.
    const remove = async folder => {
      const files = await list(folder.uri);
      if (!files.some(file => file.name === "index.json")) return;
      for (const file of files) await plugin.deleteFile({ uri: file.uri });
      await plugin.deleteFile({ uri: folder.uri });
      invalidateGamesIndex();
    };
    for (const directory of (await list(tree.uri)).filter(file => ["movies", "series", "shows", "titles"].includes(file.name))) {
      for (const child of await list(directory.uri)) {
        if (names.has(child.name)) await remove(child); // the older category/title layout
        else for (const folder of await list(child.uri)) if (names.has(folder.name)) await remove(folder);
      }
    }
  }

  async function syncFolderTree(payload, uri, { preserveUnlisted = false, localOnlyArtwork = false, targetItemOnly = false, seriesPackOnly = false, onProgress } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!uri || !plugin?.writeNestedFile || !plugin?.writeNestedBinaryFile) return;
    const treePath = [folderTreeName];
    // A title-scoped artwork write does not need to parse or rewrite the
    // full-library hash indexes. The title's index.json and IndexedDB remain
    // authoritative; the next full folder pass can rebuild these accelerators.
    const hashes = targetItemOnly ? {} : readFolderHashes(uri);
    const imageHashes = targetItemOnly ? {} : readFolderImageHashes(uri);
    const markerKey = `${folderItemHashKey}_nomedia_v2`;
    // Keep the media-scanner guard present even when the folder URI has not
    // changed; users and document providers can remove hidden marker files.
    // SAF can append `.json` when a hidden dotfile is created as application/json.
    // Use the binary writer so the filename stays exactly `.nomedia`, which
    // Android’s media scanner recognizes.
    try { await plugin.writeNestedBinaryFile({ uri, dirPath: treePath, fileName: ".nomedia", base64Content: "" }); } catch (_) {}
    try {
      while (localOnlyArtwork && activeFolderSnapshots > 0) await new Promise(resolve => setTimeout(resolve, 1500));
      const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
      const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
      const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
      for (const legacyMarker of treeFiles.filter(file => /^\.nomedia(?: \(\d+\))?\.json$/i.test(file.name) && file.uri)) {
        try { await plugin.deleteFile?.({ uri: legacyMarker.uri }); } catch (_) {}
      }
      localStorage.setItem(markerKey, uri);
    } catch (_) {}

    const pendingItems = await detailedItems(payload.items.filter(item => item?.id));
    const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
    const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
    const oldTreeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
    const migrationPass = !oldTreeFiles.some(file => file.name === folderLayoutMarker && file.uri);
    const existingGameFolders = new Map();
    let categoryListings;
    if (targetItemOnly && pendingItems.length === 1) {
      // A per-title artwork sync must not enumerate every saved-title folder.
      // On SAF providers that turned one episode-image completion into hundreds
      // of listFiles bridge calls, leaving the UI row stuck at 100%.
      const item = pendingItems[0], itemName = itemDirectoryName(item), sourceName = itemSourceFolderName(item);
      categoryListings = [];
      const directories = oldTreeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri
        && (categoryFolderKind(file.name) === item.category || file.name === "titles"));
      for (const directory of directories) {
        const children = (await plugin.listFiles({ uri: directory.uri }))?.files || [];
        const sourceFolder = children.find(file => file.name === sourceName && file.uri);
        if (sourceFolder) {
          const sourceChildren = (await plugin.listFiles({ uri: sourceFolder.uri }))?.files || [];
          const folder = sourceChildren.find(file => file.name === itemName && file.uri);
          if (folder) {
            const files = (await plugin.listFiles({ uri: folder.uri }))?.files || [];
            categoryListings.push({ folder, files, categoryName: directory.name, sourceName, sourceFolder, legacy: false });
          }
        }
        // Legacy layout: category/title directly, or the pre-category titles/title path.
        const legacyFolder = children.find(file => file.name === itemName && file.uri);
        if (legacyFolder) {
          const files = (await plugin.listFiles({ uri: legacyFolder.uri }))?.files || [];
          categoryListings.push({ folder: legacyFolder, files, categoryName: directory.name, sourceName: "", legacy: true });
        }
      }
    } else {
      categoryListings = (await Promise.all(oldTreeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri).map(directory => listCategoryItemFolders(plugin, directory)))).flat();
    }
    for (const row of categoryListings) {
      const { categoryName, sourceName, folder } = row;
      if (!folder?.uri) continue;
      const kind = categoryFolderKind(categoryName), category = kind === "series" ? "series" : kind === "movie" ? "movies" : "titles";
      if (sourceName && !row.legacy) existingGameFolders.set(`${category}/${sourceName}/${folder.name}`, row);
      else {
        existingGameFolders.set(`${categoryName}/${folder.name}`, row);
        if (kind) existingGameFolders.set(`${category}/${folder.name}`, row);
        if (categoryName === "titles") { existingGameFolders.set(`titles/${folder.name}`, row); existingGameFolders.set(folder.name, row); }
      }
    }
    const syncedIds = new Set();
    let completedItems = 0;
    const reportProgress = () => onProgress?.(++completedItems);
    const syncItem = async item => {
      const dirPath = itemFolderPath(item);
      const thumbnailDirectory = dirPath.join("/");
        let imageWritten = true, imageDeferred = false;
      try {
        const itemHash = itemFingerprint(folderIndexItem(item));
        const id = String(item.id), candidates = collectImageCandidates(item), imageHash = imageFingerprint(candidates);
        const targetKey = itemFolderIndexKey(item);
        const destinationItem = existingGameFolders.get(targetKey);
        // The streamed root database already contains every title and all its
        // metadata. Per-title mirror folders are for saved artwork; creating
        // 10,000 metadata-only directories adds SAF calls and memory without
        // making a poster more available offline.
        const hasExistingArtwork = (destinationItem?.files || []).some(file => isArtworkFileName(file.name) || file.name === "art.pack");
        const hasInlineArtwork = candidates.some(candidate => /^data:image\//i.test(candidate.source));
        // Remote URLs in saved provider details are eligible for local mirroring.
        // Previously this returned early for URL-only titles, so the selected
        // folder stayed empty even after the artwork cache had fetched them.
        if (!candidates.length && !hasSavedArtwork(item) && !hasInlineArtwork && !hasExistingArtwork) {
          syncedIds.add(id); hashes[id] = itemHash; reportProgress(); return;
        }
        const itemId = itemDirectoryName(item), category = categoryFolderName(item);
        const legacyItem = existingGameFolders.get(`${category}/${itemId}`)
          || existingGameFolders.get(`${category === "series" ? "shows" : "movies"}/${itemId}`)
          || existingGameFolders.get(`titles/${itemId}`)
          || existingGameFolders.get(itemId);
        let existingFiles = [];
        let existingFilesLoaded = false;
        const loadExistingFiles = async () => {
          if (!existingFilesLoaded) {
            existingFiles = destinationItem ? destinationItem.files || (await plugin.listFiles({ uri: destinationItem.folder.uri }))?.files || [] : [];
            existingFilesLoaded = true;
          }
          return existingFiles;
        };
        const legacyFiles = !destinationItem && legacyItem ? legacyItem.files || (await plugin.listFiles({ uri: legacyItem.folder.uri }))?.files || [] : [];
        const existingNames = new Set();
        const cacheFilesExist = async files => {
          if (!Array.isArray(files)) return false;
          const present = new Set((await loadExistingFiles()).map(file => file.name));
          return files.every(file => present.has(file.fileName) || (file.packKey && present.has("art.pack") && (artworkFormat === "packs" || item.category === "series")));
        };
        const cachedImages = imageHashes[id];
        // A persisted fingerprint proves ScreenMark wrote this unchanged item
        // successfully before. A destination folder with no legacy `titles/`
        // copy also proves the prior migration completed its index write:
        // legacy folders are removed only after a successful destination sync.
        // Trust either proof during a marker-only pass to avoid one SAF read
        // per item. If legacy data remains, keep verifying before deleting it.
        const destinationHasIndex = (destinationItem?.files || []).some(file => file.name === "index.json");
        if (destinationItem && destinationHasIndex && hashes[id] === itemHash && cachedImages?.fingerprint === imageHash
          && hasCompleteArtworkRefs(cachedImages.files, candidates) && await cacheFilesExist(cachedImages.files)) { syncedIds.add(id); reportProgress(); return; }
        await loadExistingFiles();
        existingFiles.forEach(file => existingNames.add(file.name));
        // Resume a migration interrupted after writing an item folder. Reuse its
        // verified index and artwork instead of downloading and rewriting them.
        if (migrationPass && destinationItem && plugin.readFile) {
          const indexFile = existingFiles.find(file => file.name === "index.json" && file.uri);
          if (indexFile) {
            try {
              const saved = JSON.parse((await plugin.readFile({ uri: indexFile.uri }))?.content || "null");
              const sameRevision = saved && String(saved.id) === id && saved.category === item.category
                && (Number(saved.updatedAt) || 0) === (Number(item.updatedAt) || 0)
                && saved.title === item.title && saved.status === item.status
                && Number(saved.progress) === Number(item.progress);
              const sameArtwork = saved?.localImageFingerprint === imageHash;
              if (sameRevision && sameArtwork) {
                const savedImages = Array.isArray(saved.localImageFiles) ? saved.localImageFiles : [];
                if (savedImages.length === candidates.length && savedImages.every(file => existingNames.has(file.fileName))) {
                  item.localImageFiles = savedImages;
                  item.thumbnailPath = saved.thumbnailPath || "";
                  item.thumbnailMime = saved.thumbnailMime || "";
                  if (saved.localImageFingerprint) item.localImageFingerprint = saved.localImageFingerprint;
                  else delete item.localImageFingerprint;
                  syncedIds.add(id);
                  hashes[id] = itemHash;
                  if (savedImages.length) imageHashes[id] = { fingerprint: imageHash, files: savedImages };
                  else delete imageHashes[id];
                  reportProgress();
                  return;
                }
              }
            } catch (_) {}
          }
        }
        const localImageFiles = [];
        const packPayloadByCandidate = new Map();
        const usedFileNames = new Set();
        if (destinationItem && cachedImages?.fingerprint === imageHash && hasCompleteArtworkRefs(cachedImages.files, candidates) && await cacheFilesExist(cachedImages.files)) {
          localImageFiles.push(...cachedImages.files);
          cachedImages.files.forEach(file => usedFileNames.add(file.fileName));
        } else if (destinationItem && item.localImageFingerprint === imageHash && hasCompleteArtworkRefs(item.localImageFiles, candidates) && await cacheFilesExist(item.localImageFiles)) {
          localImageFiles.push(...item.localImageFiles);
          item.localImageFiles.forEach(file => usedFileNames.add(file.fileName));
        } else if (!destinationItem && legacyItem && item.localImageFiles?.length && plugin.readBinaryFile) {
          const refs = item.localImageFiles;
          const available = refs.every(ref => legacyFiles.some(file => file.name === ref.fileName && file.uri));
          if (available) {
            for (const ref of refs) {
              const sourceFile = legacyFiles.find(file => file.name === ref.fileName && file.uri);
              const image = await plugin.readBinaryFile({ uri: sourceFile.uri, maxBytes: 16 * 1024 * 1024 });
              if (!image?.base64Content) { imageWritten = false; break; }
              await plugin.writeNestedBinaryFile({ uri, dirPath, fileName: ref.fileName, base64Content: image.base64Content });
              localImageFiles.push(ref); usedFileNames.add(ref.fileName);
            }
          } else imageWritten = false;
        } else if (migrationPass
          && !existingFiles.some(file => isArtworkFileName(file.name))
          && !legacyFiles.some(file => isArtworkFileName(file.name))
          && candidates.some(candidate => /^https?:\/\//i.test(candidate.source))
          && !candidates.some(candidate => /^data:image\//i.test(candidate.source))) {
          // Existing catalogs may only reference online artwork. Do not
          // redownload hundreds of remote posters just to migrate metadata.
          imageDeferred = true;
        } else {
          for (const [candidateIndex, candidate] of candidates.entries()) {
            // Older folders can contain the artwork files without the compact
            // index that links them to cachedDetails paths. Rebuild those links
            // from the stable filename sequence instead of downloading again.
            const stem = artworkStem(candidate);
            const savedFile = destinationItem && existingFiles.find(file => file.name.startsWith(`${stem}.`) && isArtworkFileName(file.name));
            if (savedFile) {
              usedFileNames.add(savedFile.name);
              localImageFiles.push({ paths: candidate.paths, fileName: savedFile.name, mimeType: artworkMimeType(savedFile.name) });
              continue;
            }
            const image = await cachedImageForFolder(item, candidate)
              || (localOnlyArtwork && !/^data:image\//i.test(candidate.source) ? null : await makeThumbnail(candidate.source, artworkEdgeFor(candidate)));
            if (image?.base64Content) {
              const stem = artworkStem(candidate);
              const fileName = `${stem}.${artworkExtension(image.mimeType)}`;
              usedFileNames.add(fileName);
              if ((artworkFormat !== "packs" && !(seriesPackOnly && item.category === "series")) || stem === ".thumbnail") await plugin.writeNestedBinaryFile({ uri, dirPath, fileName, base64Content: image.base64Content });
              localImageFiles.push({ paths: candidate.paths, fileName, mimeType: image.mimeType });
              packPayloadByCandidate.set(candidate, image.base64Content);
            } else {
              imageWritten = false;
            }
          }
        }
        if (!destinationItem && legacyItem && !imageWritten) throw new Error("Could not safely migrate saved artwork; the existing title folder was kept.");
        const thumbnail = localImageFiles.find(file => isThumbnailFileName(file.fileName));
        if (imageWritten && !imageDeferred) item.localImageFingerprint = imageHash;
        else delete item.localImageFingerprint;
        item.thumbnailPath = thumbnail ? `${thumbnailDirectory}/${thumbnail.fileName}` : "";
        item.thumbnailMime = thumbnail?.mimeType || "";
        item.localImageFiles = localImageFiles.map(ref => {
          const candidate = candidates.find(row => row.paths.some(path => ref.paths?.some(saved => saved.length === path.length && saved.every((part, index) => String(part) === String(path[index])))));
          const entry = candidate && artworkCacheEntries(item).find(row => row.signature === candidate.source);
          return entry ? { ...ref, packKey: entry.packKey, signature: entry.signature, kind: entry.kind, season: entry.season, number: entry.number } : ref;
        });
        if (imageWritten && (!localOnlyArtwork || (seriesPackOnly && item.category === "series")) && plugin.packAppend && artworkFormat !== "images") {
          try {
            const entriesByKey = new Map();
            for (const ref of item.localImageFiles) {
              if (!ref.packKey) continue;
              const candidate = candidates.find(row => row.paths.some(path => ref.paths?.some(savedPath => savedPath.length === path.length && savedPath.every((part, index) => String(part) === String(path[index])))));
              let base64Content = candidate && packPayloadByCandidate.get(candidate) || "";
              // Pictures already saved in the folder are not re-read here to fill a pack; the Artwork page's pack builder does that.
              if (!base64Content && !destinationItem && legacyItem) {
                const legacy = legacyFiles.find(row => row.name === ref.fileName && row.uri);
                if (legacy) base64Content = (await plugin.readBinaryFile({ uri: legacy.uri, maxBytes: 16 * 1024 * 1024 }))?.base64Content || "";
              }
              if (base64Content) entriesByKey.set(ref.packKey, { key: ref.packKey, sig: ref.signature || ref.fileName, mime: ref.mimeType || "application/octet-stream", kind: ref.kind || "art", season: ref.season, number: ref.number, base64Content });
            }
            // One-picture titles (most movies) keep their single image file; a pack is written for several pictures or when one already exists.
            const wantsPack = item.category === "series" && (artworkFormat === "packs" || item.localImageFiles.length >= 3 || existingFiles.some(file => file.name === "art.pack"));
            const entries = wantsPack ? [...entriesByKey.values()] : [];
            if (entries.length) {
              await packWriter(() => plugin.packAppend({ uri, dirPath, entries }));
              const detailRows = entries.map(entry => {
                const cacheEntry = artworkCacheEntries(item).find(row => row.packKey === entry.key);
                const binary = atob(entry.base64Content), bytes = new Uint8Array(binary.length);
                for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                const blob = new Blob([bytes], { type: entry.mime || "image/webp" });
                return cacheEntry ? [cacheEntry.stableKey, cacheEntry.signature, blob, cacheEntry.itemId, { persisted: true, folderId: artworkFolderId(uri) }] : null;
              }).filter(Boolean);
              if (detailRows.length) { await window.SplitAppIDB?.putDetailArtwork?.(detailRows); await trimPersistedArtworkForFolder(uri); }
              const thumbRows = entries.map(entry => {
                const cacheEntry = artworkCacheEntries(item).find(row => row.packKey === entry.key);
                const binary = atob(entry.base64Content), bytes = new Uint8Array(binary.length);
                for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                const blob = new Blob([bytes], { type: entry.mime || "image/webp" });
                return cacheEntry ? [cacheEntry.key, cacheEntry.cacheSignature || cacheEntry.signature, blob, { persisted: true }] : null;
              }).filter(Boolean);
              if (thumbRows.length) await window.SplitAppIDB?.putThumbs?.(thumbRows);
            }
          } catch (error) { console.warn(`Could not append ScreenMark title art pack for ${item.title || item.id}`, error); }
        }
        // Local-only repair has no authority to discard artwork just because
        // its IndexedDB entry is absent; the selected folder is the durable
        // source for cache misses.
        // Candidates come from the in-memory details, which are compact (no episode stills/gallery) in large libraries.
        // Pruning without the full record would delete every still not in the compact list.
        const candidatesAreComplete = Boolean(item.cachedDetails && !item.cachedDetails.compact) && imageStorage === "all";
        if (!localOnlyArtwork && candidatesAreComplete && candidates.length && imageWritten && !imageDeferred) {
          for (const oldFile of existingFiles) {
            // art.pack is managed by the pack code (append, compaction, migration), never by this list of picture files.
            if (isArtworkFileName(oldFile.name) && oldFile.name !== "art.pack" && !usedFileNames.has(oldFile.name) && oldFile.uri) {
              try { await plugin.deleteFile?.({ uri: oldFile.uri }); } catch (_) {}
            }
          }
        }
        // The root streamed database is authoritative. Per-title indexes are a
        // recovery/navigation aid, so keep only compact schedule metadata here;
        // duplicating cast, galleries and raw provider payloads per title
        // creates huge WebView bridge allocations on large libraries.
        const indexItem = folderIndexItem(item);
        await plugin.writeNestedFile({ uri, dirPath, fileName: "index.json", content: JSON.stringify(indexItem) }); invalidateGamesIndex();
        if (imageWritten) syncedIds.add(id);
        hashes[id] = itemHash;
        if (imageWritten && !imageDeferred && localImageFiles.length) imageHashes[id] = { fingerprint: imageHash, files: localImageFiles };
        else delete imageHashes[id];
      } catch (error) {
        delete hashes[String(item.id)];
        console.warn(`Could not sync ScreenMark item ${item.title || item.id} to the selected folder`, error);
      }
      reportProgress();
    };
    const itemQueue = [...pendingItems];
    const workerCount = Math.max(1, Math.min(6, Number(payload.preferences?.metadataWorkers) || 4, itemQueue.length || 1));
    // Folder mirroring is background work: hand the main thread back between games (image resizing and hashing
    // for ~1500 games otherwise freezes taps and scrolling), and pause while the app is hidden.
    const idle = () => new Promise(resolve => (window.requestIdleCallback ? window.requestIdleCallback(() => resolve(), { timeout: 800 }) : setTimeout(resolve, 20)));
    let itemQueueIndex = 0;
    const folderWorkers = localOnlyArtwork ? 1 : Math.min(workerCount, 3);
    await Promise.all(Array.from({ length: folderWorkers }, async () => {
      let batch = 0;
      while (itemQueueIndex < itemQueue.length) {
        if (batch++ % 6 === 0) await idle();
        while (localOnlyArtwork && activeFolderSnapshots > 0) await new Promise(resolve => setTimeout(resolve, 1500));
        await waitForQuietInput();
        if (itemQueueIndex >= itemQueue.length) return;
        await syncItem(itemQueue[itemQueueIndex++]);
      }
    }));

    while (localOnlyArtwork && activeFolderSnapshots > 0) await new Promise(resolve => setTimeout(resolve, 1500));
    // Some document providers leave a title's old image files visible but fail
    // to expose that folder consistently during the main worker pass. Re-list
    // the tree and make one deterministic recovery pass for live artwork-only
    // folders, linking only filenames that are physically present.
    try {
      if (!targetItemOnly) {
        const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
        const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
        const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
        const categories = treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri);
        const liveItems = new Map(pendingItems.map(item => [itemDirectoryName(item), item]));
        for (const directory of categories) {
          for (const row of await listCategoryItemFolders(plugin, directory)) {
            const item = liveItems.get(row.folder.name);
            const files = row.files || [];
            if (!item || categoryFolderKind(row.categoryName) !== item.category || row.legacy || row.sourceName !== itemSourceFolderName(item)) continue;
            if (files.some(file => file.name === "index.json" && file.uri) || !files.some(file => (isArtworkFileName(file.name) || file.name === "art.pack") && file.uri)) continue;
            const localImageFiles = relinkExistingArtwork(collectImageCandidates(item), files);
            if (!localImageFiles.length) continue;
            item.localImageFiles = localImageFiles;
            const thumbnail = localImageFiles.find(file => isThumbnailFileName(file.fileName));
            const path = itemFolderPath(item).join("/");
            item.thumbnailPath = thumbnail ? `${path}/${thumbnail.fileName}` : "";
            item.thumbnailMime = thumbnail?.mimeType || "";
            const imageHash = imageFingerprint(collectImageCandidates(item));
            item.localImageFingerprint = imageHash;
            await plugin.writeNestedFile({ uri, dirPath: itemFolderPath(item), fileName: "index.json", content: JSON.stringify(folderIndexItem(item)) });
            syncedIds.add(String(item.id));
            imageHashes[String(item.id)] = { fingerprint: imageHash, files: localImageFiles };
            hashes[String(item.id)] = itemFingerprint(folderIndexItem(item));
            invalidateGamesIndex();
          }
        }
      }
    } catch (error) { console.warn("Could not finish relinking existing ScreenMark artwork indexes", error); }

    if (plugin.deleteFile && !preserveUnlisted) {
      try {
        const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
        const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
        const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
        const directories = treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri);
        const liveById = new Map(payload.items.filter(item => item?.id).map(item => [itemDirectoryName(item), item]));
        for (const directory of directories) {
          const rows = await listCategoryItemFolders(plugin, directory);
          for (const row of rows) {
            const { folder, categoryName, sourceName, sourceFolder, legacy } = row;
            let item = liveById.get(folder.name);
            const deletedTitle = !item;
            // Only touch folders carrying a valid ScreenMark item index. This lets
            // synchronization remove orphaned titles without disturbing user files.
            if (!item) {
              const indexFile = (row.files || []).find(file => file.name === "index.json" && file.uri);
              if (!indexFile || !plugin.readFile) continue;
              try { item = JSON.parse((await plugin.readFile({ uri: indexFile.uri }))?.content || "null"); }
              catch (_) { continue; }
              if (!item?.id || itemDirectoryName(item) !== folder.name) continue;
            }
            const itemId = String(item.id);
            const desiredSource = itemSourceFolderName(item);
            const folderKind = categoryFolderKind(categoryName);
            const isDesired = !deletedTitle && !legacy && folderKind === item.category && sourceName === desiredSource;
            if (isDesired) continue;
            const isLegacyLocation = legacy && (categoryName === "titles" || folderKind === item.category);
            const isStaleSource = !legacy && folderKind === item.category && sourceName !== desiredSource;
            if (!deletedTitle && !(isLegacyLocation || isStaleSource)) continue;
            if (!deletedTitle && !syncedIds.has(itemId)) continue;
            try {
              for (const file of row.files || []) if (file.uri) await plugin.deleteFile({ uri: file.uri });
              await plugin.deleteFile({ uri: folder.uri });
              if (sourceFolder?.uri) {
                const remaining = (await plugin.listFiles({ uri: sourceFolder.uri }))?.files || [];
                if (!remaining.some(file => file.uri)) await plugin.deleteFile({ uri: sourceFolder.uri });
              }
              invalidateGamesIndex();
            } catch (error) { console.warn(`Could not remove old ScreenMark item folder ${folder.name}`, error); }
          }
        }
      } catch (error) { console.warn("Could not check for removed ScreenMark item folders", error); }
    }
    // A title-scoped artwork update only wrote that title's index and image
    // files. Its intentionally empty hash maps cannot certify (or clean up)
    // the rest of the library, so leave global hashes and migration markers
    // to the next full-tree pass.
    if (!preserveUnlisted && !targetItemOnly) {
      const liveIds = new Set(payload.items.filter(item => item?.id != null).map(item => String(item.id)));
      for (const id of Object.keys(hashes)) if (!liveIds.has(id)) delete hashes[id];
      for (const id of Object.keys(imageHashes)) if (!liveIds.has(id)) delete imageHashes[id];
    }
    if (!targetItemOnly) {
      let allHashes = {};
      try { allHashes = JSON.parse(localStorage.getItem(folderItemHashKey) || "{}"); } catch (_) {}
      if (!allHashes || typeof allHashes !== "object") allHashes = {};
      allHashes[uri] = hashes;
      try { localStorage.setItem(folderItemHashKey, JSON.stringify(allHashes)); } catch (_) {}
      let allImageHashes = {};
      try { allImageHashes = JSON.parse(localStorage.getItem(folderImageHashKey) || "{}"); } catch (_) {}
      if (!allImageHashes || typeof allImageHashes !== "object") allImageHashes = {};
      allImageHashes[uri] = imageHashes;
      try { localStorage.setItem(folderImageHashKey, JSON.stringify(allImageHashes)); } catch (_) {}
    }
    if (!targetItemOnly && !preserveUnlisted && syncedIds.size === pendingItems.length) {
      try {
        const sourceCounts = {};
        payload.items.filter(item => item?.id).forEach(item => {
          const category = categoryFolderName(item), source = itemSourceFolderName(item);
          sourceCounts[`${category}/${source}`] = (sourceCounts[`${category}/${source}`] || 0) + 1;
        });
        await plugin.writeNestedFile({ uri, dirPath: treePath, fileName: folderLayoutMarker, content: JSON.stringify({ version: 3, movies: payload.items.filter(item => item?.id && item.category !== "series").length, series: payload.items.filter(item => item?.id && item.category === "series").length, sources: sourceCounts }) });
      } catch (error) { console.warn("Could not mark ScreenMark movie and show folders as migrated", error); }
    } else if (!targetItemOnly && !preserveUnlisted) {
      const missingIds = pendingItems.map(item => String(item.id)).filter(id => !syncedIds.has(id));
      console.warn(`ScreenMark movie/show migration incomplete: ${syncedIds.size}/${pendingItems.length} titles synced; ${missingIds.length} missing (sample: ${missingIds.slice(0, 8).join(", ")})`);
    }
  }

  // Cache downloads are title-scoped. Mirror just that title's artwork so a
  // newly cached IndexedDB Blob also survives WebView/IndexedDB eviction in
  // the user-selected folder. The partial pass must never prune other titles.
  let folderArtworkQueue = Promise.resolve();
  const folderArtworkSynced = new Map();
  function syncFolderArtwork(item) {
    if (!item?.id || !activeFolderUri) return Promise.resolve({ skipped: true });
    const uri = activeFolderUri;
    const task = folderArtworkQueue.catch(() => {}).then(async () => {
      if (uri !== activeFolderUri) return { skipped: true };
      // List copies of a show only carry a short episode list; saving from them left most episode pictures out of the folder and the pack.
      let listDetails = null;
      if (item.category === "series" && window.SplitAppIDB?.getDetails) {
        try {
          const full = await window.SplitAppIDB.getDetails(item.id);
          if (full && (full.sections || []).reduce((n, sec) => n + (sec?.items?.length || 0), 0) > (item.cachedDetails?.sections || []).reduce((n, sec) => n + (sec?.items?.length || 0), 0)) { listDetails = item.cachedDetails; item.cachedDetails = full; }
        } catch (_) {}
      }
      const before = `${itemFingerprint(folderIndexItem(item))}|${imageFingerprint(collectImageCandidates(item))}`;
      const syncKey = `${uri}:${item.id}`;
      if (folderArtworkSynced.get(syncKey) === before) return { complete: true, cached: true, localImageFiles: item.localImageFiles || [], thumbnailPath: item.thumbnailPath || "" };
      try { await syncFolderTree({ items: [item], history: [], preferences: {} }, uri, { preserveUnlisted: true, targetItemOnly: true }); }
      finally { if (listDetails) item.cachedDetails = listDetails; }
      const candidates = collectImageCandidates(item), files = item.localImageFiles || [];
      const complete = files.length >= candidates.length;
      if (complete) folderArtworkSynced.set(syncKey, `${itemFingerprint(folderIndexItem(item))}|${imageFingerprint(candidates)}`);
      try { window.dispatchEvent(new CustomEvent("screenmark:folder-artwork-written", { detail: { id: String(item.id) } })); } catch (_) {}
      return { complete, localImageFiles: files, thumbnailPath: item.thumbnailPath || "" };
    });
    folderArtworkQueue = task.catch(() => {});
    return task;
  }

  // Saves one title's already-cached pictures into its folder (and, for a series, its art pack) from the FULL saved details.
  // Works offline: it reads only the device cache. Returns how many pictures the folder now holds for the title.
  async function saveItemArtworkToFolder(item) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const uri = await getFolderUri({ prompt: false });
    if (!item?.id || !uri || !plugin?.listFiles) return { skipped: true };
    let source = item;
    if (item.category === "series" && window.SplitAppIDB?.getDetails) {
      try { const full = await window.SplitAppIDB.getDetails(item.id); if (full) source = { ...item, cachedDetails: full }; } catch (_) {}
    }
    await syncFolderTree({ items: [source], history: [], preferences: {} }, uri, { preserveUnlisted: true, localOnlyArtwork: true, targetItemOnly: true, seriesPackOnly: true });
    if (source !== item) for (const key of ["localImageFiles", "thumbnailPath", "thumbnailMime", "localImageFingerprint"]) { if (source[key] === undefined) delete item[key]; else item[key] = source[key]; }
    // Titles whose pictures are not in the cache under the folder's keys (most movies) still get a .thumbnail file from the cached list poster.
    if (!item.thumbnailPath && window.SplitAppIDB?.getThumbs && plugin.writeNestedBinaryFile) {
      try {
        const keyed = ((await window.SplitAppIDB.listThumbKeys?.()) || []).find(row => row[0] === `${String(item.id)}:p`);
        const hit = keyed ? (await window.SplitAppIDB.getThumbs([[keyed[0], keyed[1]]]))?.[0] : null;
        if (hit?.[1]) {
          const mimeType = hit[1].type || "image/webp";
          const fileName = `.thumbnail.${artworkExtension(mimeType)}`, dirPath = itemFolderPath(item);
          await plugin.writeNestedBinaryFile({ uri, dirPath, fileName, base64Content: await blobAsBase64(hit[1]) });
          item.thumbnailPath = `${dirPath.join("/")}/${fileName}`; item.thumbnailMime = mimeType;
        }
      } catch (_) {}
    }
    return { files: (source.localImageFiles || []).length, thumbnail: Boolean(source.thumbnailPath) };
  }

  async function repairFolderArtwork(items, onProgress) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const uri = await getFolderUri({ prompt: false });
    if (!uri || !plugin?.listFiles || !plugin?.readBinaryFile) throw new Error("Choose an available ScreenMark database folder first.");
    const payload = { items: Array.isArray(items) ? items : [], history: [], preferences: {} };
    await syncFolderTree(payload, uri, { preserveUnlisted: true, localOnlyArtwork: true, onProgress });
    invalidateGamesIndex();
    return { repaired: payload.items.length };
  }

  async function hasCurrentFolderLayout(uri, items = []) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!uri || !plugin?.listFiles) return true;
    try {
      const rootFiles = (await plugin.listFiles({ uri }))?.files || [];
      const tree = rootFiles.find(file => file.name === folderTreeName && file.uri);
      if (!tree) return false;
      const treeFiles = (await plugin.listFiles({ uri: tree.uri }))?.files || [];
      const layoutReady = treeFiles.some(file => file.name === folderLayoutMarker && file.uri);
      const mediaGuardReady = treeFiles.some(file => file.name === ".nomedia" && file.uri);
      const liveIds = new Set((items || []).filter(item => item?.id != null).map(item => itemDirectoryName(item)));
      if (!liveIds.size) return layoutReady;
      for (const directory of treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri)) {
        for (const row of await listCategoryItemFolders(plugin, directory)) {
          if (!liveIds.has(row.folder.name) || !(row.files || []).some(file => isArtworkFileName(file.name) || file.name === "art.pack")) continue;
          if (!(row.files || []).some(file => file.name === "index.json" && file.uri)) return false;
        }
      }
      return layoutReady && mediaGuardReady;
    } catch (_) { return false; }
  }

  function hasFolderPlugin() {
    return Boolean(window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.BackupFolder);
  }

  // One-time backfill: give every title folder an art.pack built from its existing legacy artwork files.
  // Additive only: legacy files are never deleted here, a title whose pack is already complete is left unchanged (the native migration skips matching records), and
  // work pauses for on-screen reads. Returns counts so the caller can report what happened.
  async function backfillArtPacks(items, { onProgress, shouldStop, beforeEach } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const summary = { checked: 0, migrated: 0, skippedSmall: 0, verifiedEntries: 0, alreadyPacked: 0, noArtwork: 0, noFolder: 0, failed: 0, unavailable: false };
    const uri = plugin?.packMigrate && plugin?.listFiles ? await getFolderUri({ prompt: false }) : "";
    if (!uri) { summary.unavailable = true; return summary; }
    const list = Array.isArray(items) ? items : [];
    // A title missing from the folder index would otherwise re-list the whole games folder every time; do that at most once per run.
    let relisted = false;
    // Listing the folder of a large library is slow the first time; say so (and do it once, up front) instead of sitting on 0%.
    if (onProgress) onProgress({ ...summary, total: list.length, current: "", indexing: true });
    try { await getGamesIndex(plugin, uri); } catch (_) {}
    for (let position = 0; position < list.length; position++) {
      if (shouldStop?.()) break;
      if (beforeEach) { await beforeEach(); if (shouldStop?.()) break; }
      await new Promise(resolve => setTimeout(resolve, 0));
      if (onProgress) onProgress({ ...summary, total: list.length, current: list[position]?.title || "", working: true });
      let item = list[position];
      summary.checked += 1;
      try {
        if (item?.cachedDetails?.compact && typeof detailedItem === "function") item = await detailedItem(item);
        const folder = await (relisted ? (await getGamesIndex(plugin, uri)).get(itemDirectoryName(item)) : findItemFolder(plugin, uri, item));
        if (!folder) { summary.noFolder += 1; continue; }
        const files = (await plugin.listFiles({ uri: folder.uri }))?.files || [];
        const hadPack = files.some(file => file.name === "art.pack" && file.uri);
        const index = files.find(file => file.name === "index.json" && file.uri);
        let localImageFiles = Array.isArray(item.localImageFiles) ? item.localImageFiles : [];
        if (index && plugin.readFile) {
          try { const saved = JSON.parse((await plugin.readFile({ uri: index.uri }))?.content || "null"); if (saved && String(saved.id) === String(item.id) && Array.isArray(saved.localImageFiles)) localImageFiles = saved.localImageFiles; } catch (_) {}
        }
        const candidates = collectImageCandidates(item), entries = artworkCacheEntries(item);
        const refs = localImageFiles.flatMap(imageRef => {
          const candidate = candidates.find(row => row.paths.some(path => imageRef.paths?.some(saved => saved.length === path.length && saved.every((part, i) => String(part) === String(path[i])))));
          const entry = candidate && entries.find(row => row.signature === candidate.source);
          return entry && files.some(file => file.name === imageRef.fileName && file.uri) ? [{ fileName: imageRef.fileName, packKey: entry.packKey, signature: entry.signature, mimeType: imageRef.mimeType, kind: entry.kind, season: entry.season, number: entry.number }] : [];
        });
        if (!refs.length) { summary.noArtwork += 1; continue; }
        if (item.category !== "series") { summary.skippedSmall += 1; continue; }
        if (!hadPack && refs.length < (artworkFormat === "packs" ? 1 : MIN_PACK_FILES)) { summary.skippedSmall += 1; continue; }
        const migration = await packWriter(() => plugin.packMigrate({ uri, dirPath: itemFolderPath(item), refs }));
        const verified = window.SplitAppArtPack?.verifiedMigrationEntries(entries, migration) || [];
        if (verified.length) { summary.migrated += 1; summary.verifiedEntries += verified.length; }
        else if (hadPack && migration?.success === true) summary.alreadyPacked += 1;
        else summary.failed += 1;
      } catch (error) { summary.failed += 1; console.warn(`Could not build the artwork pack for ${item?.title || item?.id}`, error); }
      if (onProgress) onProgress({ ...summary, total: list.length, current: item?.title || "" });
    }
    return summary;
  }

  // Read-only check of the artwork files in the selected folder: how many titles have a pack, only per-picture files, or neither, and
  // how much space each kind uses (per category and the largest titles). Lists folders and reads nothing else; it never writes or deletes.
  async function inspectArtworkFiles({ onProgress, shouldStop } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const uri = plugin?.listFiles ? await getFolderUri({ prompt: false }) : "";
    if (!uri) return { unavailable: true };
    const list = async dirUri => (await plugin.listFiles({ uri: dirUri }))?.files || [];
    const isFolder = file => file.uri && !String(file.name).includes(".");
    const titles = await (async () => {
      const out = [], root = await list(uri), tree = root.find(file => file.name === folderTreeName && file.uri);
      if (!tree) return out;
      for (const category of (await list(tree.uri)).filter(isFolder)) for (const source of (await list(category.uri)).filter(isFolder)) for (const title of (await list(source.uri)).filter(isFolder)) out.push({ ...title, category: category.name });
      return out;
    })();
    const result = { unavailable: false, titles: 0, withPack: 0, legacyOnly: 0, thumbOnly: 0, neither: 0, bytes: 0, packBytes: 0, legacyBytes: 0, thumbBytes: 0, byCategory: {}, largest: [], checkedAt: Date.now() };
    let next = 0, done = 0;
    const worker = async () => {
      while (next < titles.length && !shouldStop?.()) {
        const title = titles[next++];
        let files = [];
        try { files = await list(title.uri); } catch (_) { continue; }
        const pack = files.find(file => file.name === "art.pack"), legacy = files.filter(file => /^\.image-[0-9a-f]+\./.test(file.name)), thumb = files.find(file => /^\.thumbnail\./.test(file.name));
        const packBytes = Number(pack?.size) || 0, legacyBytes = legacy.reduce((sum, file) => sum + (Number(file.size) || 0), 0), thumbBytes = Number(thumb?.size) || 0;
        const total = packBytes + legacyBytes + thumbBytes;
        result.titles += 1;
        if (pack) result.withPack += 1; else if (legacy.length) result.legacyOnly += 1; else if (thumb) result.thumbOnly += 1; else result.neither += 1;
        result.bytes += total; result.packBytes += packBytes; result.legacyBytes += legacyBytes; result.thumbBytes += thumbBytes;
        const row = result.byCategory[title.category] || (result.byCategory[title.category] = { titles: 0, withPack: 0, bytes: 0 });
        row.titles += 1; row.bytes += total; if (pack) row.withPack += 1;
        result.largest.push({ id: title.name, bytes: total, pack: Boolean(pack), images: legacy.length });
        result.largest.sort((a, b) => b.bytes - a.bytes); if (result.largest.length > 5) result.largest.length = 5;
        done += 1; if (onProgress && (done % 10 === 0 || done === titles.length)) onProgress({ done, total: titles.length });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return result;
  }

  async function getFolderUri({ prompt = true } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!hasFolderPlugin() || !plugin) return "";

    let uri = localStorage.getItem(folderUriKey) || "";
    if (!uri && plugin.getRememberedFolder) {
      try { uri = (await plugin.getRememberedFolder())?.uri || ""; } catch (_) {}
    }
    if (uri) {
      try {
        const result = await plugin.hasPersistedFolder({ uri });
        if (result?.valid) {
          activeFolderUri = uri;
          localStorage.setItem(folderUriKey, uri);
          return uri;
        }
      } catch (_) {}
      activeFolderUri = "";
      if (!prompt) throw new Error("The previously selected storage folder is unavailable. Choose it again in Settings → Backups.");
      uri = "";
    }
    if (!prompt) return "";

    const picked = await plugin.pickFolder();
    if (!picked?.uri) throw new Error("Choose a storage folder to continue.");
    uri = picked.uri;
    localStorage.setItem(folderUriKey, uri);
    activeFolderUri = uri;
    try { await plugin.rememberFolder?.({ uri }); } catch (_) {}
    return uri;
  }

  async function readFolderDatabase(uri) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const listing = await plugin.listFiles({ uri });
    const files = listing?.files || [];
    const tree = files.find(entry => entry.name === folderTreeName && entry.uri);
    const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
    const backups = files.filter(entry => entry.uri && new RegExp(`^${app.key}(?:-backup-|_backup_)\\d{4}-\\d{2}-\\d{2}\\.json(?:\\.gz)?$`, "i").test(entry.name))
      .sort((a, b) => (Number(b.lastModified) || 0) - (Number(a.lastModified) || 0) || b.name.localeCompare(a.name));
    const candidates = [
      treeFiles.find(entry => entry.name === "database.json" && entry.uri),
      files.find(entry => entry.name === databaseFileName && entry.uri),
      treeFiles.find(entry => entry.name === "database.json.previous" && entry.uri),
      files.find(entry => entry.name === databaseFileName + ".previous" && entry.uri),
      ...backups
    ].filter((entry, index, all) => entry && all.findIndex(other => other?.uri === entry.uri) === index);
    for (const file of candidates) {
      try {
        let parsed;
        if (Number(file.size) >= 2 * 1024 * 1024 && plugin.openFolderReadStream && plugin.readFolderStream && window.SplitAppBackupStream && typeof ReadableStream === "function") {
          const streamId = `folder-read-${Date.now()}-${Math.random().toString(36).slice(2)}`;
          await plugin.openFolderReadStream({ uri: file.uri, id: streamId });
          let stream = new ReadableStream({
            async pull(controller) {
              try {
                const chunk = await plugin.readFolderStream({ id: streamId, length: 256 * 1024 });
                const binary = atob(chunk?.base64Content || ""), bytes = new Uint8Array(binary.length);
                for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                if (bytes.length) controller.enqueue(bytes);
                if (chunk?.done || !bytes.length) controller.close();
              } catch (error) { controller.error(error); }
            },
            async cancel() { try { await plugin.closeFolderReadStream({ id: streamId }); } catch (_) {} }
          });
          try {
            if (/\.gz$/i.test(file.name)) {
              if (typeof DecompressionStream !== "function") throw new Error("This device cannot open compressed backups.");
              stream = stream.pipeThrough(new DecompressionStream("gzip"));
            }
            parsed = await window.SplitAppBackupStream.parse(stream, { yieldEvery: 100 });
          } finally { await plugin.closeFolderReadStream({ id: streamId }).catch(() => {}); }
        } else {
          let content;
          if (/\.gz$/i.test(file.name) && plugin.readBinaryFile && typeof DecompressionStream === "function") {
          // Compressed backup copy: read the bytes and inflate them.
            const { base64Content } = await plugin.readBinaryFile({ uri: file.uri, maxBytes: 64 * 1024 * 1024 });
            const binary = atob(base64Content || ""), bytes = new Uint8Array(binary.length);
            for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
            content = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
          } else content = (await plugin.readFile({ uri: file.uri })).content;
          parsed = JSON.parse(content);
        }
        const items = Array.isArray(parsed) ? parsed : parsed?.items;
        if (!Array.isArray(items)) throw new Error("Database has no game list");
        return {
          items,
          history: Array.isArray(parsed.history) ? parsed.history : [],
          preferences: parsed.preferences && typeof parsed.preferences === "object" ? parsed.preferences : {}
        };
      } catch (error) {
        console.warn(`Could not read ScreenMark database file ${file.name}; trying the next recovery copy`, error);
      }
    }
    const tarBackups = files.filter(entry => entry.uri && new RegExp(`^${app.key}_backup_\\d{4}-\\d{2}-\\d{2}\\.tar$`, "i").test(entry.name))
      .sort((a, b) => (Number(b.lastModified) || 0) - (Number(a.lastModified) || 0) || b.name.localeCompare(a.name));
    for (const file of tarBackups) {
      try {
        if (!plugin.readTarEntry) break;
        const result = await plugin.readTarEntry({ uri: file.uri, entryName: databaseFileName });
        const parsed = JSON.parse(result.content);
        const items = Array.isArray(parsed) ? parsed : parsed?.items;
        if (!Array.isArray(items)) throw new Error("Archive database has no game list");
        return {
          items,
          history: Array.isArray(parsed.history) ? parsed.history : [],
          preferences: parsed.preferences && typeof parsed.preferences === "object" ? parsed.preferences : {}
        };
      } catch (error) {
        console.warn(`Could not restore ScreenMark database from ${file.name}; trying the next recovery copy`, error);
      }
    }
    const mirroredItems = await listFolderTreeItems(uri, { hydrate: false });
    return mirroredItems.length ? { items: mirroredItems, history: [], preferences: {}, fromItemTree: true } : null;
  }

  async function hydrateFolderData(data, uri) {
    if (!data || !Array.isArray(data.items)) return data;
    const mirroredItems = await listFolderTreeItems(uri, { hydrate: false });
    if (!mirroredItems.length) return data;
    const mirroredById = new Map(mirroredItems.map(item => [String(item.id), item]));
    return {
      ...data,
      items: data.items.map(item => {
        const mirrored = mirroredById.get(String(item.id));
        if (!mirrored) return item;
        const databaseIsNewer = (Number(item.updatedAt) || 0) >= (Number(mirrored.updatedAt) || 0);
        const freshest = databaseIsNewer ? item : mirrored;
        return {
          // Use the newest tracked record while taking portable artwork refs
          // and cached provider details from whichever copy has them.
          ...freshest,
          cachedDetails: freshest.cachedDetails || (databaseIsNewer ? mirrored.cachedDetails : item.cachedDetails),
          localImageFiles: mirrored.localImageFiles || item.localImageFiles,
          thumbnailPath: mirrored.thumbnailPath || item.thumbnailPath,
          thumbnailMime: mirrored.thumbnailMime || item.thumbnailMime,
          ...(mirrored.localThumbnailData ? { localThumbnailData: mirrored.localThumbnailData } : {})
        };
      })
    };
  }

  // Large libraries (or any with compact titles) are written to database.json title by title through the native stream
  // API instead of building one giant string.
  const STREAM_MIN_ITEMS = 1500;
  const shouldStreamDatabase = (payload, plugin) => Boolean(plugin?.openFolderStream && Array.isArray(payload.items) && (payload.items.length >= STREAM_MIN_ITEMS || payload.items.some(isCompactItem)));
  async function writeDatabaseStreamed(payload, uri, plugin, { batchSize = 8 } = {}) {
    const atomic = typeof plugin.renameFolderFile === "function";
    // Keep .json as the final suffix: some SAF providers append the MIME
    // extension when the temporary name itself ends in .tmp.
    const tempName = name => atomic ? name.replace(/\.json$/i, ".tmp.json") : name;
    const targets = [{ id: `db-tree-${Date.now()}`, dirPath: [folderTreeName], fileName: tempName("database.json"), finalName: "database.json" }, { id: `db-root-${Date.now()}`, fileName: tempName(databaseFileName), finalName: databaseFileName }];
    const opened = [];
    const write = text => Promise.all(opened.map(target => plugin.writeFolderStream({ id: target.id, content: text })));
    try {
      for (const target of targets) {
        await plugin.openFolderStream({ uri, id: target.id, dirPath: target.dirPath, fileName: target.fileName });
        opened.push(target);
      }
      const items = payload.items || [];
      let buffer = '{"items":[', first = true;
      for (let offset = 0; offset < items.length; offset += batchSize) {
        const batch = await detailedItems(items.slice(offset, offset + batchSize));
        for (const item of batch) { buffer += (first ? "" : ",") + JSON.stringify(portableItem(item)); first = false; }
        if (buffer.length >= 256 * 1024) { await write(buffer); buffer = ""; }
        // Let input and page rendering run after each small batch, even when
        // individual titles are compact and the output chunk is still small.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      const history = Array.isArray(payload.history) ? payload.history : [], preferences = payload.preferences && typeof payload.preferences === "object" ? payload.preferences : {};
      buffer += `],"history":${JSON.stringify(history)},"preferences":${JSON.stringify(withoutSecrets(preferences))}}`;
      await write(buffer);
    } finally { await Promise.all(opened.map(target => plugin.closeFolderStream({ id: target.id }).catch(() => {}))); }
    if (atomic) await Promise.all(targets.map(target => plugin.renameFolderFile({ uri, dirPath: target.dirPath, fromName: target.fileName, toName: target.finalName })));
  }

  const folderStampKey = `${storageKey}_folder_stamp`;
  async function folderDatabaseSize(uri, plugin) {
    try { return Number(((await plugin.listFiles({ uri }))?.files || []).find(file => file.name === databaseFileName)?.size) || 0; } catch (_) { return 0; }
  }
  async function recordFolderStamp(uri, count, plugin) {
    const size = await folderDatabaseSize(uri, plugin);
    try { localStorage.setItem(folderStampKey, JSON.stringify(size ? { uri, count, size } : {})); } catch (_) {}
  }
  async function canSkipFolderRead(uri, count) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!plugin?.listFiles || !(count >= slimMinItems())) return false;
    try {
      const stamp = JSON.parse(localStorage.getItem(folderStampKey) || "{}");
      return Boolean(stamp.size) && stamp.uri === uri && stamp.count === count && stamp.size === await folderDatabaseSize(uri, plugin);
    } catch (_) { return false; }
  }

  let pendingFolderSnapshot = null, folderSnapshotDrain = null;
  function queueFolderDatabaseWrite(payload, uri = activeFolderUri, { syncTree = true, backup = true } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!uri || !plugin?.writeFile) return Promise.resolve();
    invalidateGamesIndex();
    // Keep one pending snapshot per folder. If another caller arrives before
    // its write starts, replace the older revision and share the same promise.
    // A caller arriving during a write schedules exactly one follow-up.
    if (pendingFolderSnapshot?.uri === uri) {
      pendingFolderSnapshot.payload = payload;
      pendingFolderSnapshot.syncTree ||= syncTree;
      pendingFolderSnapshot.backup ||= backup;
      const promise = new Promise((resolve, reject) => pendingFolderSnapshot.waiters.push({ resolve, reject }));
      return promise;
    }
    let resolveSnapshot, rejectSnapshot;
    const promise = new Promise((resolve, reject) => { resolveSnapshot = resolve; rejectSnapshot = reject; });
    const request = { payload, uri, plugin, syncTree, backup, promise, waiters: [{ resolve: resolveSnapshot, reject: rejectSnapshot }] };
    pendingFolderSnapshot = request;
    scheduleFolderSnapshotDrain();
    return request.promise;
  }

  function scheduleFolderSnapshotDrain() {
    if (folderSnapshotDrain || !pendingFolderSnapshot) return;
    const drain = (async () => {
      while (pendingFolderSnapshot) {
        const request = pendingFolderSnapshot;
        pendingFolderSnapshot = null;
        activeFolderSnapshots++;
        let failure = null;
        try {
          // Build the content only when this revision is actually selected for
          // writing, avoiding duplicate whole-library serialization at startup.
          const streamed = shouldStreamDatabase(request.payload, request.plugin);
          if (streamed) {
            await writeDatabaseStreamed(request.payload, request.uri, request.plugin);
            invalidateGamesIndex();
            await recordFolderStamp(request.uri, request.payload.items.length, request.plugin);
          } else {
            const content = JSON.stringify(portableData(request.payload));
            try { localStorage.removeItem(folderStampKey); } catch (_) {}
            if (request.plugin.writeNestedFile) await request.plugin.writeNestedFile({ uri: request.uri, dirPath: [folderTreeName], fileName: "database.json", content });
            invalidateGamesIndex();
            await request.plugin.writeFile({ uri: request.uri, fileName: databaseFileName, content });
          }
        } catch (error) { failure = error; }
        finally { activeFolderSnapshots = Math.max(0, activeFolderSnapshots - 1); }
        pendingFolderSync = { payload: request.payload, uri: request.uri, plugin: request.plugin, snapshotWrite: Promise.resolve(), syncTree: request.syncTree, backup: request.backup };
        scheduleFolderSyncDrain();
        if (!failure) await folderSyncDrain?.catch(() => {});
        request.waiters.forEach(waiter => failure ? waiter.reject(failure) : waiter.resolve());
      }
    })();
    folderSnapshotDrain = drain.finally(() => {
      folderSnapshotDrain = null;
      if (pendingFolderSnapshot) scheduleFolderSnapshotDrain();
    });
  }

  function scheduleFolderSyncDrain() {
    if (folderSyncDrain || !pendingFolderSync) return;
    const drain = folderWriteQueue.catch(() => {}).then(async () => {
      while (pendingFolderSync) {
        const next = pendingFolderSync;
        pendingFolderSync = null;
        try {
          await next.snapshotWrite;
          if (next.syncTree) await syncFolderTree(next.payload, next.uri);
          if (next.backup) await writeFolderBackup(next.payload, next.uri, next.plugin);
          if (activeFolderUri === next.uri) writeMirror(idbHealthy ? { items: [], history: next.payload.history || [], preferences: next.payload.preferences || {} } : { ...portableData(next.payload), preferences: next.payload.preferences });
        } catch (error) { console.warn("Could not finish syncing ScreenMark data to the selected folder", error); }
      }
    });
    folderSyncDrain = drain;
    folderWriteQueue = drain.finally(() => {
      folderSyncDrain = null;
      if (pendingFolderSync) scheduleFolderSyncDrain();
    });
  }

  async function writeFolderBackup(payload, uri, plugin) {
    // An emptied library never becomes an archive: it could push a good one out of retention.
    if (payload.preferences?.backupSchedule !== "daily" || !plugin?.exportTarArchive || !payload.items?.length) return;
    let hashes = {};
    try { hashes = JSON.parse(localStorage.getItem(folderArchiveHashKey) || "{}"); } catch (_) {}
    if (!hashes || typeof hashes !== "object") hashes = {};
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const datedHashes = hashes[uri] && typeof hashes[uri] === "object" ? hashes[uri] : {};
    // One archive a day; checked before fingerprinting so later saves cost nothing.
    if (datedHashes[date]) return;
    const fingerprint = folderArchiveFingerprint(payload);
    const prefix = `${app.key}_backup_`;
    const tarFileName = `${prefix}${date}.tar`;
    await plugin.exportTarArchive({
      uri,
      sourceDirPath: [folderTreeName],
      tarFileName,
      extraJsonFileName: databaseFileName
    });
    hashes[uri] = { ...datedHashes, [date]: fingerprint };
    try { localStorage.setItem(folderArchiveHashKey, JSON.stringify(hashes)); } catch (_) {}

    const retention = Math.max(1, Number(payload.preferences?.backupRetention) || 10);
    try {
      const backups = ((await plugin.listFiles({ uri }))?.files || [])
        .filter(file => file.uri && new RegExp(`^${prefix}\\d{4}-\\d{2}-\\d{2}\\.tar$`, "i").test(file.name))
        .sort((a, b) => b.name.localeCompare(a.name));
      for (const oldBackup of backups.slice(retention)) await plugin.deleteFile?.({ uri: oldBackup.uri });
    } catch (error) { console.warn("Could not apply ScreenMark backup retention", error); }
  }

  let libraryMirrorBackfill = null;
  function backfillAndroidLibraryMirror(data) {
    const plugin = window.Capacitor?.Plugins?.EncryptedStore;
    if (!plugin?.isLibraryMirrorReady || !plugin?.syncMirrorBatch || !plugin?.finishLibraryMirrorSync || !Array.isArray(data?.items) || libraryMirrorBackfill) return;
    libraryMirrorBackfill = (async () => {
      const items = data.items.filter(item => item?.id != null);
      const status = await plugin.isLibraryMirrorReady({ ids: items.map(item => String(item.id)) });
      if (status?.ready) return;
      for (let offset = 0; offset < items.length; offset += 8) {
        const fullItems = await detailedItems(items.slice(offset, offset + 8));
        const batch = fullItems.map(portableItem);
        await plugin.syncMirrorBatch({ items: batch });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      await plugin.setMeta?.({ data: JSON.stringify({ history: data.history || [], preferences: data.preferences || {} }) });
      await plugin.finishLibraryMirrorSync({ count: items.length });
    })().catch(error => console.warn("Could not backfill the Android app-data mirror", error)).finally(() => { libraryMirrorBackfill = null; });
  }

  // fast: return what IndexedDB already holds without touching the (slow) Android folder, or
  // `null` when there is nothing local yet so the caller falls back to the full restore.
  async function load({ fast = false } = {}) {
    // Backfill the Android/data recovery mirror in the background; normal app
    // startup still reads the faster IndexedDB/internal record stores.
    try { window.Capacitor?.Plugins?.EncryptedStore?.ensureMirror?.().catch(error => console.warn("Could not prepare the Android app-data mirror", error)); } catch (_) {}
    const mirror = readMirror();
    let data = {
      items: Array.isArray(mirror.items) ? mirror.items : [],
      history: Array.isArray(mirror.history) ? mirror.history : [],
      preferences: mirror.preferences && typeof mirror.preferences === "object" ? mirror.preferences : {}
    };
    if (idbHealthy) {
      try {
        const stored = await window.SplitAppIDB.loadAll({ slim: true, slimMin: slimMinItems() });
        if (!stored.empty) {
          data = { items: stored.items, history: stored.history.length ? stored.history : data.history, preferences: { ...data.preferences, ...stored.preferences } };
        } else if (data.items.length) {
          // First run after upgrade: move the old localStorage library into IndexedDB.
          await window.SplitAppIDB.save(data);
          writeMirror(data);
        }
      } catch (error) { console.warn("IndexedDB load failed; using localStorage", error); idbHealthy = false; }
    }
    if (fast) {
      if (!data.items.length) return null;
      discardRemovedFields(data);
      const castIds = data.items.filter(hasPersistedCast).map(item => String(item.id));
      if (castIds.length) save(data, { ids: castIds }).catch(error => console.warn("Could not remove old cached cast records", error));
      return { ...data, loadedFromFolder: false, fast: true };
    }
    let folderData = null;
    const encryptedItemIds = new Set();
    let encryptedItems = [];
    // Startup never opens Android's document picker itself: the storage gate (see app.js) does that once the user taps Choose folder.
    const folderUri = await getFolderUri({ prompt: false });
    // In the Android app the library database lives in a folder you choose: with none chosen yet (or the old one gone) the storage gate asks for one before anything loads.
    if (!folderUri && hasFolderPlugin()) throw new Error("Choose a folder for your library database.");
    // A huge library is not re-read from the folder at every launch when the folder database is exactly the one this app last wrote
    // (same title count and file size): the local database is current. Anything else (another device, a restore) reads it as before.
    let folderSkipped = false;
    if (folderUri) {
      folderSkipped = await canSkipFolderRead(folderUri, data.items.length);
      if (!folderSkipped) folderData = await readFolderDatabase(folderUri);
    }

    const plugin = window.Capacitor?.Plugins?.EncryptedStore;
    if (plugin?.getItems && plugin?.getMeta) {
      try {
        // IndexedDB is the normal library source. Pulling the encrypted JSON over Capacitor on every launch
        // blocks other bridge calls; only fetch it to recover an empty local library.
        const [itemsResult, metaResult] = await Promise.all([data.items.length ? Promise.resolve(null) : plugin.getItems(), plugin.getMeta()]);
        if (!data.items.length && itemsResult?.exists && itemsResult.data) {
          const items = JSON.parse(itemsResult.data);
          if (Array.isArray(items)) {
            encryptedItems = items;
            data.items = items;
            items.forEach(item => { if (item?.id != null) encryptedItemIds.add(String(item.id)); });
          }
        }
        if (metaResult?.exists && metaResult.data) {
          const meta = JSON.parse(metaResult.data);
          if (Array.isArray(meta.history)) data.history = meta.history;
          if (meta.preferences && typeof meta.preferences === "object") data.preferences = { ...data.preferences, ...meta.preferences };
        }
      } catch (error) { console.warn(`${app.name} encrypted restore failed`, error); }
    }
    let folderNeedsPersist = false;
    if (folderData) {
      const localById = new Map((data.items || []).map(item => [String(item.id), item]));
      const fields = ["title", "category", "status", "progress", "updatedAt", "source", "metadataSource", "providerId", "thumbnailPath", "thumbnailMime", "episodeNotes", "episodeRatings"];
      folderNeedsPersist = (folderData.items || []).some(remote => {
        if (remote?.id == null) return false;
        const local = localById.get(String(remote.id));
        if (!local) return true;
        if ((Number(remote.updatedAt) || 0) > (Number(local.updatedAt) || 0)) return true;
        if (fields.some(key => JSON.stringify(remote[key]) !== JSON.stringify(local[key]))) return true;
        return (Number(remote.cachedDetails?.fetchedAt) || 0) > (Number(local.cachedDetails?.fetchedAt) || 0);
      }) || JSON.stringify(folderData.history || []) !== JSON.stringify(data.history || [])
        || JSON.stringify(withoutSecrets(folderData.preferences)) !== JSON.stringify(withoutSecrets(data.preferences));
    }
    // The selected folder is the portable source of truth when it already has
    // a ScreenMark database. Otherwise migrate this device's existing data into it.
    if (folderData) {
      const byId = new Map();
      for (const candidate of [...(data.items || []), ...(folderData.items || [])]) {
        if (!candidate || candidate.id == null) continue;
        const id = String(candidate.id), previous = byId.get(id);
        if (!previous) byId.set(id, candidate);
        else if ((Number(candidate.updatedAt) || 0) >= (Number(previous.updatedAt) || 0)) {
          byId.set(id, {
            ...previous,
            ...candidate,
            cachedDetails: candidate.cachedDetails || previous.cachedDetails,
            facts: candidate.facts || previous.facts,
            image: candidate.image || previous.image,
            backdrop: candidate.backdrop || previous.backdrop,
            description: candidate.description || previous.description,
            localImageFiles: candidate.localImageFiles || previous.localImageFiles,
            thumbnailPath: candidate.thumbnailPath || previous.thumbnailPath,
            thumbnailMime: candidate.thumbnailMime || previous.thumbnailMime
          });
        } else {
          if (!previous.cachedDetails && candidate.cachedDetails) previous.cachedDetails = candidate.cachedDetails;
          if (!previous.facts && candidate.facts) previous.facts = candidate.facts;
          if (!previous.localImageFiles && candidate.localImageFiles) previous.localImageFiles = candidate.localImageFiles;
          if (!previous.thumbnailPath && candidate.thumbnailPath) previous.thumbnailPath = candidate.thumbnailPath;
        }
      }
      const history = [...new Map([...(data.history || []), ...(folderData.history || [])].map(entry => [JSON.stringify(entry), entry])).values()];
      data = {
        items: [...byId.values()],
        history,
        preferences: folderData.fromItemTree ? { ...data.preferences, ...folderData.preferences } : keepSecrets(folderData.preferences, data.preferences)
      };
    }
    // database.json already carries every game's artwork refs; walking ~1500 game folders over the
    // storage framework (minutes) is only needed when the library itself came from that tree.
    if (folderUri && folderData?.fromItemTree) data = await hydrateFolderData(data, folderUri);
    discardRemovedFields(data);
    const castIds = data.items.filter(hasPersistedCast).map(item => String(item.id));
    if (castIds.length) save(data, { ids: castIds }).catch(error => console.warn("Could not remove old cached cast records", error));
    itemIds.clear();
    itemSnapshots.clear();
    // If the encrypted item copy was skipped, IndexedDB already represents this local snapshot.
    (encryptedItems.length ? encryptedItems : data.items).forEach(item => {
      if (item?.id == null) return;
      const id = String(item.id);
      itemIds.add(id);
      itemSnapshots.set(id, snapshotFingerprint(JSON.stringify(portableItem(item))));
    });
    // Avoid rewriting a large folder snapshot at every launch when its item set and timestamps already match.
    const folderStamp = new Map((folderData?.items || []).map(item => [String(item.id), Number(item.updatedAt) || 0]));
    const folderBehind = !folderSkipped && (!folderData || folderStamp.size !== data.items.length || (folderData.items || []).some(hasPersistedCast) || data.items.some(item => (Number(item.updatedAt) || 0) > (folderStamp.get(String(item.id)) ?? -1)));
    if (folderUri && (folderBehind || !(await hasCurrentFolderLayout(folderUri, data.items)))) {
      queueFolderDatabaseWrite(data, folderUri).then(() => { folderLastCount = data.items.length; }).catch(error => console.warn("Could not save or migrate the restored database folder", error));
    } else if (folderUri) folderLastCount = data.items.length;
    if (data.items.length >= slimMinItems() && window.SplitAppIDB?.compactDetails) data = { ...data, items: data.items.map(item => item?.cachedDetails && !item.cachedDetails.compact ? { ...item, cachedDetails: window.SplitAppIDB.compactDetails(item.cachedDetails) } : item) };
      backfillAndroidLibraryMirror(data);
      return { ...data, loadedFromFolder: Boolean(folderData), folderNeedsPersist };
  }

  let appSaveQueue = Promise.resolve(), appSnapshotQueue = Promise.resolve();
  const clone = value => typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  const hasEncryptedStore = () => Boolean(window.Capacitor?.Plugins?.EncryptedStore?.setItem);

  // Folder snapshots rewrite the whole library through Android's storage framework, so they
  // are coalesced (and the app's private encrypted store, written per game, stays the
  // durable copy). Deletions flush at once so a stale folder can never resurrect a game.
  let folderDelayMs = 5000; // Settings → Backups → Folder Sync Delay
  let folderTimer = 0, folderLatest = null, folderLastCount = -1, folderLastWriteMs = 0;
  // A short delay is only kept while a folder write is cheap: after a slow write (a big library over the storage framework) the next one
  // waits at least 1.5x as long as the last took, up to 30 s, so a burst of edits cannot keep a long write running back to back.
  const adaptiveFolderDelay = base => base === 0 ? 0 : Math.max(base, Math.min(30000, Math.round(folderLastWriteMs * 1.5)));
  function runFolderWrite() {
    clearTimeout(folderTimer); folderTimer = 0;
    const latest = folderLatest; folderLatest = null;
    if (!latest) return Promise.resolve();
    const payload = latest.getPayload();
    folderLastCount = payload.items.length;
    // Tell the UI once the folder mirror is written: thumbnail paths and fingerprints exist only after this point.
    const startedAt = Date.now();
    return queueFolderDatabaseWrite(payload, activeFolderUri, latest).finally(() => { folderLastWriteMs = Date.now() - startedAt; try { window.dispatchEvent(new Event("screenmark:folder-written")); } catch (_) {} });
  }
  function scheduleFolderWrite(getPayload, count, urgent, options = {}) {
    if (!activeFolderUri) return Promise.resolve();
    // A later light save must not cancel the tree sync or archive an earlier pending one asked for.
    folderLatest = { getPayload, syncTree: options.syncTree !== false || Boolean(folderLatest?.syncTree), backup: options.backup !== false || Boolean(folderLatest?.backup) };
    const delay = options.background ? Math.max(folderDelayMs, 30000) : adaptiveFolderDelay(folderDelayMs);
    // Background metadata refreshes already commit each title to IndexedDB and
    // the encrypted snapshot. Rewriting the selected-folder database for every
    // title can leave sync appearing stuck at its final count on large SAF
    // libraries. Keep the latest snapshot queued and coalesce it in the
    // background, even when the user's foreground folder delay is zero.
    if (!options.background && (urgent || (delay === 0 && !hasEncryptedStore()) || (folderLastCount >= 0 && count < folderLastCount) || folderLastCount < 0)) return runFolderWrite();
    clearTimeout(folderTimer); folderTimer = setTimeout(runFolderWrite, delay);
    return Promise.resolve();
  }
  function flushFolderNow() { return folderLatest ? runFolderWrite() : Promise.resolve(); }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushFolderNow(); });
    window.addEventListener("pagehide", flushFolderNow);
  }

  // Capture each revision before waiting in the queue. Encrypted-store writes
  // must finish in the same order as user changes or an older snapshot can win.
  // scope: undefined/{full} rewrites by diffing everything; {ids, removed} touches only
  // those games; {meta} saves just preferences/history.
  function save(data, scope = { full: true }) {
    data = isRecord(data) ? data : {};
    scope = isRecord(scope) ? scope : { full: true };
    const sourceItems = Array.isArray(data.items) ? data.items : [];
    const fullSave = Boolean(scope.full || !idbHealthy);
    // Scoped item updates arrive with the exact changed row objects from the
    // app's id index. Avoid validating/scanning the entire library before
    // taking this path; full validation remains in place for full snapshots.
    const items = fullSave ? sourceItems.filter(isLibraryItem) : sourceItems;
    const history = Array.isArray(data.history) ? clone(data.history.filter(isRecord)) : [];
    const preferences = isRecord(data.preferences) ? clone(data.preferences) : {};
    data = { ...data, items, history, preferences };
    if (preferences.folderSyncDelay !== undefined && Number.isFinite(Number(preferences.folderSyncDelay))) folderDelayMs = Math.max(0, Number(preferences.folderSyncDelay)) * 1000;
    let payload, trackedItems = [], removedIds = [], detailRefs = [];
    if (fullSave) {
      trackedItems = items;
      const nextIds = new Set(items.map(item => String(item.id)));
      removedIds = [...itemIds].filter(id => !nextIds.has(id));
      payload = { items: Array.isArray(data.items) ? clone(data.items) : [], history, preferences, urgent: Boolean(scope.urgent) };
      detailRefs = trackedItems.filter(item => Object.prototype.hasOwnProperty.call(item, "cachedDetails"));
      payload.detailsChangedIds = detailRefs.filter(item => itemDetailsRefs.get(String(item.id)) !== item.cachedDetails).map(item => String(item.id));
    } else {
      const wanted = new Set((Array.isArray(scope.ids) ? scope.ids : []).map(String));
      trackedItems = Array.isArray(data.changedItems)
        ? data.changedItems.filter(item => isLibraryItem(item) && wanted.has(String(item.id)))
        : wanted.size ? items.filter(item => wanted.has(String(item.id))) : [];
      const changed = clone(trackedItems);
      removedIds = (Array.isArray(scope.removed) ? scope.removed : []).map(String);
      const live = items;
      payload = { scoped: true, changed, removedIds, history, preferences, live, count: Array.isArray(live) ? live.length : 0, urgent: Boolean(scope.urgent), backgroundMirror: Boolean(scope.backgroundMirror) };
      detailRefs = trackedItems.filter(item => Object.prototype.hasOwnProperty.call(item, "cachedDetails"));
      payload.detailsChangedIds = detailRefs.filter(item => itemDetailsRefs.get(String(item.id)) !== item.cachedDetails).map(item => String(item.id));
    }
    const write = appSaveQueue.then(() => saveSnapshot(payload), () => saveSnapshot(payload));
    const committed = write.then(() => {
      detailRefs.forEach(item => itemDetailsRefs.set(String(item.id), item.cachedDetails));
      removedIds.forEach(id => itemDetailsRefs.delete(String(id)));
    });
    appSaveQueue = committed.catch(() => {});
    return committed;
  }

  // Persist a single title to IndexedDB and queue its recovery mirrors without
  // awaiting those slower stores. Metadata sync can then use the committed
  // database row as its durable completion boundary.
  async function saveLibraryItemToIDB(item, state = {}) {
    if (!isLibraryItem(item) || !window.SplitAppIDB?.saveSome) throw new Error("IndexedDB is unavailable for this library item.");
    const data = { items: [item], history: state.history || [], preferences: state.preferences || {} };
    const save = async () => {
      const stored = activeFolderUri ? portableItem(item) : browserData({ items: [item] }).items[0];
      await window.SplitAppIDB.saveSome({ changed: [stored], history: data.history, preferences: data.preferences });
      writeMirror({ items: [], history: data.history, preferences: data.preferences });
      // Without the whole library there is nothing safe to write: database.json would hold only this title.
      const folderWrite = !state.liveItems ? Promise.resolve() : scheduleFolderWrite(() => ({ items: state.liveItems, history: data.history, preferences: data.preferences }), state.itemCount ?? itemIds.size, false, { syncTree: false, backup: false, background: true });
      const snapshotWrite = appSnapshotQueue.then(async () => {
        const plugin = window.Capacitor?.Plugins?.EncryptedStore;
        if (!plugin?.setItem || !plugin?.setMeta) return;
        const [snapshot] = await writeItemSnapshots([item], plugin, { includeDetails: itemIds.size < SNAPSHOT_FULL_DETAILS_LIMIT });
        const meta = JSON.stringify({ history: data.history, preferences: data.preferences });
        if (meta !== lastMetaJson) await plugin.setMeta({ data: meta });
        if (snapshot) itemSnapshots.set(snapshot[0], snapshot[1]);
        itemIds.add(String(item.id)); lastMetaJson = meta;
      });
      appSnapshotQueue = snapshotWrite.catch(() => {});
      snapshotWrite.catch(error => console.warn("Could not mirror background metadata refresh yet", error));
      folderWrite.catch(error => console.warn("Could not mirror background metadata refresh yet", error));
    };
    const committed = appSaveQueue.then(save, save);
    appSaveQueue = committed.catch(() => {});
    await committed;
  }

  let lastMetaJson = "";
  async function saveScoped(payload) {
    const stored = payload.changed.map(item => (activeFolderUri ? portableItem(item) : browserData({ items: [item] }).items[0]));
    try { await window.SplitAppIDB.saveSome({ changed: stored, removedIds: payload.removedIds, detailsChangedIds: payload.detailsChangedIds, history: payload.history, preferences: payload.preferences }); }
    catch (error) { console.warn("IndexedDB save failed; falling back to a full save", error); idbHealthy = false; throw error; }
    writeMirror({ items: [], history: payload.history, preferences: payload.preferences });
    const folderWrite = scheduleFolderWrite(
      // Large libraries stream one batch at a time below. Do not clone/strip
      // every title here on the UI thread when a single title is deleted.
      () => ({ items: payload.live, history: payload.history, preferences: payload.preferences }),
      payload.count,
      payload.urgent || payload.removedIds.length > 0,
      // Deletions use the "Backup before changes" export instead, so they never
      // become the day's archive. Other saves write it at most once a day.
      { syncTree: false, backup: !payload.removedIds.length, background: payload.backgroundMirror }
    );
    // A removal only has to delete those titles' folders, not walk the whole tree again.
    if (payload.removedIds.length && activeFolderUri) {
      const uri = activeFolderUri, ids = [...payload.removedIds];
      folderWriteQueue = folderWriteQueue.then(() => removeItemFolders(ids, uri)).catch(error => console.warn("Could not remove deleted title folders", error));
    }
    const writeNativeSnapshots = async () => {
      const plugin = window.Capacitor?.Plugins?.EncryptedStore;
      if (plugin?.setItem && plugin?.setMeta) {
        const changedSnapshots = await writeItemSnapshots(payload.changed, plugin, { includeDetails: payload.count < SNAPSHOT_FULL_DETAILS_LIMIT });
        await deleteItemSnapshots(payload.removedIds, plugin);
        const meta = JSON.stringify({ history: payload.history, preferences: payload.preferences });
        if (meta !== lastMetaJson) await plugin.setMeta({ data: meta });
        changedSnapshots.forEach(([id, fingerprint]) => { itemSnapshots.set(id, fingerprint); itemIds.add(id); });
        payload.removedIds.forEach(id => { itemSnapshots.delete(id); itemIds.delete(id); });
        lastMetaJson = meta;
      }
    };
    // Preserve native snapshot ordering while allowing background metadata
    // refreshes to finish as soon as their durable IndexedDB write completes.
    const snapshotWrite = appSnapshotQueue.then(writeNativeSnapshots, writeNativeSnapshots);
    appSnapshotQueue = snapshotWrite.catch(() => {});
    if (payload.backgroundMirror) {
      snapshotWrite.catch(error => console.warn("Could not mirror the refreshed title to the encrypted snapshot yet", error));
      folderWrite.catch(error => console.warn("Could not mirror background metadata refresh yet", error));
      return;
    }
    try { await snapshotWrite; } finally { await folderWrite; }
  }

  async function saveSnapshot(payload) {
    if (payload.scoped) {
      try { await saveScoped(payload); return; }
      catch (_) { /* fall through to a full save below */ }
      payload = { items: clone(payload.live || []), history: payload.history, preferences: payload.preferences, detailsChangedIds: payload.detailsChangedIds, urgent: payload.urgent };
    }
    const stored = activeFolderUri ? portableData(payload) : browserData(payload);
    if (idbHealthy) {
      try { await window.SplitAppIDB.save({ ...stored, detailsChangedIds: payload.detailsChangedIds }); }
      catch (error) { console.warn("IndexedDB save failed; using localStorage", error); idbHealthy = false; }
    }
    writeMirror(stored);
    const folderWrite = scheduleFolderWrite(() => payload, payload.items.length, payload.urgent);
    const writeFullSnapshots = async () => {
      const plugin = window.Capacitor?.Plugins?.EncryptedStore;
      if (plugin?.setItem && plugin?.setMeta) {
        const nextIds = new Set(payload.items.map(item => String(item.id)));
        const changedSnapshots = await writeItemSnapshots(payload.items, plugin, { includeDetails: payload.items.length < SNAPSHOT_FULL_DETAILS_LIMIT });
        const removedIds = [...itemIds].filter(id => !nextIds.has(id));
        await deleteItemSnapshots(removedIds, plugin);
        const meta = JSON.stringify({ history: payload.history, preferences: payload.preferences });
        await plugin.setMeta({ data: meta }); lastMetaJson = meta;
        itemIds.clear(); nextIds.forEach(id => itemIds.add(id));
        itemSnapshots.clear();
        changedSnapshots.forEach(([id, fingerprint]) => itemSnapshots.set(id, fingerprint));
        // Unchanged records were already represented in itemSnapshots; retain their compact fingerprints.
        for (const [id, fingerprint] of [...itemSnapshots]) if (!nextIds.has(id)) itemSnapshots.delete(id);
      }
    };
    const snapshotWrite = appSnapshotQueue.then(writeFullSnapshots, writeFullSnapshots);
    appSnapshotQueue = snapshotWrite.catch(() => {});
    try { await snapshotWrite; } finally { await folderWrite; }
  }

  async function chooseFolder(currentData) {
    if (!hasFolderPlugin()) throw new Error("Folder storage is only available in the ScreenMark Android app.");
    await flushJournals();
    const previousUri = activeFolderUri;
    const plugin = window.Capacitor.Plugins.BackupFolder;
    const picked = await plugin.pickFolder();
    if (!picked?.uri) throw new Error("No storage folder was selected.");
    activeFolderUri = picked.uri;
    if (previousUri !== activeFolderUri) { Object.keys(journalCache).forEach(key => { delete journalCache[key]; journalReady[key] = false; }); }
    localStorage.setItem(folderUriKey, activeFolderUri);
    try { await plugin.rememberFolder?.({ uri: activeFolderUri }); } catch (_) {}
    let data = await readFolderDatabase(activeFolderUri);
    const loadedFromFolder = Boolean(data);
    if (!data) {
      data = {
        items: Array.isArray(currentData?.items) ? currentData.items : [],
        history: Array.isArray(currentData?.history) ? currentData.history : [],
        preferences: currentData?.preferences && typeof currentData.preferences === "object" ? currentData.preferences : {}
      };
      await queueFolderDatabaseWrite(data, activeFolderUri);
    }
    if (loadedFromFolder) data = await hydrateFolderData(data, activeFolderUri);
    return { ...data, loadedFromFolder };
  }

  async function inspectFolder() {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!hasFolderPlugin() || !plugin) return { configured: false, valid: false, databaseExists: false, unsupported: true };
    const uri = await getFolderUri({ prompt: false });
    if (!uri || !plugin) return { configured: false, valid: false, databaseExists: false };
    const result = await plugin.listFiles({ uri });
    const files = result?.files || [];
    const tree = files.find(file => file.name === folderTreeName && file.uri);
    const treeFiles = tree ? (await plugin.listFiles({ uri: tree.uri }))?.files || [] : [];
    const mediaFoldersReady = treeFiles.some(file => file.name === folderLayoutMarker && file.uri);
    const rootHasDatabase = files.some(file => file.name === databaseFileName
      || new RegExp(`^${app.key}_backup_\\d{4}-\\d{2}-\\d{2}\\.tar$`, "i").test(file.name)
      || new RegExp(`^${app.key}-backup-\\d{4}-\\d{2}-\\d{2}\\.json(?:\\.gz)?$`, "i").test(file.name));
    let itemTreeHasData = false;
    const categoryDirs = treeFiles.filter(file => ["movies", "series", "shows", "titles"].includes(file.name) && file.uri);
    // Listing every title folder is slow; skip it when a database file already proves the folder is in use.
    if (categoryDirs.length && !rootHasDatabase && !treeFiles.some(file => file.name === "database.json")) {
      const categoryContents = await Promise.all(categoryDirs.map(directory => plugin.listFiles({ uri: directory.uri })));
      itemTreeHasData = categoryContents.some(result => (result?.files || []).some(file => file.uri));
    }
    const databaseExists = rootHasDatabase || treeFiles.some(file => file.name === "database.json") || itemTreeHasData;
    return { configured: true, valid: true, databaseExists, mediaFoldersReady, uri };
  }

  // Streams the library to a file in small chunks, so a 1500-game export never builds one huge string
  // or sends one huge message across the Android bridge (that crashed the app).
  // mode "ask": Android's "Save as" screen. mode "folder": the chosen backup folder. mode "share": Android's share sheet.
  // Backups name where each title came from (source + source id) so a restore can match it exactly instead of guessing by title.
  const backupRefOf = item => ({ id: String(item?.id ?? ""), source: String(item?.metadataSource || item?.source || "manual"), providerId: String(item?.providerId ?? ""), category: String(item?.category || ""), title: String(item?.title || ""), year: String(item?.year || "") });
  // blob: links point at this page's memory and are dead after a restore, so they never go into a backup (the real files are re-fetched).
  const dropBlobUrls = value => {
    if (typeof value === "string") return /^blob:/i.test(value) ? "" : value;
    if (Array.isArray(value)) return value.map(dropBlobUrls);
    if (!value || typeof value !== "object") return value;
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (["localThumbnailData", "localPortraitData", "localLandscapeData", "localImageData", "localImageFiles", "thumbnailPath", "thumbnailMime", "localImageFingerprint"].includes(key)) continue;
      const next = dropBlobUrls(child); if (!(typeof child === "string" && next === "" && child !== "")) out[key] = next;
    }
    return out;
  };
  async function backupEntry(item) {
    const transferImages = {};
    try {
      const loaded = await loadItemImages(item);
      for (const [path, source] of Object.entries(loaded || {})) if (/^data:image\//i.test(source)) transferImages[path] = source;
    } catch (error) { console.warn(`Could not package saved artwork for ${item.title || item.id}`, error); }
    return { ...portableItem(item, { includeImageData: true }), backupRef: backupRefOf(item), ...(Object.keys(transferImages).length ? { transferImages } : {}) };
  }
  const backupIndex = items => items.map(item => backupRefOf(item));
  async function exportLibrary({ items, history, preferences }, { mode = "ask", onProgress, password = "", label = "" } = {}) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const sharePlugin = window.Capacitor?.Plugins?.ShareIntent;
    // Backups are gzip-compressed (about 10x smaller) when the WebView can compress; the importer opens both forms.
    const gzip = typeof CompressionStream === "function" && typeof TextEncoder === "function";
    const encrypted = Boolean(password);
    if (encrypted && (!gzip || !window.SplitAppTransferCrypto)) throw new Error("Password-protected transfers are not supported by this Android WebView.");
    const fileName = encrypted ? `${app.key}-transfer-${new Date().toISOString().slice(0, 10)}.sqx` : `${app.key}-backup-${label ? `${label}-` : ""}${new Date().toISOString().slice(0, 10)}.json${gzip ? ".gz" : ""}`;
    const sharing = mode === "share";
    if (sharing && !encrypted) throw new Error("Sharing a transfer requires a password-protected file.");
    if (sharing ? !sharePlugin?.beginFile || !sharePlugin?.appendFileChunk || !sharePlugin?.shareChunkedFile : !plugin?.writeDocumentChunk) throw new Error("This build cannot export files. Update the app.");
    const exportId = `${app.key}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const notifyExport = async (method, data = {}) => {
      try { if (sharePlugin?.[method]) await sharePlugin[method]({ id: exportId, filename: fileName, encrypted, ...data }); }
      catch (error) { console.warn(`Could not update export notification (${method})`, error); }
    };
    // Ask before Android opens its save picker. If the user grants permission,
    // progress notifications can start as soon as the destination is chosen.
    let notificationPermission;
    try { notificationPermission = await sharePlugin?.requestExportNotificationPermission?.(); }
    catch (error) { console.warn("Could not request export notification permission", error); }
    let opened;
    if (sharing) {
      const extension = fileName.split(".").pop();
      await sharePlugin.beginFile({ filename: fileName.slice(0, -(extension.length + 1)), extension });
      opened = {};
    } else if (mode === "folder") {
      const uri = await getFolderUri({ prompt: false });
      if (!uri) throw new Error("No backup folder selected. Pick one in Settings → Backups.");
      opened = await plugin.beginFolderExport({ uri, fileName });
    } else opened = await plugin.createDocument({ fileName, mimeType: encrypted ? "application/octet-stream" : gzip ? "application/gzip" : "application/json" });
    if (notificationPermission?.granted === false) onProgress?.(0, items.length, { notificationsAllowed: false });
    const notificationsAvailable = Boolean(sharePlugin?.startExportNotification);
    if (notificationsAvailable) await notifyExport("startExportNotification", { total: items.length, done: 0 });
    let exportSucceeded = false, lastNotification = 0;
    const toBase64 = bytes => { let binary = ""; for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000)); return btoa(binary); };
    const writeOutputChunk = async value => {
      if (sharing) return sharePlugin.appendFileChunk({ data: typeof value === "string" ? toBase64(new TextEncoder().encode(value)) : toBase64(value) });
      return plugin.writeDocumentChunk({ content: typeof value === "string" ? value : toBase64(value), ...(typeof value === "string" ? {} : { base64: true }) });
    };
    let write = text => sharing ? writeOutputChunk(new TextEncoder().encode(text)) : plugin.writeDocumentChunk({ content: text }), finishStream = async () => {}, pumpError = null;
    if (gzip) {
      const compressor = new CompressionStream("gzip"), writer = compressor.writable.getWriter(), encoder = new TextEncoder();
      // Compressed bytes are written as they come out, so nothing large is ever held in memory.
      const output = encrypted ? await window.SplitAppTransferCrypto.encryptStream(compressor.readable, password) : compressor.readable;
      const outputReader = output.getReader();
      const pump = (async () => { for (;;) { const { done, value } = await outputReader.read(); if (done) break; await writeOutputChunk(value); } })()
        .catch(error => { pumpError = error; writer.abort(error).catch(() => {}); });
      write = async text => { if (pumpError) throw pumpError; await writer.write(encoder.encode(text)); };
      finishStream = async () => { if (!pumpError) await writer.close().catch(error => { pumpError = pumpError || error; }); await pump; if (pumpError) throw pumpError; };
    }
    try {
      const CHUNK = 256 * 1024;
      const deviceMemory = Number(typeof navigator !== "undefined" && navigator.deviceMemory) || 4;
      const imageBatchSize = deviceMemory <= 2 ? 2 : 4;
      const profileImages = {};
      for (const [field, key] of [["avatar", "screenmark_profile_avatar"], ["cover", "screenmark_profile_cover"]]) {
        try { const image = localStorage.getItem(key) || ""; if (/^data:image\//i.test(image)) profileImages[field] = image; } catch (_) {}
      }
      let buffer = `{"app":${JSON.stringify(app.name)},"version":2,"exportedAt":${JSON.stringify(new Date().toISOString())},"index":${JSON.stringify(backupIndex(items))},"items":[`;
      const BATCH_SIZE = 8;
      let first = true;
      for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
        const batch = await detailedItems(items.slice(offset, offset + BATCH_SIZE));
        for (let imageOffset = 0; imageOffset < batch.length; imageOffset += imageBatchSize) {
          const entries = await Promise.all(batch.slice(imageOffset, imageOffset + imageBatchSize).map(backupEntry));
          const transferEntries = await window.SplitAppRustDataCore?.sanitizeTransferRecords?.(entries) || entries.map(dropBlobUrls);
          for (const entry of transferEntries) {
            buffer += (first ? "" : ",") + JSON.stringify(entry);
            first = false;
            if (buffer.length >= CHUNK) {
              await write(buffer); buffer = "";
            }
          }
        }
        const done = Math.min(offset + batch.length, items.length);
        onProgress?.(done, items.length);
        if (Date.now() - lastNotification >= 1000 || done === items.length) {
          lastNotification = Date.now();
          await notifyExport("updateExportNotification", { done, total: items.length });
        }
        // Batch detail reads through IndexedDB and yield after each small
        // batch. A 10k-title backup should not serialize thousands of bridge
        // transactions or hold the UI thread in a long run of title work.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      buffer += `],"history":${JSON.stringify(history || [])},"preferences":${JSON.stringify(encrypted ? preferences || {} : withoutSecrets(preferences))},"profileImages":${JSON.stringify(profileImages)}}`;
      await write(buffer);
      await finishStream();
      if (sharing) await sharePlugin.shareChunkedFile({ mimeType: "application/octet-stream", title: fileName });
      onProgress?.(items.length, items.length);
      exportSucceeded = true;
    } finally {
      if (!sharing) await plugin.closeDocument().catch(() => {});
      if (notificationsAvailable) await notifyExport("finishExportNotification", { success: exportSucceeded, shared: sharing, message: exportSucceeded ? "" : "The export did not finish. Try again." });
    }
    return { fileName, uri: opened?.uri || "" };
  }

  // Name exports are small enough to pass to Android with the save-picker request itself.
  // This keeps the content available natively if the WebView is discarded while the picker is open.
  async function exportTextFile({ fileName, mimeType = "text/plain", content }) {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    if (!plugin?.writeDocumentChunk || !plugin?.createDocument) throw new Error("This build cannot save files. Update the app.");
    const opened = await plugin.createDocument({ fileName, mimeType, content });
    return { fileName, uri: opened?.uri || "" };
  }

  // Keep diagnostics and full library audit history alongside the selected ScreenMark database.
  const journalFiles = { logcat: "logcat.json", history: "library-history.json" };
  const journalLocalKeys = { logcat: `${storageKey}_log`, history: `${storageKey}_history` };
  const journalCache = {}, journalPending = { logcat: [], history: [] }, journalTimers = {};
  let journalQueue = Promise.resolve();
  const journalReady = { logcat: false, history: false };
  const readLocalJournal = kind => { try { const list = JSON.parse(localStorage.getItem(journalLocalKeys[kind]) || "[]"); return Array.isArray(list) ? list : []; } catch (_) { return []; } };
  async function journalTarget() {
    const plugin = window.Capacitor?.Plugins?.BackupFolder;
    const uri = activeFolderUri || await getFolderUri({ prompt: false }).catch(() => "");
    if (!uri || !plugin?.listFiles || !plugin?.writeNestedFile) return null;
    return { plugin, uri };
  }
  async function readJournalFile(kind, target) {
    try {
      const root = (await target.plugin.listFiles({ uri: target.uri }))?.files || [];
      const tree = root.find(entry => entry.name === folderTreeName && entry.uri);
      if (!tree) return null;
      const file = ((await target.plugin.listFiles({ uri: tree.uri }))?.files || []).find(entry => entry.name === journalFiles[kind] && entry.uri);
      if (!file) return null;
      const rows = JSON.parse((await target.plugin.readFile({ uri: file.uri })).content || "[]");
      return Array.isArray(rows) ? rows : null;
    } catch (_) { return null; }
  }
  function flushJournal(kind) {
    journalQueue = journalQueue.catch(() => {}).then(async () => {
      const target = await journalTarget(); if (!target) return;
      if (!journalReady[kind]) {
        const saved = await readJournalFile(kind, target);
        journalCache[kind] = saved || readLocalJournal(kind);
        journalReady[kind] = true;
      }
      const fresh = journalPending[kind].splice(0);
      if (fresh.length) journalCache[kind] = [...fresh.reverse(), ...journalCache[kind]];
      journalCache[kind] = journalCache[kind].slice(0, 20000);
      await target.plugin.writeNestedFile({ uri: target.uri, dirPath: [folderTreeName], fileName: journalFiles[kind], content: JSON.stringify(journalCache[kind]) });
    }).catch(() => {});
    return journalQueue;
  }
  function appendJournal(kind, entry) {
    if (!journalFiles[kind]) return;
    journalPending[kind].push(entry); clearTimeout(journalTimers[kind]); journalTimers[kind] = setTimeout(() => flushJournal(kind), 2500);
  }
  async function readJournal(kind) {
    await flushJournal(kind);
    const target = await journalTarget();
    if (!target) return readLocalJournal(kind);
    if (!journalCache[kind]) journalCache[kind] = (await readJournalFile(kind, target)) || readLocalJournal(kind);
    return journalCache[kind];
  }
  async function clearJournal(kind) {
    if (!journalFiles[kind]) return;
    await journalQueue.catch(() => {});
    try { localStorage.removeItem(journalLocalKeys[kind]); } catch (_) {}
    journalPending[kind].length = 0; journalCache[kind] = [];
    journalReady[kind] = true;
    const target = await journalTarget(); if (target) await target.plugin.writeNestedFile({ uri: target.uri, dirPath: [folderTreeName], fileName: journalFiles[kind], content: "[]" }).catch(() => {});
  }
  async function flushJournals() { clearTimeout(journalTimers.logcat); clearTimeout(journalTimers.history); await Promise.all([flushJournal("logcat"), flushJournal("history")]); }

  window.SplitAppBackend = Object.freeze({ keepSecrets,
    appendJournal, readJournal, clearJournal, flushJournals,
    exportLibrary,
    backupItem: backupEntry,
    detailedItems,
    backupRefOf,
    exportTextFile,
    key: app.key,
    storageKey,
    folderUriKey,
    load,
    save,
    saveLibraryItemToIDB,
    repairFolderArtwork,
    saveItemArtworkToFolder,
    chooseFolder,
    loadItemImages,
    backfillArtPacks,
    inspectArtworkFiles,
    cacheEpisodeThumbnails,
    cacheArtwork,
    artworkCacheEntries,
    hydrateThumbnails,
    makeThumbnail,
    isImageObjectUrlAvailable: isFolderImageUrlAvailable,
    setImageStorage,
    setArtworkFormat,
    setArtworkMaxEdge,
    inspectFolder,
    isNativeFolderStorageAvailable: hasFolderPlugin,
    isFolderSnapshotBusy: () => activeFolderSnapshots > 0
  });
})();
