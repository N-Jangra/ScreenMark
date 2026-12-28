const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("frontend/backend/app.js", "utf8");

test("selected-folder artwork mirroring does not discard URL-only saved titles", () => {
  assert.match(source, /if \(!candidates\.length && !hasSavedArtwork\(item\) && !hasInlineArtwork && !hasExistingArtwork\)/);
  assert.match(source, /const image = await cachedImageForFolder\(item, candidate\)[\s\S]{0,180}await makeThumbnail\(candidate\.source, artworkEdgeFor\(candidate\)\)/);
});

test("folder mirror cache lookup accepts a matching URL-signature cache row", () => {
  const start = source.indexOf("  async function cachedImageForFolder(item, candidate)");
  const end = source.indexOf("\n  async function syncFolderTree", start);
  assert.ok(start >= 0 && end > start);
  const helper = source.slice(start, end);
  assert.match(helper, /const requests = \[\]/);
  assert.match(helper, /requests\.push\(\[ref\.key, ref\.sig\]\)/);
  assert.match(helper, /getThumbs\(requests\)/);
  assert.match(helper, /return \{ base64Content: await blobAsBase64\(blob\), mimeType: blob\.type \|\| "image\/webp" \}/);
});

test("selected-folder artwork files have MIME suffixes and remain hidden by .nomedia", () => {
  const helperStart = source.indexOf("  function artworkExtension(mimeType)");
  const helperEnd = source.indexOf("\n  function readFolderImageHashes", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helpers = new Function(`${source.slice(helperStart, helperEnd)}; return { artworkExtension, isArtworkFileName, isThumbnailFileName, artworkStem, relinkExistingArtwork, hasCompleteArtworkRefs };`)();
  assert.equal(helpers.artworkExtension("image/webp"), "webp");
  assert.equal(helpers.artworkExtension("image/jpeg; charset=binary"), "jpg");
  assert.equal(helpers.isArtworkFileName(".thumbnail.webp"), true);
  assert.equal(helpers.isArtworkFileName(".image-18.jpg"), true);
  assert.equal(helpers.isThumbnailFileName(".thumbnail.webp"), true);
  const links = helpers.relinkExistingArtwork([
    { paths: [["image"]] },
    { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]], source: "https://x.test/a.jpg" },
    { paths: [["cachedDetails", "sections", "0", "items", "1", "image"]], source: "https://x.test/b.jpg" }
  ], [
    { name: ".thumbnail.jpg", uri: "poster" },
    { name: `${helpers.artworkStem({ paths: [[]], source: "https://x.test/a.jpg" })}.webp`, uri: "gallery" },
    { name: `${helpers.artworkStem({ paths: [[]], source: "https://x.test/b.jpg" })}.png` }
  ]);
  assert.deepEqual(links, [
    { paths: [["image"]], fileName: ".thumbnail.jpg", mimeType: "image/jpeg" },
    { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]], fileName: `${helpers.artworkStem({ paths: [[]], source: "https://x.test/a.jpg" })}.webp`, mimeType: "image/webp" }
  ], "only existing hidden files are attached to their stable title paths");
  assert.equal(helpers.hasCompleteArtworkRefs([], [{ paths: [["image"]] }]), false, "an empty cached ref list cannot certify existing artwork files");
  assert.equal(helpers.hasCompleteArtworkRefs(links, [
    { paths: [["image"]] },
    { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]] }
  ]), true, "complete refs retain their candidate paths");
  assert.equal(helpers.hasCompleteArtworkRefs(links, [{ paths: [["different"]] }, { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]] }]), false);
  assert.equal(helpers.hasCompleteArtworkRefs([
    { paths: [["image"]], fileName: ".thumbnail.jpg" },
    { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]], fileName: ".thumbnail.jpg" }
  ], [{ paths: [["image"]] }, { paths: [["cachedDetails", "sections", "0", "items", "0", "image"]] }]), false, "each candidate must link to a distinct local file");
  const syncStart = source.indexOf("async function syncFolderTree(payload, uri,");
  const syncEnd = source.indexOf("\n  let libraryMirrorBackfill", syncStart);
  const sync = source.slice(syncStart, syncEnd);
  assert.match(sync, /writeNestedBinaryFile\(\{ uri, dirPath: treePath, fileName: "\.nomedia", base64Content: "" \}\)/);
  assert.match(source, /const mediaGuardReady = treeFiles\.some\(file => file\.name === "\.nomedia" && file\.uri\)/);
  assert.match(source, /return layoutReady && mediaGuardReady/);
  assert.ok(sync.indexOf('fileName: ".nomedia"') < sync.indexOf("const rootFiles = (await plugin.listFiles({ uri }))?.files || []"), "each sync rewrites the gallery guard before walking the folder");
});

test("folder sync repairs image-only title folders by reusing stable artwork names", () => {
  assert.ok(source.includes('const savedFile = destinationItem && existingFiles.find(file => file.name.startsWith(`${stem}.`) && isArtworkFileName(file.name));'));
  assert.match(source, /localImageFiles\.push\(\{ paths: candidate\.paths, fileName: savedFile\.name, mimeType: artworkMimeType\(savedFile\.name\) \}\)/);
  assert.match(source, /artworkMimeType\(savedFile\.name\)/);
  assert.match(source, /destinationHasIndex && hashes\[id\] === itemHash/);
  assert.match(source, /async function hasCurrentFolderLayout\(uri, items = \[\]\)/);
  assert.match(source, /Could not finish relinking existing ScreenMark artwork indexes/);
  assert.match(source, /const localImageFiles = relinkExistingArtwork\(collectImageCandidates\(item\), files\)/);
  assert.match(source, /if \(!\(row\.files \|\| \[\]\)\.some\(file => file\.name === "index\.json" && file\.uri\)\) return false/);
  assert.match(source, /hasCurrentFolderLayout\(folderUri, data\.items\)/);
  assert.match(source, /const folderLayoutMarker = "source-folders-v3\.json"/);
  assert.match(source, /const layoutReady = treeFiles\.some\(file => file\.name === folderLayoutMarker && file\.uri\)/);
  assert.match(source, /return layoutReady/);
  assert.match(source, /const refsComplete = hasCompleteArtworkRefs\(indexedCandidateRefs, candidates\)\s*&& indexedCandidateRefs\.every/);
  assert.match(source, /for \(const image of folderImageRefs\)/, "a partial title index must fall back to all artwork files available in the folder");
});

test("a folder save leaves existing legacy pictures to the pack builder and appends only new pack records", () => {
  const start = source.indexOf("if (imageWritten && (!localOnlyArtwork || (seriesPackOnly && item.category === \"series\")) && plugin.packAppend");
  const end = source.indexOf("// Local-only repair has no authority", start);
  assert.ok(start >= 0 && end > start);
  const packWrite = source.slice(start, end);
  assert.doesNotMatch(packWrite, /readBinaryFile\(\{ uri: existingFile\.uri/, "a save does not re-read pictures already in the folder to fill a pack; the pack builder does that");
  assert.match(packWrite, /if \(entries\.length\) \{\s*await packWriter\(\(\) => plugin\.packAppend/);
  assert.match(source, /const image = await plugin\.readBinaryFile\(\{ uri: sourceFile\.uri, maxBytes: 16 \* 1024 \* 1024 \}\)/, "legacy source reads are bounded before their bytes are copied to the destination and pack");
});

test("newly cached artwork is mirrored per title without pruning other selected-folder titles", () => {
  assert.match(source, /if \(cached && typeof activeFolderUri !== "undefined" && activeFolderUri\) syncFolderArtwork\(item\)\.catch\(/g);
  assert.match(source, /async function syncFolderTree\(payload, uri, \{ preserveUnlisted = false, localOnlyArtwork = false, targetItemOnly = false, seriesPackOnly = false, onProgress \} = \{\}\)/);
  assert.match(source, /syncFolderTree\(\{ items: \[item\], history: \[\], preferences: \{\} \}, uri, \{ preserveUnlisted: true, targetItemOnly: true \}\)/);
  assert.match(source, /const candidatesAreComplete = Boolean\(item\.cachedDetails && !item\.cachedDetails\.compact\) && imageStorage === "all";\s*if \(!localOnlyArtwork && candidatesAreComplete && candidates\.length && imageWritten && !imageDeferred\) \{\s*for \(const oldFile of existingFiles\)/, "incomplete or local-only artwork passes must preserve existing folder files");
  assert.match(source, /if \(plugin\.deleteFile && !preserveUnlisted\)/);
  assert.match(source, /if \(!preserveUnlisted && !targetItemOnly\) \{\s*const liveIds/);
  assert.match(source, /if \(!targetItemOnly && !preserveUnlisted && syncedIds\.size === pendingItems\.length\)/);
  assert.match(source, /if \(!preserveUnlisted && !targetItemOnly\) \{[\s\S]*?const liveIds/);
  assert.match(source, /saved\?\.localImageFingerprint === imageHash/);
  assert.match(source, /savedImages\.length === candidates\.length && savedImages\.every/);
  assert.match(source, /hasCompleteArtworkRefs\(cachedImages\.files, candidates\) && await cacheFilesExist\(cachedImages\.files\)/);
  assert.match(source, /hasCompleteArtworkRefs\(item\.localImageFiles, candidates\) && await cacheFilesExist\(item\.localImageFiles\)/);
  assert.match(source, /screenmark:folder-artwork-written/);
});

test("folder scanner recognizes artwork-only title folders in both supported layouts", () => {
  const start = source.indexOf("  async function listCategoryItemFolders(plugin, directory)");
  const end = source.indexOf("\n  function portableItem", start);
  assert.ok(start >= 0 && end > start);
  const scanner = new Function("isArtworkFileName", `${source.slice(start, end)}; return listCategoryItemFolders;`)(
    name => /^\.(?:thumbnail|image-\d+)\.(?:webp|png|jpe?g)$/i.test(name)
  );
  const plugin = { listFiles: async ({ uri }) => ({ files: ({
    category: [{ name: "legacy-title", uri: "legacy-title" }, { name: "tvmaze", uri: "tvmaze" }],
    "legacy-title": [{ name: ".thumbnail.webp", uri: "legacy-image" }],
    tvmaze: [{ name: "indexed-title", uri: "indexed-title" }, { name: "image-only-title", uri: "image-only-title" }],
    "indexed-title": [{ name: "index.json", uri: "index" }],
    "image-only-title": [{ name: ".image-0.jpg", uri: "image" }]
  })[uri] || [] }) };
  return scanner(plugin, { name: "series", uri: "category" }).then(rows => {
    assert.deepEqual(rows.map(row => [row.folder.name, row.sourceName, row.legacy]), [
      ["legacy-title", "", true],
      ["indexed-title", "tvmaze", false],
      ["image-only-title", "tvmaze", false]
    ]);
  });
});

test("folder repair uses local artwork only and exposes the ScreenMark repair action", () => {
  assert.match(source, /async function repairFolderArtwork\(items, onProgress\)/);
  assert.match(source, /localOnlyArtwork: true/);
  assert.ok(source.includes("localOnlyArtwork && !/^data:image\\//i.test(candidate.source) ? null : await makeThumbnail(candidate.source, artworkEdgeFor(candidate))"));
  assert.match(source, /let completedItems = 0;\s*const reportProgress = \(\) => onProgress\?\.\(\+\+completedItems\)/);
  assert.match(source, /syncedIds\.add\(id\); hashes\[id\] = itemHash; reportProgress\(\); return;/);
  assert.match(source, /reportProgress\(\);\s*return;/);
  const settings = fs.readFileSync("frontend/pages/settings.js", "utf8");
  assert.match(settings, /data-backup-folder-action="repair"/);
  const app = fs.readFileSync("frontend/app.js", "utf8");
  assert.match(app, /repairFolderArtwork\(items, done/);
});

test("full library restore schedules a local-only selected-folder artwork repair", () => {
  const app = fs.readFileSync("frontend/app.js", "utf8");
  assert.match(app, /function scheduleStartupFolderArtworkRepair\(\)/);
  assert.match(app, /const status = await window\.SplitAppBackend\?\.inspectFolder\?\.\(\)[\s\S]{0,200}await window\.SplitAppBackend\.repairFolderArtwork\(items\)/);
  assert.match(app, /if \(full\) \{[^\n]+metadataLibraryReady = true; restoreDownloads\(\); scheduleStartupFolderArtworkRepair\(\); \}/);
  assert.match(app, /if \(full !== false\) \{[^\n]+metadataLibraryReady = true; restoreDownloads\(\); scheduleStartupFolderArtworkRepair\(\); \}/);
  assert.doesNotMatch(app, /resumeArtworkCaching\(\)/, "folder repair has one controlled startup scheduler");
});
