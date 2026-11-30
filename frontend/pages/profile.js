// Profile overview and poster collections.
(() => {
  // Lower-cased titles are computed once per title object, so typing in search does not re-lowercase 50k titles per key.
  const lowerTitles = new WeakMap();
  const lowerTitle = item => { let value = lowerTitles.get(item); if (value === undefined) { value = String(item.title || "").toLocaleLowerCase(); lowerTitles.set(item, value); } return value; };
  window.SplitAppPages = window.SplitAppPages || {};
  const WATCHLIST_BATCH = 8;
  const COLLECTION_BATCH = 25;
  const titleCollator = new Intl.Collator(undefined, { sensitivity: "base" });
  const collectionVisible = new Map();
  // Large collections are windowed: the page only draws the rows near the screen (see mountVirtualGrids in app.js), which asks
  // for tiles by index. 10k+ titles therefore cost the same as 100, and posters load as you scroll.
  const virtualSources = new Map();
  const VIRTUAL_MIN = 80;
  const collectionSearchValues = new Map();
  let collectionQueryKey = "";
  const watchlistDerivedCache = new Map();
  const watchlistSectionCache = new Map();
  const watchlistEpisodeInfoCache = new WeakMap();
  const collectionSortCache = new Map();
  let collectionCacheItems = null, collectionCacheRevision, collectionCacheKey = "";
  let facetCacheItems = null, facetCacheRevision, facetCache = new Map();
  let filterFields = new WeakMap();
  let profileItemsRef = null, profileItemsRevision = null, profileSeriesCache = [], profileMoviesCache = [];
  const watchlistVisible = new Map();
  const setBounded = (map, key, value, limit) => {
    map.delete(key); map.set(key, value);
    while (map.size > limit) map.delete(map.keys().next().value);
  };
  let isLocalImageUrlAvailable = () => true;
  const usableImage = value => /^blob:/i.test(String(value || "")) && !isLocalImageUrlAvailable(value) ? "" : value || "";
  const offlineImage = value => /^(?:blob:|data:image\/)/i.test(String(value || "")) ? usableImage(value) : "";
  const imageToken = value => { let hash = 0x811c9dc5; for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193); return (hash >>> 0).toString(16); };
  const artOf = item => offlineImage(item?.customCover) || offlineImage(item?.localThumbnailData) || offlineImage(item?.localPortraitData) || offlineImage(item?.localImageData?.image) || offlineImage(item?.localImageData?.["cachedDetails.portraitImage"]) || offlineImage(item?.localImageData?.["cachedDetails.image"]);
  const landscapeOf = item => offlineImage(item?.localLandscapeData) || offlineImage(item?.localImageData?.["cachedDetails.landscapeImage"]) || offlineImage(item?.localImageData?.["cachedDetails.backgroundImage"]) || offlineImage(item?.localImageData?.backdrop);
  const remoteArtOf = (item, landscape) => landscape ? item?.backdrop || item?.cachedDetails?.landscapeImage || item?.cachedDetails?.backgroundImage || "" : item?.image || item?.cachedDetails?.portraitImage || item?.cachedDetails?.image || "";
  const hasLocalArtFolder = item => Boolean(item?.localImageFiles?.length);
  const stampOf = item => Number(item?.createdAt) || Number(item?.updatedAt) || 0;
  const isDone = (item, roles) => String(item?.status || "").toLowerCase() === String(roles?.done || "completed").toLowerCase();
  const duration = minutes => {
    let hours = Math.max(0, Math.floor((Number(minutes) || 0) / 60));
    const months = Math.floor(hours / 720); hours %= 720;
    const days = Math.floor(hours / 24); hours %= 24;
    return { months, days, hours };
  };
  const durationMarkup = minutes => {
    const value = duration(minutes);
    return `<span class="profile-time-value"><strong>${value.months}</strong><small>MONTHS</small></span><span class="profile-time-value"><strong>${value.days}</strong><small>DAYS</small></span><span class="profile-time-value"><strong>${value.hours}</strong><small>HOURS</small></span>`;
  };
  const coverMarkup = (item, esc, landscape = false, imageMarkup = window.SplitAppImageMarkup, override = "", localFetchScope = "") => {
    const art = usableImage(override) || (landscape ? landscapeOf(item) : artOf(item));
    const fallback = `<span class="profile-art-placeholder"><i data-lucide="clapperboard" aria-hidden="true"></i></span>`;
    const pendingLocal = !art && Boolean(remoteArtOf(item, landscape)), request = pendingLocal ? remoteArtOf(item, landscape) : "";
    if (imageMarkup && (art || request)) return imageMarkup(landscape ? null : item, art || request, `${item.title} cover`, fallback, landscape ? "profile-cover-image" : "profile-poster-image", null, item, true, localFetchScope);
    return art ? `<img src="${esc(art)}" alt="${esc(item.title)} cover" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback;
  };
  const posterButton = (item, esc, roles = {}, showProgress = false, imageMarkup = window.SplitAppImageMarkup, localFetchScope = "") => {
    const goal = item.category === "series" ? Number(item.goal) || Number(item.facts?.episodeCount) || 0 : Number(item.goal) || Number(item.facts?.runtimeMinutes) || 0;
    const progress = Math.max(0, Number(item.progress) || 0);
    const done = isDone(item, roles);
    const percent = done ? 100 : goal ? Math.min(100, Math.round(progress / goal * 100)) : 0;
    const progressBar = showProgress ? `<span class="demo-poster-progress"><i class="${percent >= 100 ? "is-done" : ""}" style="width:${percent}%;--w:${percent}%"></i></span>` : "";
    return `<button type="button" class="profile-poster" data-open-details data-id="${esc(item.id)}" aria-label="Open ${esc(item.title)}">${coverMarkup(item, esc, false, imageMarkup, "", localFetchScope)}<span class="profile-poster-title">${esc(item.title)}</span>${progressBar}</button>`;
  };
  const sectionHeader = (title, target, count) => `<header class="profile-section-heading"><h2>${title}${Number.isFinite(count) ? ` <small>${count}</small>` : ""}</h2><button type="button" data-go="${target}" aria-label="See all ${title}"><i data-lucide="chevron-right" aria-hidden="true"></i></button></header>`;

  const DEFAULTS = { Source: "both", Mode: "random", Interval: "visit" };
  const INTERVALS = { visit: 0, hourly: 36e5, daily: 864e5, weekly: 6048e5, manual: Infinity };
  const SESSION = String(Date.now());
  const AVATAR_KEY = "screenmark_profile_avatar";
  const KINDS = {
    cover: { prefix: "profileCover", store: "screenmark_profile_cover", landscape: true, title: "Background cover", off: ["none", "No cover (remove)"] },
    avatar: { prefix: "profileAvatar", store: "screenmark_profile_avatar_pick", landscape: false, title: "Profile photo", off: ["none", "Default icon (remove)"], custom: ["custom", "My own photo"] }
  };
  const readJson = key => { try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch (_) { return {}; } };
  const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {} };
  const readAvatar = () => { try { return localStorage.getItem(AVATAR_KEY) || ""; } catch (_) { return ""; } };
  let candidateCache = new WeakMap();
  const pref = (prefs, kind, name) => prefs[KINDS[kind].prefix + name] || (name === "Source" && kind === "avatar" ? "custom" : DEFAULTS[name]);
  const isPickedSource = source => ["pinned", "pinned-series", "pinned-movie"].includes(source);
  const sourceFor = (kind, prefs, items = []) => {
    const source = pref(prefs, kind, "Source");
    if (source !== "pinned") return source;
    const pinnedId = String(prefs[KINDS[kind].prefix + "Pinned"] || "");
    return items.find(item => String(item.id) === pinnedId)?.category === "movie" ? "pinned-movie" : "pinned-series";
  };
  const imageOf = (item, kind) => (KINDS[kind].landscape ? landscapeOf(item) : artOf(item)) || flatCandidates(item, kind)[0]?.src || remoteArtOf(item, KINDS[kind].landscape);
  const editorTitleImage = (item, kind, esc, imageMarkup, localFetchScope = "") => {
    const landscape = KINDS[kind].landscape;
    const local = (landscape ? landscapeOf(item) : artOf(item)) || flatCandidates(item, kind)[0]?.src || "";
    const reference = local || remoteArtOf(item, landscape);
    const fallback = `<span class="profile-art-placeholder"><i data-lucide="${landscape ? "image" : "clapperboard"}" aria-hidden="true"></i></span>`;
    if (!reference) return fallback;
    if (imageMarkup) return imageMarkup(item, reference, `${item.title} ${landscape ? "background" : "poster"}`, fallback, `profile-title-image${landscape ? " is-landscape" : ""}`, null, item, true, localFetchScope);
    return local ? `<img src="${esc(local)}" alt="${esc(item.title)}" loading="lazy" decoding="async" onerror="this.remove()">` : fallback;
  };
  const poolOf = (items, kind, source, prefs = {}) => ["none", "custom"].includes(source) || isPickedSource(source) ? [] : items.filter(item => imageOf(item, kind) && ({
    both: true, series: item.category === "series", movies: item.category === "movie", favorites: item.favorite,
    "series-favorites": item.category === "series" && item.favorite, "movie-favorites": item.category === "movie" && item.favorite
  }[source] ?? (source === "selected" ? (prefs[kind === "cover" ? "profileCoverSelectedIds" : "profileAvatarSelectedIds"] || []).map(String).includes(String(item.id)) : source === "title" ? String(item.id) === String(prefs[kind === "cover" ? "profileCoverTitleId" : "profileAvatarTitleId"] || "") : true)));
  function pickFor(kind, items, prefs, force = false) {
    const source = sourceFor(kind, prefs, items), mode = pref(prefs, kind, "Mode"), interval = INTERVALS[pref(prefs, kind, "Interval")] ?? 0;
    if (isPickedSource(source)) return items.find(item => String(item.id) === String(prefs[KINDS[kind].prefix + "Pinned"]) && imageOf(item, kind)) || null;
    const pool = poolOf(items, kind, source, prefs);
    if (!pool.length) return null;
    const store = KINDS[kind].store, saved = readJson(store), scope = source === "selected" ? (prefs[KINDS[kind].prefix + "SelectedIds"] || []).map(String).sort().join(",") : source === "title" ? String(prefs[KINDS[kind].prefix + "TitleId"] || "") : "", key = `${source}|${scope}|${mode}`;
    const current = pool.find(item => String(item.id) === String(saved.id));
    const same = current && saved.key === key && !force;
    // "visit" re-picks once per app launch, not on every re-render.
    if (same && (interval === 0 ? saved.session === SESSION : Date.now() - (saved.at || 0) < interval)) return current;
    const choice = mode === "newest" ? [...pool].sort((a, b) => stampOf(b) - stampOf(a))[0] : pool[Math.floor(Math.random() * pool.length)];
    const candidates = flatCandidates(choice, kind), image = candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : null;
    writeJson(store, { id: String(choice.id), image: image?.value || "", at: Date.now(), key, session: SESSION });
    return choice;
  }
  // A pinned profile image is one specific picture of one title (poster, thumbnail, background or screenshot).
  function candidatesOf(item, kind) {
    const cached = candidateCache.get(item);
    if (cached?.[kind]) return cached[kind];
    const landscape = KINDS[kind].landscape, local = item.localImageData || {}, details = item.cachedDetails || {}, groups = [], seen = new Set();
    const group = title => { const row = { title, images: [] }; groups.push(row); return row; };
    const add = (row, label, remote, localSrc) => {
      const saved = offlineImage(localSrc) || offlineImage(remote);
      if (!remote || !/^(https?:|data:image\/)/i.test(remote) || !saved || seen.has(remote)) return; seen.add(remote);
      row.images.push({ label, value: remote, src: saved });
    };
    const posters = group("Posters & thumbnails"), backgrounds = group("Backgrounds");
    add(posters, "Poster", item.customCover || details.portraitImage || details.image || item.image, item.customCover || item.localPortraitData || item.localThumbnailData || local.image || local["cachedDetails.portraitImage"] || local["cachedDetails.image"]);
    add(backgrounds, "Background", item.backdrop || details.landscapeImage || details.backgroundImage, item.localLandscapeData || local.backdrop || local["cachedDetails.landscapeImage"] || local["cachedDetails.backgroundImage"]);
    (details.sections || []).forEach((section, sectionIndex) => {
      if (section?.kind !== "gallery") return;
      const title = String(section.title || "Images").replace(/\s*\(\d+\)\s*$/, ""), isPoster = /poster|cover|thumb/i.test(title);
      const target = isPoster ? posters : /background|backdrop|banner|fanart/i.test(title) ? backgrounds : (groups.find(row => row.title === title) || group(title));
      (section.items || []).slice(0, 60).forEach((row, index) => add(target, row.title || title, row.image || row.url, local[`cachedDetails.sections.${sectionIndex}.items.${index}.image`] || local[`imageUrl:${row.image || row.url || ""}`]));
    });
    const order = landscape ? [backgrounds, ...groups.filter(row => row !== backgrounds && row !== posters), posters] : [posters, ...groups.filter(row => row !== backgrounds && row !== posters), backgrounds];
    const result = [...new Set(order)].filter(row => row.images.length);
    candidateCache.set(item, { ...(cached || {}), [kind]: result });
    return result;
  }
  const flatCandidates = (item, kind) => candidatesOf(item, kind).flatMap(row => row.images);
  // Source of the pinned picture, preferring the on-device copy so it shows offline.
  function pinnedSrc(item, kind, prefs) {
    const wanted = String(prefs[KINDS[kind].prefix + "PinnedImage"] || "");
    if (!item || !wanted) return "";
      if (/^data:image\//i.test(wanted)) return wanted;
    const match = flatCandidates(item, kind).find(row => row.value === wanted);
    // Keep the stable remote identity in markup so the shared image pipeline
    // can resolve its cached Blob into an object URL without embedding the
    // same local image as a large base64 data URL in page HTML.
    return match?.value || match?.src || "";
  }
  const browse = { cover: "", avatar: "" }, browseLoading = { cover: "", avatar: "" };
  const pickedSrc = (item, kind, prefs) => {
    const source = sourceFor(kind, prefs, [item].filter(Boolean));
    if (isPickedSource(source)) return pinnedSrc(item, kind, prefs);
    if (source === "selected" || source === "title") { const saved = readJson(KINDS[kind].store); if (String(saved.id) === String(item?.id)) { const match = flatCandidates(item, kind).find(row => row.value === saved.image); return match?.value || match?.src || ""; } }
    return "";
  };
  const cropStyle = (kind, prefs) => { const prefix = KINDS[kind].prefix, crop = prefs[prefix + "PinnedCrop"] || {}; const positionX = Number.isFinite(Number(crop.positionX)) ? Number(crop.positionX) : Math.max(0, Math.min(100, 50 - (Number(crop.x) || 0))); const positionY = Number.isFinite(Number(crop.positionY)) ? Number(crop.positionY) : Math.max(0, Math.min(100, 50 - (Number(crop.y) || 0))); return `--profile-crop-position-x:${positionX}%;--profile-crop-position-y:${positionY}%;--profile-crop-zoom:${Math.max(1, Number(crop.zoom) || 1)}`; };
  const pickCover = (items, prefs, force) => pickFor("cover", items, prefs, force);
  const avatarMarkup = (esc, items = [], prefs = {}, imageMarkup = window.SplitAppImageMarkup, localFetchScope = "") => {
    const source = sourceFor("avatar", prefs, items);
    if (source === "custom") { const src = readAvatar(); if (src.startsWith("data:image/")) return `<span class="avatar-img" role="img" aria-label="Profile photo" data-profile-custom-avatar="${imageToken(src)}"></span>`; }
    else if (source !== "none") {
      const item = pickFor("avatar", items, prefs);
      if (item) {
        const selected = isPickedSource(source) ? prefs.profileAvatarPinnedImage : ["selected", "title"].includes(source) ? readJson(KINDS.avatar.store).image : "";
        const request = /^https?:\/\//i.test(String(selected || "")) ? selected : pickedSrc(item, "avatar", prefs) || artOf(item) || remoteArtOf(item, false);
        const fallback = `<span class="profile-art-placeholder"><i data-lucide="user-round" aria-hidden="true"></i></span>`;
        const image = imageMarkup
          ? imageMarkup(item, request, `${item.title} profile photo`, fallback, "profile-avatar-image", null, item, true, localFetchScope)
          : `<img src="${esc(request).replace(/'/g, "%27")}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true;if(this.nextElementSibling)this.nextElementSibling.hidden=false">${fallback.replace("<span", "<span hidden")}`;
        return `<span class="avatar-img profile-avatar-crop" role="img" aria-label="${esc(item.title)}" style="${cropStyle("avatar", prefs)}">${image}</span>`;
      }
    }
    return `<i data-lucide="user-round" aria-hidden="true"></i>`;
  };
  const optionLists = kind => {
    const k = KINDS[kind];
    return {
      Source: ["Images from", [k.off, ...(k.custom ? [k.custom] : []), ["pinned-series", "Pick from series"], ["pinned-movie", "Pick from movies"], ["both", "Series and movies"], ["series", "Series only"], ["movies", "Movies only"], ["favorites", "Favorites only (both)"], ["series-favorites", "Series favorites only"], ["movie-favorites", "Movie favorites only"], ["selected", "Selected titles only"], ["title", "One series or movie only"]]],
      Mode: ["Pick", [["random", "Random"], ["newest", "Most recently updated"]]],
      Interval: ["Change", [["visit", "Every app launch"], ["hourly", "Every hour"], ["daily", "Every day"], ["weekly", "Every week"], ["manual", "Only when I shuffle"]]]
    };
  };
  let coverTab = "avatar";
  const pickerLimit = { cover: 18, avatar: 24 };
  let pickerItemsRef = null, pickerRevision = null;
  const pickerLists = new Map();
  function profileCoverPage(context) {
    const { items = [], prefs = {}, esc, imageMarkup } = context;
    isLocalImageUrlAvailable = context.isLocalImageUrlAvailable || (() => true);
    const coverAspect = window.SplitAppPages.profileCoverAspect();
    if (pickerItemsRef !== items || pickerRevision !== context.dataRevision) { pickerItemsRef = items; pickerRevision = context.dataRevision; pickerLists.clear(); candidateCache = new WeakMap(); }
    const library = kind => {
      const k = KINDS[kind], landscape = k.landscape, noun = landscape ? "background" : "photo";
      const source = sourceFor(kind, prefs, items);
      if (!["pinned-series", "pinned-movie", "selected", "title"].includes(source)) return `<section class="profile-cover-library"><p class="profile-cover-hint">Choose a source above. Use <strong>Selected titles only</strong> to build a shuffle pool, or <strong>One series or movie only</strong> to shuffle pictures from one title.</p></section>`;
      const chosenId = String(prefs[k.prefix + "Pinned"] || ""), chosenImage = String(prefs[k.prefix + "PinnedImage"] || "");
      const browsing = browse[kind] ? items.find(item => String(item.id) === String(browse[kind])) : null;
      if (browsing) {
        let index = 0;
        const groups = candidatesOf(browsing, kind);
        const body = groups.length ? groups.map(row => `<h4>${esc(row.title)} <small>${row.images.length}</small></h4><div class="profile-pick-grid ${/background|screenshot|image|still|banner/i.test(row.title) || (landscape && row.title !== "Posters & thumbnails") ? "cover" : kind}">${row.images.map(image => { const at = index++, selected = chosenId === String(browsing.id) && chosenImage === image.value; return `<button type="button" class="profile-pick-tile${selected ? " selected" : ""}" data-cover-image="${kind}" data-id="${esc(browsing.id)}" data-index="${at}" aria-label="Adjust ${esc(image.label)}" aria-pressed="${selected}"><img src="${esc(image.src)}" alt="" loading="lazy" decoding="async" onerror="this.closest('button').hidden=true"></button>`; }).join("")}</div>`).join("") : browseLoading[kind] === String(browsing.id) ? `<p class="profile-cover-hint" role="status">Loading saved images from this device…</p>` : `<p class="profile-cover-hint">No saved image copy is linked for ${esc(browsing.title)}. This picker only reads artwork already stored on this device.</p>`;
        return `<section class="profile-cover-library"><div class="profile-pick-head"><button type="button" class="profile-cover-remove" data-cover-back="${kind}"><i data-lucide="chevron-left" aria-hidden="true"></i><span>Titles</span></button><strong>${esc(browsing.title)}</strong></div><p class="profile-cover-hint">Tap a ${noun} to adjust its position before saving.</p>${body}</section>`;
      }
      const listKey = `${kind}:${source}`;
      let all = pickerLists.get(listKey);
      if (!all) {
      const categoryMatches = item => source === "pinned-series" ? item.category === "series" : source === "pinned-movie" ? item.category === "movie" : true;
      const hasMatchingArt = item => item.category === "series" || item.category === "movie" ? hasLocalArtFolder(item) || Boolean(remoteArtOf(item, landscape)) || (kind === "cover"
        ? Boolean(landscapeOf(item) || candidatesOf(item, kind).some(group => /background|backdrop|banner|fanart|screenshot/i.test(group.title)))
        : Boolean(artOf(item) || candidatesOf(item, kind).some(group => /cover|poster|thumbnail/i.test(group.title)))) : false;
      all = items.filter(item => categoryMatches(item) && hasMatchingArt(item)).sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" }));
      pickerLists.set(listKey, all);
      }
      if (!all.length) return `<section class="profile-cover-library"><p class="profile-cover-hint">${items.length ? `No saved ${landscape ? "backgrounds" : "photos"} are linked yet. This picker only reads artwork already stored on this device.` : "Add a series or movie first, then come back to pick its pictures."}</p></section>`;
      const shown = all.slice(0, pickerLimit[kind]);
      const selectedIds = (prefs[k.prefix + "SelectedIds"] || []).map(String), selectedTitleId = String(prefs[k.prefix + "TitleId"] || "");
      if (source === "selected" || source === "title") return `<section class="profile-cover-library"><h3>${source === "selected" ? "Choose titles for your shuffle pool" : "Choose one title to shuffle"}</h3><label class="profile-pick-search"><i data-lucide="search" aria-hidden="true"></i><input type="search" data-cover-search placeholder="Search your library" autocomplete="off" aria-label="Search your library"></label><div class="profile-title-grid">${shown.map(item => { const selected = source === "selected" ? selectedIds.includes(String(item.id)) : selectedTitleId === String(item.id); return `<button type="button" class="profile-title-tile${selected ? " selected" : ""}" data-cover-select-mode="${source}" data-cover-kind="${kind}" data-id="${esc(item.id)}" data-title="${esc(String(item.title || "").toLocaleLowerCase())}" aria-pressed="${selected}" aria-label="${source === "selected" ? selected ? "Remove" : "Add" : "Choose"} ${esc(item.title)}${source === "selected" ? " " + (selected ? "from" : "to") + " shuffle pool" : " for shuffle"}"><span class="profile-title-art">${editorTitleImage(item, kind, esc, imageMarkup, "profile-cover")}</span><span class="profile-title-name">${esc(item.title)}</span><small>${item.category === "movie" ? "Movie" : "Series"}${selected && source === "selected" ? " · Selected" : ""}</small></button>`; }).join("")}</div>${shown.length < all.length ? `<button type="button" class="profile-cover-remove profile-pick-more" data-cover-more="${kind}">Load more (${all.length - shown.length} left)</button>` : ""}</section>`;
      return `<section class="profile-cover-library"><h3>1. Pick a series or movie</h3><label class="profile-pick-search"><i data-lucide="search" aria-hidden="true"></i><input type="search" data-cover-search placeholder="Search your library" autocomplete="off" aria-label="Search your library"></label><div class="profile-title-grid">${shown.map(item => `<button type="button" class="profile-title-tile${chosenId === String(item.id) ? " selected" : ""}" data-cover-title="${kind}" data-id="${esc(item.id)}" data-title="${esc(String(item.title || "").toLocaleLowerCase())}" aria-label="Choose pictures from ${esc(item.title)}"><span class="profile-title-art">${editorTitleImage(item, kind, esc, imageMarkup, "profile-cover")}</span><span class="profile-title-name">${esc(item.title)}</span><small>${item.category === "movie" ? "Movie" : "Series"}</small></button>`).join("")}</div>${shown.length < all.length ? `<button type="button" class="profile-cover-remove profile-pick-more" data-cover-more="${kind}">Load more (${all.length - shown.length} left)</button>` : ""}</section>`;
    };
    const section = kind => {
      const k = KINDS[kind], source = sourceFor(kind, prefs, items), lists = optionLists(kind), count = poolOf(items, kind, source, prefs).length;
      const group = name => `<section class="profile-cover-setting"><h3>${lists[name][0]}</h3>${lists[name][1].map(([value, label]) => `<label class="profile-cover-option"><input type="radio" name="${k.prefix}${name}" data-pref="${k.prefix}${name}" value="${value}" ${pref(prefs, kind, name) === value ? "checked" : ""}><span>${label}</span></label>`).join("")}</section>`;
      let preview;
      if (kind === "cover") { const cover = pickCover(items, prefs); preview = `<div class="profile-cover-preview" style="--profile-cover-aspect:${coverAspect}"><div class="profile-cover-crop" style="${cropStyle("cover", prefs)}">${cover ? coverMarkup(cover, esc, true, imageMarkup, pickedSrc(cover, "cover", prefs), "profile-cover") : `<span class="profile-cover-empty"></span>`}</div><span class="profile-cover-shade"></span><small>${cover ? esc(cover.title) : "No cover"}</small></div>`; }
      else preview = `<div class="profile-avatar-editor"><span class="profile-avatar">${avatarMarkup(esc, items, prefs, imageMarkup, "profile-cover")}</span>${source === "custom" ? `<label class="profile-cover-shuffle"><i data-lucide="image-plus" aria-hidden="true"></i><span>Choose photo</span><input type="file" accept="image/*" data-profile-avatar-file hidden></label>${readAvatar() ? `<button type="button" class="profile-cover-remove" data-profile-avatar-remove>Remove photo</button>` : ""}` : ""}</div>`;
      const usesPool = !["none", "custom"].includes(source) && !isPickedSource(source);
      return `<section class="profile-cover-block"><h2>${k.title}</h2>${preview}${usesPool ? `<button type="button" class="profile-cover-shuffle" data-profile-cover-shuffle="${kind}"><i data-lucide="shuffle" aria-hidden="true"></i><span>Shuffle now</span></button>` : ""}${group("Source")}${usesPool ? group("Mode") + group("Interval") : ""}${library(kind)}</section>`;
    };
    return `<section class="profile-page profile-cover-page"><header class="profile-list-header"><button type="button" data-go="profile" aria-label="Back to profile"><i data-lucide="chevron-left" aria-hidden="true"></i></button><h2>Edit profile</h2><span></span></header><div class="watchlist-tabs" role="tablist"><button type="button" class="${coverTab === "avatar" ? "active" : ""}" data-cover-tab="avatar" role="tab" aria-selected="${coverTab === "avatar"}">Profile</button><button type="button" class="${coverTab === "cover" ? "active" : ""}" data-cover-tab="cover" role="tab" aria-selected="${coverTab === "cover"}">Background</button></div>${section(coverTab)}</section>`;
  }

  function profilePage(context) {
    const { items = [], roles = {}, esc, imageMarkup, config = {}, statusOptions = { custom: {}, hidden: {} } } = context;
    isLocalImageUrlAvailable = context.isLocalImageUrlAvailable || (() => true);
    if (profileItemsRef !== items || profileItemsRevision !== context.dataRevision) {
      profileItemsRef = items; profileItemsRevision = context.dataRevision;
      profileSeriesCache = items.filter(item => item.category === "series").sort((a, b) => stampOf(b) - stampOf(a));
      profileMoviesCache = items.filter(item => item.category === "movie").sort((a, b) => stampOf(b) - stampOf(a));
    }
    const series = profileSeriesCache, movies = profileMoviesCache;
    const cover = pickCover(items, context.prefs || {});
    let watchedEpisodes = 0, seriesMinutes = 0;
    series.forEach(item => {
      const totalEpisodes = Number(item.facts?.episodeCount) || Number(item.goal) || 0;
      const progress = Math.max(0, Number(item.progress) || 0);
      const watched = isDone(item, roles) ? Math.max(totalEpisodes, progress) : progress;
      let runtime = Number(item.facts?.runtimeMinutes) || 0;
      if (!runtime && Number(item.facts?.totalMinutes) && totalEpisodes) runtime = Number(item.facts.totalMinutes) / totalEpisodes;
      watchedEpisodes += watched;
      seriesMinutes += watched * runtime;
    });
    let movieMinutes = 0;
    movies.forEach(item => {
      const total = Number(item.facts?.totalMinutes) || Number(item.facts?.runtimeMinutes) || 0;
      const watched = isDone(item, roles) ? total : Math.min(Math.max(0, Number(item.progress) || 0), total || Infinity);
      movieMinutes += watched;
    });
    const watchedMovies = movies.filter(item => isDone(item, roles)).length;
    const achievementRows = window.SplitAppAchievements?.entries(items, roles) || [];
    const achievementProgress = window.SplitAppAchievements?.progression(achievementRows);
    const recentBadges = (window.SplitAppAchievements?.recent(achievementRows, 3) || []).map(row => ({ name: row.title, title: row.familyTitle, asset: row.asset }));
    const favoriteSeries = series.filter(item => item.favorite);
    const favoriteMovies = movies.filter(item => item.favorite);
    const localImageMarkup = (owner, src, alt, fallback, className, episode, cacheOwner = owner, localOnly = false, scope = "") => {
      const resolvedScope = scope || (owner && ["series", "movie"].includes(owner.category) ? "profile" : "");
      if (typeof imageMarkup === "function") return imageMarkup(owner, src, alt, fallback, className, episode, cacheOwner, localOnly, resolvedScope);
      const local = offlineImage(src);
      return local ? `<img src="${esc(local)}" alt="${esc(alt)}" loading="lazy" decoding="async">` : fallback;
    };
    const timeCard = (label, minutes, icon) => `<a class="profile-stat-card" href="#statistics"><span class="profile-stat-heading"><i data-lucide="${icon}" aria-hidden="true"></i><strong>${label}</strong></span><span class="profile-time-values">${durationMarkup(minutes)}</span></a>`;
    const countCard = (label, count, icon) => `<a class="profile-stat-card profile-stat-count-card" href="#statistics"><span class="profile-stat-heading"><i data-lucide="${icon}" aria-hidden="true"></i><strong>${label}</strong></span><span class="profile-count-value">${Math.round(Number(count) || 0)}</span></a>`;
    const empty = `<div class="profile-empty"><i data-lucide="library" aria-hidden="true"></i><strong>Your profile is ready</strong><span>Add tracked movies and series to build your page.</span><button type="button" data-go="discover">Discover titles</button></div>`;
    const profileSections = [["stats", "Stats", `<section class="profile-stats" data-profile-section="stats"><header class="profile-section-heading"><h2>Stats</h2><a href="#statistics" aria-label="Open full statistics"><i data-lucide="chevron-right" aria-hidden="true"></i></a></header><div class="profile-stat-rail">${timeCard("Series time", seriesMinutes, "tv")} ${countCard("Episodes watched", watchedEpisodes, "tv")} ${timeCard("Movie time", movieMinutes, "clapperboard")} ${countCard("Movies watched", watchedMovies, "clapperboard")}</div></section>`]];
    if (achievementProgress) profileSections.push(["achievements", "Achievements", `<section class="profile-shelf profile-achievement-summary" data-profile-section="achievements"><header class="profile-section-heading"><h2>Achievements</h2><a href="#achievements" aria-label="Open achievements"><i data-lucide="chevron-right" aria-hidden="true"></i></a></header><a class="profile-level-summary" href="#achievements" aria-label="Level ${achievementProgress.level}, ${esc(achievementProgress.name)}. Open achievements"><span class="pls-orb"><svg viewBox="10 10 76 76" aria-hidden="true">${window.SplitAppAchievements.insignia(window.SplitAppAchievements.insigniaSpec(achievementProgress.level), "#2a1a00")}</svg></span><span class="pls-copy"><strong>${esc(achievementProgress.name)}</strong><small>LVL ${achievementProgress.level} · ${achievementProgress.xp.toLocaleString()} XP · ${achievementProgress.earned} of ${achievementProgress.total} unlocked</small><span class="pls-bar"><i style="width:${achievementProgress.percent}%"></i></span></span></a><div class="profile-recent-badges">${recentBadges.length ? recentBadges.map(badge => `<a href="#achievements" aria-label="${esc(badge.title)}: ${esc(badge.name)}"><img src="${esc(badge.asset)}" alt="" width="64" height="64"><span>${esc(badge.name)}</span></a>`).join("") : `<span class="profile-no-badges">Your first badge is waiting.</span>`}</div></section>`]);
    if (series.length) {
      profileSections.push(["series", "Series", `<section class="profile-shelf" data-profile-section="series">${sectionHeader("Series", "series", series.length)}<div class="profile-poster-rail">${series.slice(0, 5).map(item => posterButton(item, esc, roles, false, localImageMarkup, "profile")).join("")}</div></section>`]);
      profileSections.push(["series-favorites", "Series favorites", `<section class="profile-shelf" data-profile-section="series-favorites">${sectionHeader("♥ Series favorites", "series-favorites", favoriteSeries.length)}${favoriteSeries.length ? `<div class="profile-poster-rail">${favoriteSeries.slice(0, 5).map(item => posterButton(item, esc, roles, false, localImageMarkup, "profile")).join("")}</div>` : `<button type="button" class="profile-favorite-empty" data-go="series-favorites"><span class="profile-favorite-plus" aria-hidden="true">+</span><span>Add series favorites</span></button>`}</section>`]);
    }
    if (movies.length) {
      profileSections.push(["movies", "Movies", `<section class="profile-shelf" data-profile-section="movies">${sectionHeader("Movies", "movies", movies.length)}<div class="profile-poster-rail">${movies.slice(0, 5).map(item => posterButton(item, esc, roles, false, localImageMarkup, "profile")).join("")}</div></section>`]);
      profileSections.push(["movie-favorites", "Movie favorites", `<section class="profile-shelf" data-profile-section="movie-favorites">${sectionHeader("♥ Movie favorites", "movie-favorites", favoriteMovies.length)}${favoriteMovies.length ? `<div class="profile-poster-rail">${favoriteMovies.slice(0, 5).map(item => posterButton(item, esc, roles, false, localImageMarkup, "profile")).join("")}</div>` : `<button type="button" class="profile-favorite-empty" data-go="movie-favorites"><span class="profile-favorite-plus" aria-hidden="true">+</span><span>Add movie favorites</span></button>`}</section>`]);
    }
    [...new Set(Object.values(statusOptions.custom || {}).flat())].forEach(name => { const rows = items.filter(item => item.status === name).sort((a, b) => stampOf(b) - stampOf(a)); profileSections.push([`status-${name}`, name, `<section class="profile-shelf" data-profile-section="status-${esc(name)}">${sectionHeader(esc(name), `status/${encodeURIComponent(name)}`, rows.length)}${rows.length ? `<div class="profile-poster-rail">${rows.slice(0, 5).map(item => posterButton(item, esc, roles, true, imageMarkup)).join("")}</div>` : `<p class="profile-no-badges">Nothing marked ${esc(name)} yet.</p>`}</section>`]); });
    let profileOrder = []; try { profileOrder = JSON.parse(localStorage.getItem("screenmark_profile_section_order") || "[]"); } catch (_) {}
    profileSections.sort((a, b) => { const ai = profileOrder.indexOf(a[0]), bi = profileOrder.indexOf(b[0]); return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi); });
    let hiddenKeys = []; try { hiddenKeys = JSON.parse(localStorage.getItem("screenmark_profile_hidden_sections") || "[]"); } catch (_) {}
    const profileSectionMarkup = profileSections.filter(([key]) => !hiddenKeys.includes(key)).map(([, , html]) => html).join("");
    const reorderSheet = `<dialog class="profile-reorder-dialog" id="profile-reorder-dialog" aria-label="Reorder profile sections"><header><strong>Reorder profile</strong><button type="button" data-profile-reorder-close aria-label="Done reordering">Done</button></header><p>Use the arrows to change the order and the eye to hide or show a section on your profile.</p><nav>${profileSections.map(([key, label], index) => `<div class="profile-reorder-row" data-order-key="${key}"><span class="profile-reorder-count">${index + 1}</span><strong>${label}</strong><span class="profile-reorder-arrows"><button type="button" class="profile-eye-toggle" data-section-eye aria-pressed="${hiddenKeys.includes(key)}" aria-label="${hiddenKeys.includes(key) ? "Show" : "Hide"} ${label} on profile"><i data-lucide="${hiddenKeys.includes(key) ? "eye-off" : "eye"}" aria-hidden="true"></i></button><button type="button" data-order-move="up" aria-label="Move ${label} up"${index === 0 ? " disabled" : ""}><i data-lucide="chevron-up" aria-hidden="true"></i></button><button type="button" data-order-move="down" aria-label="Move ${label} down"${index === profileSections.length - 1 ? " disabled" : ""}><i data-lucide="chevron-down" aria-hidden="true"></i></button></span></div>`).join("")}</nav></dialog>`;
    const heroCover = cover ? coverMarkup(cover, esc, true, localImageMarkup, pickedSrc(cover, "cover", context.prefs || {}), "profile") : `<span class="profile-cover-empty"></span>`;
    const avatar = avatarMarkup(esc, items, context.prefs || {}, localImageMarkup, "profile");
    return `<section class="profile-page"><section class="profile-hero"><div class="profile-cover"><div class="profile-cover-crop" style="${cropStyle("cover", context.prefs || {})}">${heroCover}</div><span class="profile-cover-shade"></span></div><button type="button" class="profile-overflow-trigger" aria-label="More profile options" data-open-profile-menu><i data-lucide="ellipsis" aria-hidden="true"></i></button><div class="profile-identity"><span class="profile-avatar-wrap"><span class="profile-avatar">${avatar}</span><a class="profile-avatar-edit" href="#profile-cover" aria-label="Edit profile photo and cover"><i data-lucide="pencil" aria-hidden="true"></i></a></span><button type="button" class="profile-add-manual" data-profile-add><i data-lucide="plus" aria-hidden="true"></i><span>Add manually</span></button></div></section><dialog class="profile-options-dialog" id="profile-options-dialog" aria-label="Profile options"><header><strong>Profile options</strong><button type="button" data-profile-menu-close aria-label="Close options">×</button></header><nav><button type="button" data-profile-reorder-open><i data-lucide="list-ordered" aria-hidden="true"></i><span>Reorder profile sections</span></button><a href="#achievements"><i data-lucide="award" aria-hidden="true"></i><span>Achievements</span></a><a href="#setup"><i data-lucide="wand-sparkles" aria-hidden="true"></i><span>Quick setup</span></a><a href="#settings/metadata-sources"><i data-lucide="database" aria-hidden="true"></i><span>Sources</span></a><a href="#settings"><i data-lucide="settings" aria-hidden="true"></i><span>Settings</span></a><a href="#settings/app-info"><i data-lucide="circle-help" aria-hidden="true"></i><span>About</span></a></nav></dialog>${reorderSheet}<div class="profile-reorder-sections" data-profile-sections>${profileSectionMarkup}</div>${items.length ? "" : empty}</section>`;
  }

  function collectionPage(context, kind, favorites = false) {
    isLocalImageUrlAvailable = context.isLocalImageUrlAvailable || (() => true);
    const { items = [], esc, imageMarkup = window.SplitAppImageMarkup, config, roles = {}, profileCollectionSort = "alpha", profileStatusFilter = "all", profileGenreFilter = "all", profileYearFilter = "all", profileSourceFilter = "all", profileStatusGroups = false } = context;
    const category = kind === "movie" ? "movie" : "series";
    const page = favorites ? `${category}-favorites` : category;
    const title = favorites ? `${category === "series" ? "Series" : "Movie"} Favorites` : category === "series" ? "Shows" : "Movies";
    const searchKey = `${kind}|${favorites}`;
    const searchText = collectionSearchValues.get(searchKey) || "";
    const normalizedSearch = searchText.trim().toLocaleLowerCase();
    const revisionKey = `${kind}|${favorites}|${profileCollectionSort}|${context.dataRevision ?? ""}`;
    if (collectionCacheItems !== items || collectionCacheRevision !== context.dataRevision || collectionCacheKey !== revisionKey) {
      collectionSortCache.clear(); collectionCacheItems = items; collectionCacheRevision = context.dataRevision; collectionCacheKey = revisionKey;
    }
    virtualSources.clear();
    const categoryItems = items.filter(item => item.category === category && (!favorites || item.favorite));
    // No favorites yet: show every title as a grid with a heart to pick favorites (same filters, search and progress bars).
    const pickMode = favorites && (!categoryItems.length || context.favoritePickerRoute === page);
    const poolItems = pickMode ? items.filter(item => item.category === category) : categoryItems;
    const statuses = config.categories.find(row => row.key === category)?.statuses || [];
    const selectedStatus = statuses.includes(profileStatusFilter) ? profileStatusFilter : "all";
    if (facetCacheItems !== items || facetCacheRevision !== context.dataRevision) { facetCacheItems = items; facetCacheRevision = context.dataRevision; facetCache = new Map(); filterFields = new WeakMap(); }
    const fieldsOf = item => {
      let value = filterFields.get(item);
      if (!value) {
        const year = String(item.year || item.facts?.year || item.cachedDetails?.year || "").match(/\b(?:19|20)\d{2}\b/)?.[0] || "";
        const genres = (item.genres || item.facts?.genres || item.cachedDetails?.genres || []).map(genre => String(genre).trim()).filter(Boolean);
        value = { year, source: item.metadataSource || item.source || "manual", genres, genreKeys: genres.map(genre => genre.toLocaleLowerCase()) };
        filterFields.set(item, value);
      }
      return value;
    };
    const facetKey = `${category}|${pickMode}`;
    let facets = facetCache.get(facetKey);
    if (!facets) {
      const genresSet = new Set(), yearsSet = new Set(), sourcesSet = new Set();
      poolItems.forEach(item => { const fields = fieldsOf(item); fields.genres.forEach(value => genresSet.add(value)); if (fields.year) yearsSet.add(fields.year); if (fields.source) sourcesSet.add(fields.source); });
      facets = { genres: [...genresSet].sort((a, b) => a.localeCompare(b)), years: [...yearsSet].sort((a, b) => Number(b) - Number(a)), sources: [...sourcesSet].sort((a, b) => a.localeCompare(b)) };
      facetCache.set(facetKey, facets);
    }
    const sortItems = rows => [...rows].sort(profileCollectionSort === "alpha" ? (a, b) => titleCollator.compare(a.title || "", b.title || "") : profileCollectionSort === "watched" ? (a, b) => (Number(b.progress) || 0) - (Number(a.progress) || 0) : profileCollectionSort === "rating" ? (a, b) => (Number(b.facts?.rating) || 0) - (Number(a.facts?.rating) || 0) : (a, b) => stampOf(b) - stampOf(a));
    const yearOf = item => fieldsOf(item).year;
    const sourceOf = item => fieldsOf(item).source;
    const { genres, years } = facets;
    const availableSources = facets.sources;
    const sortKey = `${kind}|${favorites}|${pickMode}|${profileCollectionSort}`;
    let sorted = collectionSortCache.get(sortKey);
    if (!sorted || sorted.items !== items || sorted.revision !== context.dataRevision) {
      sorted = { items, revision: context.dataRevision, rows: sortItems(poolItems) };
      setBounded(collectionSortCache, sortKey, sorted, 8);
    }
    const matchesSearch = item => !normalizedSearch || lowerTitle(item).includes(normalizedSearch);
    const selectedGenre = profileGenreFilter.toLocaleLowerCase();
    const filtered = sorted.rows.filter(item => { const fields = fieldsOf(item); return matchesSearch(item) && (selectedStatus === "all" || item.status === selectedStatus) && (selectedGenre === "all" || fields.genreKeys.includes(selectedGenre)) && (profileYearFilter === "all" || fields.year === profileYearFilter) && (profileSourceFilter === "all" || fields.source === profileSourceFilter); });
    const queryKey = `${kind}|${favorites}|${pickMode}|${profileCollectionSort}|${selectedStatus}|${profileGenreFilter}|${profileYearFilter}|${profileSourceFilter}|${profileStatusGroups}|${normalizedSearch}`;
    if (queryKey !== collectionQueryKey) { collectionQueryKey = queryKey; if (!collectionVisible.has(queryKey)) setBounded(collectionVisible, queryKey, COLLECTION_BATCH, 32); }
    const visibleCount = collectionVisible.get(queryKey) || COLLECTION_BATCH;
    const sortChoices = [["alpha", "Alphabetical"], ["recent", "Recently added"], ["rating", "Top rated"], ["watched", "Most watched"]];
    const selectedSortLabel = sortChoices.find(([key]) => key === profileCollectionSort)?.[1] || "Recently added";
    const filtersApplied = profileCollectionSort !== "alpha" || selectedStatus !== "all" || profileGenreFilter !== "all" || profileYearFilter !== "all" || profileSourceFilter !== "all";
    const facetSelect = (label, key, value, options, allLabel) => `<section><h3>${label}</h3><select data-profile-facet="${key}" aria-label="${label}"><option value="all"${value === "all" ? " selected" : ""}>${allLabel}</option>${options.map(option => `<option value="${esc(option)}"${value === option ? " selected" : ""}>${esc(option)}</option>`).join("")}</select></section>`;
    const filterDialog = `<dialog class="choice-dialog profile-filter-dialog" id="profile-filter-dialog"><div class="choice-dialog-grabber"></div><header class="choice-dialog-header"><div><p class="settings-overline">${category === "series" ? "SHOWS" : "MOVIES"}</p><h2>Filters</h2></div><button type="button" class="choice-dialog-close" data-profile-filter-close aria-label="Close">×</button></header><div class="profile-filter-sheet-body"><section><h3>Sort by</h3><div class="profile-filter-chips">${sortChoices.map(([value, label]) => `<button type="button" class="${profileCollectionSort === value ? "active" : ""}" data-profile-sort-choice="${value}" aria-pressed="${profileCollectionSort === value}">${label}</button>`).join("")}</div></section>${years.length ? facetSelect("Year", "year", profileYearFilter, years, "Any year") : ""}${availableSources.length > 1 ? facetSelect("Source", "source", profileSourceFilter, availableSources, "All sources") : ""}${genres.length ? facetSelect("Genre", "genre", profileGenreFilter, genres, "All genres") : ""}<section><h3>Status</h3><div class="profile-filter-statuses"><button type="button" data-profile-status-choice="all" aria-pressed="${selectedStatus === "all"}"><span>All</span><i></i></button>${statuses.map(status => `<button type="button" data-profile-status-choice="${esc(status)}" aria-pressed="${status === selectedStatus}"><span>${esc(status)}</span><i></i></button>`).join("")}</div></section></div><footer class="choice-dialog-actions"><button type="button" class="button secondary" data-profile-filter-reset>Reset</button><button type="button" class="button primary" data-profile-filter-close>Done</button></footer></dialog>`;
    const heart = item => `<button type="button" class="profile-fav-heart${item.favorite ? " is-active" : ""}" data-action="toggle-favorite" data-id="${esc(item.id)}" aria-label="${item.favorite ? "Remove" : "Add"} ${esc(item.title)} ${item.favorite ? "from" : "to"} favorites" aria-pressed="${Boolean(item.favorite)}" title="${item.favorite ? "Remove from" : "Add to"} favorites"><i data-lucide="heart" aria-hidden="true"></i></button>`;
    let virtualCount = 0;
    const localFetchScope = favorites ? page : kind === "movie" ? "movies" : "series";
    const tileFor = item => favorites ? `<div class="profile-pick-wrap">${posterButton(item, esc, context.roles, true, imageMarkup, localFetchScope)}${heart(item)}</div>` : posterButton(item, esc, context.roles, true, imageMarkup, localFetchScope);
    const gridFor = rows => {
      if (!rows.length) return "";
      if (rows.length < VIRTUAL_MIN) return `<div class="profile-collection-grid${pickMode ? " is-picking" : ""}">${rows.map(tileFor).join("")}</div>`;
      const id = `grid${virtualCount++}`;
      virtualSources.set(id, { count: rows.length, key: index => String(rows[index]?.id || index), tile: index => tileFor(rows[index]) });
      return `<div class="profile-collection-grid is-virtual${pickMode ? " is-picking" : ""}" data-virtual-grid="${id}" data-virtual-total="${rows.length}" aria-label="${rows.length} titles"></div>`;
    };
    const favoriteCandidateRows = [];
    const favoriteCandidates = favoriteCandidateRows.slice(0, visibleCount).map(item => `<article class="favorite-picker-row"><button type="button" class="favorite-picker-open" data-open-details data-id="${esc(item.id)}" aria-label="Open ${esc(item.title)}">${coverMarkup(item, esc)}<span><strong>${esc(item.title)}</strong>${item.year ? `<small>${esc(String(item.year).slice(0, 4))}</small>` : ""}</span></button><button type="button" class="favorite-picker-add" data-action="toggle-favorite" data-id="${esc(item.id)}" aria-label="Add ${esc(item.title)} to favorites" title="Add to favorites"><i data-lucide="heart" aria-hidden="true"></i></button></article>`).join("");
    const searchControl = `<label class="profile-collection-search"><i data-lucide="search" aria-hidden="true"></i><input type="search" data-collection-search="${esc(searchKey)}" value="${esc(searchText)}" placeholder="Search ${favorites ? `${category === "series" ? "show" : "movie"} favorites` : category === "series" ? "shows" : "movies"}" aria-label="Search ${favorites ? `${category === "series" ? "show" : "movie"} favorites` : category === "series" ? "shows" : "movies"}"></label>`;
    let content;
    if (profileStatusGroups && selectedStatus === "all") {
      // Grouped order: In Progress, On Hold, (custom statuses), Completed, Dropped, Watchlist.
      const lead = [roles.active || "In Progress", roles.hold || "On Hold"], tail = [roles.done || "Completed", roles.dropped || "Dropped", roles.queued || "Watchlist"];
      const ordered = [...lead.filter(status => statuses.includes(status)), ...statuses.filter(status => ![...lead, ...tail].includes(status)), ...tail.filter(status => statuses.includes(status))];
      const groupMap = new Map(ordered.map(status => [status, []]));
      filtered.forEach(item => groupMap.get(item.status)?.push(item));
      const grouped = ordered.map(status => ({ status, rows: groupMap.get(status) })).filter(group => group.rows.length);
      content = grouped.length ? `<div class="profile-status-groups">${grouped.map(group => `<section class="profile-status-group"><h3>${esc(group.status)}</h3>${gridFor(group.rows)}</section>`).join("")}</div>` : "";
    } else content = gridFor(filtered);
    if (pickMode && filtered.length) content = `<div class="favorite-picker-intro"><i data-lucide="heart" aria-hidden="true"></i><div><strong>Add ${category === "series" ? "shows" : "movies"} to favorites</strong><span>Tap the heart on any title in your library.</span></div></div>${content}`;
    if (!filtered.length) content = context.libraryLoading && !items.length
      ? `<div class="profile-collection-grid profile-collection-skeleton" role="status" aria-label="Loading library">${Array.from({ length: 12 }, () => `<span class="profile-collection-skeleton-card" aria-hidden="true"></span>`).join("")}</div>`
      : favorites && !categoryItems.length
        ? `<section class="favorite-picker"><div class="favorite-picker-intro"><i data-lucide="heart" aria-hidden="true"></i><div><strong>Add ${category === "series" ? "a show" : "a movie"} to favorites</strong><span>Choose from titles already in your library.</span></div></div>${favoriteCandidates || `<div class="favorite-picker-none"><span>${favoriteCandidateRows.length || normalizedSearch ? "No titles match your search." : `No ${category === "series" ? "shows" : "movies"} in your library yet.`}</span>${favoriteCandidateRows.length || normalizedSearch ? "" : `<button type="button" data-go="discover">Discover ${category === "series" ? "shows" : "movies"}</button>`}</div>`}</section>`
        : `<div class="profile-empty profile-list-empty"><i data-lucide="library" aria-hidden="true"></i><strong>${normalizedSearch ? "No titles match your search" : categoryItems.length ? "No titles match this filter" : `No ${title.toLowerCase()} yet`}</strong><span>${normalizedSearch ? "Try a different title." : categoryItems.length ? "Choose another status or clear the filter." : "Titles you add to your library will appear here."}</span></div>`;
    const filterControl = filtersApplied
      ? `<footer class="profile-filter-bar"><button type="button" class="profile-filter-icon" data-open-profile-filters aria-label="Open filters"><i data-lucide="sliders-horizontal" aria-hidden="true"></i></button><button type="button" class="profile-sort-pill" data-open-profile-filters aria-label="Sort by ${esc(selectedSortLabel)}">${esc(selectedSortLabel)} <i data-lucide="chevron-down" aria-hidden="true"></i></button></footer>`
      : `<button type="button" class="profile-filter-pill" data-open-profile-filters><i data-lucide="sliders-horizontal" aria-hidden="true"></i><span>Filters</span></button>`;
    const moreTotal = filtered.length;
    const more = ""; // nothing to "load": the grid draws more rows as you scroll
    return `<section class="profile-page profile-list-page"><header class="profile-list-header"><button type="button" data-go="profile" aria-label="Back to profile"><i data-lucide="chevron-left" aria-hidden="true"></i></button><h2>${title}</h2><div class="profile-list-header-actions">${favorites ? `<button class="profile-visibility-toggle${pickMode ? " is-active" : ""}" type="button" data-favorite-picker-toggle="${page}" aria-label="${pickMode ? "Done choosing favorites" : "Choose more favorites"}" title="${pickMode ? "Done choosing favorites" : "Choose more favorites"}"><i data-lucide="${pickMode ? "check" : "heart-plus"}" aria-hidden="true"></i></button>` : ""}<button class="profile-visibility-toggle${profileStatusGroups ? " is-active" : ""}" type="button" data-profile-groups aria-label="${profileStatusGroups ? "Show all titles in one grid" : "Group titles by status"}" aria-pressed="${profileStatusGroups}"><i data-lucide="eye" aria-hidden="true"></i></button></div></header>${searchControl}${content}${more}${filterControl}${filterDialog}</section>`;
  }

  const watchlistStatus = (item, roles) => item.status === roles.queued || ["watchlist", "backlog", "queued", "to watch", "to play"].includes(String(item.status || "").toLowerCase());
  const activeStatus = (item, roles) => item.status === roles.active || ["watching", "in progress", "playing"].includes(String(item.status || "").toLowerCase());
  const holdStatus = (item, roles) => item.status === roles.hold || ["on hold", "paused", "haven't started", "not started yet"].includes(String(item.status || "").toLowerCase());
  const agoLong = item => Date.now() - (Number(item?.updatedAt) || Number(item?.createdAt) || 0) > 30 * 86400000;
  const episodeAirTime = episode => window.SplitAppLibrary.episodeAirTime?.(episode) || 0;
  const daysUntil = value => {
    const timestamp = Date.parse(value || "");
    if (!timestamp) return "TBD";
    const days = Math.max(0, Math.ceil((timestamp - Date.now()) / 86400000));
    return days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`;
  };
  function watchlistCard({ item, episode, esc, roles, imageMarkup = window.SplitAppImageMarkup, watched = false, upcoming = false, view = "list", localFetchScope = "", progressInfo: cachedProgressInfo = null }) {
    const isMovie = item.category === "movie";
    const localOnly = true;
    const rawEpisodeArt = String(episode?.image || "");
    const episodeArt = /^(?:https?:\/\/|data:image\/)/i.test(rawEpisodeArt) && !/\.invalid(?:[/:?#]|$)/i.test(rawEpisodeArt) ? rawEpisodeArt : "";
    const localEpisodeArt = episode?.id != null && episodeArt ? item.localImageData?.[`cachedDetails.episodesById.${String(episode.id)}.image`] || "" : "";
    const thumb = usableImage(localEpisodeArt) || artOf(item) || usableImage(episodeArt);
    const landscape = landscapeOf(item) || thumb;
    const season = Number(episode?.season) || 0, number = Number(episode?.number) || 0;
    const code = isMovie ? (item.year ? String(item.year).slice(0, 4) : "MOVIE") : `S${String(season).padStart(2, "0")} | E${String(number).padStart(2, "0")}`;
    const title = episode?.title || "Next episode";
    const watchedIds = new Set((item.watchedEpisodeIds || []).map(String));
    const markId = episode?.id || "";
    const isWatched = watched || watchedIds.has(String(markId));
    const caughtUp = !upcoming && !isMovie && Boolean(episode && window.SplitAppLibrary.isUpcoming?.(episode));
    const cardOpen = `data-watchlist-open="${esc(item.id)}" role="link" tabindex="0" aria-label="Open details for ${esc(item.title)}${item.year ? ` (${esc(String(item.year).slice(0, 4))})` : ""}"`;
    const tag = `<button type="button" class="watchlist-series-tag" data-open-details data-id="${esc(item.id)}">${esc(item.title)}${item.year ? ` (${esc(String(item.year).slice(0, 4))})` : ""} ›</button>`;
    const airdate = episode?.airdate || item.releaseDate || "";
    const check = upcoming ? `<span class="watchlist-airdate">${esc(daysUntil(airdate))}</span>` : caughtUp ? `<button type="button" class="watchlist-caught-up" data-watchlist-caught-up aria-label="Caught up. This episode has not aired yet.">Caught up</button>` : isMovie ? `<button type="button" class="watchlist-check" data-watchlist-movie="${esc(item.id)}" aria-label="Mark ${esc(item.title)} watched">✓</button>` : `<button type="button" class="watchlist-check${isWatched ? " is-watched" : ""}" data-episode-toggle data-item-id="${esc(item.id)}" data-episode-id="${esc(markId)}" data-episode-title="${esc(`${code} ${title}`)}" data-watchlist-card="${esc(item.id)}" aria-label="${isWatched ? "Watched" : "Mark watched"}" aria-pressed="${isWatched}">✓</button>`;
    const episodeProgress = !isMovie ? (cachedProgressInfo || window.SplitAppLibrary.episodeInfo(item)) : null;
    const remaining = isMovie ? "" : ` +${Math.max(0, (episodeProgress?.total || 0) - (episodeProgress?.done || 0))}`;
    const fallback = `<span class="watchlist-art-fallback"><i data-lucide="${isMovie ? "clapperboard" : "tv"}" aria-hidden="true"></i></span>`;
    const allowDirectImage = source => Boolean(source) && (!localOnly || !/^https?:\/\//i.test(String(source)));
    const art = imageMarkup
      ? imageMarkup(item, thumb, "", fallback, "", episode, item, localOnly, localFetchScope)
      : allowDirectImage(thumb) ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback;
    if (view === "posters" || view === "large") {
      const progressInfo = episodeProgress;
      const posterThumb = item.customCover || item.localThumbnailData || item.localPortraitData || item.image || "";
      const posterArt = imageMarkup
        ? imageMarkup(item, posterThumb, `${item.title} poster`, fallback, "", null, item, localOnly, localFetchScope)
        : allowDirectImage(posterThumb) ? `<img src="${esc(posterThumb)}" alt="${esc(item.title)} poster" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback;
      const total = Number(progressInfo?.total) || Number(item.goal) || (isMovie ? Number(item.facts?.runtimeMinutes) : 0) || 0;
      const trackedDone = Math.max(Number(progressInfo?.done) || 0, Number(item.progress) || 0, watchedIds.size);
      const done = total ? Math.min(total, trackedDone) : trackedDone;
      const percent = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      const bar = upcoming ? "" : `<span class="watchlist-poster-bar" aria-hidden="true"><i class="${percent >= 100 ? "is-done" : ""}" style="width:${percent}%"></i></span>`;
      return `<article class="watchlist-card is-poster-view${view === "large" ? " is-large-view" : ""}${upcoming ? " is-upcoming" : ""}" data-watchlist-root="${esc(item.id)}" ${cardOpen}><div class="watchlist-thumb">${posterArt}</div>${bar}${check}</article>`;
    }
    if (view === "cards") {
      const progressInfo = episodeProgress;
      const total = Number(progressInfo?.total) || Number(item.goal) || 0;
      const done = Number(progressInfo?.done) || Number(item.progress) || 0;
      const percent = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      const remainingEpisodes = Math.max(0, total - done);
      const topLabel = upcoming ? daysUntil(airdate).toUpperCase() : `NEXT · ${code.replace(" | ", " · ")}`;
      const subtitle = upcoming ? (isMovie ? "Movie release" : title) : (isMovie ? "Ready to watch" : `${title} · ${done}/${total || "?"} watched`);
      const cardArt = landscape
        ? (imageMarkup ? imageMarkup(null, landscape, "", fallback, "watchlist-landscape-image", null, item, localOnly, localFetchScope) : allowDirectImage(landscape) ? `<img src="${esc(landscape)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback)
        : art;
      return `<article class="watchlist-card is-card-view${upcoming ? " is-upcoming" : ""}" data-watchlist-root="${esc(item.id)}" ${cardOpen}><div class="watchlist-card-art">${cardArt}</div><div class="watchlist-card-shade"></div><div class="watchlist-card-top"><span>${esc(topLabel)}</span>${!isMovie && !upcoming ? `<small>${remainingEpisodes} eps left</small>` : ""}</div><div class="watchlist-card-copy"><strong>${esc(item.title)}</strong><span>${esc(subtitle)}</span></div>${check}<span class="watchlist-card-progress"><i style="width:${percent}%"></i></span></article>`;
    }
    return `<article class="watchlist-card${upcoming ? " is-upcoming" : ""}" data-watchlist-root="${esc(item.id)}" ${cardOpen}><div class="watchlist-thumb">${art}</div><div class="watchlist-copy">${tag}<strong>${esc(code)}${upcoming ? "" : remaining}</strong><span>${esc(isMovie && upcoming ? "Movie release" : title)}</span></div>${check}</article>`;
  }

  function watchlistPage(context, kind) {
    isLocalImageUrlAvailable = context.isLocalImageUrlAvailable || (() => true);
    const { items = [], esc, roles = {}, watchlistTab = "watchlist", watchlistView = "list", imageMarkup = window.SplitAppImageMarkup } = context;
    const category = kind === "movie" ? "movie" : "series";
    const tab = watchlistTab === "upcoming" ? "upcoming" : "watchlist";
    const identityOf = item => `${String(item.title || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase()}|${String(item.year || item.releaseDate || "").match(/(?:19|20)\d{2}/)?.[0] || ""}`;
    const progressCache = new WeakMap();
    const episodeInfoCache = new WeakMap();
    const episodeInfoOf = item => {
      if (!item || typeof item !== "object") return null;
      const shared = watchlistEpisodeInfoCache.get(item);
      if (context.dataRevision != null && shared?.revision === context.dataRevision) return shared.value;
      if (!episodeInfoCache.has(item)) episodeInfoCache.set(item, item.category === "series" ? window.SplitAppLibrary.episodeInfo(item) : null);
      const value = episodeInfoCache.get(item);
      if (context.dataRevision != null) watchlistEpisodeInfoCache.set(item, { revision: context.dataRevision, value });
      return value;
    };
    const progressOf = item => {
      const cached = progressCache.get(item); if (cached) return cached;
      const info = episodeInfoOf(item);
      const watched = Math.max(0, Number(info?.done) || 0, Number(item.progress) || 0, (item.watchedEpisodeIds || []).length);
      const total = Math.max(0, Number(info?.total) || Number(item.goal) || Number(item.facts?.runtimeMinutes) || 0);
      const value = { watched, remaining: total ? Math.max(0, total - watched) : Infinity, ratio: total ? Math.min(1, watched / total) : 0, touched: Number(item.lastProgressAt) || stampOf(item) };
      progressCache.set(item, value); return value;
    };
    const progressOrder = (left, right) => {
      const a = progressOf(left), b = progressOf(right);
      if (!a.watched && !b.watched) return b.touched - a.touched;
      return (b.ratio - a.ratio) || (a.remaining - b.remaining) || (b.watched - a.watched) || (b.touched - a.touched);
    };
    const rolesKey = [roles.done, roles.queued, roles.active, roles.hold].map(value => String(value || "").toLowerCase()).join("|");
    const revision = context.dataRevision;
    const cacheKey = revision == null ? "" : `${kind}|${tab}|${revision}|${rolesKey}`;
    let derived = cacheKey ? watchlistDerivedCache.get(cacheKey) : null;
    if (!derived || derived.items !== items) {
      const allRelevant = items.filter(item => item.category === category && (tab === "upcoming"
        ? true
        : !isDone(item, roles) && (watchlistStatus(item, roles) || activeStatus(item, roles) || holdStatus(item, roles))));
      const relevant = category === "series" ? [...allRelevant.reduce((groups, item) => { const key = identityOf(item), rows = groups.get(key) || []; rows.push(item); groups.set(key, rows); return groups; }, new Map()).values()].map(rows => rows.sort(progressOrder)[0]) : allRelevant;
      derived = { items, allRelevant, relevant, episodeInfoByItem: new Map(relevant.map(item => [item, episodeInfoOf(item)])) };
      if (cacheKey) setBounded(watchlistDerivedCache, cacheKey, derived, 8);
    } else {
      // Refresh LRU order without rebuilding the expensive status, identity,
      // episode-progress, and duplicate-title sort work.
      watchlistDerivedCache.delete(cacheKey); watchlistDerivedCache.set(cacheKey, derived);
    }
    const { allRelevant, relevant } = derived;
    const sections = [];
    const appendSection = (heading, subset, renderCard) => {
      if (!subset.length) return;
      const key = `${kind}|${tab}|${heading}`, limit = watchlistVisible.get(key) || WATCHLIST_BATCH, shown = subset.slice(0, limit);
      const more = subset.length > limit ? `<button type="button" class="watchlist-browse" data-watchlist-more="${esc(key)}">Show more · ${Math.min(limit, subset.length)} of ${subset.length}</button>` : "";
      sections.push(`<section class="watchlist-section"><h3>${esc(heading)}</h3>${shown.map(renderCard).join("")}${more}</section>`);
    };
    if (tab === "upcoming") {
      if (category === "series") {
        const upcoming = relevant.flatMap(item => {
          const watched = new Set((item.watchedEpisodeIds || []).map(String));
          (item.cachedDetails?.sections || []).filter(section => section.kind === "episodes").forEach(section => window.SplitAppLibrary.annotateEpisodes?.(section.items));
          const episode = (item.cachedDetails?.sections || []).filter(section => section.kind === "episodes").flatMap(section => section.items || []).filter(row => Boolean(window.SplitAppLibrary.isUpcoming?.(row)) && !watched.has(String(row.id))).sort((a, b) => episodeAirTime(a) - episodeAirTime(b))[0];
          return episode ? [{ item, episode }] : [];
        }).sort((a, b) => episodeAirTime(a.episode) - episodeAirTime(b.episode));
        appendSection("Upcoming episodes", upcoming, row => watchlistCard({ ...row, esc, roles, imageMarkup, upcoming: true, view: watchlistView, localFetchScope: "series-watchlist" }));
      } else {
        const upcoming = relevant.filter(item => watchlistStatus(item, roles) && Date.parse(item.releaseDate || "") > Date.now()).sort((a, b) => Date.parse(a.releaseDate) - Date.parse(b.releaseDate));
        appendSection("Upcoming movies", upcoming, item => watchlistCard({ item, episode: { season: 0, number: 0, title: item.releaseDate || item.year || "Upcoming", image: item.localThumbnailData || item.localPortraitData || item.customCover || item.image || "", airdate: item.releaseDate || item.year || "" }, esc, roles, imageMarkup, upcoming: true, view: watchlistView, localFetchScope: "movie-watchlist" }));
      }
    } else {
      const sectionsKey = cacheKey ? `${cacheKey}|${Math.floor(Date.now() / 60000)}` : "";
      let groups = sectionsKey ? watchlistSectionCache.get(sectionsKey) : null;
      if (!groups) {
        const rows = category === "series" ? relevant.map(item => ({ item, info: derived.episodeInfoByItem.get(item) || null })).filter(row => row.info?.next && episodeAirTime(row.info.next) <= Date.now() && !isDone(row.item, roles)) : relevant.filter(item => !isDone(item, roles) && (watchlistStatus(item, roles) || activeStatus(item, roles) || holdStatus(item, roles)));
        const started = category === "series"
          ? rows.filter(row => Number(row.info.done) > 0 || Number(row.item.progress) > 0 || activeStatus(row.item, roles)).sort((a, b) => progressOrder(a.item, b.item))
          : rows.filter(item => Number(item.progress) > 0 || activeStatus(item, roles)).sort(progressOrder);
        const queued = category === "series"
          ? rows.filter(row => (Number(row.info.done) || 0) <= 0 && (Number(row.item.progress) || 0) <= 0 && (watchlistStatus(row.item, roles) || holdStatus(row.item, roles))).sort((a, b) => stampOf(b.item) - stampOf(a.item))
          : rows.filter(item => (Number(item.progress) || 0) <= 0 && (watchlistStatus(item, roles) || holdStatus(item, roles))).sort((a, b) => stampOf(b) - stampOf(a));
        const stale = category === "series" ? rows.filter(row => (activeStatus(row.item, roles) || holdStatus(row.item, roles)) && agoLong(row.item)).sort((a, b) => stampOf(b.item) - stampOf(a.item)) : rows.filter(item => (activeStatus(item, roles) || holdStatus(item, roles)) && agoLong(item)).sort((a, b) => stampOf(b) - stampOf(a));
        const rested = new Set(stale.map(row => category === "series" ? row.item.id : row.id));
        const current = started.filter(row => !rested.has(category === "series" ? row.item.id : row.id));
        const onHold = category === "series" ? rows.filter(row => (Number(row.info.done) || 0) <= 0 && (Number(row.item.progress) || 0) <= 0 && holdStatus(row.item, roles) && !agoLong(row.item)).sort((a, b) => stampOf(b.item) - stampOf(a.item)) : rows.filter(item => (Number(item.progress) || 0) <= 0 && holdStatus(item, roles) && !agoLong(item)).sort((a, b) => stampOf(b) - stampOf(a));
        const itemOf = row => category === "series" ? row.item : row;
        const notStarted = [...queued, ...onHold].sort((a, b) => stampOf(itemOf(b)) - stampOf(itemOf(a))).slice(0, 30);
        const watching = [...current].sort((a, b) => progressOf(itemOf(b)).touched - progressOf(itemOf(a)).touched).slice(0, 50);
        groups = { rows, started, queued, stale, current, onHold, notStarted, watching };
        if (sectionsKey) setBounded(watchlistSectionCache, sectionsKey, groups, 8);
      } else {
        watchlistSectionCache.delete(sectionsKey); watchlistSectionCache.set(sectionsKey, groups);
      }
      const { rows, started, queued, stale, current, onHold, notStarted, watching } = groups;
      const asCard = row => category === "series" ? watchlistCard({ item: row.item, episode: row.info.next, esc, roles, imageMarkup, view: watchlistView, localFetchScope: "series-watchlist", progressInfo: row.info }) : watchlistCard({ item: row, episode: { title: "Ready to watch", image: row.localThumbnailData || row.customCover || row.image || "" }, esc, roles, imageMarkup, view: watchlistView, localFetchScope: "movie-watchlist" });
      const addSection = (heading, subset) => appendSection(heading, subset, asCard);
      addSection("Watching", watching); addSection("Not started yet", notStarted); addSection("Haven't watched for a long time", stale.slice(0, 20));
    }
    const hasRows = sections.length > 0;
    const empty = `<div class="watchlist-empty"><span class="watchlist-empty-illustration"><i data-lucide="${category === "series" ? "tv" : "popcorn"}" aria-hidden="true"></i></span><h2>${tab === "upcoming" ? `No upcoming ${category === "series" ? "episodes" : "movies"} yet` : "Your watchlist is empty!"}</h2><p>${tab === "upcoming" ? "Upcoming titles with a known release date will appear here." : `Add ${category === "series" ? "shows" : "movies"} you want to watch.`}</p><button type="button" data-go="discover">Discover ${category === "series" ? "shows" : "movies"}</button></div>`;
    const loading = context.libraryLoading && !items.length
      ? `<div class="watchlist-loading-skeleton is-${esc(watchlistView)}" role="status" aria-label="Loading library">${Array.from({ length: watchlistView === "posters" || watchlistView === "large" ? 6 : 3 }, () => `<span aria-hidden="true"></span>`).join("")}</div>`
      : empty;
    const viewOrder = ["list", "posters", "cards", "large"], viewIndex = Math.max(0, viewOrder.indexOf(watchlistView)), currentView = viewOrder[viewIndex];
    const viewIcon = { list: "list", posters: "layout-grid", cards: "rectangle-horizontal", large: "square" }[currentView];
    const viewLabel = { list: "List", posters: "Posters", cards: "Cards", large: "Large" }[currentView];
    const viewToggle = `<button type="button" class="watchlist-view-toggle" data-watchlist-view aria-label="Current view: ${viewLabel}. Tap to change view" title="${viewLabel} view · tap to cycle"><i data-lucide="${viewIcon}" aria-hidden="true"></i></button>`;
    if (hasRows) {
      const firstSection = sections.findIndex(section => section.includes("<h3>"));
      if (firstSection >= 0) sections[firstSection] = sections[firstSection].replace(/<h3>(.*?)<\/h3>/, '<div class="watchlist-section-heading"><span class="watchlist-section-heading-spacer" aria-hidden="true"></span><h3>$1</h3>' + viewToggle + '</div>');
    }
    return `<section class="watchlist-page${hasRows ? "" : " is-empty"}"><header class="watchlist-tabs" role="tablist"><button type="button" class="${tab === "watchlist" ? "active" : ""}" data-watchlist-tab="watchlist" role="tab" aria-selected="${tab === "watchlist"}">Watchlist</button><button type="button" class="${tab === "upcoming" ? "active" : ""}" data-watchlist-tab="upcoming" role="tab" aria-selected="${tab === "upcoming"}">Upcoming</button></header><main class="watchlist-content${hasRows ? ` is-${currentView}` : " is-empty"}">${hasRows ? sections.join("") : loading}</main>${hasRows && tab === "watchlist" && category === "series" ? `<button type="button" class="watchlist-browse" data-go="series">Browse all shows</button>` : hasRows && tab === "watchlist" && category === "movie" ? `<button type="button" class="watchlist-browse" data-go="movies">Browse all movies</button>` : ""}</section>`;
  }

  window.SplitAppPages.watchlistCard = watchlistCard;
  window.SplitAppPages.loadMoreCollection = key => { const query = String(key || collectionQueryKey); collectionVisible.set(query, (collectionVisible.get(query) || COLLECTION_BATCH) + COLLECTION_BATCH); return true; };
  window.SplitAppPages.setCollectionSearch = (key, value) => { setBounded(collectionSearchValues, String(key), String(value || ""), 24); return true; };
  window.SplitAppPages.loadMoreWatchlist = key => { const id = String(key); setBounded(watchlistVisible, id, (watchlistVisible.get(id) || WATCHLIST_BATCH) + WATCHLIST_BATCH, 24); return true; };

  window.SplitAppPages.virtualGrid = id => { const source = virtualSources.get(id); return source ? { count: source.count, tile: source.tile } : null; };
  window.SplitAppPages.profile = profilePage;
  window.SplitAppPages.status = context => {
    isLocalImageUrlAvailable = context.isLocalImageUrlAvailable || (() => true);
    const { items = [], roles = {}, esc, imageMarkup, statusName = "" } = context;
    const header = title => `<header class="profile-list-header"><a href="#profile" aria-label="Back to profile"><i data-lucide="chevron-left" aria-hidden="true"></i></a><h1>${esc(title)}</h1><span></span></header>`;
    const list = items.filter(item => item.status === statusName).sort((a, b) => stampOf(b) - stampOf(a));
    return `<section class="profile-page category-page">${header(statusName || "Status")}${list.length ? `<p class="category-count">${list.length} ${list.length === 1 ? "title" : "titles"}</p><div class="category-grid">${list.map(item => posterButton(item, esc, roles, true, imageMarkup)).join("")}</div>` : `<div class="profile-empty"><strong>Nothing here yet</strong><span>Open a title and set its status to ${esc(statusName)}.</span></div>`}</section>`;
  };
  window.SplitAppPages["profile-cover"] = profileCoverPage;
  window.SplitAppPages.profileCoverAspect = () => {
    if (typeof document === "undefined") return Number(((window.innerWidth || 390) / 244).toFixed(4));
    const shellWidth = document.querySelector(".app-shell")?.getBoundingClientRect().width || window.innerWidth;
    const safeArea = document.createElement("div"); safeArea.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;width:0;height:env(safe-area-inset-top);"; document.body.append(safeArea);
    const safeTop = safeArea.getBoundingClientRect().height || 0; safeArea.remove();
    const heroHeight = (window.matchMedia("(min-width: 768px)").matches ? 300 : 244) + safeTop;
    return Number((shellWidth / heroHeight).toFixed(4));
  };
  window.SplitAppPages.coverCandidates = (item, kind) => flatCandidates(item, kind);
  window.SplitAppPages.browseCover = (kind, id) => { browse[kind] = id || ""; };
  window.SplitAppPages.setCoverBrowseLoading = (kind, id, expected = "") => {
    if (!id && expected && browseLoading[kind] !== String(expected)) return false;
    browseLoading[kind] = id ? String(id) : "";
    return true;
  };
  window.SplitAppPages.moreCovers = kind => { pickerLimit[kind] = (pickerLimit[kind] || 18) + 24; };
  window.SplitAppPages.setCoverTab = tab => { browse.cover = browse.avatar = ""; coverTab = tab === "cover" ? "cover" : "avatar"; };
  window.SplitAppPages.shuffleProfileCover = (items, prefs, kind = "cover") => { pickFor(kind === "avatar" ? "avatar" : "cover", items, prefs, true); };
  window.SplitAppPages.series = context => collectionPage(context, "series");
  window.SplitAppPages.movies = context => collectionPage(context, "movie");
  window.SplitAppPages["series-favorites"] = context => collectionPage(context, "series", true);
  window.SplitAppPages["movie-favorites"] = context => collectionPage(context, "movie", true);
  window.SplitAppPages["series-watchlist"] = context => watchlistPage(context, "series");
  window.SplitAppPages["movie-watchlist"] = context => watchlistPage(context, "movie");
})();
