// Source-rich detail screen shared by the split apps.
(() => {
  window.SplitAppPages = window.SplitAppPages || {};
  window.SplitAppPages.adjacentDetailTab = (tabs, current, direction) => {
    const rows = Array.isArray(tabs) ? tabs : [];
    const index = rows.findIndex(tab => String(tab?.key ?? tab) === String(current));
    return index < 0 ? null : rows[index + (Number(direction) < 0 ? -1 : 1)] ?? null;
  };
  const ratingsLayoutIcon = direction => direction === "horizontal"
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><path d="M7 4v4m5-4v4m5-4v4"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 4v16m6-16v16m6-16v16"/><path d="M4 7h4m-4 5h4m-4 5h4"/></svg>`;
  const autoRatingsLayout = (width, seasonCount, longest) => {
    const maxColumns = Math.max(2, Math.floor((Math.max(0, Number(width) || 0) - 36) / 38));
    if (seasonCount <= 3 && longest > 3) return "vertical";
    if (longest <= maxColumns) return "horizontal";
    if (seasonCount <= maxColumns) return "vertical";
    return seasonCount <= longest ? "vertical" : "horizontal";
  };
  window.SplitAppPages.ratingsLayoutIcon = ratingsLayoutIcon;
  window.SplitAppPages.autoRatingsLayout = autoRatingsLayout;
  window.SplitAppPages.details = context => {
    const {
      detailPreview, items, detailItemId, detailReturnPage, detailData,
      detailLoading, detailError, detailEditMode, category, labelCategory, prefs, roles, esc
    } = context;
    const renderImage = context.imageMarkup || window.SplitAppImageMarkup;
    const artworkUrlCache = new Map(), seriesArtworkCache = new WeakMap();
    const comparableArtworkUrl = value => {
      const key = String(value || "");
      if (artworkUrlCache.has(key)) return artworkUrlCache.get(key);
      try {
        const url = new URL(key);
        url.hash = ""; url.search = "";
        if (url.hostname === "image.tmdb.org") url.pathname = url.pathname.replace(/\/t\/p\/(?:original|w\d+)\//, "/t/p/{size}/");
        artworkUrlCache.set(key, url.href);
      } catch { artworkUrlCache.set(key, key); }
      return artworkUrlCache.get(key);
    };
    const isSeriesArtwork = (item, value) => {
      if (!value) return false;
      if (!item || typeof item !== "object") return false;
      let artwork = seriesArtworkCache.get(item);
      if (!artwork) {
        artwork = new Set([item.image, item.customCover, item.backdrop, item.localThumbnailData,
          item.cachedDetails?.image, item.cachedDetails?.portraitImage, item.cachedDetails?.landscapeImage,
          item.cachedDetails?.backgroundImage].filter(Boolean).map(comparableArtworkUrl));
        seriesArtworkCache.set(item, artwork);
      }
      return artwork.has(comparableArtworkUrl(value));
    };
    const availableLocalImage = value => /^blob:/i.test(String(value || "")) && context.isLocalImageUrlAvailable?.(value) === false ? "" : value || "";
    const localImageAt = (item, key) => availableLocalImage(item?.localImageData?.[key]);
    const detailImageSource = (value, allowLocalLookup = false) => {
      const image = safeImage(value);
      const offline = context.prefs?.metadataMode === "offline" || (typeof navigator !== "undefined" && navigator.onLine === false);
      return offline && !allowLocalLookup && /^https?:\/\//i.test(image) ? "" : image;
    };
    const detailImageMarkup = (item, value, alt = "", className = "detail-art-image", episode = null) => {
      const image = detailImageSource(value, true);
      if (!image) return "";
      return renderImage
        ? renderImage(item, image, alt, "", className, episode, item, false, "details")
        : `<img class="${esc(className)}" src="${esc(image)}" alt="${esc(alt)}" loading="lazy" decoding="async" onerror="this.hidden=true">`;
    };
    const savedEpisodeImage = (item, episode) => episode?.id == null || isSeriesArtwork(item, episode.image) ? "" : localImageAt(item, `cachedDetails.episodesById.${String(episode.id)}.image`) || localImageAt(item, `imageUrl:${episode.image || ""}`);

    const detailValue = value => Array.isArray(value)
      ? value.map(detailValue).filter(Boolean).join(", ")
      : value && typeof value === "object"
        ? Object.values(value).map(detailValue).filter(Boolean).join(" · ")
        : window.SplitAppDates.text(String(value ?? ""));

    const safeUrl = value => {
      try {
        const url = new URL(String(value || ""));
        return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
      } catch { return ""; }
    };
    const anilistOverview = value => {
      // AniList staff biographies use Markdown (including their ~!- spoiler delimiters).
      // Tokenize the small subset they use and escape every text fragment before adding markup.
      const source = String(value || "").replace(/~!-|!~/g, "").replace(/\r\n?/g, "\n");
      const tokens = source.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|__[^_]+__|\n+)/g).filter(Boolean);
      return tokens.map(token => {
        if (/^\n+$/.test(token)) return "<br>";
        const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
        if (link) {
          let characterId = "";
          try {
            const url = new URL(link[2]);
            if (["anilist.co", "www.anilist.co"].includes(url.hostname.toLowerCase())) characterId = url.pathname.match(/^\/character\/(\d+)(?:\/|$)/)?.[1] || "";
          } catch (_) {}
          if (characterId) return refButton({ type: "character", id: `anilist-character:${characterId}`, title: link[1], extra: { source: "anilist" } }, "anilist-character-link", esc(link[1]));
          const href = safeUrl(link[2]);
          return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(link[1])}</a>` : esc(link[1]);
        }
        const bold = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)$/.exec(token);
        if (bold) return `<strong>${esc(bold[1] || bold[2])}</strong>`;
        return esc(token);
      }).join("").replace(/\s+-\s+/g, " · ");
    };
    const safeImage = value => /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(value || "")) || /^blob:/i.test(String(value || "")) ? String(value) : safeUrl(value);
    const episodeCountdown = episode => {
      const airtime = Number(window.SplitAppLibrary.episodeAirTime?.(episode)) || 0;
      if (!airtime) return "TBD";
      const days = Math.max(0, Math.ceil((airtime - Date.now()) / 86400000));
      return days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"}`;
    };

    const heading = title => { const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(String(title || "")); return m ? `${esc(m[1])} <b>${m[2]}</b>` : esc(title || ""); };
    const refButton = (ref, className, inner, replace = false) => `<button type="button" class="${className}" data-detail-ref="${esc(ref.type)}:${esc(ref.id)}" data-detail-ref-title="${esc(ref.title || "")}"${ref.extra ? ` data-detail-ref-extra="${esc(JSON.stringify(ref.extra))}"` : ""}${replace ? ` data-ref-replace="true"` : ""}>${inner}</button>`;
    const episodeRef = entry => {
      const ref = entry?.ref || { type: "episode", id: entry?.id, title: entry?.title };
      if (ref.extra?.source || !context.detailRef?.extra?.source) return ref;
      return { ...ref, extra: { ...ref.extra, source: context.detailRef.extra.source } };
    };
    const ratingTone = rating => rating >= 9 ? "r5" : rating >= 8 ? "r4" : rating >= 7 ? "r3" : rating >= 6 ? "r2" : "r1";
    const ratingsGrid = rows => {
      const rated = rows.filter(row => row.rating), seasons = [...new Set(rows.map(row => row.season))];
      if (!rated.length) return `<p class="detail-description">No episode ratings yet.</p>`;
      const average = rated.reduce((sum, row) => sum + row.rating, 0) / rated.length;
      const cell = row => { const ref = row.ref || { type: "episode", id: row.id, title: row.title }; return `<button type="button" class="ep-rate ${row.rating ? ratingTone(row.rating) : "r0"}" data-detail-ref="${esc(ref.type)}:${esc(ref.id)}" data-detail-ref-title="${esc(ref.title || row.title)}"${ref.extra ? ` data-detail-ref-extra="${esc(JSON.stringify(ref.extra))}"` : ""} title="S${esc(row.season)}E${esc(row.number)} · ${esc(row.title)}${row.rating ? ` · ★ ${row.rating}` : ""}">${row.rating ? Number(row.rating).toFixed(1) : "–"}</button>`; };
      const seasonCounts = new Map();
      const episodesBySeason = new Map();
      const episodeByPosition = new Map();
      rows.forEach(row => seasonCounts.set(row.season, (seasonCounts.get(row.season) || 0) + 1));
      rows.forEach(row => {
        const seasonRows = episodesBySeason.get(row.season) || [];
        seasonRows.push(row); episodesBySeason.set(row.season, seasonRows);
        episodeByPosition.set(`${row.season}:${row.number}`, row);
      });
      const longest = seasons.reduce((max, season) => Math.max(max, seasonCounts.get(season) || 0), 0);
      let saved = ""; try { saved = localStorage.getItem("screenmark_ratings_layout") || ""; } catch (_) {}
      const manualLayout = saved === "horizontal" || saved === "vertical";
      const layout = manualLayout ? saved : autoRatingsLayout(window.innerWidth - 36, seasons.length, longest);
      const numbers = Array.from({ length: longest }, (_, index) => index + 1);
      const horizontal = seasons.map(season => `<div class="ep-ratings-row"><span class="ep-ratings-label">S${esc(season)}</span>${(episodesBySeason.get(season) || []).map(cell).join("")}</div>`).join("");
      const verticalCells = number => `<span class="ep-ratings-label">E${number}</span>${seasons.map(season => { const row = episodeByPosition.get(`${season}:${number}`); return row ? cell(row) : `<span class="ep-rate-empty"></span>`; }).join("")}`;
      const chunkSize = 24, initialNumbers = numbers.slice(0, chunkSize), remainingNumbers = numbers.slice(chunkSize);
      const vertical = `<div class="ep-ratings-v"${remainingNumbers.length ? " data-ratings-lazy" : ""}><div class="ep-ratings-cols" style="--seasons:${seasons.length}"><span class="ep-ratings-label"></span>${seasons.map(season => `<span class="ep-ratings-label ep-ratings-head">S${esc(season)}</span>`).join("")}${initialNumbers.map(verticalCells).join("")}</div>${Array.from({ length: Math.ceil(remainingNumbers.length / chunkSize) }, (_, index) => remainingNumbers.slice(index * chunkSize, (index + 1) * chunkSize)).map(chunk => `<template data-ratings-chunk>${chunk.map(verticalCells).join("")}</template>`).join("")}${remainingNumbers.length ? `<span class="ep-ratings-sentinel" data-ratings-sentinel aria-hidden="true"></span>` : ""}</div>`;
      const alternateLayout = layout === "horizontal" ? "vertical" : "horizontal";
      const activeHorizontal = layout === "horizontal" ? horizontal : "";
      const activeVertical = layout === "vertical" ? vertical : "";
      const alternateMarkup = alternateLayout === "horizontal" ? horizontal : vertical;
      const layoutControls = ["horizontal", "vertical"].map(direction => `<button type="button" class="ep-layout-option${layout === direction ? " is-active" : ""}" data-ratings-layout="${direction}" aria-pressed="${layout === direction}" aria-label="${direction} ratings layout" title="${direction[0].toUpperCase()}${direction.slice(1)} layout${manualLayout ? "" : " · automatic"}">${ratingsLayoutIcon(direction)}<span>${direction[0].toUpperCase()}${direction.slice(1)}</span></button>`).join("");
      return `<div class="ep-ratings" data-layout="${layout}" data-layout-mode="${manualLayout ? "manual" : "auto"}" data-season-count="${seasons.length}" data-longest="${longest}"><div class="ep-ratings-bar"><p class="ep-ratings-note">Average ★ ${average.toFixed(1)} across ${rated.length} rated episodes</p><div class="ep-layout-toggle" role="group" aria-label="Episode rating layout">${layoutControls}</div></div><div class="ep-ratings-scroll ep-ratings-h">${activeHorizontal}</div><div class="ep-ratings-scroll ep-ratings-v">${activeVertical}</div><template data-ratings-layout-template="${alternateLayout}">${alternateMarkup}</template></div>`;
    };
    const episodeGuide = (section, rows, watchedIds, canToggle, item, sectionIndex, imageButton, sourceRows = rows) => {
      window.SplitAppLibrary.annotateEpisodes?.(rows); // marks trailing undated episodes as TBD before any row is drawn
      const sourceIndexById = new Map(sourceRows.map((row, index) => [String(row.id), index]));
      const rowsBySeason = new Map(), doneBySeason = new Map();
      let totalDone = 0;
      for (const row of rows) {
        if (context.detailSeasonOnly && String(row.season) !== String(context.detailSeason)) continue;
        let seasonRows = rowsBySeason.get(row.season);
        if (!seasonRows) { seasonRows = []; rowsBySeason.set(row.season, seasonRows); }
        seasonRows.push(row);
        if (watchedIds.has(String(row.id))) {
          totalDone++;
          doneBySeason.set(row.season, (doneBySeason.get(row.season) || 0) + 1);
        }
      }
      const seasons = [...rowsBySeason.keys()].sort((a, b) => a - b);
      const firstOpen = context.detailSeasonOnly ? Number(context.detailSeason) : rows.find(row => !watchedIds.has(String(row.id)))?.season ?? seasons[seasons.length - 1];
      const selected = seasons.map(String).includes(String(context.detailSeason)) ? Number(context.detailSeason) : firstOpen;
      const allWatched = rows.length > 0 && totalDone === rows.length;
      const allIds = rows.map(row => row.id).join(",");
      const hasUpcoming = rows.some(row => window.SplitAppLibrary.isUpcoming?.(row) && !watchedIds.has(String(row.id)));
      const allEpisodesHeader = `<header class="all-episodes-header"><h4>All episodes</h4>${canToggle ? `<button type="button" class="season-check all-episodes-check${allWatched ? " is-complete" : ""}" data-season-toggle="${esc(allIds)}" data-season-done="${allWatched}" role="checkbox" aria-checked="${allWatched}" aria-label="${allWatched ? "Mark all episodes unwatched" : `Mark released episodes watched${hasUpcoming ? "; upcoming episodes will be skipped" : ""}`}">✓</button>` : ""}</header>`;
      const panels = seasons.map(season => {
        const list = rowsBySeason.get(season), done = doneBySeason.get(season) || 0, info = section.seasons?.[season] || {};
        const all = list.length > 0 && done === list.length, pct = list.length ? Math.round(done / list.length * 100) : 0;
        const ids = list.map(row => row.id).join(","), year = info.premiere ? String(info.premiere).slice(0, 4) : "";
        const expanded = season === selected;
        const episodeStart = expanded ? Math.max(0, Number(context.detailEpisodeStart) || 0) : 0;
        const episodeLimit = Math.max(1, Math.min(50, Number(context.detailEpisodeLimit) || 24));
        const visibleRows = expanded ? list.slice(episodeStart, episodeStart + episodeLimit) : [];
        const nextOffset = episodeStart + visibleRows.length;
        const moreEpisodeButton = expanded && nextOffset < list.length
          ? `<button type="button" class="button secondary small episode-load-more" data-season-more="${esc(season)}" data-season-section="${sectionIndex}" data-season-offset="${nextOffset}" data-season-total="${list.length}">Load next ${Math.min(episodeLimit, list.length - nextOffset)} episodes · ${nextOffset}/${list.length}</button>`
          : "";
        const rowsHtml = expanded ? `<ul class="episode-list">${visibleRows.map(row => {
          const watched = watchedIds.has(String(row.id)), rowImage = isSeriesArtwork(item, row.image) ? "" : row.image, thumb = detailImageSource(savedEpisodeImage(item, row) || localImageAt(item, `cachedDetails.sections.${sectionIndex}.items.${sourceIndexById.get(String(row.id))}.image`) || rowImage, true);
          const thumbMarkup = thumb ? detailImageMarkup(item, thumb, `${row.title || "Episode"} still`, "episode-art-image", row) : "";
          const upcoming = Boolean(window.SplitAppLibrary.isUpcoming?.(row)) && !watched;
          const countdown = upcoming ? episodeCountdown(row) : "";
          const check = canToggle ? upcoming ? `<span class="episode-countdown" aria-label="Airs in ${esc(countdown)}">${esc(countdown)}</span>` : `<button type="button" class="episode-check ${watched ? "is-watched" : ""}" data-episode-toggle data-episode-id="${esc(row.id)}" data-episode-title="${esc(`S${row.season}E${row.number} ${row.title}`)}" role="checkbox" aria-checked="${watched}" aria-label="Mark ${esc(row.title)} ${watched ? "unwatched" : "watched"}">${watched ? "✓" : ""}</button>` : "";
          const meta = [window.SplitAppDates.text(row.airdate), row.runtime ? `${row.runtime}m` : ""].filter(Boolean).join("  ");
          return `<li class="episode-row${watched ? " is-watched" : ""}">${refButton(row.ref || { type: "episode", id: row.id }, "episode-main", `<span class="episode-thumb">${thumbMarkup}</span><span class="episode-text"><strong>S${esc(row.season)}·E${esc(row.number)} — ${esc(row.title)}</strong><small>${esc(meta)}${row.rating ? ` <b class="episode-rating ${ratingTone(row.rating)}">★ ${Number(row.rating).toFixed(1)}</b>` : ""}</small>${row.description ? `<em>${esc(row.description)}</em>` : ""}</span>`)}${check}</li>`;
        }).join("")}</ul>${moreEpisodeButton}` : "";
        return `<div class="season-accordion-group${expanded ? " is-open" : ""}"><div class="season-accordion-row${all ? " is-complete" : ""}" data-season-pill="${esc(season)}" role="button" tabindex="0" aria-expanded="${expanded}" aria-label="Toggle season ${season}"><span class="season-accordion-trigger${expanded ? " is-open" : ""}"><span>Season ${esc(season)}${year ? ` <small>(${esc(year)})</small>` : ""}</span><span class="season-accordion-chevron" aria-hidden="true">⌄</span></span><span class="season-accordion-count">${done}/${list.length}</span>${canToggle ? `<button type="button" class="season-check${all ? " is-complete" : ""}" data-season-toggle="${esc(ids)}" data-season-done="${all}" role="checkbox" aria-checked="${all}" aria-label="${all ? `Mark season ${season} unwatched` : `Mark season ${season} watched`}">✓</button>` : ""}<span class="season-row-progress"><i class="${all ? "is-complete" : ""}" style="width:${pct}%"></i></span></div><div class="season-panel" data-season-panel="${esc(season)}" data-season-section="${sectionIndex}"${expanded ? "" : " hidden"}>${expanded ? rowsHtml : `<template data-lazy-season></template>`}</div></div>`;
      }).join("");
      return `<div class="season-list">${allEpisodesHeader}<div class="season-accordion-list">${panels}</div></div>`;
    };

    function renderLazyEpisodeSeason() {
      const item = detailPreview || context.itemById?.(detailItemId) || items.find(row => String(row.id) === String(detailItemId));
      const loaded = detailData || item?.cachedDetails;
      const sectionIndex = Number(context.detailSeasonSection);
      const section = loaded?.sections?.[sectionIndex];
      if (!item || section?.kind !== "episodes" || !Array.isArray(section.items)) return "";
      const seasonItem = item.cachedDetails === loaded ? item : { ...item, cachedDetails: loaded };
      const watchedIds = new Set((item.watchedEpisodeIds || []).map(String));
      const rows = section.items.filter(row => String(row.season) === String(context.detailSeason));
      return episodeGuide(section, rows, watchedIds, !detailPreview, seasonItem, sectionIndex, () => "", section.items);
    }

    const renderRefPage = () => {
      const data = context.refData, kind = context.detailRef?.type;
      const refId = String(context.detailRef?.id || ""), sourceKey = context.detailRef?.extra?.source, sourceName = window.SplitAppMetadata?.providers?.find(row => row.key === sourceKey)?.name, refSource = data?.source || sourceName || (/^tt\d+$/i.test(refId) ? "OMDb" : /^(tmdb:|tmdb-episode:)/i.test(refId) ? "TMDB" : "TVmaze");
      // A saved series' episode: watched toggle and Prev/Next navigation.
      const savedItem = kind === "episode" ? context.refItem : null, epInfo = savedItem ? window.SplitAppLibrary.episodeInfo(savedItem) : null;
      const refEpisode = epInfo?.eps.find(entry => String(entry.id) === String(context.detailRef?.id) || String(entry.ref?.id) === String(context.detailRef?.id));
      const epId = String(refEpisode?.id ?? context.detailRef?.id ?? ""), epIndex = refEpisode && epInfo ? epInfo.eps.indexOf(refEpisode) : -1;
      const epWatched = epIndex >= 0 && epInfo.watched.has(epId);
      const refUpcoming = epIndex >= 0 && Boolean(window.SplitAppLibrary.isUpcoming?.(refEpisode)) && !epWatched;
      const back = `<header class="detail-page-heading demo-detail-heading"><button type="button" class="detail-back" data-detail-back><span aria-hidden="true">‹</span> Back</button></header>`;
      const refClass = `detail-page demo-cinema-page demo-ref-page demo-${esc(kind || "detail")}-page`;
      if (context.refLoading && !data) {
        const widths = values => values.map(width => `<i style="--skeleton-width:${width}"></i>`).join("");
        const lines = (count, values = ["92%", "76%", "58%"]) => `<span class="detail-skeleton-lines">${widths(Array.from({ length: count }, (_, index) => values[index % values.length]))}</span>`;
        const section = (title, body, className = "") => `<section class="detail-section detail-card ref-skeleton-section${className ? ` ${className}` : ""}" aria-hidden="true"><h3>${title}</h3>${body}</section>`;
        const castRows = count => `<div class="detail-carousel ref-skeleton-cast">${Array.from({ length: count }, (_, index) => `<div class="ref-skeleton-cast-row"><span class="ref-skeleton-avatar detail-skeleton-block"></span><span>${lines(2, [index % 2 ? "66%" : "82%", index % 2 ? "42%" : "54%"])}</span></div>`).join("")}</div>`;
        const actor = kind === "person" || kind === "character";
        const character = kind === "character";
        const actorHero = `<header class="demo-actor-hero ref-skeleton-actor"><span class="demo-actor-portrait ref-skeleton-portrait detail-skeleton-block"></span><div class="demo-actor-copy"><span class="demo-source-label">${character ? "Character profile" : "Cast profile"}</span><span class="ref-skeleton-heading detail-skeleton-block"></span>${lines(2, ["72%", "46%"])}</div></header>`;
        const episodeHero = `<article class="ep-hero ref-skeleton-episode-hero"><div class="ep-still ref-skeleton-still detail-skeleton-block"><div class="ep-still-copy"><span class="ref-skeleton-kicker"></span><span class="ref-skeleton-episode-title"></span><span class="ref-skeleton-pills"><i></i><i></i><i></i></span></div></div></article>`;
        const overview = section(character ? "Appears in" : "Cast &amp; crew", castRows(character ? 3 : 4), "ref-skeleton-list");
        const episodeSections = `${section("Synopsis", lines(4, ["100%", "96%", "84%", "54%"]))}${savedItem ? `<section class="detail-section detail-card ref-skeleton-series ref-skeleton-section" aria-hidden="true"><span class="detail-skeleton-block"></span>${lines(2, ["70%", "92%"])}</section>` : ""}${section("Cast", castRows(3), "ref-skeleton-list")}`;
        const loadingBody = actor ? `${actorHero}${overview}` : `${episodeHero}${episodeSections}`;
        return `<div class="${refClass}" aria-busy="true">${back}<p class="app-info detail-loading sr-only" role="status">Loading ${character ? "character" : kind === "person" ? "cast profile" : "episode details"} from ${esc(refSource)}…</p>${loadingBody}</div>`;
      }
      if (!data) return `<div class="${refClass}">${back}<div class="detail-error"><p>${esc(context.refError || "Could not load this page.")}</p><span class="detail-error-actions">${context.detailRef?.extra?.source === "imdb" || /^imdb-episode:tt/i.test(String(context.detailRef?.id || "")) ? `<button class="button secondary small" type="button" data-review-provider-session="imdb">Open IMDb</button>` : ""}<button class="button secondary small" data-detail-ref-retry>Try again</button></span></div></div>`;
      const image = safeImage(data.image);
      const savedEpisodeStill = savedItem && refEpisode?.id != null && !isSeriesArtwork(savedItem, refEpisode.image)
        ? localImageAt(savedItem, `cachedDetails.episodesById.${String(refEpisode.id)}.image`) || refEpisode.image || ""
        : "";
      const episodeImage = kind === "episode"
        ? safeImage(savedEpisodeStill) || (isSeriesArtwork(savedItem, image) ? "" : image)
        : image;
      const actorPortrait = image ? `<button type="button" class="demo-actor-portrait detail-image-trigger" data-detail-image-src="${esc(image)}" data-detail-image-label="${esc(data.title)}"><img src="${esc(image)}" alt="${esc(data.title)}" onerror="this.hidden=true"></button>` : `<span class="demo-actor-portrait" aria-hidden="true"><svg class="person-placeholder" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg></span>`;
      const actorHero = `<header class="demo-actor-hero">${actorPortrait}<div class="demo-actor-copy"><span class="demo-source-label">${kind === "character" ? "Character profile" : data.source ? `${esc(data.source)} cast profile` : "Actor &amp; crew profile"}</span><h1>${esc(data.title)}</h1>${data.subtitle ? `<p>${esc(data.subtitle)}</p>` : ""}<div class="demo-fact-pills">${(data.facts || []).map(([label, value]) => `<span>${esc(label)} · ${esc(window.SplitAppDates.text(value))}</span>`).join("")}</div></div></header>`;
      const hero = `<article class="detail-hero ios-hero ref-hero demo-ref-hero"><div class="ios-hero-bg"${image ? ` style="background-image:url('${esc(image)}')"` : ""}></div><div class="ios-hero-body">${image ? `<button type="button" class="detail-image-trigger detail-cover-trigger${data.landscape ? " is-landscape" : ""}" data-detail-image-src="${esc(image)}" data-detail-image-label="${esc(data.title)}"><img class="detail-image" src="${esc(image)}" alt="" onerror="this.hidden=true"></button>` : `<div class="detail-image-placeholder">✦</div>`}<div class="detail-hero-copy"><p class="eyebrow">${esc(refSource)} · ${esc(kind)}</p><h2>${esc(data.title)}</h2>${data.subtitle ? `<p class="detail-description">${esc(data.subtitle)}</p>` : ""}<div class="detail-badges">${(data.facts || []).map(([label, value]) => `<span>${esc(label)}: ${esc(window.SplitAppDates.text(value))}</span>`).join("")}</div></div></div>${epIndex >= 0 ? (() => { const prev = epInfo.eps[epIndex - 1], next = epInfo.eps[epIndex + 1]; const nav = (entry, label) => entry ? refButton(episodeRef(entry), "button secondary", label, true) : `<button type="button" class="button secondary" disabled>${label}</button>`; return `<div class="ep-nav-row">${nav(prev, "‹ Prev ep")}${nav(next, "Next ep ›")}</div>`; })() : ""}</article>`;
      const navButton = (entry, label) => entry ? refButton(episodeRef(entry), "ep-nav-button", label, true) : `<button type="button" class="ep-nav-button" disabled>${label}</button>`;
      const epCode = /^(.*?)\s*·\s*S(\d+)E(\d+)\s*$/i.exec(String(data.subtitle || ""));
      const epKicker = epCode ? `${epCode[1]} · Season ${epCode[2]} · Episode ${epCode[3]}` : data.subtitle || "Episode";
      const epFacts = (data.facts || []).map(([label, value]) => { const text = window.SplitAppDates.text(value); return /rating/i.test(label) ? `<span class="is-rating">${esc(String(text).replace(/^★?\s*/, "★ "))}</span>` : /aired|date/i.test(label) ? `<span>Aired ${esc(text)}</span>` : /runtime/i.test(label) ? `<span>${esc(String(text).replace(/\s*min.*/i, ""))} min</span>` : `<span>${esc(label)}: ${esc(text)}</span>`; }).join("");
      const epFallbackLandscape = kind === "episode" && !episodeImage && savedItem ? safeImage(availableLocalImage(savedItem.localLandscapeData) || localImageAt(savedItem, "cachedDetails.landscapeImage") || localImageAt(savedItem, "cachedDetails.backgroundImage") || savedItem.backdrop || savedItem.cachedDetails?.landscapeImage || savedItem.cachedDetails?.backgroundImage) : "";
      const epFallbackPoster = kind === "episode" && !episodeImage && !epFallbackLandscape && savedItem ? safeImage(savedItem.customCover || availableLocalImage(savedItem.localThumbnailData) || availableLocalImage(savedItem.localPortraitData) || savedItem.image) : "";
      const epFallbackStyle = epFallbackLandscape || epFallbackPoster ? ` style="background-image:url('${esc(epFallbackLandscape || epFallbackPoster)}')"` : "";
      const epImageMarkup = episodeImage && savedItem && renderImage
        ? renderImage(savedItem, episodeImage, data.title, "", "episode-art-image", refEpisode, savedItem, false, "details")
        : episodeImage ? `<img src="${esc(episodeImage)}" alt="" onerror="this.hidden=true">` : "";
      const epHero = kind === "episode" ? `<article class="ep-hero"><div class="ep-still${epFallbackLandscape ? " has-fallback" : epFallbackPoster ? " has-fallback is-poster" : ""}"${epFallbackStyle}>${episodeImage ? `<button type="button" class="detail-image-trigger" data-detail-image-src="${esc(episodeImage)}" data-detail-image-label="${esc(data.title)}">${epImageMarkup}</button>` : ""}<div class="ep-still-copy"><span class="ep-kicker">${esc(epKicker)}</span><h1>${esc(data.title)}</h1><div class="demo-episode-facts ep-pills">${epFacts}</div></div></div></article>` : "";
      const epNavCard = kind === "episode" && epIndex >= 0 ? `<section class="ep-checkin-card"><span class="db-label">Episode navigation &amp; check-in</span><div class="ep-nav-row">${navButton(epInfo.eps[epIndex - 1], "‹ Prev")}${refUpcoming ? `<span class="ep-nav-button ep-upcoming-countdown">${esc(episodeCountdown(refEpisode))}</span>` : `<button type="button" class="ep-nav-button ep-center-check${epWatched ? " is-watched" : ""}" data-episode-toggle data-item-id="${esc(savedItem.id)}" data-episode-id="${esc(epId)}" data-episode-title="${esc(data.title)}" aria-pressed="${epWatched}">${epWatched ? "✓ Watched" : "＋ Mark watched"}</button>`}${navButton(epInfo.eps[epIndex + 1], "Next ›")}</div></section>` : "";
      const seriesGuide = kind === "episode" && savedItem ? (() => { const art = safeImage(savedItem.customCover || availableLocalImage(savedItem.localThumbnailData) || savedItem.image); return `<button type="button" class="detail-section detail-card series-guide-card" data-detail-back><span class="sg-art">${art ? `<img src="${esc(art)}" alt="" onerror="this.hidden=true">` : ""}</span><span class="sg-copy"><small>Series guide</small><strong>${esc(savedItem.title)}</strong><em>${epInfo ? `${epInfo.done}/${epInfo.total} episodes watched · ` : ""}Return to full season list ›</em></span></button>`; })() : "";
      const reactionCard = "";
      const personSections = (data.sections || []).filter(section => {
        const rows = Array.isArray(section.items) ? section.items : [];
        if (!rows.length) return false;
        if (section.kind === "gallery") return rows.some(row => safeImage(row.image || row.url));
        return true;
      }), refPageSize = 20;
      const personCredits = kind === "person" ? personSections.filter(section => section.kind !== "gallery").reduce((sum, section) => sum + (section.items || []).length, 0) : 0;
      const refPages = Math.max(1, Math.ceil(personCredits / refPageSize)), refPage = Math.min(refPages - 1, Math.floor((Number(context.detailRefOffset) || 0) / refPageSize));
      let creditCursor = 0;
      const sections = personSections.filter(section => !(kind === "episode" && savedItem && /^show$/i.test(section.title || ""))).map(section => {
        // Photo galleries are shown whole on the first page; only credits are paged.
        const isPhotos = kind === "person" && section.kind === "gallery", sourceRows = section.items || [], start = creditCursor; if (!isPhotos) creditCursor += sourceRows.length;
        const rows = kind === "person" && !isPhotos ? sourceRows.slice(Math.max(0, refPage * refPageSize - start), Math.max(0, (refPage + 1) * refPageSize - start)) : sourceRows;
        if (kind === "person" && (!rows.length || (isPhotos && refPage > 0))) return "";
        const body = section.kind === "gallery"
          ? `<div class="detail-gallery">${rows.map(row => { const art = safeImage(row.image || row.url); return art ? `<button type="button" class="detail-gallery-image detail-image-trigger" data-detail-image-src="${esc(art)}" data-detail-image-label="${esc(row.title || data.title)}"><img src="${esc(art)}" alt="${esc(row.title || "Photo")}" loading="lazy" decoding="async" onerror="this.closest('button').hidden=true"><span>${esc(row.title || "")}</span></button>` : ""; }).join("")}</div>`
          : section.kind === "episodes-list"
          ? `<ul class="episode-list">${rows.map(row => { const thumb = safeImage(isSeriesArtwork(savedItem, row.image) ? "" : row.image); return `<li class="episode-row">${refButton(row.ref, "episode-main", `<span class="episode-thumb">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">` : ""}</span><span class="episode-text"><strong>${esc(row.title)}</strong>${row.meta ? `<small>${esc(window.SplitAppDates.text(row.meta))}</small>` : ""}</span>`)}</li>`; }).join("")}</ul>`
          : `<div class="detail-carousel">${rows.map(row => {
              const art = safeImage(row.image), isCast = section.kind === "people" || /^(cast|characters|staff|guest cast|guest crew)/i.test(section.title || ""), fallback = isCast ? `<svg class="person-placeholder" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>` : "", inner = isCast ? `<span class="detail-carousel-art rt-cast-art">${art ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback}</span><span class="rt-cast-copy"><strong>${esc(row.title)}</strong>${row.meta ? `<small>${esc(row.meta)}</small>` : ""}</span>` : `<span class="detail-carousel-art">${art ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">` : fallback}</span><strong>${esc(row.title)}</strong>${row.meta ? `<small>${esc(row.meta)}</small>` : ""}`;
              const ref = row.ref || (section.kind === "shows" ? { type: "show", id: row.id, title: row.title } : section.kind === "people" || /^(cast|characters|staff|guest cast|guest crew)/i.test(section.title || "") ? { type: "person", id: `preview:${encodeURIComponent(row.title || "unknown")}`, title: row.title, extra: { previewOnly: true, source: data.source || "ScreenMark", image: row.image || "", role: row.meta || "", url: row.url || "" } } : null);
              return ref ? refButton(ref, isCast ? "detail-carousel-card rt-cast-card" : "detail-carousel-card", inner) : `<div class="detail-carousel-card${isCast ? " rt-cast-card" : ""}">${inner}</div>`;
            }).join("")}</div>`;
        const castClass = /^(cast|characters|staff|guest cast|guest crew)/i.test(section.title || "") ? "demo-cast-section" : /^(related|you might also like|same series)/i.test(section.title || "") ? "demo-related-section" : "";
        return `<section class="detail-section demo-list-section ${castClass}"><h3>${heading(section.title)}</h3>${body}</section>`;
      }).join("");
      const creditsPager = kind === "person" && refPages > 1 ? `<nav class="detail-ref-pager" aria-label="Cast credits pages"><button type="button" data-detail-ref-page="${Math.max(0, (refPage - 1) * refPageSize)}" ${refPage === 0 ? "disabled" : ""} aria-label="Previous page">‹</button><span>${refPage * refPageSize + 1}–${Math.min(personCredits, (refPage + 1) * refPageSize)} of ${personCredits} · page ${refPage + 1}/${refPages}</span><button type="button" data-detail-ref-page="${Math.min((refPages - 1) * refPageSize, (refPage + 1) * refPageSize)}" ${refPage >= refPages - 1 ? "disabled" : ""} aria-label="Next page">›</button></nav>` : "";
      const refHero = kind === "episode" ? epHero : kind === "person" || kind === "character" ? actorHero : hero;
      const refLinks = safeUrl(data.url) ? `<section class="detail-section detail-links-section"><h3>Links</h3><div class="detail-link-list"><a href="${esc(safeUrl(data.url))}" target="_blank" rel="noopener noreferrer">${esc(refSource)} ↗</a></div></section>` : "";
      const isAniListProfile = data.source === "AniList" && ["person", "character"].includes(kind);
      const overview = isAniListProfile ? anilistOverview(data.description) : esc(data.description || "");
      return `<div class="${refClass}">${back}${refHero}${epNavCard}${reactionCard}${data.description ? `<section class="detail-section detail-card"><h3>${kind === "episode" ? "Synopsis" : "Overview"}</h3><p class="detail-description${isAniListProfile ? " anilist-overview" : ""}">${overview}</p></section>` : ""}${seriesGuide}${sections}${creditsPager}${refLinks}<dialog class="detail-image-modal" id="detail-image-modal" aria-label="Image viewer"><header class="detail-image-modal-toolbar"><span class="detail-image-counter" data-detail-image-counter aria-live="polite"></span><div class="detail-image-toolbar-actions"><button type="button" data-detail-image-rotate aria-label="Rotate image" title="Rotate"><i data-lucide="rotate-cw" aria-hidden="true"></i></button><button type="button" data-detail-image-download aria-label="Download image" title="Download"><i data-lucide="download" aria-hidden="true"></i></button><button type="button" data-detail-image-copy aria-label="Copy image" title="Copy"><i data-lucide="copy" aria-hidden="true"></i></button><button type="button" data-detail-image-share aria-label="Share image" title="Share"><i data-lucide="share-2" aria-hidden="true"></i></button><button type="button" class="detail-image-modal-close" data-detail-image-close aria-label="Close image viewer" title="Close"><i data-lucide="x" aria-hidden="true"></i></button></div></header><button type="button" class="detail-image-modal-nav detail-image-modal-prev" data-detail-image-prev aria-label="Previous image"><i data-lucide="chevron-left" aria-hidden="true"></i></button><figure><img data-detail-modal-img alt=""><figcaption data-detail-modal-caption></figcaption></figure><button type="button" class="detail-image-modal-nav detail-image-modal-next" data-detail-image-next aria-label="Next image"><i data-lucide="chevron-right" aria-hidden="true"></i></button></dialog></div>`;
    };

    const renderSection = (section, watchedIds = new Set(), canToggleEpisodes = false, item = null, sectionIndex = 0, imageButton = () => "") => {
      const items = section.items || [];
      const body = section.kind === "carousel" || section.kind === "people"
        ? `<div class="detail-carousel">${items.map((entry, entryIndex) => {
            const href = safeUrl(entry.url);
            const image = detailImageSource(localImageAt(item, `cachedDetails.sections.${sectionIndex}.items.${entryIndex}.image`) || localImageAt(item, `imageUrl:${entry.image || entry.url || ""}`) || entry.image, true);
            const isCast = section.kind === "people" || /^(cast|characters|staff|guest cast|guest crew)/i.test(section.title || "");
            const placeholder = isCast ? `<svg class="person-placeholder" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>` : "";
            const art = image ? detailImageMarkup(item, image, entry.title || "", "detail-art-image") : placeholder;
            const inner = isCast ? `<span class="detail-carousel-art rt-cast-art">${art}</span><span class="rt-cast-copy"><strong>${esc(entry.title || "Untitled")}</strong>${entry.meta ? `<small>${esc(detailValue(entry.meta))}</small>` : ""}</span>` : `<span class="detail-carousel-art">${art}</span><strong>${esc(entry.title || "Untitled")}</strong>${entry.meta ? `<small>${esc(detailValue(entry.meta))}</small>` : ""}`;
            const cardClass = isCast ? "detail-carousel-card rt-cast-card" : "detail-carousel-card";
            const ref = entry.ref || (isCast ? { type: /^characters/i.test(section.title || "") ? "character" : "person", id: `preview:${encodeURIComponent(entry.title || "unknown")}`, title: entry.title, extra: { previewOnly: true, source: detailData?.source || "ScreenMark", image: entry.image || "", role: entry.meta || "", url: entry.url || "" } } : null);
            return ref ? refButton(ref, cardClass, inner) : href ? `<a class="${cardClass}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : `<div class="${cardClass}">${inner}</div>`;
          }).join("")}</div>`
        : section.kind === "ratings" ? ratingsGrid(items)
        : section.kind === "episodes" ? episodeGuide(section, items, watchedIds, canToggleEpisodes, item, sectionIndex, imageButton)
        : section.kind === "gallery"
        ? `<div class="detail-gallery">${items.map((entry, entryIndex) => {
            const image = detailImageSource(localImageAt(item, `cachedDetails.sections.${sectionIndex}.items.${entryIndex}.image`) || localImageAt(item, `imageUrl:${entry.image || entry.url || ""}`) || entry.image || entry.url, true);
            return image ? imageButton(image, entry.title || "Screenshot", `<img src="${esc(image)}" alt="${esc(entry.title || "Source image")}" loading="lazy" decoding="async" onerror="this.hidden=true"><span>${esc(entry.title || "")}</span>`, "detail-gallery-image") : "";
          }).join("")}</div>`
        : `<div class="detail-source-list">${items.map((entry, entryIndex) => {
            const href = safeUrl(entry.url);
            const image = detailImageSource(localImageAt(item, `cachedDetails.sections.${sectionIndex}.items.${entryIndex}.image`) || localImageAt(item, `imageUrl:${entry.image || ""}`) || entry.image, true);
            const title = esc(entry.title || "Untitled");
            const episodeId = String(entry.id ?? entry.title ?? "");
            const watched = watchedIds.has(episodeId);
            const toggle = section.kind === "episodes" && canToggleEpisodes
              ? `<button class="episode-toggle ${watched ? "is-watched" : ""}" type="button" data-episode-toggle data-episode-id="${esc(episodeId)}" data-episode-title="${title}" aria-pressed="${watched}">${watched ? "Watched ✓" : "Mark watched"}</button>`
              : "";
            const thumbnail = image ? imageButton(image, entry.title || "Source image", `<img src="${esc(image)}" alt="" loading="lazy" decoding="async" onerror="this.hidden=true">`, "detail-source-image") : "";
            const content = `<div class="detail-source-item">${thumbnail}<div><strong>${title}</strong>${entry.meta ? `<small>${esc(detailValue(entry.meta))}</small>` : ""}${entry.description ? `<p>${esc(entry.description)}</p>` : ""}${href && section.kind !== "episodes" ? `<a class="detail-entry-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Open source ↗</a>` : ""}${toggle}</div></div>`;
            return content;
          }).join("")}</div>`;
      const demoSectionClass = /^(cast|characters|staff|guest cast|guest crew)/i.test(section.title || "") ? "demo-cast-section" : section.kind === "episodes" || section.kind === "episodes-list" ? "demo-episode-section" : section.kind === "ratings" ? "demo-rating-section" : /^(related|you might also like|same series)/i.test(section.title || "") ? "demo-related-section" : section.kind === "gallery" ? `demo-gallery-section${/^posters\b/i.test(section.title || "") ? " demo-poster-gallery-section" : /^(screenshots|images)\b/i.test(section.title || "") ? " demo-screenshot-gallery-section" : /^logos\b/i.test(section.title || "") ? " demo-logo-gallery-section" : ""}` : "";
      return section.collapsed && !/^posters/i.test(section.title || "")
        ? `<details class="detail-section detail-collapsible ${demoSectionClass}"><summary><h3>${heading(section.title || "More details")}</h3><span aria-hidden="true">›</span></summary>${body}</details>`
        : `<section class="detail-section ${demoSectionClass}"><h3>${/^(cast|characters|staff)/i.test(section.title || "") && items.length > 8 && section.kind === "carousel" ? `<span class="detail-section-head">${heading(section.title)}<button type="button" class="detail-full-list" data-carousel-expand>Full list</button></span>` : heading(section.title || "More details")}</h3>${body}</section>`;
    };

    function renderDetails() {
      // The season accordion already owns its shell. Build only the requested
      // episode guide when filling a lazy season panel, instead of rendering
      // and reparsing the entire multi-section detail page on every expansion.
      if (context.detailSeasonOnly) return renderLazyEpisodeSeason();
      if (context.detailRef) return renderRefPage();
      const item = detailPreview || context.itemById?.(detailItemId) || items.find(row => row.id === detailItemId);
      if (!item) return `<div class="empty-state"><strong>That entry is no longer in your library.</strong><button class="button secondary" data-go="${esc(detailReturnPage)}">Back to library</button></div>`;

      const source = window.SplitAppMetadata.providers.find(row => row.key === (item.metadataSource || item.source));
      const loaded = detailData || {};
      const image = detailImageSource((item.customCover && (availableLocalImage(localImageAt(item, `imageUrl:${item.customCover}`)) || availableLocalImage(item.localThumbnailData) || availableLocalImage(item.localPortraitData) || item.customCover)) || availableLocalImage(item.localThumbnailData) || availableLocalImage(item.localPortraitData) || localImageAt(item, "image") || localImageAt(item, `imageUrl:${item.image || loaded.portraitImage || loaded.image || ""}`) || localImageAt(item, "cachedDetails.portraitImage") || localImageAt(item, "cachedDetails.image") || loaded.portraitImage || loaded.image || item.image, true);
      const landscape = detailImageSource(localImageAt(item, "cachedDetails.landscapeImage") || localImageAt(item, "cachedDetails.backgroundImage") || localImageAt(item, `imageUrl:${item.backdrop || loaded.landscapeImage || loaded.backgroundImage || ""}`) || loaded.landscapeImage || loaded.backgroundImage, true);
      const heroBackdrop = landscape ? detailImageMarkup(item, landscape, `${item.title} background`, "detail-background-image") : "";
      const hasSummary = Boolean(loaded.description || item.description || item.summary);
      const summary = loaded.description || item.description || item.summary || "No description is available for this entry yet.";
      const sourceUrl = safeUrl(loaded.url || item.url || item.providerUrl);
      const goal = Math.max(0, Number(item.goal || loaded.goal) || (category(item.category)?.unit === "minutes" ? Number(loaded.facts?.runtimeMinutes) : 0) || 0);
      const progress = Math.max(0, Number(item.progress) || 0);
      const percent = goal ? Math.max(0, Math.min(100, Math.round(progress / goal * 100))) : 0;
      const unit = category(item.category)?.unit || "";
      const facts = [
        ["Year", loaded.year || item.year],
        ["Rating", loaded.rating ? `★ ${loaded.rating}` : ""]
      ].filter(([, value]) => value !== "" && value !== undefined && value !== null);
      const savedLibraryItem = detailPreview ? items.find(saved => context.titleIdentity?.(saved) === context.titleIdentity?.(item)) : null;
      const alreadyInLibrary = Boolean(savedLibraryItem);
      const fields = (loaded.fields || []).filter(row => row && row.value !== "" && row.value != null);
      const links = (loaded.links || []).map(link => ({ ...link, href: safeUrl(link.url) })).filter(link => link.href);
      const castSectionRe = /^(cast|characters|staff|crew|people|guest cast|guest crew)(?:\b|\s)/i;
      const hasSavedCast = (loaded.sections || []).some(section => section?.items?.length && (section.kind === "people" || castSectionRe.test(section.title || "")));
      // Cast & crew is never saved: it is fetched on demand (lazy) while online and kept only for this visit.
      const sourceSections = loaded.sections || [];
      const sections = [...sourceSections, ...(hasSavedCast ? [] : context.detailCastSections || [])].filter(section => section && section.items?.length);
      // Section identities in the DOM must address the original cached array.
      // Filtering empty sections changes their display ordinal and can make a
      // lazy season request select an unrelated section (or no section).
      const cachedSectionIndex = new Map(sourceSections.map((section, index) => [section, index]));
      const canProgress = !detailPreview;
      const popupImageButton = (src, label, content, className = "") => src
        ? `<button type="button" class="detail-image-trigger ${className}" data-detail-image-src="${esc(src)}" data-detail-image-label="${esc(label)}" aria-label="View ${esc(label)}">${content.replace(/<img\b[^>]*>/i, detailImageMarkup(item, src, label, "detail-art-image"))}</button>`
        : "";
      const hasLocalPoster = Boolean(item.thumbnailPath && !item.localThumbnailData && !item.localPortraitData && !item.customCover);
      const posterFallback = `<div class="detail-image-placeholder" hidden>${esc(category(item.category)?.icon || "✦")}</div>`;
      const posterMarkup = renderImage
        ? renderImage(item, image, `${item.title} cover`, posterFallback, "detail-image", null, item, false, "details")
        : `<img class="detail-image" src="${esc(image)}" alt="${esc(item.title)} cover" onerror="this.hidden=true">`;
      const detailImage = image || hasLocalPoster
        ? `<button type="button" class="detail-image-trigger detail-cover-trigger" data-detail-image-src="${esc(image)}" data-detail-image-label="${esc(item.title)} cover" aria-label="View ${esc(item.title)} cover">${posterMarkup}</button>`
        : popupImageButton(image, `${item.title} cover`, posterMarkup, "detail-cover-trigger");
      const buySub = [fields.find(row => /developer/i.test(row.label))?.value, loaded.year || item.year].filter(Boolean).map(detailValue).join(" • ");
      const purchase = loaded.purchase && safeUrl(loaded.purchase.url)
        ? `<div class="ios-buy"><div class="ios-buy-copy"><p>${loaded.purchase.isFree ? "Play" : "Buy"} ${esc(item.title)} <span>on Steam</span></p>${buySub ? `<small>${esc(buySub)}</small>` : ""}</div><strong>${esc(loaded.purchase.price || "")}</strong><a class="button primary" href="${esc(loaded.purchase.url)}" target="_blank" rel="noopener noreferrer">${loaded.purchase.isFree ? "Play on Steam" : "Buy on Steam"}</a></div>`
        : "";
      const seriesProgress = item.category === "series" ? Math.max(Number(item.progress) || 0, (item.watchedEpisodeIds || []).length) : 0;
      const statuses = item.category === "series"
        ? (seriesProgress > 0 ? [roles.queued, roles.active, roles.hold, roles.dropped, roles.done] : [roles.queued, roles.done])
        : item.category === "movie" ? [roles.queued, roles.dropped, roles.done] : (category(item.category)?.statuses || []);
      {
        const row = category(item.category), shown = row?.statuses || [], base = row?.baseStatuses || shown;
        if (item.category === "series" || item.category === "movie") statuses.splice(0, statuses.length, ...statuses.filter(name => shown.includes(name)), ...shown.filter(name => !base.includes(name)));
      }
      const watchedSet = new Set((item.watchedEpisodeIds || []).map(String));
      const indexedSections = sections.map((section, displayIndex) => ({ section, index: cachedSectionIndex.get(section) ?? sourceSections.length + displayIndex })).filter(({ section }) => Array.isArray(section.items) && section.items.length > 0), taken = new Set();
      const takeSlot = pattern => indexedSections.filter(({ section, index }) => !taken.has(index) && pattern.test(section.title || "") && taken.add(index));
      const takeSlotPeek = pattern => indexedSections.some(({ section, index }) => !taken.has(index) && pattern.test(section.title || ""));
      const castSection = section => section.kind === "people" || /^(cast|characters|staff|guest cast|guest crew)(?:\b|\s)/i.test(section.title || "");
      if (context.detailCastOnline === false) indexedSections.filter(({ section }) => castSection(section)).forEach(({ index }) => taken.add(index));
      const castOffline = context.detailCastOnline === false && Boolean(item.metadataSource && item.providerId);
      const castLazy = context.detailCastOnline !== false && !!(item.metadataSource && item.providerId) && !takeSlotPeek(/^(cast|characters|staff)/i);
      const slots = { media: takeSlot(/^(trailers|images|screenshots|posters)/i), cast: context.detailCastOnline === false ? [] : takeSlot(/^(cast|characters|staff)/i), ratings: indexedSections.filter(({ section, index }) => !taken.has(index) && section.kind === "ratings" && taken.add(index)), episodes: indexedSections.filter(({ section, index }) => !taken.has(index) && section.kind === "episodes" && taken.add(index)), related: takeSlot(/^(related|you might also like|same series)/i) };
      slots.other = indexedSections.filter(({ index }) => !taken.has(index));
      const renderRows = rows => rows.map(({ section, index }) => renderSection(section, watchedSet, canProgress, item, index, popupImageButton)).join("");
      const useSynopsisLayout = item.category === "series" || item.category === "movie";
      const synopsisTrailerUrl = safeUrl(loaded.trailer?.url) || `https://www.youtube.com/results?search_query=${encodeURIComponent(`${loaded.title || item.title} ${loaded.year || item.year || ""} official trailer`.trim())}`;
      const synopsisTrailer = useSynopsisLayout ? `<a class="demo-synopsis-trailer" href="${esc(synopsisTrailerUrl)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">▶</span> Watch official ${item.category === "series" ? "series" : "movie"} trailer (YouTube)</a>` : "";
      const loadingLines = (count, widths = ["100%", "88%", "64%"]) => Array.from({ length: count }, (_, index) => `<i style="--skeleton-width:${widths[index % widths.length]}"></i>`).join("");
      const detailPlaceholders = detailLoading ? {
        synopsis: !hasSummary ? `<section class="detail-section detail-skeleton-block" aria-hidden="true"><h3>Synopsis</h3><div class="detail-skeleton-lines">${loadingLines(3)}</div></section>` : "",
        facts: !(facts.length || fields.length) ? `<section class="detail-section detail-skeleton-block" aria-hidden="true"><h3>Production details</h3><div class="detail-skeleton-facts">${loadingLines(3, ["38%", "54%", "32%"])}<span>${loadingLines(3, ["58%", "76%", "48%"])}</span></div></section>` : "",
        media: !slots.media.some(({ section }) => section.kind !== "gallery" || (section.items || []).some(entry => safeImage(entry.image || entry.url))) ? `<section class="detail-section detail-skeleton-block" aria-hidden="true"><h3>Images</h3><div class="detail-skeleton-art">${loadingLines(3, ["100%", "100%", "100%"])} </div></section>` : "",
        episodes: item.category === "series" && !slots.episodes.length ? `<section class="detail-section detail-skeleton-block" aria-hidden="true"><h3>Episodes</h3><div class="detail-skeleton-episodes">${loadingLines(3, ["100%", "100%", "100%"])} </div></section>` : ""
      } : { synopsis: "", facts: "", media: "", episodes: "" };
      const hasRatingTab = slots.ratings.length > 0 || (loaded.ratingBreakdown || []).length > 0 || (item.category === "movie" && Number(loaded.rating) > 0);
      const hasEpisodeGuide = slots.episodes.length > 0 || Boolean(detailPlaceholders.episodes);
      const movieHasMedia = item.category === "movie" && Boolean(slots.media.length || loaded.trailer?.url || detailPlaceholders.media);
      const hasTabs = item.category === "movie" || item.category === "series" || slots.episodes.length > 0 || slots.ratings.length > 0;
      const availableTabs = item.category === "movie"
        ? new Set(["overview", "details", ...(movieHasMedia ? ["media"] : []), ...(hasRatingTab ? ["ratings"] : []), ...(slots.cast.length || castLazy || castOffline ? ["cast"] : [])])
        : new Set(["overview", ...(item.category === "series" && hasEpisodeGuide ? ["episodes"] : []), ...(hasRatingTab ? ["ratings"] : []), ...(slots.cast.length || castLazy || castOffline ? ["cast"] : [])]);
      const activeTab = availableTabs.has(context.detailTab) ? context.detailTab : canProgress && item.category === "series" && hasEpisodeGuide ? "episodes" : "overview";
      const needsOverview = !hasTabs || activeTab === "overview";
      const needsMedia = !hasTabs || activeTab === "media" || (item.category === "series" && activeTab === "overview");
      const needsEpisodes = !hasTabs || activeTab === "episodes";
      const needsRatings = !hasTabs || activeTab === "ratings";
      const needsCast = !hasTabs || activeTab === "cast";
      const part = {
        legacyProgress: canProgress ? (() => {
          const cat = category(item.category) || {}, stepSize = cat.step || 1, short = cat.unit === "minutes" ? "m" : "ep";
          const quick = [-1, 1, cat.unit === "minutes" ? 3 : 5].map(multiple => multiple * stepSize);
          const runtime = Number(item.facts?.runtimeMinutes || loaded.facts?.runtimeMinutes) || 0;
          const leftUnits = goal ? Math.max(0, goal - progress) : 0;
          const leftMinutes = cat.unit === "minutes" ? leftUnits : leftUnits * runtime;
          const fmtLeft = leftMinutes ? (leftMinutes >= 60 ? `${Math.floor(leftMinutes / 60)}h${leftMinutes % 60 ? ` ${leftMinutes % 60}m` : ""}` : `${leftMinutes}m`) : "";
          return `<section class="detail-progress-card progress-console"><div class="pc-top-row"><div class="pc-big-ratio"><b>${progress}</b>${goal ? `/${goal}` : ""} <small>${esc(short === "m" ? "min" : "ep")}</small> <span>${goal ? `${percent}%` : ""}</span></div><span class="pc-remaining">${goal ? (leftUnits ? `${fmtLeft || `${leftUnits} ${esc(unit)}`} left` : "Completed") : ""}</span></div><div class="progress-line pc-bar-track"><span style="width:${percent}%"></span></div>${goal ? "" : `<small class="pc-note">Edit the entry to set a total and track completion.</small>`}<div class="detail-quick-adjust pc-steppers"><span class="pc-step-label">${cat.unit === "minutes" ? "Runtime scrub" : "Quick adjust"}</span><div class="ios-stepper pc-step-group">${quick.map((amount, index) => `<button type="button"${index === 1 ? ' class="accent"' : ""} data-adjust-progress="${amount}">${amount < 0 ? "−" : "+"}${Math.abs(amount)}${short}</button>`).join("")}</div></div></section>`;
        })() : "",
        tracking: canProgress ? `<section class="detail-section detail-tracking-section"><h3>Tracking status</h3><div class="ios-pills detail-status-pills">${statuses.map(status => `<button type="button" class="ios-pill${status === item.status ? " active" : ""}" data-detail-status-btn="${esc(status)}">${esc(status)}</button>`).join("")}</div>${item.status === roles.done ? `<div class="detail-rewatch-row"><span>${Number(item.rewatchCount) || 0} rewatches</span><button type="button" class="button secondary small" data-rewatch>Log a rewatch</button></div>` : ""}</section><dialog class="choice-dialog detail-delete-dialog" id="detail-delete-dialog"><form method="dialog"><div class="choice-dialog-grabber"></div><h2>Delete ${esc(item.title)}?</h2><p>This removes the title from your collection.</p><footer class="choice-dialog-actions"><button type="button" class="button secondary" data-detail-delete-cancel>Cancel</button><button type="button" class="button primary" data-detail-delete-confirm>Delete</button></footer></form></dialog>` : "",
        media: needsMedia ? renderRows(slots.media.filter(({ section }) => section.kind !== "gallery" || (section.items || []).some(entry => safeImage(entry.image || entry.url)))) + detailPlaceholders.media : "",
        trailer: useSynopsisLayout ? "" : loaded.trailer && safeUrl(loaded.trailer.url) ? `<section class="detail-section"><h3>Official trailer</h3><a class="detail-trailer" href="${esc(safeUrl(loaded.trailer.url))}" target="_blank" rel="noopener noreferrer">${detailImageMarkup(item, loaded.trailer.image, "", "detail-art-image")}<span class="detail-trailer-play" aria-hidden="true">▶</span><strong>${esc(loaded.trailer.title || "Watch trailer")}</strong></a></section>` : (loaded.title || item.title) ? `<section class="detail-section"><h3>Trailer</h3><a class="detail-trailer-search" href="${esc(`https://www.youtube.com/results?search_query=${encodeURIComponent(`${loaded.title || item.title} ${loaded.year || item.year || ""} official trailer`.trim())}`)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">▶</span><span>Find the trailer on YouTube</span><small>This source has no trailer link</small></a></section>` : "",
        ratings: needsRatings ? renderRows(slots.ratings) : "",
        episodes: needsEpisodes ? renderRows(slots.episodes) + detailPlaceholders.episodes : "",
        stores: (item.whereToWatchUrl && safeUrl(item.whereToWatchUrl) ? `<section class="detail-section detail-stores"><h3>Where to watch</h3><a class="button secondary small" href="${esc(safeUrl(item.whereToWatchUrl))}" target="_blank" rel="noopener noreferrer">Open streaming link ↗</a></section>` : "") + ((loaded.stores || []).length ? `<section class="detail-section detail-stores"><h3>Where to buy</h3><div class="detail-store-list">${loaded.stores.map(row => safeUrl(row.url) ? `<a class="button secondary small" href="${esc(safeUrl(row.url))}" target="_blank" rel="noopener noreferrer">${esc(row.name)} ↗</a>` : "").join("")}</div></section>` : ""),
        tags: (loaded.tags || []).length ? `<section class="detail-section detail-tags-section"><h3>Tags</h3><div class="detail-chips">${loaded.tags.map(tag => `<span>${esc(tag)}</span>`).join("")}</div></section>` : "",
        breakdown: (loaded.ratingBreakdown || []).length ? `<section class="detail-section detail-rating-breakdown"><h3>Player ratings${loaded.ratingCount ? ` · ${Number(loaded.ratingCount).toLocaleString()}` : ""}</h3><div class="rating-bar" role="img" aria-label="${esc(loaded.ratingBreakdown.map(row => `${row.label} ${row.percent}%`).join(", "))}">${loaded.ratingBreakdown.map((row, index) => `<span class="rating-seg rating-seg-${index % 4}" style="width:${Math.max(2, Number(row.percent) || 0)}%"></span>`).join("")}</div><div class="rating-legend">${loaded.ratingBreakdown.map((row, index) => `<span><i class="rating-seg-${index % 4}"></i>${esc(row.label)} <b>${esc(row.percent)}%</b></span>`).join("")}</div></section>` : "",
        communityRating: item.category === "movie" && Number(loaded.rating) > 0 ? `<section class="detail-section movie-community-rating"><h3>Community rating</h3><div><strong>★ ${Number(loaded.rating).toFixed(1)}</strong><span>${Number(loaded.ratingCount) ? `${Number(loaded.ratingCount).toLocaleString()} votes` : "TMDB"}</span></div></section>` : "",
        facts: facts.length || fields.length ? `<section class="detail-section"><h3>${item.category === "movie" ? "Theatrical release facts" : "Production details"}</h3><div class="detail-facts">${facts.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${esc(detailValue(value))}</strong></div>`).join("")}${fields.filter(row => !(item.category === "series" && /^genres?$/i.test(String(row.label || "")))).map(row => `<div><span>${esc(row.label)}</span><strong>${esc(detailValue(row.value))}</strong></div>`).join("")}</div></section>` : detailPlaceholders.facts,
        requirements: loaded.requirements ? (() => {
          const { minimum = [], recommended = [] } = loaded.requirements;
          const labels = [...new Set([...minimum, ...recommended].map(([label]) => label))];
          const get = (rows, label) => rows.find(([key]) => key === label)?.[1] || "";
          const both = minimum.length && recommended.length;
          return `<section class="detail-section detail-requirements"><h3>System requirements</h3><div class="detail-table-wrap"><table class="detail-table req-table"><thead><tr><th scope="col"></th>${minimum.length ? "<th scope=\"col\">Minimum</th>" : ""}${recommended.length ? "<th scope=\"col\">Recommended</th>" : ""}</tr></thead><tbody>${labels.map(label => `<tr><th scope="row">${esc(label)}</th>${minimum.length ? `<td>${esc(get(minimum, label)) || "—"}</td>` : ""}${recommended.length ? `<td>${esc(get(recommended, label)) || "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>${both ? "" : ""}</section>`;
        })() : "",
        cast: needsCast ? renderRows(slots.cast) : "",
        languages: (loaded.languages || []).length ? `<details class="detail-section detail-collapsible detail-languages"><summary><h3>Languages (${loaded.languages.length})</h3><span aria-hidden="true">›</span></summary><div class="detail-table-wrap"><table class="detail-table lang-table"><thead><tr><th scope="col">Language</th><th scope="col">Interface</th><th scope="col">Full audio</th></tr></thead><tbody>${loaded.languages.map(row => `<tr><th scope="row">${esc(row.name)}</th><td class="lang-yes">✓</td><td class="${row.audio ? "lang-yes" : "lang-no"}">${row.audio ? "✓" : "—"}</td></tr>`).join("")}</tbody></table></div></details>` : "",
        related: needsOverview ? renderRows(slots.related) : "",
        other: renderRows(slots.other),
        links: links.length ? `<section class="detail-section detail-links-section"><h3>Links</h3><div class="detail-link-list">${links.map(link => `<a href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${esc(link.label || link.title || link.site || link.href)} ↗</a>`).join("")}</div></section>` : "",
        overview: needsOverview ? (!hasSummary && detailLoading
          ? detailPlaceholders.synopsis
          : `<section class="detail-section demo-overview-section"><h3>${useSynopsisLayout ? "Synopsis" : "Overview"}</h3><p class="detail-description">${esc(summary)}</p>${synopsisTrailer}</section>${detailPlaceholders.synopsis}`) : ""
      };
      // The in-memory copy of a title keeps only a few episodes (the next, the last watched, an upcoming one). Once the full guide is
      // loaded, track from that, otherwise the rail starts over at season 1 for a show watched up to season 4 or 5.
      const fullGuide = loaded?.sections?.some(section => section?.kind === "episodes") && !loaded.compact;
      const epInfo = canProgress && item.category === "series" ? window.SplitAppLibrary.episodeInfo(fullGuide ? { ...item, cachedDetails: loaded } : item) : null;
      const unifiedProgress = epInfo ? (() => {
        const episodeSectionIndex = (loaded.sections || []).findIndex(section => section.kind === "episodes");
        const episodeSection = loaded.sections?.[episodeSectionIndex];
        const episodeIndexById = new Map((episodeSection?.items || []).map((entry, index) => [String(entry.id), index]));
        const focusIndex = epInfo.next ? epInfo.eps.findIndex(entry => String(entry.id) === String(epInfo.next.id)) : epInfo.eps.length - 1;
        // Keep the always-visible tracking rail bounded for long-running shows.
        // The full episode list is available in the Episodes tab, where season
        // rows are rendered in chunks. Rendering every episode here duplicated
        // the guide and could create thousands of DOM nodes on one detail page.
        const trackingLimit = 8;
        const trackingStart = Math.max(0, Math.min(epInfo.eps.length - trackingLimit, focusIndex - 2));
        const trackingEpisodes = epInfo.eps.slice(trackingStart, trackingStart + trackingLimit);
        const cards = trackingEpisodes.map((episode, localIndex) => {
          const index = trackingStart + localIndex;
          const watched = epInfo.watched.has(String(episode.id));
          const sourceIndex = episodeIndexById.get(String(episode.id));
          const episodeImageUrl = isSeriesArtwork(item, episode.image) ? "" : episode.image;
          const sectionImageUrl = isSeriesArtwork(item, localImageAt(item, `cachedDetails.sections.${episodeSectionIndex}.items.${sourceIndex}.image`)) ? "" : localImageAt(item, `cachedDetails.sections.${episodeSectionIndex}.items.${sourceIndex}.image`);
          const image = detailImageSource(savedEpisodeImage(item, episode) || sectionImageUrl || episodeImageUrl, true);
          const episodeTitle = episode.title || `Episode ${episode.number}`;
          const media = image ? detailImageMarkup(item, image, `${episodeTitle} still`, "episode-art-image", episode) : `<span class="tracking-episode-placeholder" aria-hidden="true">▶</span>`;
          const open = refButton(episode.ref || { type: "episode", id: episode.id }, "tracking-episode-open", `<span class="tracking-episode-art">${media}</span><span class="tracking-episode-copy"><strong>S${String(episode.season).padStart(2, "0")} | E${String(episode.number).padStart(2, "0")}</strong><small>${esc(episodeTitle)}</small></span>`);
          const upcoming = Boolean(window.SplitAppLibrary.isUpcoming?.(episode)) && !watched;
          const tracking = upcoming ? `<span class="tracking-episode-countdown">${esc(episodeCountdown(episode))}</span>` : `<button type="button" class="tracking-episode-check${watched ? " is-watched" : ""}" data-episode-toggle data-item-id="${esc(item.id)}" data-episode-id="${esc(episode.id)}" data-episode-title="${esc(`S${episode.season}E${episode.number} ${episodeTitle}`)}" aria-pressed="${watched}" aria-label="${watched ? "Mark unwatched" : "Mark watched"} · ${epInfo.mark(episode)}">✓</button>`;
          return `<article class="tracking-episode-card${watched ? " is-watched" : ""}"${index === focusIndex ? ' data-current-episode="true"' : ""}>${open}${tracking}</article>`;
        }).join("");
        return `<section class="continue-tracking"><h2>Continue tracking</h2><div class="tracking-episode-rail" data-tracking-episode-rail aria-label="Episodes">${cards}</div></section>`;
      })() : part.legacyProgress;
      const castPlaceholder = castOffline
        ? `<section class="detail-section demo-list-section demo-cast-section cast-unavailable" data-cast-lazy><h3>Cast &amp; crew</h3><p class="app-info">Needs an internet connection. Cast and crew details are not saved for offline use.</p><button type="button" class="button secondary" data-cast-load>Try again</button></section>`
        : context.detailCastError
        ? `<section class="detail-section demo-list-section demo-cast-section cast-unavailable" data-cast-lazy><h3>Cast &amp; crew</h3><p class="app-info">${esc(context.detailCastError)}</p><button type="button" class="button secondary" data-cast-load>Try again</button></section>`
        : `<section class="detail-section demo-list-section demo-cast-section" data-cast-lazy aria-busy="${context.detailCastLoading ? "true" : "false"}"><h3>Cast &amp; crew</h3><div class="detail-carousel ref-skeleton-cast">${Array.from({ length: 4 }, () => `<div class="ref-skeleton-cast-row"><span class="ref-skeleton-avatar detail-skeleton-block"></span><span><span class="detail-skeleton-block" style="display:block;height:10px;width:70%;margin:6px 0"></span><span class="detail-skeleton-block" style="display:block;height:8px;width:45%"></span></span></div>`).join("")}</div><p class="app-info sr-only" role="status">Loading cast &amp; crew…</p></section>`;
      let detailBody;
      if (item.category === "movie") {
        const tabs = [["overview", "Overview"], ["details", "Details"], movieHasMedia && ["media", "Media"], hasRatingTab && ["ratings", "Ratings"], (slots.cast.length || castLazy || castOffline) && ["cast", "Cast & Crew"]].filter(Boolean);
        const panel = (key, html) => `<div class="detail-tab-panel" data-detail-panel="${key}"${activeTab === key ? "" : " hidden"}>${activeTab === key ? html : ""}</div>`;
        detailBody = `<div class="detail-tabs movie-detail-tabs" role="tablist">${tabs.map(([key, label]) => `<button type="button" role="tab" class="${activeTab === key ? "active" : ""}" aria-selected="${activeTab === key}" data-detail-tab="${key}">${label}</button>`).join("")}</div>`
          + panel("overview", [part.overview, part.tracking, part.related].join(""))
          + panel("details", [part.facts, part.tags, part.stores, part.requirements, part.languages, part.other, part.links].join(""))
          + (movieHasMedia ? panel("media", [part.trailer, part.media].join("")) : "")
          + (hasRatingTab ? panel("ratings", [part.ratings, part.communityRating, part.breakdown].join("")) : "")
          + ((slots.cast.length || castLazy || castOffline) ? panel("cast", slots.cast.length ? part.cast : castPlaceholder) : "");
      } else if (hasTabs) {
        const tabs = [["overview", "Overview"], hasEpisodeGuide && ["episodes", "Episodes"], hasRatingTab && ["ratings", "Ratings"], (slots.cast.length || castLazy || castOffline) && ["cast", "Cast & Crew"]].filter(Boolean);
        const panel = (key, html) => `<div class="detail-tab-panel" data-detail-panel="${key}"${activeTab === key ? "" : " hidden"}>${activeTab === key ? html : ""}</div>`;
        detailBody = `<div class="detail-tabs" role="tablist">${tabs.map(([key, label]) => `<button type="button" role="tab" class="${activeTab === key ? "active" : ""}" aria-selected="${activeTab === key}" data-detail-tab="${key}">${label}</button>`).join("")}</div>`
          + panel("overview", [part.overview, part.trailer, part.tracking, part.facts, item.category === "series" ? "" : part.tags, part.media, part.stores, part.requirements, part.languages, part.other, part.related, part.links].join(""))
          + (hasEpisodeGuide ? panel("episodes", part.episodes) : "")
          + (hasRatingTab ? panel("ratings", [part.ratings, part.communityRating, part.breakdown].join("")) : "")
          + ((slots.cast.length || castLazy || castOffline) ? panel("cast", slots.cast.length ? part.cast : castPlaceholder) : "");
      } else {
        detailBody = [part.overview, part.tracking, part.facts, part.media, part.trailer, part.ratings, part.episodes, part.stores, item.category === "series" ? "" : part.tags, part.breakdown, part.requirements, part.cast, part.languages, part.related, part.other, part.links].join("");
      }
      const detailHeading = `<header class="detail-page-heading demo-detail-heading"><button type="button" class="detail-back" ${context.detailStackSize ? "data-detail-back" : `data-go="${esc(detailReturnPage)}"`}><span aria-hidden="true">‹</span> Back</button>${detailPreview ? alreadyInLibrary ? `<button type="button" class="button primary detail-heading-add is-saved" data-action="open-library-item" data-id="${esc(savedLibraryItem.id)}">✓ Already in library</button>` : `<button type="button" class="button primary detail-heading-add" data-action="save-detail-item">＋ Add to library</button>` : detailEditMode ? `<span class="detail-heading-actions detail-edit-actions"><button type="button" class="button secondary small" data-action="cancel-detail-edit">Cancel</button><button type="button" class="button primary small" data-detail-save>Save</button></span>` : `<span class="detail-heading-actions"><button type="button" class="detail-icon-button" data-action="edit" data-id="${esc(item.id)}" aria-label="Edit entry" title="Edit entry"><i data-lucide="pencil"></i></button><button type="button" class="detail-icon-button${item.favorite ? " active" : ""}" data-action="toggle-favorite" data-id="${esc(item.id)}" aria-pressed="${Boolean(item.favorite)}" aria-label="Favorite" title="Favorite"><i data-lucide="heart"></i></button><button type="button" class="detail-delete-button" data-action="delete-detail" data-id="${esc(item.id)}" aria-label="Delete from collection" title="Delete from collection"><i data-lucide="trash2"></i></button></span>`}</header>`;
      return `<div class="detail-page demo-cinema-page demo-title-page ${item.category === "series" ? "demo-show-page" : "demo-movie-page"}">
        <article class="detail-hero ios-hero">
          ${detailHeading}
          <div class="ios-hero-bg">${heroBackdrop}<span class="hero-source-badge"><i data-lucide="${item.category === "movie" ? "film" : "tv"}" aria-hidden="true"></i>${esc(source?.name || item.metadataSource || "ScreenMark")} • ${esc(category(item.category)?.singular || labelCategory(item.category))}</span></div>
          <div class="ios-hero-body">
            ${image || hasLocalPoster ? detailImage : `<div class="detail-image-placeholder">${esc(category(item.category)?.icon || "✦")}</div>`}
            <div class="detail-hero-copy">
              ${(() => { const label = `${item.category === "movie" ? "🎞" : "📺"} ${source?.name || item.metadataSource || "ScreenMark"} · ${category(item.category)?.singular || labelCategory(item.category)}`; return sourceUrl ? `<a class="dh-source-tag" href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : `<span class="dh-source-tag">${esc(label)}</span>`; })()}
              <h2>${esc(canProgress ? item.title : (loaded.title || item.title))}</h2>
              <div class="detail-badges">${facts.slice(0, 3).map(([label, value]) => label === "Rating" ? `<span class="is-rating">★ ${esc(String(value).replace(/^★\s*/, ""))}</span>` : `<span class="${label === "Year" ? "is-year" : ""}">${esc(detailValue(value))}</span>`).join("")}${canProgress ? `<span class="ios-status-badge${item.status === (category(item.category)?.statuses || []).slice(-1)[0] ? " is-done" : ""}">${esc(item.status)}</span>` : ""}${(() => { const m = Number(item.facts?.runtimeMinutes || loaded.facts?.runtimeMinutes) || 0; return m ? `<span class="is-runtime">${m}${item.category === "movie" ? " min" : "m"}</span>` : ""; })()}${loaded.badge ? `<span class="detail-age-badge">${esc(loaded.badge)}</span>` : ""}</div>
              ${(loaded.tags || []).length ? `<p class="detail-genres">${esc(loaded.tags.slice(0, 4).join(" · "))}</p>` : ""}
            </div>
          </div>
          ${purchase}
        </article>
        ${detailLoading ? `<p class="detail-loading sr-only" role="status" aria-live="polite">Loading details from ${esc(source?.name || "the metadata source")}</p>` : ""}
        ${detailError ? `<div class="detail-error"><p>${esc(detailError)}</p><span class="detail-error-actions">${["imdb", "rottentomatoes"].includes(item.metadataSource) ? `<button class="button secondary small" type="button" data-review-provider-session="${esc(item.metadataSource)}">Open ${item.metadataSource === "imdb" ? "IMDb" : "Rotten Tomatoes"}</button>` : ""}<button class="button secondary small" data-action="refresh-details">Try again</button></span></div>` : ""}
        ${canProgress && detailEditMode ? `<form id="detail-edit-form" class="detail-edit-form"><label>Title<input name="title" required maxlength="180" value="${esc(item.title)}"></label><label>Status<span class="detail-select-wrap"><select name="status">${statuses.map(status => `<option value="${esc(status)}" ${status === item.status ? "selected" : ""}>${esc(status)}</option>`).join("")}</select><i data-lucide="chevron-down" aria-hidden="true"></i></span></label><div class="detail-edit-numbers"><label>Progress<input name="progress" type="number" min="0" step="${esc(category(item.category)?.step || 1)}" value="${progress}"></label><label>Goal<input name="goal" type="number" min="0" step="1" value="${goal}"></label></div><label>Where to watch URL<input name="whereToWatchUrl" type="url" placeholder="https://…" value="${esc(item.whereToWatchUrl || "")}"></label></form>` : ""}
        <div class="detail-body-grid"><aside class="demo-detail-console">${unifiedProgress}${canProgress && !detailEditMode ? `<section class="detail-manage-card inline-tools-strip" aria-label="Metadata and artwork"><button type="button" class="detail-manage-btn mini-tool-btn" data-fix-match="${esc(item.id)}"><i data-lucide="link" aria-hidden="true"></i>Fix match</button><button type="button" class="detail-manage-btn mini-tool-btn" data-change-cover="${esc(item.id)}"><i data-lucide="image" aria-hidden="true"></i>Change poster</button></section>` : ""}</aside><div class="demo-detail-content">${detailBody}</div></div>
        <dialog class="detail-image-modal" id="detail-image-modal" aria-label="Image viewer"><header class="detail-image-modal-toolbar"><span class="detail-image-counter" data-detail-image-counter aria-live="polite"></span><div class="detail-image-toolbar-actions"><button type="button" data-detail-image-rotate aria-label="Rotate image" title="Rotate"><i data-lucide="rotate-cw" aria-hidden="true"></i></button><button type="button" data-detail-image-download aria-label="Download image" title="Download"><i data-lucide="download" aria-hidden="true"></i></button><button type="button" data-detail-image-copy aria-label="Copy image" title="Copy"><i data-lucide="copy" aria-hidden="true"></i></button><button type="button" data-detail-image-share aria-label="Share image" title="Share"><i data-lucide="share-2" aria-hidden="true"></i></button><button type="button" class="detail-image-modal-close" data-detail-image-close aria-label="Close image viewer" title="Close"><i data-lucide="x" aria-hidden="true"></i></button></div></header><button type="button" class="detail-image-modal-nav detail-image-modal-prev" data-detail-image-prev aria-label="Previous image"><i data-lucide="chevron-left" aria-hidden="true"></i></button><figure><img data-detail-modal-img alt=""><figcaption data-detail-modal-caption></figcaption></figure><button type="button" class="detail-image-modal-nav detail-image-modal-next" data-detail-image-next aria-label="Next image"><i data-lucide="chevron-right" aria-hidden="true"></i></button></dialog>
      </div>`;
    }

    return renderDetails();
  };
})();
