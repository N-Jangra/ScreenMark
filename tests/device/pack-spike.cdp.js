"use strict";

// Device-only production SPK1 pack spike. Open ScreenMark on a device, forward its
// WebView DevTools socket to localhost:9222, then run this file with Node.
// All SAF writes use temporary names in the selected title folder and are
// removed in finally. IndexedDB work uses a temporary database which is also
// deleted in finally; no library cache keys or source artwork files are changed.

const http = require("node:http");
const WebSocket = require("ws");

const TOKEN = `codex-pack-spike-${Date.now()}`;
const PAGE_URL_PREFIX = "https://localhost/";

const expression = `(${async function runPackSpike() {
  const TARGET_ID = "a5795338-0504-44e9-98d2-e82549c7c3b2"; // Supernatural, 348 stills
  const APP_FOLDER = "screenmark-db";
  const TOKEN = "__SPIKE_TOKEN__";
  if (document.visibilityState !== "visible") throw new Error("Bring ScreenMark to the foreground before running the pack spike.");
  const plugin = window.Capacitor?.Plugins?.BackupFolder;
  const folderUri = localStorage.getItem(window.SplitAppBackend?.folderUriKey || "");
  if (!plugin?.listFiles || !plugin?.readBinaryFile || !plugin?.writeNestedBinaryFile || !plugin?.deleteFile || !plugin?.probeSeekableRead || !folderUri) {
    throw new Error("ScreenMark's selected BackupFolder plugin is unavailable.");
  }
  const list = async uri => (await plugin.listFiles({ uri }))?.files || [];
  const child = async (uri, name) => {
    const found = (await list(uri)).find(file => file.name === name && file.uri);
    if (!found) throw new Error(`Missing folder entry: ${name}`);
    return found;
  };
  const base64ToBytes = value => {
    const binary = atob(value), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  };
  const bytesToBase64 = bytes => {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 0x8000)));
    return btoa(binary);
  };
  const putAll = async (db, blobs) => new Promise((resolve, reject) => {
    const tx = db.transaction("images", "readwrite"), store = tx.objectStore("images");
    blobs.forEach((blob, index) => store.put({ key: String(index), blob }));
    tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || new Error("temporary IndexedDB write failed"));
  });
  const clearTemp = async db => new Promise((resolve, reject) => {
    const tx = db.transaction("images", "readwrite"); tx.objectStore("images").clear();
    tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error || new Error("temporary IndexedDB clear failed"));
  });
  const readTemp = async db => new Promise((resolve, reject) => {
    const tx = db.transaction("images", "readonly"), request = tx.objectStore("images").getAll();
    request.onsuccess = () => resolve(request.result || []); request.onerror = () => reject(request.error);
  });
  const deleteTempDb = name => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error("temporary IndexedDB database deletion failed"));
    request.onblocked = () => reject(new Error("temporary IndexedDB database deletion was blocked"));
  });
  const root = await child(folderUri, APP_FOLDER);
  const series = await child(root.uri, "series");
  const source = await child(series.uri, "tvmaze");
  const titleFolder = await child(source.uri, TARGET_ID);
  const dirPath = [APP_FOLDER, "series", "tvmaze", TARGET_ID];
  const files = await list(titleFolder.uri);
  const originalFiles = files.filter(file => file.uri && /^\.image-\d+\./i.test(file.name)).sort((a, b) => {
    const left = Number(a.name.match(/^\.image-(\d+)/i)?.[1]) || 0, right = Number(b.name.match(/^\.image-(\d+)/i)?.[1]) || 0;
    return left - right;
  });
  if (originalFiles.length !== 348) throw new Error(`Expected 348 source images, found ${originalFiles.length}.`);

  const dbName = `${TOKEN}-idb`;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("images", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const temporaryUris = new Set();
  let packUri = "";
  const packTransports = [], packBridgeFrames = [], packCapacitorCalls = [];
  let report = null, runError = null, cleanupError = "", filesRemoved = 0, filesRemaining = [], databaseDeleted = false;
  try {
    // Capture exact source bytes once to create a reproducible sequential pack.
    const sourceBlobs = [], sourceBase64 = [], sourceMimeTypes = [];
    let totalBytes = 0;
    for (const file of originalFiles) {
      const value = await plugin.readBinaryFile({ uri: file.uri, maxBytes: 16 * 1024 * 1024 });
      if (!value?.base64Content) throw new Error(`Could not read ${file.name}.`);
      const bytes = base64ToBytes(value.base64Content);
      totalBytes += bytes.byteLength;
      sourceBlobs.push(new Blob([bytes], { type: value.mimeType || "image/webp" }));
      sourceBase64.push(value.base64Content);
      sourceMimeTypes.push(value.mimeType || "image/webp");
    }
    const packRecords = sourceBase64.map((base64Content, index) => ({
      key: `spike:${TOKEN}:${index}`, sig: `${TOKEN}:${index}:${sourceBlobs[index].size}`,
      mime: sourceMimeTypes[index], kind: "spike", bytes: base64ToBytes(base64Content)
    }));
    const expectedPack = window.SplitAppArtPack.appendRecords(null, packRecords).pack;
    const packDirName = `.${TOKEN}.pack`;
    const packDirPath = [...dirPath, packDirName];
    const writeDirName = `.${TOKEN}.write`;
    const writeDirPath = [...dirPath, writeDirName];
    const seeded = await plugin.packAppend({ uri: folderUri, dirPath: packDirPath, entries: packRecords.map((record, index) => ({
      key: record.key, sig: record.sig, mime: record.mime, kind: record.kind, base64Content: sourceBase64[index]
    })) });
    if (!seeded?.success || seeded.indexEntries !== packRecords.length) throw new Error("Could not seed production SPK1 pack.");
    const tempDirectory = (await list(titleFolder.uri)).find(file => file.name === packDirName && file.uri);
    if (!tempDirectory) throw new Error("Production SPK1 title directory was not created.");
    const packDirectoryFiles = await list(tempDirectory.uri);
    packUri = packDirectoryFiles.find(file => file.name === "art.pack" && file.uri)?.uri || "";
    if (!packUri) throw new Error("Production SPK1 art.pack was not created.");
    const seekability = await plugin.probeSeekableRead({ uri: packUri });
    const savedPack = await plugin.readBinaryFile({ uri: packUri, maxBytes: totalBytes * 2 + 2 * 1024 * 1024 });
    if (!savedPack?.base64Content) throw new Error("Could not inspect the native production SPK1 file.");
    const nativePackBytes = base64ToBytes(savedPack.base64Content), nativeScan = window.SplitAppArtPack.scanPack(nativePackBytes);
    if (nativePackBytes.byteLength !== expectedPack.byteLength || Object.keys(nativeScan.entries).length !== packRecords.length) throw new Error("Native SPK1 file size or record count differs from the production codec.");
    for (const record of packRecords) {
      const actual = nativeScan.entries[record.key], data = nativePackBytes.subarray(actual?.dataOffset || 0, (actual?.dataOffset || 0) + (actual?.length || 0));
      if (!actual || actual.sig !== record.sig || data.length !== record.bytes.length || window.SplitAppArtPack.crc32(data) !== window.SplitAppArtPack.crc32(record.bytes)) throw new Error(`Native SPK1 record parity failed for ${record.key}.`);
    }

    const readFilesOnce = async () => {
      const freshFiles = await list(titleFolder.uri), byName = new Map(freshFiles.map(file => [file.name, file]));
      const blobs = [];
      for (const original of originalFiles) {
        const file = byName.get(original.name);
        if (!file?.uri) throw new Error(`Missing source file ${original.name}.`);
        const value = await plugin.readBinaryFile({ uri: file.uri, maxBytes: 16 * 1024 * 1024 });
        if (!value?.base64Content) throw new Error(`Could not read ${original.name}.`);
        blobs.push(new Blob([base64ToBytes(value.base64Content)], { type: value.mimeType || "image/webp" }));
      }
      await putAll(db, blobs);
      return blobs.length;
    };
    const readPackOnce = async () => {
      const keys = packRecords.map(record => record.key);
      let result;
      try {
        if (!window.SplitAppArtPackBridge?.read) throw new Error("Binary artwork bridge unavailable");
        result = await window.SplitAppArtPackBridge.read({ uri: folderUri, dirPath: packDirPath, keys });
        packTransports.push("binary WebMessage");
      } catch (_) {
        result = await plugin.packRead({ uri: folderUri, dirPath: packDirPath, keys });
        packTransports.push("Capacitor JSON");
      }
      packBridgeFrames.push(packTransports[packTransports.length - 1] === "binary WebMessage" ? Number(result?.frames) || 0 : 0);
      packCapacitorCalls.push(packTransports[packTransports.length - 1] === "Capacitor JSON" ? 1 : 0);
      const byKey = new Map((result?.entries || []).map(row => [String(row.key), row]));
      const blobs = [];
      for (const record of packRecords) {
        const row = byKey.get(record.key);
        if (!row?.blob && !row?.base64Content) throw new Error(`Production packRead missed ${record.key}.`);
        const bytes = row.blob ? new Uint8Array(await row.blob.arrayBuffer()) : base64ToBytes(row.base64Content);
        if (bytes.length !== record.bytes.length || window.SplitAppArtPack.crc32(bytes) !== window.SplitAppArtPack.crc32(record.bytes)) throw new Error(`SPK1 byte parity failed for ${record.key}.`);
        blobs.push(new Blob([bytes], { type: row.mime || record.mime }));
      }
      await putAll(db, blobs);
      return blobs.length;
    };

    const filesMs = [], packMs = [], warmIdbMs = [];
    let fileReadCalls = 0;
    for (let pass = 0; pass < 5; pass++) {
      await clearTemp(db);
      let started = performance.now();
      const filesCount = await readFilesOnce();
      filesMs.push(performance.now() - started); fileReadCalls = originalFiles.length + 1;
      if (filesCount !== originalFiles.length) throw new Error("R-FILES parity count failed.");

      await clearTemp(db);
      started = performance.now();
      const packCount = await readPackOnce();
      packMs.push(performance.now() - started);
      if (packCount !== originalFiles.length) throw new Error("R-PACK parity count failed.");
    }
    for (let pass = 0; pass < 5; pass++) {
      const started = performance.now();
      const rows = await readTemp(db);
      warmIdbMs.push(performance.now() - started);
      if (rows.length !== originalFiles.length) throw new Error("R-IDB parity count failed.");
    }

    // One write run per path: W-FILES uses 348 SAF calls, W-PACK uses one.
    const writeFilesStarted = performance.now();
    for (let index = 0; index < originalFiles.length; index++) {
      const fileName = `.${TOKEN}.image-${index}.tmp`;
      const result = await plugin.writeNestedBinaryFile({ uri: folderUri, dirPath, fileName, mimeType: sourceMimeTypes[index], base64Content: sourceBase64[index] });
      if (!result?.success || !result.uri) throw new Error(`W-FILES failed on entry ${index}.`);
      temporaryUris.add(result.uri);
    }
    const writeFilesMs = performance.now() - writeFilesStarted;
    const writePackStarted = performance.now();
    const writePackResult = await plugin.packAppend({ uri: folderUri, dirPath: writeDirPath, entries: packRecords.map((record, index) => ({
      key: record.key, sig: record.sig, mime: record.mime, kind: record.kind, base64Content: sourceBase64[index]
    })) });
    if (!writePackResult?.success || writePackResult.appended !== packRecords.length) throw new Error("W-PACK production packAppend failed.");
    const writePackMs = performance.now() - writePackStarted;

    const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    report = {
      title: "Supernatural", folderImages: originalFiles.length, imageBytes: totalBytes, packBytes: nativePackBytes.byteLength,
      mode: `production packRead via ${[...new Set(packTransports)].join(" / ")}; provider seek ${seekability?.seekable ? "available" : "unavailable"}`,
      seekability, format: "production SPK1 v1",
      callsPerPass: { rFilesCapacitor: fileReadCalls, rPackCapacitor: packCapacitorCalls, rPackBinaryBridgeFrames: packBridgeFrames },
      writeCalls: { wFilesCapacitor: originalFiles.length, wPackCapacitor: 1 },
      rFilesMs: filesMs, rPackMs: packMs, rIdbMs: warmIdbMs,
      summaryMs: { rFilesMedian: median(filesMs), rFilesMax: Math.max(...filesMs), rPackMedian: median(packMs), rPackMax: Math.max(...packMs), rIdbMedian: median(warmIdbMs), rIdbMax: Math.max(...warmIdbMs), wFiles: writeFilesMs, wPack: writePackMs },
      parity: true
    };
  } catch (error) {
    runError = error;
  } finally {
    db.close();
    try {
      for (const uri of temporaryUris) {
        const removed = await plugin.deleteFile({ uri });
        if (!removed?.success) throw new Error(`Could not delete temporary file ${uri}`);
        filesRemoved++;
      }
      filesRemaining = (await list(titleFolder.uri)).filter(file => file.name.startsWith(`.${TOKEN}.`)).map(file => file.name);
    } catch (error) { cleanupError = `SAF cleanup failed: ${String(error)}`; }
    try {
      for (const name of [`.${TOKEN}.pack`, `.${TOKEN}.write`]) {
        const dir = (await list(titleFolder.uri)).find(file => file.name === name && file.uri);
        if (!dir) continue;
        for (const file of await list(dir.uri)) {
          if (file.uri && !(await plugin.deleteFile({ uri: file.uri }))?.success) throw new Error(`Could not remove temporary pack member ${file.name}`);
          filesRemoved++;
        }
        if (!(await plugin.deleteFile({ uri: dir.uri }))?.success) throw new Error(`Could not remove temporary pack directory ${name}`);
        filesRemoved++;
      }
      filesRemaining = (await list(titleFolder.uri)).filter(file => file.name.startsWith(`.${TOKEN}.`)).map(file => file.name);
      if (filesRemaining.length) throw new Error(`Temporary pack artifacts remain: ${filesRemaining.join(", ")}`);
    } catch (error) {
      cleanupError = `${cleanupError ? `${cleanupError}; ` : ""}Pack directory cleanup failed: ${String(error)}`;
      try { filesRemaining = (await list(titleFolder.uri)).filter(file => file.name.startsWith(`.${TOKEN}.`)).map(file => file.name); }
      catch (listError) { cleanupError += `; unable to verify remaining SAF files: ${String(listError)}`; }
    }
    try { await deleteTempDb(dbName); databaseDeleted = true; }
    catch (error) { cleanupError += `${cleanupError ? "; " : ""}IndexedDB cleanup failed: ${String(error)}`; }
  }
  const cleanupFailed = Boolean(cleanupError || filesRemaining.length || !databaseDeleted);
  if (runError && cleanupFailed) throw new Error(`Pack spike failed: ${String(runError)}; cleanup failed: ${cleanupError || "unverified cleanup"}; remaining files: ${filesRemaining.join(", ")}`);
  if (runError) throw runError;
  if (cleanupFailed) throw new Error(`${cleanupError || "Pack spike cleanup was incomplete"}; remaining files: ${filesRemaining.join(", ")}`);
  return JSON.stringify({ ...report, cleanup: { filesRemoved, filesRemaining, databaseDeleted } });
}})()`.replace("__SPIKE_TOKEN__", TOKEN);

function run() {
  http.get("http://127.0.0.1:9222/json", response => {
    let body = "";
    response.on("data", chunk => { body += chunk; });
    response.on("end", () => {
      const page = JSON.parse(body).find(target => target.type === "page" && target.url.startsWith(PAGE_URL_PREFIX));
      if (!page) throw new Error("No ScreenMark WebView page is available on port 9222.");
      const socket = new WebSocket(page.webSocketDebuggerUrl);
      const timeout = setTimeout(() => { console.error("Pack spike DevTools request timed out."); socket.close(); process.exitCode = 1; }, 15 * 60 * 1000);
      socket.on("open", () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })));
      socket.on("message", message => {
        const result = JSON.parse(message.toString());
        if (result.id !== 1) return;
        clearTimeout(timeout);
        if (result.result?.exceptionDetails) {
          console.error(result.result.exceptionDetails.text, result.result.exceptionDetails.exception?.description || "");
          process.exitCode = 1;
        } else console.log(result.result?.result?.value || "No result returned");
        socket.close();
      });
      socket.on("error", error => { clearTimeout(timeout); console.error(error.message); process.exitCode = 1; });
    });
  }).on("error", error => { console.error(error.message); process.exitCode = 1; });
}

run();
