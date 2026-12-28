// IndexedDB store for the library. One record per game, written incrementally,
// so a save touches only changed games instead of rewriting one huge JSON blob
// into localStorage (5 MB cap, synchronous, blocks the UI thread).
(root => {
  const DB_NAME = "screenmark_library", VERSION = 11;
  let dbPromise = null;
  // Relaxed durability is reserved for rebuildable artwork caches. Library
  // rows, details, preferences and history keep IndexedDB's default durability.
  const writeCacheTransaction = (db, stores) => {
    try { return db.transaction(stores, "readwrite", { durability: "relaxed" }); }
    catch (_) { return db.transaction(stores, "readwrite"); }
  };
  const writeLibraryTransaction = db => db.transaction(["items", "meta", "images", "details", "detail-art"], "readwrite");
  const known = new Map(); // id -> compact content signature; avoid retaining another copy of each full record
  let knownMeta = null; // JSON snapshot of the small library metadata row
  const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const normalizeHistory = value => Array.isArray(value) ? value.filter(isRecord) : [];
  const normalizePreferences = value => isRecord(value) ? value : {};
  const metadataSnapshot = (history, preferences) => JSON.stringify({ history: normalizeHistory(history), preferences: normalizePreferences(preferences) });
  const itemSnapshot = (item, id) => JSON.stringify({ ...item, id });
  const itemSignature = (item, id) => {
    const value = itemSnapshot(item, id);
    let first = 0x811c9dc5, second = 0x9e3779b9;
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ (code + index), 0x85ebca6b);
    }
    return `${value.length}:${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
  };

  // ---- Compact (in-memory) details --------------------------------------------------------------------------------------
  // Stored records always keep the full details. In memory a title can hold a *compact* copy (cachedDetails.compact === true):
  // everything the list pages need, but not the cast, galleries, ratings and per-episode text. A compact copy is never written
  // back over the stored one: saves keep the stored details and only update the rest of the record.
  const compactEpisode = row => row && typeof row === "object" ? { id: row.id, title: row.title, name: row.name, season: row.season, number: row.number, airdate: row.airdate, airstamp: row.airstamp, runtime: row.runtime, type: row.type, kind: row.kind, image: row.image, url: row.url } : row;
  function compactDetails(details, item = {}) {
    if (!isRecord(details)) return details;
    const copy = { ...details, compact: true };
    delete copy.raw;
    if (Array.isArray(details.sections)) {
      copy.sections = details.sections
        .filter(section => isRecord(section) && section.kind === "episodes")
        .map(section => {
          const episodes = Array.isArray(section.items) ? section.items : [];
          const watched = new Set((Array.isArray(item.watchedEpisodeIds) ? item.watchedEpisodeIds : []).map(String));
          const airTime = episode => {
            const raw = String(episode?.airdate || "").trim(), dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
            if (dateOnly) { const [, y, m, d] = dateOnly.map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); }
            const time = Date.parse(raw); return Number.isFinite(time) ? time : 0;
          };
          const now = Date.now();
          let lastDated = -1, next = null, lastWatched = null, upcoming = null, upcomingAt = Infinity;
          for (let index = 0; index < episodes.length; index++) {
            const episode = episodes[index], airedAt = airTime(episode);
            if (airedAt > 0) lastDated = index;
            if (!next && !watched.has(String(episode?.id))) next = episode;
            if (watched.has(String(episode?.id))) lastWatched = episode;
            if (airedAt > now && airedAt < upcomingAt) { upcoming = episode; upcomingAt = airedAt; }
          }
          let unannounced = null;
          for (let index = lastDated + 1; index < episodes.length; index++) {
            if (!airTime(episodes[index])) { unannounced = episodes[index]; break; }
          }
          const selected = new Map();
          const add = (episode, marker = "") => {
            if (!episode || episode.id == null) return;
            const key = String(episode.id), row = { ...compactEpisode(episode) };
            if (marker) row.compactUpcoming = true;
            selected.set(key, { ...(selected.get(key) || {}), ...row });
          };
          add(next);
          add(lastWatched);
          add(upcoming, "upcoming");
          add(unannounced, "upcoming");
          const episodeCount = Math.max(Number(section.episodeCount) || 0, episodes.length, Number(item.goal) || 0, Number(item.facts?.episodeCount) || 0);
          const seasons = new Map();
          for (const episode of episodes) {
            // Match SplitAppLibrary.episodeInfo(): only episodes with a truthy
            // number participate, and the original season key is preserved.
            if (!episode || !episode.number) continue;
            const season = episode.season;
            let row = seasons.get(season);
            if (!row) { row = { season, total: 0, ids: [] }; seasons.set(season, row); }
            row.total++;
            row.ids.push(String(episode.id));
          }
          const seasonSummary = details.compact && Array.isArray(section.seasons)
            ? section.seasons
            : [...seasons.values()];
          return { ...section, episodeCount, seasons: seasonSummary, items: [...selected.values()] };
        });
    }
    if (copy.facts) { copy.facts = { ...copy.facts }; delete copy.facts.cast; }
    delete copy.description; delete copy.links; delete copy.overview;
    return copy;
  }
  const withoutDetails = item => { const { cachedDetails, ...rest } = item; return rest; };
  const withoutStorageFields = item => {
    const { cachedDetails, listDetails, detailsStore, ...rest } = item;
    return rest;
  };
  const logicalItem = (record, fullDetails = null, compact = false) => {
    if (!isRecord(record)) return record;
    const item = withoutStorageFields(record);
    const details = fullDetails || record.listDetails || record.cachedDetails || null;
    if (details) item.cachedDetails = compact ? compactDetails(details, item) : details;
    return item;
  };
  const storedItem = (item, fullDetails = null) => {
    const record = withoutStorageFields(item);
    if (fullDetails && isRecord(fullDetails) && !fullDetails.compact) {
      record.listDetails = compactDetails(fullDetails, item);
      record.detailsStore = true;
    } else if (item?.cachedDetails) {
      record.listDetails = compactDetails(item.cachedDetails, item);
      record.detailsStore = false;
    }
    return record;
  };
  const knownSlim = new Map(); // id -> signature of the stored record without its details
  const slimSignature = (item, id) => itemSignature(withoutDetails(item), id);
  const isCompact = item => Boolean(item?.cachedDetails?.compact);

  // Artwork catalog: one small row per picture (poster, background, logo, screenshot, thumbnail ...) so a title with
  // hundreds of images can be filtered by title, kind or source without loading the whole record.
  const IMAGE_KINDS = [["poster", /poster|cover|portrait/i], ["background", /background|backdrop|fanart|banner/i], ["logo", /logo|clearart|typography/i], ["thumbnail", /thumb|still|episode/i], ["screenshot", /screenshot|image|scene|gallery|stills/i]];
  const imageKindOf = title => (IMAGE_KINDS.find(([, pattern]) => pattern.test(String(title || ""))) || ["other"])[0];
  function imageRowsOf(item, id = String(item?.id)) {
    const rows = [], seen = new Set(), source = String(item?.metadataSource || item?.source || "manual");
    const category = String(item?.category || "");
    const add = (kind, url, label, section, position) => {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url) || seen.has(url)) return; seen.add(url);
      rows.push({ key: `${id}|${rows.length}`, itemId: id, kind, itemKind: [id, kind], source, category, url, label: String(label || ""), section: String(section || ""), position });
    };
    const details = item?.cachedDetails || {};
    add("poster", item?.customCover || details.portraitImage || details.image || item?.image, "Poster", "", 0);
    add("background", item?.backdrop || details.landscapeImage || details.backgroundImage, "Background", "", 0);
    (details.sections || []).forEach(section => {
      if (section?.kind !== "gallery") return;
      const title = String(section.title || "Images").replace(/\s*\(\d+\)\s*$/, ""), kind = imageKindOf(title);
      (section.items || []).forEach((row, index) => add(kind === "other" ? imageKindOf(row?.title) : kind, row?.image || row?.url, row?.title || title, title, index));
    });
    return rows;
  }
  // Progress ticks and status changes rewrite a title often; skip the artwork catalog when its pictures did not change.
  const knownImageSigs = new Map();
  const imageSig = rows => rows.map(row => `${row.kind}\u0001${row.url}\u0001${row.label}`).join("\u0002");
  function writeImageRows(tx, item, id, pending) {
    const store = tx.objectStore("images"), rows = item ? imageRowsOf(item, id) : [], sig = imageSig(rows);
    if (item && knownImageSigs.get(id) === sig) return;
    const old = store.index("itemId").getAllKeys(id);
    old.onsuccess = () => {
      (old.result || []).forEach(key => store.delete(key));
      rows.forEach(row => store.put(row));
    };
    pending.set(id, item ? sig : null);
  }
  const commitImageSigs = pending => pending.forEach((sig, id) => { if (sig === null) knownImageSigs.delete(id); else knownImageSigs.set(id, sig); });

  function open() {
    if (dbPromise) return dbPromise;
    const opening = new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
      const request = indexedDB.open(DB_NAME, VERSION);
      let settled = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("items")) {
          const items = db.createObjectStore("items", { keyPath: "id" });
        }
        // The app currently loads its library as a single in-memory collection;
        // none of these indexes is queried, so maintaining them only slows writes.
        const items = request.transaction.objectStore("items");
        ["status", "category", "updatedAt", "createdAt"].forEach(name => {
          if (items.indexNames.contains(name)) items.deleteIndex(name);
        });
        if (!items.indexNames.contains("sourceCategoryProvider")) {
          items.createIndex("sourceCategoryProvider", ["metadataSource", "category", "providerId"], { unique: false });
        }
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
        // Version 8 adds a separate full-detail store. Existing rows migrate
        // later in small resumable batches; the schema upgrade copies nothing.
        if (!db.objectStoreNames.contains("details")) db.createObjectStore("details", { keyPath: "id" });
        // Version 7: artwork catalog with indexes by title, kind and source; filled from the existing library once.
        if (!db.objectStoreNames.contains("images")) {
          const images = db.createObjectStore("images", { keyPath: "key" });
          images.createIndex("itemId", "itemId", { unique: false });
          images.createIndex("itemKind", "itemKind", { unique: false });
          images.createIndex("kind", "kind", { unique: false });
          images.createIndex("source", "source", { unique: false });
          const fill = request.transaction.objectStore("items").openCursor();
          fill.onsuccess = () => { const cursor = fill.result; if (!cursor) return; imageRowsOf(cursor.value, String(cursor.value.id)).forEach(row => images.put(row)); cursor.continue(); };
        }
        // Device-local artwork cache: one small Blob per game/artwork kind, read in one fast batch.
        const thumbs = db.objectStoreNames.contains("thumbs") ? request.transaction.objectStore("thumbs") : db.createObjectStore("thumbs", { keyPath: "key" });
        if (!thumbs.indexNames.contains("at")) {
          thumbs.createIndex("at", "at");
          const cursorRequest = thumbs.openCursor();
          cursorRequest.onsuccess = () => { const cursor = cursorRequest.result; if (!cursor) return; const value = cursor.value; if (!Number(value.at)) { value.at = Date.now(); cursor.update(value); } cursor.continue(); };
        }
        if (!thumbs.indexNames.contains("sig")) thumbs.createIndex("sig", "sig", { unique: false });
        // Detail artwork has a separate, byte-bounded cache so list-thumbnail
        // churn cannot evict every poster, screenshot, and episode still.
        if (!db.objectStoreNames.contains("detail-art")) {
          const artwork = db.createObjectStore("detail-art", { keyPath: "key" });
          artwork.createIndex("itemId", "itemId", { unique: false });
          artwork.createIndex("at", "at", { unique: false });
        }
        if (!db.objectStoreNames.contains("discover-art")) {
          const discoverArt = db.createObjectStore("discover-art", { keyPath: "key" });
          discoverArt.createIndex("at", "at", { unique: false });
        }
        // Version 5 removes the unused PDF/share cache to reclaim old blobs.
        if (db.objectStoreNames.contains("share-cache")) db.deleteObjectStore("share-cache");
      };
      request.onsuccess = () => {
        if (settled) { request.result.close(); return; }
        settled = true;
        const connection = request.result;
        connection.onversionchange = () => {
          connection.close();
          if (dbPromise === opening) dbPromise = null;
          known.clear(); knownMeta = null; knownImageSigs.clear();
        };
        connection.onclose = () => { if (dbPromise === opening) dbPromise = null; };
        resolve(connection);
      };
      request.onerror = () => { if (!settled) { settled = true; reject(request.error); } };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        reject(new Error("The library database upgrade is blocked by another open ScreenMark window. Close the other window and retry."));
      };
    });
    dbPromise = opening;
    opening.catch(() => { if (dbPromise === opening) dbPromise = null; });
    return opening;
  }
  const done = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  const result = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

  // Returns { items, history, preferences, empty } or throws when IndexedDB is unusable.
  async function loadAll({ slim = false, slimMin = Infinity } = {}) {
    const db = await open();
    const probe = db.transaction(["items", "meta"], "readonly"), probeDone = done(probe);
    const [count, meta] = await Promise.all([result(probe.objectStore("items").count()), result(probe.objectStore("meta").get("state"))]);
    await probeDone;
    const compact = slim && count >= slimMin;
    // Walk one record at a time. In compact mode immediately discard each
    // legacy cast/gallery payload instead of retaining a second full library.
    const tx = db.transaction("items", "readonly"), txFinished = done(tx);
    const rows = await new Promise((resolve, reject) => {
      const collected = [], request = tx.objectStore("items").openCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(collected); return; }
        const record = cursor.value;
        if (isRecord(record) && record.id != null && String(record.id) !== "") collected.push(compact ? logicalItem(record, null, true) : record);
        cursor.continue();
      };
    });
    await txFinished;
    let fullDetails = new Map();
    if (!compact) {
      const detailsTx = db.transaction("details", "readonly"), detailsDone = done(detailsTx), detailsStore = detailsTx.objectStore("details");
      const requests = rows.filter(item => item.detailsStore).map(item => result(detailsStore.get(String(item.id))).then(row => [String(item.id), row?.cachedDetails || null]));
      fullDetails = new Map(await Promise.all(requests));
      await detailsDone;
    }
    const items = compact ? rows : rows.map(record => logicalItem(record, fullDetails.get(String(record.id)), false));
    const history = normalizeHistory(meta?.history), preferences = normalizePreferences(meta?.preferences);
    const metadataNeedsRepair = !Array.isArray(meta?.history) || history.length !== meta.history.length || !isRecord(meta?.preferences);
    known.clear(); knownSlim.clear();
    items.forEach(item => { const id = String(item.id); known.set(id, itemSignature(item, id)); knownSlim.set(id, slimSignature(item, id)); });
    knownMeta = metadataNeedsRepair ? null : metadataSnapshot(history, preferences);
    return { items, history, preferences, empty: !items.length && !meta };
  }

  // Resolve a linked catalog record without loading and scanning the whole library.
  async function findByProvider(source, category, providerId) {
    if (!source || !category || providerId == null || String(providerId) === "") return null;
    const db = await open();
    const store = db.transaction("items", "readonly").objectStore("items");
    const key = [String(source), String(category), String(providerId)];
    const match = await result(store.index("sourceCategoryProvider").get(key));
    return isRecord(match) ? logicalItem(match) : null;
  }

  // Writes only games whose content changed and deletes games that are gone.
  async function save({ items, history, preferences, detailsChangedIds }) {
    history = normalizeHistory(history);
    preferences = normalizePreferences(preferences);
    const next = new Map(), writes = [];
    for (const item of items) {
      if (item?.id == null) continue;
      const id = String(item.id), compact = isCompact(item);
      const signature = compact ? known.get(id) || "" : itemSignature(item, id);
      next.set(id, signature);
      if (compact ? knownSlim.get(id) !== slimSignature(item, id) || !known.has(id) : known.get(id) !== signature) writes.push({ ...item, id });
    }
    const removed = [...known.keys()].filter(id => !next.has(id));
    const nextMeta = metadataSnapshot(history, preferences);
    if (!writes.length && !removed.length && knownMeta === nextMeta) return;
    const db = await open(), tx = writeLibraryTransaction(db), store = tx.objectStore("items");
    const pendingSigs = new Map();
    const written = await putRecords(store, writes, tx, pendingSigs, detailsChangedIds);
    removed.forEach(id => { store.delete(id); tx.objectStore("details").delete(id); writeImageRows(tx, null, id, pendingSigs); deleteDetailArtwork(tx, id); knownSlim.delete(id); });
    if (knownMeta !== nextMeta) tx.objectStore("meta").put({ key: "state", history, preferences });
    await done(tx);
    commitImageSigs(pendingSigs);
    next.forEach((snapshot, id) => known.set(id, snapshot)); [...known.keys()].forEach(id => { if (!next.has(id)) known.delete(id); });
    written.forEach(({ id, full, slim }) => { known.set(id, full); knownSlim.set(id, slim); });
    knownMeta = nextMeta;
  }
  // Puts records; a compact in-memory copy keeps the stored details (read inside the same transaction). Resolves with the
  // signatures of what was stored.
  function putRecords(store, records, tx, pendingSigs, detailsChangedIds = null) {
    const detailStore = tx.objectStore("details");
    const explicitDetails = Array.isArray(detailsChangedIds) ? new Set(detailsChangedIds.map(String)) : null;
    return Promise.all(records.map(item => new Promise((resolve, reject) => {
      const id = String(item.id);
      const finish = (record, details = null) => {
        store.put(record);
        const logical = logicalItem(record, details, false);
        writeImageRows(tx, logical, id, pendingSigs);
        resolve({ id, full: itemSignature(logical, id), slim: slimSignature(logical, id) });
      };
      const request = detailStore.get(id);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const current = request.result?.cachedDetails || null;
        const legacyRequest = current ? null : store.get(id);
        const proceed = legacy => {
          const previous = current || legacy?.cachedDetails || null;
          const incoming = item.cachedDetails;
          let fullDetails = null;
          if (incoming && !incoming.compact) fullDetails = incoming;
          else if (previous && !previous.compact) fullDetails = previous;
          else if (incoming) fullDetails = incoming;
          const detailsChanged = explicitDetails ? explicitDetails.has(id) : Boolean(incoming && !incoming.compact);
          // A progress/status update often carries the compact in-memory guide.
          // Keep the durable full record without re-putting its galleries and
          // episode data on each scoped title save.
          if (fullDetails && !fullDetails.compact && (!current || (detailsChanged && incoming && !incoming.compact))) detailStore.put({ id, cachedDetails: fullDetails });
          const record = storedItem(item, fullDetails);
          finish(record, fullDetails);
        };
        if (legacyRequest) { legacyRequest.onerror = () => reject(legacyRequest.error); legacyRequest.onsuccess = () => proceed(legacyRequest.result); }
        else proceed(null);
      };
    })));
  }

  // Touches only the given games (plus the small meta record). No scan of the library.
  async function saveSome({ changed = [], removedIds = [], detailsChangedIds, history, preferences }) {
    history = normalizeHistory(history);
    preferences = normalizePreferences(preferences);
    const nextMeta = metadataSnapshot(history, preferences);
    const writes = [], removed = new Set(removedIds.map(id => String(id)));
    for (const item of changed) {
      if (item?.id == null) continue;
      const id = String(item.id), compact = isCompact(item);
      if (removed.has(id)) continue;
      if (compact ? knownSlim.get(id) === slimSignature(item, id) && known.has(id) : known.get(id) === itemSignature(item, id)) continue;
      writes.push({ ...item, id });
    }
    if (!writes.length && !removed.size && knownMeta === nextMeta) return;
    const db = await open();
    const tx = writeLibraryTransaction(db), store = tx.objectStore("items");
    const pendingSigs = new Map();
    const written = await putRecords(store, writes, tx, pendingSigs, detailsChangedIds);
    removed.forEach(id => { store.delete(id); tx.objectStore("details").delete(id); writeImageRows(tx, null, id, pendingSigs); deleteDetailArtwork(tx, id); });
    if (knownMeta !== nextMeta) tx.objectStore("meta").put({ key: "state", history, preferences });
    await done(tx);
    commitImageSigs(pendingSigs);
    written.forEach(({ id, full, slim }) => { known.set(id, full); knownSlim.set(id, slim); });
    removed.forEach(id => { known.delete(id); knownSlim.delete(id); });
    knownMeta = nextMeta;
  }
  // Full details of one title (the stored copy), for the details page and exports.
  async function getDetails(id) {
    const db = await open();
    const key = String(id), tx = db.transaction("details", "readonly"), finished = done(tx);
    const details = await result(tx.objectStore("details").get(key));
    await finished;
    if (details?.cachedDetails) return details.cachedDetails;
    // Legacy inline records are uncommon after migration. Pay for their item
    // lookup only on a miss instead of issuing an unused second read for every
    // normal single-title detail load.
    const fallback = db.transaction("items", "readonly"), fallbackFinished = done(fallback);
    const record = await result(fallback.objectStore("items").get(key));
    await fallbackFinished;
    return isRecord(record) ? record.listDetails || record.cachedDetails || null : null;
  }
  async function getDetailsBatch(ids = []) {
    const keys = ids.map(id => String(id));
    if (!keys.length) return [];
    const db = await open(), tx = db.transaction(["items", "details"], "readonly"), finished = done(tx);
    const itemStore = tx.objectStore("items"), detailStore = tx.objectStore("details");
    // Full records are normally in `details`. Read those together first, then
    // consult compact item rows only for missing/legacy records. This avoids
    // issuing an item request followed by a detail request in every success
    // callback, which serialized callbacks across large benchmark/list batches.
    const details = await Promise.all(keys.map(key => result(detailStore.get(key))));
    const missing = [];
    details.forEach((row, index) => { if (!row?.cachedDetails) missing.push(index); });
    const fallbackRows = await Promise.all(missing.map(index => result(itemStore.get(keys[index]))));
    await finished;
    const fallbackByIndex = new Map(missing.map((index, offset) => [index, fallbackRows[offset]]));
    return keys.map((_, index) => {
      const detail = details[index]?.cachedDetails;
      if (detail) return detail;
      const record = fallbackByIndex.get(index);
      if (!isRecord(record)) return null;
      return record.listDetails || record.cachedDetails || null;
    });
  }

  // Isolated detail-store writes used by the selectable device benchmark.
  // They deliberately avoid item rows so benchmark cleanup cannot touch the
  // user's library records.
  async function putDetailsBatch(rows = []) {
    const db = await open(), tx = db.transaction("details", "readwrite"), store = tx.objectStore("details");
    const finished = done(tx);
    rows.forEach(row => { if (row?.id != null && row.value && !row.value.compact) store.put({ id: String(row.id), cachedDetails: row.value }); });
    await finished;
  }
  async function removeDetailsBatch(ids = []) {
    const db = await open(), tx = db.transaction("details", "readwrite"), store = tx.objectStore("details");
    const finished = done(tx);
    ids.forEach(id => store.delete(String(id)));
    await finished;
    return ids.length;
  }
  async function getMetaValue(key) {
    const db = await open(), row = await result(db.transaction("meta", "readonly").objectStore("meta").get(String(key)));
    return row?.value;
  }
  async function setMetaValue(key, value) {
    const db = await open(), tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({ key: String(key), value });
    await done(tx);
  }
  async function getDiscoverArt(entries = []) {
    if (!entries.length) return [];
    const db = await open(), tx = db.transaction("discover-art", "readonly"), store = tx.objectStore("discover-art"), finished = done(tx);
    const rows = await Promise.all(entries.map(([key]) => result(store.get(String(key))).catch(() => null)));
    await finished;
    return rows.flatMap((row, index) => row?.blob && row.sig === entries[index][1] ? [[row.key, row.blob]] : []);
  }
  async function trimDiscoverArt(maxEntries = 256, maxBytes = 48 * 1024 * 1024) {
    const db = await open(), scan = db.transaction("discover-art", "readonly"), scanDone = done(scan), index = scan.objectStore("discover-art").index("at");
    let count = 0, bytes = 0;
    await new Promise((resolve, reject) => { const request = index.openCursor(); request.onerror = () => reject(request.error); request.onsuccess = () => { const cursor = request.result; if (!cursor) { resolve(); return; } count++; bytes += Number(cursor.value?.size) || Number(cursor.value?.blob?.size) || 0; cursor.continue(); }; });
    await scanDone;
    if (count <= maxEntries && bytes <= maxBytes) return;
    const tx = db.transaction("discover-art", "readwrite"), store = tx.objectStore("discover-art"), trimIndex = store.index("at"), finished = done(tx);
    await new Promise((resolve, reject) => { const request = trimIndex.openCursor(); request.onerror = () => reject(request.error); request.onsuccess = () => { const cursor = request.result; if (!cursor || (count <= maxEntries && bytes <= maxBytes)) { resolve(); return; } count--; bytes -= Number(cursor.value?.size) || Number(cursor.value?.blob?.size) || 0; cursor.delete(); cursor.continue(); }; });
    await finished;
  }
  async function putDiscoverArt(entries = []) {
    entries = entries.filter(entry => Array.isArray(entry) && entry.length >= 3 && entry[0] != null && typeof Blob !== "undefined" && entry[2] instanceof Blob);
    if (!entries.length) return;
    const db = await open(), tx = writeCacheTransaction(db, "discover-art"), store = tx.objectStore("discover-art"), finished = done(tx), at = Date.now();
    entries.forEach(([key, sig, blob]) => store.put({ key: String(key), sig: String(sig), blob, size: blob.size, at }));
    await finished;
    await trimDiscoverArt();
  }
  async function getRecord(id) {
    const db = await open();
    const key = String(id), tx = db.transaction(["items", "details"], "readonly"), finished = done(tx);
    const [record, details] = await Promise.all([result(tx.objectStore("items").get(key)), result(tx.objectStore("details").get(key))]);
    await finished;
    return isRecord(record) ? logicalItem(record, details?.cachedDetails || null) : null;
  }
  // Stored records in id order, a page at a time (after = last id of the previous page), optionally with full details.
  // Used to stream the library out (folder database, backups) without holding it all in memory.
  async function readBatch(after = null, limit = 50) {
    const db = await open();
    const tx = db.transaction("items", "readonly"), finished = done(tx), store = tx.objectStore("items");
    const range = after == null ? null : IDBKeyRange.lowerBound(after, true);
    const records = await new Promise((resolve, reject) => {
      const rows = [], request = store.openCursor(range);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || rows.length >= limit) { finished.then(() => resolve(rows), reject); return; }
        rows.push(cursor.value); cursor.continue();
      };
    });
    const needingDetails = records.filter(record => record.detailsStore);
    if (!needingDetails.length) return records.map(record => logicalItem(record));
    const detailTx = db.transaction("details", "readonly"), detailDone = done(detailTx), detailStore = detailTx.objectStore("details");
    const details = new Map(await Promise.all(needingDetails.map(record => result(detailStore.get(String(record.id))).then(row => [String(record.id), row?.cachedDetails || null]))));
    await detailDone;
    return records.map(record => logicalItem(record, details.get(String(record.id)) || null));
  }

  // Resumable, small transactions move legacy inline details into the dedicated
  // store. Each batch commits its cursor position with the copied rows.
  async function migrateDetailsBatch(limit = 50) {
    const db = await open(), tx = db.transaction(["items", "details", "meta"], "readwrite"), items = tx.objectStore("items"), details = tx.objectStore("details"), meta = tx.objectStore("meta");
    const finished = done(tx), [progress, rowCount] = await Promise.all([result(meta.get("details-migration")), result(items.count())]);
    if (progress?.done) { await finished; return { migrated: 0, done: true, lastId: progress.lastId || "", total: progress.total || rowCount, completed: progress.completed || 0 }; }
    const total = Number(progress?.total) || rowCount;
    let migrated = 0, scanned = 0, lastId = progress?.lastId || "", complete = false;
    await new Promise((resolve, reject) => {
      const range = lastId ? IDBKeyRange.lowerBound(lastId, true) : null;
      const request = items.openCursor(range);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { complete = true; meta.put({ key: "details-migration", lastId, done: true, completed: (Number(progress?.completed) || 0) + migrated, total }); resolve(); return; }
        const row = cursor.value; lastId = String(row.id); scanned++;
        if (row.detailsStore || !row.cachedDetails || row.cachedDetails.compact) {
          if (scanned >= Math.max(1, limit)) { meta.put({ key: "details-migration", lastId, done: false, completed: Number(progress?.completed) || 0, total }); resolve(); }
          else cursor.continue();
          return;
        }
        const full = row.cachedDetails;
        details.put({ id: lastId, cachedDetails: full });
        const verify = details.get(lastId);
        verify.onerror = () => reject(verify.error);
        verify.onsuccess = () => {
          if (!isRecord(verify.result?.cachedDetails)) { reject(new Error("Detail migration verification failed for " + lastId)); return; }
          row.listDetails = compactDetails(full, row); row.detailsStore = true; delete row.cachedDetails;
          cursor.update(row); migrated++;
          const completed = (Number(progress?.completed) || 0) + migrated;
          meta.put({ key: "details-migration", lastId, done: false, completed, total });
          if (scanned >= Math.max(1, limit)) { resolve(); return; }
          cursor.continue();
        };
      };
    });
    await finished;
    return { migrated, done: complete, lastId, completed: (Number(progress?.completed) || 0) + migrated, total };
  }

  // Thumbnail cache. entries: [[key, sig]] -> returns [[key, blob]] for entries whose stored signature still matches.
  async function getThumbs(entries) {
    if (!Array.isArray(entries) || !entries.length) return [];
    const db = await open(), tx = db.transaction("thumbs", "readonly"), store = tx.objectStore("thumbs"), finished = done(tx), rows = new Array(entries.length);
    await new Promise((resolve, reject) => {
      let completed = 0, settled = false;
      const completeOne = () => { completed++; if (!settled && completed === entries.length) { settled = true; resolve(); } };
      try { entries.forEach(([key], index) => {
        let request;
        try { request = store.get(String(key)); }
        catch (_) { rows[index] = null; completeOne(); return; }
        request.onsuccess = () => { rows[index] = request.result || null; completeOne(); };
        request.onerror = () => { rows[index] = null; completeOne(); };
      }); } catch (error) { if (!settled) { settled = true; reject(error); } }
    });
    await finished;
    const hits = [];
    rows.forEach((row, index) => { if (typeof Blob !== "undefined" && row?.blob instanceof Blob && row.sig === entries[index][1]) hits.push([row.key, row.blob]); });
    return hits;
  }
  // Resolve one image independently so visible episode art can appear as soon
  // as its cache row is ready instead of waiting for a whole season batch.
  async function getThumb(key, signature) {
    const db = await open(), tx = db.transaction("thumbs", "readonly"), finished = done(tx);
    const row = await result(tx.objectStore("thumbs").get(String(key)));
    await finished;
    return typeof Blob !== "undefined" && row?.blob instanceof Blob && row.sig === signature ? row.blob : null;
  }
  async function getThumbsProgressive(entries, onHit = () => {}) {
    const db = await open(), tx = db.transaction("thumbs", "readonly"), finished = done(tx), store = tx.objectStore("thumbs"), hits = [];
    await new Promise((resolve, reject) => {
      let completed = 0, settled = false;
      const completeOne = () => { completed++; if (!settled && completed === entries.length) { settled = true; resolve(); } };
      if (!entries.length) { resolve(); return; }
      try { entries.forEach(([key, signature]) => {
        const request = store.get(String(key));
        request.onerror = () => { if (!settled) { settled = true; reject(request.error); } };
        request.onsuccess = () => {
          const row = request.result;
          if (typeof Blob !== "undefined" && row?.blob instanceof Blob && row.sig === signature) {
            hits.push([row.key, row.blob]);
            try { onHit(row.key, row.blob); } catch (_) {}
          }
          completeOne();
        };
      }); } catch (error) { if (!settled) { settled = true; reject(error); } }
    });
    await finished;
    return hits.length;
  }
  async function getThumbsProgressiveUrls(entries, onHit) {
    if (typeof onHit !== "function" || typeof root.URL?.createObjectURL !== "function") return getThumbsProgressive(entries, onHit);
    return getThumbsProgressive(entries, (key, blob) => {
      let url;
      try { url = root.URL.createObjectURL(blob); }
      catch (_) { onHit(key, blob, Number(blob?.size) || 0); return; }
      try { onHit(key, url, Number(blob?.size) || 0); }
      catch (error) { try { root.URL.revokeObjectURL(url); } catch (_) {} throw error; }
    });
  }
  async function putThumbs(entries) {
    entries = entries.filter(entry => Array.isArray(entry) && entry.length >= 3 && entry[0] != null && typeof Blob !== "undefined" && entry[2] instanceof Blob);
    if (!entries.length) return;
    const db = await open();
    const tx = writeCacheTransaction(db, "thumbs");
    const store = tx.objectStore("thumbs");
    const finished = done(tx);
    const at = Date.now();
    entries.forEach(([key, sig, blob, metadata = {}]) => store.put({ key, sig, blob, persisted: Boolean(metadata?.persisted), at }));
    await finished;
  }
  // Which artwork is already cached ([[key, sig]]), so background fill only touches what is missing.
  async function listThumbKeys() {
    const db = await open();
    const tx = db.transaction("thumbs", "readonly"), store = tx.objectStore("thumbs"), rows = [];
    const finished = done(tx);
    await new Promise((resolve, reject) => {
      const request = store.openCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(); return; }
        // Cursor through one record at a time; unlike getAll(), this avoids
        // materializing the entire artwork Blob cache just to read key/signature.
        rows.push([cursor.key, cursor.value?.sig]);
        cursor.continue();
      };
    });
    await finished;
    return rows;
  }
  async function clearThumbs() {
    const db = await open();
    const tx = db.transaction("thumbs", "readwrite");
    tx.objectStore("thumbs").clear();
    await done(tx);
  }
  async function getThumbsBySignature(signatures = []) {
    const keys = [...new Set(signatures.filter(value => typeof value === "string" && value))];
    if (!keys.length) return [];
    const db = await open(), store = db.transaction("thumbs", "readonly").objectStore("thumbs");
    const groups = await Promise.all(keys.map(signature => result(store.index("sig").getAll(signature))));
    const hits = [];
    groups.forEach((rows, index) => {
      const row = rows.filter(value => typeof Blob !== "undefined" && value?.blob instanceof Blob).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))[0];
      if (!row) return;
      hits.push([keys[index], row.blob]);
    });
    return hits;
  }
  async function getDetailArtwork(entries = []) {
    if (!entries.length) return [];
    const db = await open(), store = db.transaction("detail-art", "readonly").objectStore("detail-art");
    const rows = await Promise.all(entries.map(([key]) => result(store.get(key)).catch(() => null)));
    const hits = [];
    rows.forEach((row, index) => {
      if (typeof Blob !== "undefined" && row?.blob instanceof Blob && row.sig === entries[index][1]) hits.push([row.key, row.blob]);
    });
    return hits;
  }
  let detailArtworkTrimTimer = 0;
  let detailArtworkTrimWork = Promise.resolve();
  function scheduleDetailArtworkTrim() {
    if (detailArtworkTrimTimer) return;
    detailArtworkTrimTimer = setTimeout(() => {
      detailArtworkTrimTimer = 0;
      detailArtworkTrimWork = detailArtworkTrimWork.then(() => trimDetailArtwork()).catch(() => 0);
    }, 1000);
  }
  async function putDetailArtwork(entries = []) {
    const valid = entries.filter(row => Array.isArray(row) && row.length >= 4 && row[0] && row[1] && row[2] instanceof Blob && row[2].size <= 8 * 1024 * 1024 && row[3] != null);
    if (!valid.length) return 0;
    const db = await open(), tx = writeCacheTransaction(db, "detail-art"), store = tx.objectStore("detail-art"), at = Date.now(), finished = done(tx);
    valid.forEach(([key, sig, blob, itemId, metadata = {}]) => store.put({ key: String(key), sig: String(sig), blob, itemId: String(itemId), persisted: Boolean(metadata?.persisted), folderId: metadata?.persisted ? String(metadata.folderId || "") : "", size: blob.size, at }));
    await finished;
    scheduleDetailArtworkTrim();
    return valid.length;
  }
  async function trimDetailArtwork(maxEntries = 4000, maxBytes = 192 * 1024 * 1024, folderId = "") {
    // Persisted is scoped to the folder whose pack was verified. Without an
    // active matching folder, keep every row so a folder switch or lost grant
    // cannot evict the only currently reachable copy.
    if (!folderId) return 0;
    const entries = Math.max(0, Math.floor(Number(maxEntries) || 0)), bytes = Math.max(0, Math.floor(Number(maxBytes) || 0));
    const db = await open(), tx = db.transaction("detail-art", "readwrite"), store = tx.objectStore("detail-art"), finished = done(tx);
    const rows = await result(store.getAll());
    let used = rows.reduce((sum, row) => sum + (Number(row.size) || Number(row.blob?.size) || 0), 0), count = rows.length, removed = 0;
    rows.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    for (const row of rows) {
      if (count <= entries && used <= bytes) break;
      if (row.persisted && row.folderId === String(folderId)) { store.delete(row.key); count--; used -= Number(row.size) || Number(row.blob?.size) || 0; removed++; }
    }
    await finished;
    return removed;
  }
  async function clearDetailArtwork() {
    const db = await open(), tx = db.transaction("detail-art", "readwrite");
    tx.objectStore("detail-art").clear();
    await done(tx);
  }
  function deleteDetailArtwork(tx, itemId) {
    const store = tx.objectStore("detail-art"), request = store.index("itemId").getAllKeys(String(itemId));
    request.onsuccess = () => request.result.forEach(key => store.delete(key));
  }
  async function getImages(entries) {
    const db = await open(), store = db.transaction("thumbs", "readonly").objectStore("thumbs");
    const rows = await Promise.all(entries.map(([key]) => result(store.get(key)).catch(() => null)));
    const hits = [];
    rows.forEach((row, index) => { if (typeof Blob !== "undefined" && row?.blob instanceof Blob && row.sig === entries[index][1]) hits.push([row.key, row.blob]); });
    return hits;
  }
  async function deleteThumbs(keys) {
    if (!keys.length) return;
    const db = await open();
    const tx = db.transaction("thumbs", "readwrite"), store = tx.objectStore("thumbs");
    keys.forEach(key => store.delete(key));
    await done(tx);
  }
  // Artwork lookups. listImages(itemId, kind?) -> rows; imageCounts(itemId) -> { kind: count }.
  async function listImages(itemId, kind) {
    const db = await open(), store = db.transaction("images", "readonly").objectStore("images");
    const rows = kind ? await result(store.index("itemKind").getAll([String(itemId), String(kind)])) : await result(store.index("itemId").getAll(String(itemId)));
    return rows.sort((a, b) => a.position - b.position);
  }
  async function imageCounts(itemId) {
    const rows = await listImages(itemId), counts = {};
    rows.forEach(row => { counts[row.kind] = (counts[row.kind] || 0) + 1; });
    return counts;
  }
  const core = Object.freeze({ listImages, imageCounts, open, loadAll, findByProvider, save, saveSome, getDetails, getDetailsBatch, putDetailsBatch, removeDetailsBatch, getMetaValue, setMetaValue, getDiscoverArt, putDiscoverArt, trimDiscoverArt, getRecord, readBatch, migrateDetailsBatch, compactDetails, getThumb, getThumbs, getThumbsProgressive, getThumbsProgressiveUrls, getThumbsBySignature, getDetailArtwork, putDetailArtwork, trimDetailArtwork, clearDetailArtwork, getImages, putThumbs, listThumbKeys, clearThumbs, deleteThumbs,  });
  root.SplitAppIDBCore = core;
  if (typeof window === "undefined") return; // inside the data worker: expose the core only

  // On the page, every call goes to the data worker so diffing, serialising and IndexedDB
  // transactions never block scrolling. If workers are unavailable, use the core in-thread.
  // Firefox and Chromium reject workers loaded from file:// because file URLs have opaque origins.
  // Use the same IndexedDB implementation on the page in that preview mode.
  let worker = null, nextId = 1, usable = typeof Worker === "function" && root.location?.protocol !== "file:";
  const pending = new Map();
  let fallbackReady = Promise.resolve(), fallbackPrimed = false;
  function createProgressPacer(onProgress) {
    const queue = [], waiters = [];
    let scheduled = false, epoch = 0, fallbackTimer = 0;
    const visible = () => root.document?.visibilityState === "visible" && typeof root.requestAnimationFrame === "function";
    const settle = () => { if (queue.length || scheduled) return; while (waiters.length) waiters.shift()(); };
    const flush = token => {
      if (token !== epoch) return;
      scheduled = false;
      clearTimeout(fallbackTimer); fallbackTimer = 0;
      let sent = 0;
      while (queue.length && (!visible() || sent < 16)) {
        const [key, value, size] = queue.shift();
        try { onProgress?.(key, value, size); } catch (_) {}
        sent++;
      }
      if (queue.length) schedule(); else settle();
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      const token = ++epoch;
      if (visible()) {
        root.requestAnimationFrame(() => flush(token));
        // A foreground transition can suspend animation frames; don't strand
        // the durable IndexedDB operation if that happens mid-batch.
        fallbackTimer = setTimeout(() => flush(token), 120);
      } else flush(token);
    };
    return {
      push(key, value, size) { queue.push([key, value, size]); schedule(); },
      flush() { return queue.length || scheduled ? new Promise(resolve => waiters.push(resolve)) : Promise.resolve(); }
    };
  }
  function primeFallback() {
    if (fallbackPrimed) return Promise.resolve(null);
    // Keep failure recovery safe for large libraries too: priming only needs
    // list fields/signatures, and must not deserialize every full detail blob
    // on the WebView thread after a worker failure.
    return core.loadAll({ slim: true, slimMin: 1 }).then(data => { fallbackPrimed = true; return data; });
  }
  function queueFallback(op, args, onProgress = null) {
    const progressiveOp = op === "getThumbsProgressive" || op === "getThumbsProgressiveUrls";
    const pacer = progressiveOp && onProgress ? createProgressPacer(onProgress) : null;
    const run = fallbackReady.catch(() => {}).then(async () => {
      if (op === "loadAll") return core.loadAll(...args);
      // Thumbnail reads don't consult the library diff map. Priming every
      // saved title first made cached episode art wait for an unrelated full
      // library scan when Web Workers are unavailable.
      if (op !== "getThumbsProgressive") await primeFallback();
      const value = progressiveOp
        ? await core[op](...args, pacer ? (key, value, size) => pacer.push(key, value, size) : onProgress)
        : await core[op](...args);
      if (pacer) await pacer.flush();
      return value;
    });
    // Keep the queue usable after a transient failure; the caller still receives
    // the rejection, while the next operation retries initialization in order.
    fallbackReady = run.catch(() => {});
    return run;
  }
  const failWorker = error => {
    usable = false;
    const failedWorker = worker; worker = null;
    if (failedWorker) {
      failedWorker.onmessage = failedWorker.onerror = failedWorker.onmessageerror = null;
      failedWorker.terminate();
    }
    const jobs = [...pending.values()]; pending.clear();
    jobs.forEach(job => clearTimeout(job.timer));
    // Prime the main-thread diff cache before it accepts future writes. In-flight
    // worker writes may commit; IndexedDB serializes this read after those writes.
    // Replaying these operations is safe: writes use stable keys and deletes / clears
    // are idempotent. Preserve request order so later writes cannot overtake earlier ones.
    const replay = fallbackReady.catch(() => {}).then(async () => {
      await primeFallback();
      for (const job of jobs) {
        try {
          const progressiveOp = job.op === "getThumbsProgressive" || job.op === "getThumbsProgressiveUrls";
          const pacer = progressiveOp && job.onProgress ? createProgressPacer(job.onProgress) : null;
          const value = progressiveOp
            ? await core[job.op](...job.args, pacer ? (key, value, size) => pacer.push(key, value, size) : job.onProgress)
            : await core[job.op](...job.args);
          if (pacer) await pacer.flush();
          job.resolve(value);
        } catch (fallbackError) {
          job.reject(fallbackError || error);
        }
      }
    }).catch(loadError => {
      jobs.forEach(job => job.reject(loadError || error));
    });
    fallbackReady = replay.catch(() => {});
  };
  function ensureWorker() {
    if (!usable) return null;
    if (worker) return worker;
    try {
      worker = new Worker("backend/data-worker.js");
      const finishJob = (id, job, message) => {
        pending.delete(id);
        clearTimeout(job.timer);
        clearTimeout(job.progressFallbackTimer);
        job.progressEpoch = (job.progressEpoch || 0) + 1;
        if (message.ok) job.resolve(message.result);
        else job.reject(new Error(message.error || "Data worker failed"));
      };
      const scheduleProgressDrain = (id, job) => {
        if (job.progressScheduled) return;
        const flush = () => {
          if (job.progressEpoch !== epoch) return;
          job.progressScheduled = false;
          clearTimeout(job.progressFallbackTimer);
          // Stop early when the hits are slow to apply, so one batch never holds up a frame.
          let sent = 0;
          const until = Date.now() + 12;
          while (job.progressQueue.length && sent < 16 && (!sent || Date.now() < until)) {
            const progress = job.progressQueue.shift();
            try { job.onProgress?.(progress.key, progress.url ?? progress.blob, progress.size); } catch (_) {}
            sent++;
          }
          if (job.progressQueue.length) scheduleProgressDrain(id, job);
          else if (job.finalMessage) finishJob(id, job, job.finalMessage);
        };
        const epoch = job.progressEpoch = (job.progressEpoch || 0) + 1;
        if (root.document?.visibilityState === "visible" && typeof root.requestAnimationFrame === "function") {
          job.progressScheduled = true;
          root.requestAnimationFrame(flush);
          // A WebView can suspend animation frames during a foreground change.
          // Keep the IndexedDB job and its callers from waiting indefinitely.
          job.progressFallbackTimer = setTimeout(flush, 120);
        } else {
          // Background pages should finish promptly; there is no visible frame
          // to pace, so deliver the queued hits without animation-frame waits.
          while (job.progressQueue.length) {
            const progress = job.progressQueue.shift();
            try { job.onProgress?.(progress.key, progress.blob); } catch (_) {}
          }
          if (job.finalMessage) finishJob(id, job, job.finalMessage);
        }
      };
      worker.onmessage = event => {
        const { id, ok, result, error, progress } = event.data || {};
        const job = pending.get(id); if (!job) return;
        if (progress) {
          (job.progressQueue ||= []).push(progress);
          scheduleProgressDrain(id, job);
          return;
        }
        if (job.progressQueue?.length || job.progressScheduled) {
          job.finalMessage = event.data;
          if (!job.progressScheduled) scheduleProgressDrain(id, job);
          return;
        }
        finishJob(id, job, event.data);
      };
      worker.onerror = () => failWorker(new Error("Database worker stopped; retry the operation."));
      worker.onmessageerror = () => failWorker(new Error("Database worker returned unreadable data; retry the operation."));
    } catch (_) { usable = false; worker = null; }
    return worker;
  }
  function call(op, ...args) { return callWithProgress(op, args, null); }
  function callWithProgress(op, args, onProgress) {
    const target = ensureWorker();
    if (!target) return queueFallback(op, args, onProgress);
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timeoutMs = op === "migrateDetailsBatch" ? 120000 : 30000;
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        // A wedged worker must not leave later calls waiting behind it.
        failWorker(new Error("Database worker timed out; retry the operation."));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer, op, args, onProgress });
      try { target.postMessage({ id, op, args }); }
      catch (error) { pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  root.SplitAppIDB = Object.freeze({
    open: () => call("open").then(() => undefined),
    // Best-effort durability request: Chromium can otherwise reclaim origin
    // storage under device pressure, treating the library like disposable data.
    persistStorage: async () => {
      try { return Boolean(await root.navigator?.storage?.persist?.()); } catch (_) { return false; }
    },
    estimateStorage: async () => {
      try { return await root.navigator?.storage?.estimate?.() || null; } catch (_) { return null; }
    },
    loadAll: options => call("loadAll", options),
    getDetails: id => call("getDetails", id),
    // Read full-record batches in the page context. Real-device A/B testing
    // found that returning a large object graph from the worker incurred a
    // costly structured-clone on the UI thread; direct asynchronous IDB
    // requests were faster and produced smaller animation-frame gaps. Keep
    // single-record reads and other database work in the worker.
    getDetailsBatch: ids => core.getDetailsBatch(ids),
    putDetailsBatch: rows => call("putDetailsBatch", rows),
    removeDetailsBatch: ids => call("removeDetailsBatch", ids),
    getMetaValue: key => call("getMetaValue", key),
    setMetaValue: (key, value) => call("setMetaValue", key, value),
    getDiscoverArt: entries => call("getDiscoverArt", entries),
    putDiscoverArt: entries => call("putDiscoverArt", entries),
    compactDetails: (details, item) => core.compactDetails(details, item),
    readBatch: (after, limit) => call("readBatch", after, limit),
    migrateDetailsBatch: limit => call("migrateDetailsBatch", limit),
    findByProvider: (source, category, providerId) => call("findByProvider", source, category, providerId),
    save: data => call("save", data),
    saveSome: data => call("saveSome", data),
    getThumbs: entries => call("getThumbs", entries),
    getThumb: (key, signature) => call("getThumb", key, signature),
    getThumbsProgressive: (entries, onHit) => callWithProgress("getThumbsProgressive", [entries], onHit),
    getThumbsProgressiveUrls: (entries, onHit) => callWithProgress("getThumbsProgressiveUrls", [entries], onHit),
    getThumbsBySignature: signatures => call("getThumbsBySignature", signatures),
    getDetailArtwork: entries => call("getDetailArtwork", entries),
    putDetailArtwork: entries => call("putDetailArtwork", entries),
    trimDetailArtwork: (maxEntries, maxBytes, folderId) => call("trimDetailArtwork", maxEntries, maxBytes, folderId),
    clearDetailArtwork: () => call("clearDetailArtwork"),
    getImages: entries => call("getImages", entries),
    putThumbs: entries => call("putThumbs", entries),
    listThumbKeys: () => call("listThumbKeys"),
    clearThumbs: () => call("clearThumbs"),
    deleteThumbs: keys => call("deleteThumbs", keys),
    listImages: (itemId, kind) => call("listImages", itemId, kind),
    imageCounts: itemId => call("imageCounts", itemId)
  });
})(self);
