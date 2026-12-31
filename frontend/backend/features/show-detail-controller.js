// ScreenMark metadata detail loader: movies and TV series from TVmaze, AniList and OMDb.
(() => {
  const metadata = window.SplitAppMetadata;
  const appKey = metadata.appKey;
  const clean = value => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const numberFrom = input => { const match = String(input ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)/); return match ? Number(match[1]) : 0; };
  const toList = input => Array.isArray(input) ? input.map(String).filter(Boolean) : String(input ?? "").split(/,\s*/).map(part => part.trim()).filter(Boolean);

  // Every loader returns this shape (schemaVersion 2). `watch` carries the numbers Statistics needs.
  // Sources that only expose a cover and a banner (OMDb, Rotten Tomatoes, AniList, Kitsu) still get a Posters gallery.
  const withPosterGallery = (sections, data, item) => {
    if (sections.some(section => section.kind === "gallery")) return sections;
    const urls = [...new Set([data.portraitImage || data.image || item.image, data.landscapeImage || data.backgroundImage].filter(url => /^https?:\/\//i.test(url || "")))];
    return urls.length ? [...sections, { title: "Posters", kind: "gallery", items: urls.map((image, index) => ({ title: index ? "Banner" : "Poster", image })) }] : sections;
  };
  const baseDetails = (source, item, data = {}) => ({
    source, title: data.title || item.title || "Untitled", description: clean(data.description || data.summary || item.description || ""),
    image: data.image || data.portraitImage || data.thumbnail || item.image || "",
    portraitImage: data.portraitImage || data.image || data.thumbnail || item.image || "",
    landscapeImage: data.landscapeImage || data.backgroundImage || "",
    year: data.year || item.year || "", rating: data.rating || 0,
    goal: data.goal || item.goal || 0, progress: Number(item.progress) || 0,
    url: data.url || item.url || "", fields: (data.fields || []).filter(row => row && row.value !== undefined && row.value !== null && row.value !== "" && !(Array.isArray(row.value) && !row.value.length)),
    links: (data.links || []).filter(row => row?.url),
    // A ratings table with no positive rating (a provider that exposes none) is noise: leave it out.
    sections: withPosterGallery((data.sections || []).filter(section => section && Array.isArray(section.items) && section.items.length && !(section.kind === "ratings" && !section.items.some(row => Number(row?.rating) > 0))), data, item),
    tags: (data.tags || []).map(String).filter(Boolean),
    badge: data.badge ? String(data.badge) : "",
    trailer: data.trailer?.url ? { url: String(data.trailer.url), title: String(data.trailer.title || ""), image: String(data.trailer.image || "") } : null,
    ratingBreakdown: (data.ratingBreakdown || []).filter(row => row && Number(row.percent) > 0),
    ratingCount: Number(data.ratingCount) || 0,
    stores: (data.stores || []).filter(row => row?.url && row?.name),
    raw: data.raw ?? null,
    watch: data.watch || {},
    schemaVersion: 2, fetchedAt: Date.now()
  });

  // Provider-independent facts saved with the title (runtime, episodes, cast, creators, ratings) for Statistics and future features.
  const deriveFacts = (out, source) => {
    const field = pattern => out.fields.find(row => pattern.test(row.label))?.value;
    const watch = out.watch || {};
    const runtimeMinutes = Number(watch.runtimeMinutes) || numberFrom(field(/^Runtime$/));
    const episodeCount = Number(watch.episodeCount) || 0, seasonCount = Number(watch.seasonCount) || 0;
    // Episode ratings and the rating breakdown are saved with the title (database, JSON and folder) so the Ratings tab works offline.
    const episodeRatings = (out.sections.find(section => section.kind === "ratings")?.items || out.sections.filter(section => section.kind === "episodes").flatMap(section => section.items || []))
      .filter(row => Number(row?.rating) > 0).slice(0, 2000).map(row => ({ season: Number(row.season) || 1, number: Number(row.number) || 0, rating: Number(row.rating), ...(row.title ? { title: String(row.title) } : {}) }));
    const cast = (out.sections.find(section => /^(cast|characters)/i.test(section.title))?.items || []).map(row => ({ name: row.title, role: row.meta || "" }));
    return {
      source, fetchedAt: Date.now(),
      runtimeMinutes, episodeCount, seasonCount, totalMinutes: episodeCount ? Math.round(episodeCount * runtimeMinutes) : runtimeMinutes,
      franchise: String(field(/^Franchise$/) || "").replace(/ Collection$/i, ""), genres: toList(field(/^Genres?$/)), released: field(/^(Released|Premiered|Published|Release date)$/) || "",
      directors: toList(field(/^(Director|Directors|Created by)$/)), writers: toList(field(/^(Writer|Writers)$/)), cast,
      networks: toList(field(/^(Network|Streaming|Broadcaster)$/)), languages: toList(field(/^Languages?$/)), countries: toList(field(/^Countr(y|ies)$/)),
      status: field(/^Status$/) || "", ageRating: out.badge || "", rating: Number(out.rating) || 0, ratingCount: out.ratingCount || 0, ratingBreakdown: out.ratingBreakdown || [], episodeRatings,
      awards: field(/^Awards$/) || "", boxOffice: field(/^Box office$/) || "", tags: out.tags, alternativeNames: toList(field(/^Also known as$/))
    };
  };
  const details = (source, item, data = {}) => { const out = baseDetails(source, item, data); out.facts = deriveFacts(out, source); return out; };

  const controller = window.SplitAppDiscovery;
  const encode = controller.encode || (value => encodeURIComponent(String(value ?? "")));
  const get = (url, settings = {}) => controller.requestJson(url, settings);
  const POST_JSON = { "Content-Type": "application/json", Accept: "application/json" };
  // Keep the shared anime-episode API below its public rate limit even when
  // multiple library refresh workers reach it at once.
  let episodeApiTail = Promise.resolve(), episodeApiLastRequestAt = 0;
  const animeEpisodeGet = (url, settings = {}) => {
    const request = episodeApiTail.then(async () => {
      const wait = Math.max(0, 300 - (Date.now() - episodeApiLastRequestAt));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      episodeApiLastRequestAt = Date.now();
      try { return await get(url, settings); }
      catch (error) {
        const status = Number(error?.status) || 0;
        if (status && ![429, 500, 502, 503, 504].includes(status)) throw error;
        await new Promise(resolve => setTimeout(resolve, status === 429 ? 1100 : 500));
        episodeApiLastRequestAt = Date.now();
        return get(url, settings);
      }
    });
    episodeApiTail = request.catch(() => {});
    return request;
  };
  let jikanTail = Promise.resolve(), jikanLastRequestAt = 0;
  let jikanDownUntil = 0, jikanNetworkFailures = 0;
  const jikanGet = (url, settings = {}) => {
    const request = jikanTail.then(async () => {
      const wait = Math.max(0, 500 - (Date.now() - jikanLastRequestAt));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      jikanLastRequestAt = Date.now();
      // The host can be unreachable (outage, blocked network). After two network-level failures in a
      // row, fail fast for a few minutes instead of making every screen wait out a 25 s timeout.
      if (Date.now() < jikanDownUntil) throw Object.assign(new Error("MyAnimeList (Tenrai) is unreachable right now. Try again in a few minutes or use another source."), { jikanDown: true });
      try { const data = await get(url, { timeoutMs: 8000, connectTimeoutMs: 4000, ...settings }); jikanNetworkFailures = 0; return data; }
      catch (error) {
        if (!error?.status && !/HTTPS|invalid|credentials/i.test(String(error?.message))) { jikanNetworkFailures += 1; if (jikanNetworkFailures >= 1) jikanDownUntil = Date.now() + 3 * 60 * 1000; }
        if (Number(error?.status) !== 429) throw error;
        await new Promise(resolve => setTimeout(resolve, 1200));
        jikanLastRequestAt = Date.now();
        return get(url, settings);
      }
    });
    jikanTail = request.catch(() => {});
    return request;
  };
  const jikanEpisodes = async (animeId, settings) => {
    const cap = 1200, maxPages = 12, rows = [];
    for (let page = 1; page <= maxPages && rows.length < cap; page++) {
      let response;
      try { response = await jikanGet(`https://api.tenrai.org/v1/anime/${animeId}/episodes?page=${page}`, settings); }
      catch (_) { break; }
      const pageRows = Array.isArray(response?.data) ? response.data : [];
      if (!pageRows.length) break;
      rows.push(...pageRows.slice(0, cap - rows.length));
      if (!response?.pagination?.has_next_page) break;
    }
    return rows.slice(0, cap);
  };
  const animeEpisodeGuide = async (media, title, settings) => {
    const malId = Number(media?.idMal);
    if (!Number.isSafeInteger(malId) || malId <= 0) return [];
    const cap = 1200, maxPages = 12;
    const rows = [];
    for (let page = 1; page <= maxPages && rows.length < cap; page++) {
      let response;
      try { response = await animeEpisodeGet(`https://api.tenrai.org/v1/anime/${malId}/episodes?page=${page}`, settings); }
      catch (error) { if (rows.length) break; throw error; }
      const episodes = Array.isArray(response?.data) ? response.data : [];
      rows.push(...episodes);
      if (!response?.pagination?.has_next_page || !episodes.length) break;
    }
    return rows.slice(0, cap).map((episode, index) => {
      const number = index + 1, episodeId = Number(episode?.mal_id) || number;
      const episodeTitle = clean(episode?.title || episode?.title_romanji || episode?.title_japanese || `Episode ${number}`);
      const aired = episode?.aired?.from || episode?.aired || "";
      const url = episode?.url || `https://myanimelist.net/anime/${malId}`;
      return {
        id: `anilist-mal-${malId}-ep-${episodeId}`, season: 1, number, title: episodeTitle,
        airdate: String(aired).slice(0, 10), runtime: Math.round((Number(episode?.duration) || 0) / 60), rating: Number(episode?.score) || 0,
        image: episode?.images?.jpg?.image_url || episode?.images?.webp?.image_url || "", description: clean(episode?.synopsis || ""), url,
        ref: { type: "episode", id: episodeId, title: episodeTitle, extra: { source: "tenrai", malId, anilistId: Number(media.id), series: title, number, url } }
      };
    }).filter(episode => episode.number > 0);
  };
  const anilistResponse = response => {
    if (!response?.data && response?.errors?.length) throw new Error(`AniList: ${response.errors.map(error => error.message).filter(Boolean).join("; ") || "request failed"}`);
    return response?.data || {};
  };
  const mapLimit = async (rows, limit, callback) => {
    const output = new Array(rows.length); let cursor = 0;
    const workers = Array.from({ length: Math.min(limit, rows.length) }, async () => {
      while (cursor < rows.length) { const index = cursor++; output[index] = await callback(rows[index], index); }
    });
    await Promise.all(workers); return output;
  };

  const isoMinutes = value => { const match = String(value || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?/); return match ? (Number(match[1]) || 0) * 60 + (Number(match[2]) || 0) : 0; };
  const ldJson = html => {
    for (const block of String(html || "").matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { const parsed = JSON.parse(block[1]); const hit = [].concat(parsed, parsed?.["@graph"] || []).find(row => row && /Movie|TVSeries|TVEpisode|TVSeason/i.test([].concat(row["@type"] || []).join(" "))); if (hit) return hit; } catch (_) {}
    }
    return null;
  };
  const ldJsonType = (html, wantedType) => {
    for (const block of String(html || "").matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const parsed = JSON.parse(block[1]), rows = [...[].concat(parsed), ...[].concat(parsed?.["@graph"] || [])];
        const match = rows.find(row => [].concat(row?.["@type"] || []).map(String).includes(wantedType));
        if (match) return match;
      } catch (_) {}
    }
    return null;
  };
  const structuredEpisodes = (value, inheritedSeason = 0) => {
    const rows = [];
    const visit = (node, parentSeason = inheritedSeason) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(row => visit(row, parentSeason)); return; }
      const types = [].concat(node["@type"] || []).map(String);
      const season = Number(node.seasonNumber || node.partOfSeason?.seasonNumber || String(node.url || node.sameAs || "").match(/\/s(\d{1,3})(?:\/|$)/i)?.[1] || String(node.name || node.partOfSeason?.name || "").match(/season\s+(\d+)/i)?.[1]) || parentSeason;
      if (types.includes("TVEpisode")) rows.push({ ...node, __seasonNumber: season });
      visit(node["@graph"], season); visit(node.containsSeason, season); visit(node.episode, season); visit(node.episodes, season); visit(node.hasPart, season);
    };
    visit(value);
    return unique(rows, row => row.url || `${row.episodeNumber}:${row.name}`);
  };
  const structuredSeasons = value => {
    const rows = [];
    const visit = node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if ([].concat(node["@type"] || []).map(String).includes("TVSeason")) rows.push(node);
      visit(node["@graph"]); visit(node.containsSeason);
    };
    visit(value);
    return unique(rows, row => row.url || row.seasonNumber || row.name);
  };
  const rtImage = value => typeof value === "string" ? value : value?.url || value?.contentUrl || "";
  const imdbNameUrl = person => {
    const candidates = [person?.url, person?.sameAs, person?.identifier, ...(Array.isArray(person?.sameAs) ? person.sameAs : [])];
    for (const candidate of candidates) {
      const value = typeof candidate === "object" ? candidate.value || candidate.url || "" : String(candidate || "");
      const id = value.match(/(?:^|\/)name\/(nm\d+)(?:[/?#]|$)/i)?.[1] || value.match(/^nm\d+$/i)?.[0];
      if (id) return `https://www.imdb.com/name/${id}/`;
    }
    return person?.name ? `https://www.imdb.com/find/?q=${encode(person.name)}` : "";
  };
  const rtScore = (html, kind) => Number(html.match(new RegExp(`${kind}[-_]?score\\s*=\\s*["'](\\d+)`, "i"))?.[1]) || 0;
  const rtEpisodeLinks = (html, seasonPath, seasonNumber) => {
    if (typeof DOMParser === "undefined") return [];
    try {
      const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
      const prefix = seasonPath.replace(/\/$/, "");
      return unique([...doc.querySelectorAll("a[href]")].flatMap(anchor => {
        let pathname = "";
        try { pathname = new URL(anchor.getAttribute("href"), "https://www.rottentomatoes.com").pathname; } catch (_) {}
        if (!pathname.startsWith(`${prefix}/e`)) return [];
        const number = Number(pathname.match(/\/e(\d+)/i)?.[1]);
        if (!number) return [];
        let card = anchor, title = "", copy = "";
        for (let depth = 0; card && depth < 7; depth++, card = card.parentElement) {
          const heading = card.querySelector("h2,h3,h4,h5,[data-qa*='episode-title'],[data-qa*='title']");
          const candidate = String(heading?.textContent || anchor.getAttribute("aria-label") || anchor.getAttribute("title") || "").trim();
          if (candidate && !/^details?$/i.test(candidate) && !/^episode\s*\d+$/i.test(candidate)) {
            title = candidate;
            copy = String(card.textContent || "").replace(/\s+/g, " ").trim();
            break;
          }
        }
        const score = Number(anchor.getAttribute("tomatometer-score") || anchor.closest("[tomatometer-score]")?.getAttribute("tomatometer-score")) || 0;
        const airdate = copy.match(/(?:aired|air date)\s*:?\s*([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/i)?.[1] || "";
        const name = title || `Episode ${number}`;
        return [{ id: pathname, season: seasonNumber, number, title: name, airdate, rating: score ? score / 10 : 0, description: "", image: anchor.querySelector("img")?.src || "", ref: { type: "episode", id: pathname, title: name, extra: { source: "rottentomatoes" } } }];
      }), row => row.id);
    } catch (_) { return []; }
  };
  // IMDb pages only list a few actors without roles and are often behind a bot check. The IMDb id is exact, so other
  // catalogues can be asked for the same title by that id: TVmaze (series, no key), then TMDB / OMDb when a key is saved.
  const imdbCounterpart = async (imdbId, category, s) => {
    if (category === "series") {
      try { const show = await get(`https://api.tvmaze.com/lookup/shows?imdb=${encode(imdbId)}`, { ...s, followRedirect: true }); if (show?.id) return { source: "tvmaze", id: String(show.id) }; } catch (_) {}
    }
    if (s.apiKeys?.tmdb?.trim()) {
      try {
        const found = await controller.tmdbGet(`/find/${encode(imdbId)}?external_source=imdb_id`, s);
        const row = category === "movie" ? found.movie_results?.[0] : found.tv_results?.[0];
        if (row?.id) return { source: "tmdb", id: String(row.id) };
      } catch (_) {}
    }
    if (s.apiKeys?.omdb?.trim()) return { source: "omdb", id: imdbId };
    return null;
  };
  // Kitsu credit rows ("media-characters", "staff") come with their anime / manga included; only anime can open in the app.
  const kitsuCredits = (response, roleOf) => {
    const media = new Map((response.included || []).filter(row => row.type === "anime").map(row => [row.id, row]));
    return unique((response.data || []).map(row => { const anime = media.get(row.relationships?.media?.data?.id); if (!anime) return null; const attrs = anime.attributes || {}, title = attrs.titles?.en || attrs.titles?.en_jp || attrs.canonicalTitle || "Anime"; return { id: anime.id, title, meta: [roleOf(row), String(attrs.startDate || "").slice(0, 4)].filter(Boolean).join(" · "), image: attrs.posterImage?.small || attrs.posterImage?.medium || "", ref: { type: "show", id: anime.id, title, extra: { source: "kitsu", category: attrs.subtype === "movie" ? "movie" : "series" } } }; }).filter(Boolean), row => row.id);
  };
  const loaders = {
    // ---- TVmaze: series ----
    tvmaze: async (item, s) => {
      const embeds = s.background ? "episodes&seasons&akas" : "episodes&cast&seasons&crew&akas&images";
      const show = await get(`https://api.tvmaze.com/shows/${encode(item.providerId)}?embed[]=${embeds.replace(/&/g, "&embed[]=")}`, s);
      const eps = show._embedded?.episodes || [], cast = show._embedded?.cast || [], seasons = show._embedded?.seasons || [], crew = show._embedded?.crew || [], akas = show._embedded?.akas || [], images = show._embedded?.images || [];
      const schedule = [(show.schedule?.days || []).join(", "), show.schedule?.time].filter(Boolean).join(" at ");
      const network = show.network?.name || show.webChannel?.name;
      const country = show.network?.country?.name || show.webChannel?.country?.name;
      const externals = show.externals || {};
      const links = [];
      if (show.officialSite) links.push({ label: "Official site", url: show.officialSite });
      links.push({ label: "TVmaze", url: show.url });
      if (externals.imdb) links.push({ label: "IMDb", url: `https://www.imdb.com/title/${externals.imdb}/` });
      if (externals.thetvdb) links.push({ label: "TheTVDB", url: `https://thetvdb.com/?tab=series&id=${externals.thetvdb}` });
      const seasonInfo = Object.fromEntries(seasons.map(row => [row.number, { image: row.image?.medium || row.image?.original || "", name: row.name || "", premiere: row.premiereDate, end: row.endDate }]));
      const episodeItems = eps.slice(0, 1200).map(ep => ({
        id: ep.id, season: ep.season || 1, number: ep.number, title: ep.name || "Episode", airdate: ep.airdate, runtime: ep.runtime, rating: ep.rating?.average || 0,
        image: ep.image?.medium || ep.image?.original || "", description: clean(ep.summary), url: ep.url, ref: { type: "episode", id: ep.id, title: ep.name }
      }));
      const personCard = (person, meta) => ({ title: person?.name, meta, image: person?.image?.medium || person?.image?.original || "", url: person?.url, ref: person?.id ? { type: "person", id: person.id, title: person.name } : null });
      const castItems = unique(cast, row => `${row.person?.id}:${row.character?.id}`).slice(0, 40).map(row => personCard(row.person, row.character?.name ? `as ${row.character.name}` : ""));
      const characterItems = unique(cast, row => row.character?.id).slice(0, 40).map(row => ({ title: row.character?.name, meta: row.person?.name ? `played by ${row.person.name}` : "", image: row.character?.image?.medium || row.character?.image?.original || "", url: row.character?.url, ref: { type: "character", id: row.character.id, title: row.character.name, extra: { person: row.person ? { id: row.person.id, name: row.person.name, image: row.person.image?.medium } : null, show: { id: show.id, name: show.name, image: show.image?.medium } } } }));
      const staffItems = unique(crew, row => `${row.person?.id}:${row.type}`).slice(0, 40).map(row => personCard(row.person, row.type));
      const shots = images.filter(row => row.type === "background" || row.type === "banner" || row.type === "typography").slice(0, 24).map((row, index) => ({ title: row.type === "background" ? `Background ${index + 1}` : row.type, image: row.resolutions?.original?.url || row.resolutions?.medium?.url }));
      const posters = images.filter(row => row.type === "poster").slice(0, 12).map((row, index) => ({ title: `Poster ${index + 1}`, image: row.resolutions?.original?.url || row.resolutions?.medium?.url }));
      // TVmaze has no recommendations endpoint: rank recently listed shows that share genres with this one.
      const alsoLike = async () => {
        const genres = new Set(show.genres || []); if (!genres.size) return [];
        const pages = await Promise.all([0, 1, 2, 3].map(page => get(`https://api.tvmaze.com/shows?page=${page}`, s).catch(() => [])));
        return pages.flat().filter(row => row?.id && row.id !== show.id && row.image && (row.genres || []).some(genre => genres.has(genre)))
          .map(row => ({ row, score: (row.genres || []).filter(genre => genres.has(genre)).length * 10 + (row.rating?.average || 0) + (row.weight || 0) / 100 }))
          .sort((a, b) => b.score - a.score).slice(0, 14).map(({ row }) => ({ title: row.name, meta: [row.premiered?.slice(0, 4), row.rating?.average ? `★ ${row.rating.average}` : ""].filter(Boolean).join(" · "), image: row.image?.medium || row.image?.original, url: row.url, ref: { type: "show", id: row.id, title: row.name } }));
      };
      const similar = s.background || s.librarySync ? [] : await alsoLike().catch(() => []);
      return details("tvmaze", item, {
        title: show.name, description: show.summary, image: show.image?.original || show.image?.medium, landscapeImage: images.find(row => row.type === "background")?.resolutions?.original?.url, year: show.premiered?.slice(0, 4), rating: show.rating?.average, url: show.url, goal: eps.length,
        links, tags: show.genres, watch: { runtimeMinutes: show.runtime || show.averageRuntime || 0, episodeCount: eps.length, seasonCount: seasons.length },
        sections: [
          { title: "Screenshots", kind: "gallery", items: shots },
          { title: "Episode ratings", kind: "ratings", items: episodeItems.filter(ep => ep.number).map(ep => ({ id: ep.id, season: ep.season, number: ep.number, title: ep.title, rating: ep.rating, ref: ep.ref })) },
          { title: "Cast", kind: "carousel", items: castItems },
          { title: "Characters", kind: "carousel", items: characterItems },
          { title: "Staff", kind: "carousel", items: staffItems },
          { title: `Episode guide (${eps.length})`, kind: "episodes", seasons: seasonInfo, items: episodeItems },
          { title: "Posters", kind: "gallery", items: posters },
          { title: "You might also like", kind: "carousel", items: similar }
        ],
        fields: [["Type", show.type], ["Genres", show.genres], ["Status", show.status], ["Network", network], ["Country", country], ["Premiered", show.premiered], ["Ended", show.ended], ["Schedule", schedule], ["Runtime", show.runtime || show.averageRuntime ? `${show.runtime || show.averageRuntime} min` : ""], ["Language", show.language], ["Also known as", unique(akas, row => row.name).map(row => row.name).slice(0, 8)], ["Seasons", seasons.length || ""], ["Episodes", eps.length || ""], ["TVmaze rating", show.rating?.average]].map(([label, value]) => ({ label, value }))
      });
    },

    // ---- AniList: anime series and movies ----
    anilist: async (item, s) => {
      const detailSections = s.background ? "" : "staff(perPage:6){edges{role node{id name{full} image{medium} siteUrl}}} characters(perPage:10,sort:ROLE){edges{role voiceActors(language:JAPANESE){id name{full} image{medium} siteUrl} node{id name{full} image{medium} siteUrl}}} relations{edges{relationType node{id title{english romaji}format startDate{year}coverImage{medium}siteUrl}}} recommendations(perPage:10,sort:RATING_DESC){nodes{mediaRecommendation{id title{english romaji}format startDate{year}coverImage{medium}siteUrl}}} trailer{site id}";
      const query = `query($id:Int){Media(id:$id,type:ANIME){id idMal title{romaji english native} synonyms description coverImage{extraLarge large} bannerImage startDate{year month day} endDate{year month day} format status episodes duration source season seasonYear averageScore popularity favourites genres tags{name rank isMediaSpoiler} siteUrl studios(isMain:true){nodes{name}} ${detailSections} externalLinks{site url} isAdult}}`;
      const response = await get("https://graphql.anilist.co", { ...s, method: "POST", headers: POST_JSON, body: JSON.stringify({ query, variables: { id: Number(item.providerId) } }) });
      const m = anilistResponse(response).Media; if (!m) throw new Error("AniList could not load this title.");
      const title = m.title?.english || m.title?.romaji || item.title;
      const date = d => d?.year ? [d.year, String(d.month || 1).padStart(2, "0"), String(d.day || 1).padStart(2, "0")].join("-") : "";
      const studio = (m.studios?.nodes || []).map(node => node.name);
      const card = node => { const category = node?.format === "MOVIE" ? "movie" : "series", title = node?.title?.english || node?.title?.romaji; return { id: node?.id, title, meta: [node?.format, node?.startDate?.year].filter(Boolean).join(" · "), image: node?.coverImage?.medium || "", url: node?.siteUrl, ref: node?.id ? { type: "show", id: node.id, title, extra: { source: "anilist", category } } : null }; };
      const people = (edges, entity) => (edges || []).map(edge => ({ title: edge.node?.name?.full, meta: edge.role ? String(edge.role).toLowerCase().replace(/_/g, " ") : "", image: edge.node?.image?.medium || "", url: edge.node?.siteUrl, ref: edge.node?.id ? { type: "person", id: `anilist-${entity}:${edge.node.id}`, title: edge.node.name?.full, extra: { source: "anilist", entity, role: edge.role || "" } } : null }));
      const voiceActors = unique((m.characters?.edges || []).flatMap(edge => (edge.voiceActors || []).map(person => ({ person, role: "Voice actor" }))), row => row.person?.id).map(({ person, role }) => ({ title: person?.name?.full, meta: role, image: person?.image?.medium || "", url: person?.siteUrl, ref: person?.id ? { type: "person", id: `anilist-staff:${person.id}`, title: person.name?.full, extra: { source: "anilist", entity: "staff", role } } : null }));
      const links = [{ label: "AniList", url: m.siteUrl }, ...(m.externalLinks || []).slice(0, 5).map(link => ({ label: link.site, url: link.url }))];
      if (m.trailer?.site === "youtube" && m.trailer.id) links.push({ label: "Trailer", url: `https://www.youtube.com/watch?v=${m.trailer.id}` });
      const isMovie = m.format === "MOVIE";
      let episodeItems = [], seasonInfo = {};
      if (!isMovie) {
        try {
          episodeItems = await animeEpisodeGuide(m, title, s);
          if (episodeItems.length) seasonInfo = { 1: { name: "Episodes" } };
        } catch (_) { /* Fall back to a matching TVmaze guide below. */ }
        if (!episodeItems.length) try {
          const normalizeTitle = value => String(value || "").normalize("NFKD").toLocaleLowerCase().replace(/[\p{M}\p{P}\p{S}\p{Z}]+/gu, "");
          const aliases = [...new Set([m.title?.english, m.title?.romaji, m.title?.native, item.title, ...(m.synonyms || [])]
            .map(value => String(value || "").trim()).filter(value => value && normalizeTitle(value)))].slice(0, 6);
          const candidates = new Map();
          for (let aliasIndex = 0; aliasIndex < aliases.length; aliasIndex++) {
            const alias = aliases[aliasIndex];
            let results;
            try { results = await get(`https://api.tvmaze.com/search/shows?q=${encode(alias)}`, s); }
            catch (error) {
              if (Number(error?.status) && Number(error.status) < 500 && Number(error.status) !== 429) break;
              await new Promise(resolve => setTimeout(resolve, 350));
              try { results = await get(`https://api.tvmaze.com/search/shows?q=${encode(alias)}`, s); }
              catch (_) { break; }
            }
            for (const row of Array.isArray(results) ? results : []) {
              const show = row?.show, showName = normalizeTitle(show?.name);
              if (!show?.id || !showName || showName !== normalizeTitle(alias)) continue;
              const year = String(show.premiered || "").slice(0, 4), expectedYear = String(m.startDate?.year || "");
              const candidate = { show, aliasIndex, yearMatch: Boolean(expectedYear && year === expectedYear), hasYearConflict: Boolean(expectedYear && year && year !== expectedYear) };
              const previous = candidates.get(String(show.id));
              if (!previous || candidate.yearMatch && !previous.yearMatch || candidate.aliasIndex < previous.aliasIndex) candidates.set(String(show.id), candidate);
            }
            const matchedYear = [...candidates.values()].filter(candidate => candidate.yearMatch);
            if (m.startDate?.year ? matchedYear.length === 1 : candidates.size === 1) break;
          }
          const exact = [...candidates.values()];
          const yearMatches = exact.filter(candidate => candidate.yearMatch);
          const pool = yearMatches.length ? yearMatches : exact.filter(candidate => !candidate.hasYearConflict);
          pool.sort((left, right) => left.aliasIndex - right.aliasIndex);
          const match = pool.length === 1 || (pool.length > 1 && pool[0].aliasIndex < pool[1].aliasIndex) ? pool[0]?.show : null;
          if (match?.id) {
            const show = await get(`https://api.tvmaze.com/shows/${encode(match.id)}?embed[]=episodes&embed[]=seasons`, s);
            const episodes = show._embedded?.episodes || [], seasonRows = show._embedded?.seasons || [];
            if (!episodeItems.length) {
              episodeItems = episodes.slice(0, 1200).map(ep => ({ id: ep.id, season: Number(ep.season) || 1, number: Number(ep.number) || 0, title: ep.name || `Episode ${ep.number}`, airdate: ep.airdate || "", runtime: Number(ep.runtime) || 0, rating: Number(ep.rating?.average) || 0, image: ep.image?.original || ep.image?.medium || "", description: clean(ep.summary || ""), ref: { type: "episode", id: ep.id, title: ep.name || `Episode ${ep.number}` } })).filter(ep => ep.number > 0);
              seasonInfo = Object.fromEntries(seasonRows.map(row => [Number(row.number) || 1, { name: row.name || `Season ${row.number}`, premiere: row.premiereDate || "", end: row.endDate || "" }]));
              if (!Object.keys(seasonInfo).length) seasonInfo = Object.fromEntries([...new Set(episodeItems.map(ep => ep.season))].map(number => [number, { name: `Season ${number}` }]));
            }
          }
        } catch (_) {}
      }
      return details("anilist", item, {
        title, description: m.description, image: m.coverImage?.extraLarge || m.coverImage?.large, landscapeImage: m.bannerImage, year: m.startDate?.year, rating: m.averageScore ? m.averageScore / 10 : 0, url: m.siteUrl, goal: isMovie ? 0 : (episodeItems.length || m.episodes || 0),
        trailer: m.trailer?.site === "youtube" && m.trailer.id ? { url: `https://www.youtube.com/watch?v=${m.trailer.id}`, title: "Official trailer", image: `https://img.youtube.com/vi/${m.trailer.id}/hqdefault.jpg` } : null,
        links, tags: [...(m.genres || []), ...(m.tags || []).filter(tag => !tag.isMediaSpoiler && tag.rank >= 60).map(tag => tag.name)].slice(0, 16), badge: m.isAdult ? "Adult" : "",
        watch: { runtimeMinutes: m.duration || 0, episodeCount: isMovie ? 0 : (episodeItems.length || m.episodes || 0), seasonCount: Object.keys(seasonInfo).length },
        sections: [
          ...(voiceActors.length ? [{ title: "Cast", kind: "carousel", items: voiceActors }] : []),
          { title: "Characters", kind: "carousel", items: people(m.characters?.edges, "character") },
          { title: "Staff", kind: "carousel", items: people(m.staff?.edges, "staff") },
          { title: "Related", kind: "carousel", items: (m.relations?.edges || []).map(edge => ({ ...card(edge.node), meta: [String(edge.relationType).toLowerCase().replace(/_/g, " "), edge.node?.startDate?.year].filter(Boolean).join(" · ") })) },
          { title: "You might also like", kind: "carousel", items: (m.recommendations?.nodes || []).map(node => card(node.mediaRecommendation)).filter(row => row.title) },
          ...(episodeItems.length ? [{ title: `Episode guide (${episodeItems.length})`, kind: "episodes", seasons: seasonInfo, items: episodeItems }, { title: "Episode ratings", kind: "ratings", items: episodeItems.map(ep => ({ id: ep.id, season: ep.season, number: ep.number, title: ep.title, rating: ep.rating, ref: ep.ref })) }] : [])
        ],
        fields: [["Format", m.format], ["Status", m.status ? String(m.status).toLowerCase().replace(/_/g, " ") : ""], ["Genres", m.genres], ["Released", date(m.startDate)], ["Ended", date(m.endDate)], ["Season", m.season ? `${String(m.season).toLowerCase()} ${m.seasonYear || ""}`.trim() : ""], ["Studio", studio], ["Source", m.source ? String(m.source).toLowerCase().replace(/_/g, " ") : ""], ["Episodes", isMovie ? "" : m.episodes], ["Runtime", m.duration ? `${m.duration} min${isMovie ? "" : " per episode"}` : ""], ["Score", m.averageScore ? `${m.averageScore}/100` : ""], ["Popularity", m.popularity ? m.popularity.toLocaleString() : ""], ["Favourites", m.favourites ? m.favourites.toLocaleString() : ""], ["Also known as", unique([m.title?.native, m.title?.romaji, ...(m.synonyms || [])].filter(name => name && name !== title), name => name.toLowerCase()).slice(0, 6)]].map(([label, value]) => ({ label, value }))
      });
    },

    // ---- MyAnimeList through Tenrai ----
    jikan: async (item, s) => {
      // When Tenrai cannot be reached, load the same MyAnimeList title from AniList (by MAL id).
      let first;
      try { first = await jikanGet(`https://api.tenrai.org/v1/anime/${encode(item.providerId)}/full`, s); }
      catch (error) {
        if (error?.status && Number(error.status) < 500) throw error;
        const lookup = await get("https://graphql.anilist.co", { ...s, method: "POST", headers: POST_JSON, body: JSON.stringify({ query: "query($m:Int){Media(idMal:$m,type:ANIME){id}}", variables: { m: Number(item.providerId) } }) }).catch(() => null);
        const anilistId = lookup?.data?.Media?.id;
        if (!anilistId) throw new Error(`MyAnimeList (Tenrai) is unreachable from this network (${String(error?.message || error).slice(0, 120)}) and AniList has no copy of this title. Try again later or switch the title's source.`);
        const alt = await loaders.anilist({ ...item, metadataSource: "anilist", providerId: String(anilistId) }, s);
        const links = [{ label: "MyAnimeList", url: `https://myanimelist.net/anime/${encode(item.providerId)}` }, ...(alt.links || [])];
        return { ...alt, links, url: `https://myanimelist.net/anime/${encode(item.providerId)}`, source: "MyAnimeList (via AniList)", facts: { ...alt.facts, source: "jikan" } };
      }
      const id = encode(item.providerId), response = first, anime = response.data;
      if (!anime) throw new Error("Tenrai could not load this anime.");
      const title = anime.title_english || anime.title || item.title || "Anime";
      const [characterResponse, episodeResponse, staffResponse, pictureResponse, recommendationResponse] = s.background ? [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }] : await Promise.all([
        jikanGet(`https://api.tenrai.org/v1/anime/${id}/characters`, s).catch(() => ({ data: [] })),
        item.category === "series" ? jikanEpisodes(id, s).then(data => ({ data })) : Promise.resolve({ data: [] }),
        jikanGet(`https://api.tenrai.org/v1/anime/${id}/staff`, s).catch(() => ({ data: [] })),
        jikanGet(`https://api.tenrai.org/v1/anime/${id}/pictures`, s).catch(() => ({ data: [] })),
        jikanGet(`https://api.tenrai.org/v1/anime/${id}/recommendations`, s).catch(() => ({ data: [] }))
      ]);
      const staffItems = (staffResponse.data || []).slice(0, 40).map(row => ({ title: row.person?.name || "Staff", meta: (row.positions || []).join(", "), image: row.person?.images?.jpg?.image_url || "", url: row.person?.url, ref: row.person?.mal_id ? { type: "person", id: `jikan-person:${row.person.mal_id}`, title: row.person.name, extra: { source: "jikan" } } : null }));
      const pictureItems = (pictureResponse.data || []).slice(0, 30).map((row, index) => ({ title: `Picture ${index + 1}`, image: row.webp?.large_image_url || row.jpg?.large_image_url || row.jpg?.image_url || "" })).filter(row => row.image);
      const similarItems = (recommendationResponse.data || []).slice(0, 20).map(row => row.entry).filter(entry => entry?.mal_id).map(entry => ({ id: entry.mal_id, title: entry.title, image: entry.images?.webp?.large_image_url || entry.images?.jpg?.image_url || "", ref: { type: "show", id: entry.mal_id, title: entry.title, extra: { source: "jikan", category: item.category } } }));
      const characters = (characterResponse.data || []).slice(0, 60);
      const characterItems = characters.map(row => ({ title: row.character?.name || "Character", meta: row.role || "", image: row.character?.images?.webp?.image_url || row.character?.images?.jpg?.image_url || "", url: row.character?.url, ref: row.character?.mal_id ? { type: "character", id: `jikan-character:${row.character.mal_id}`, title: row.character.name, extra: { source: "jikan" } } : null }));
      const voiceActors = unique(characters.flatMap(row => (row.voice_actors || []).map(actor => ({ actor, character: row.character?.name }))), row => row.actor.person?.mal_id).slice(0, 60).map(({ actor, character }) => ({ title: actor.person?.name || "Voice actor", meta: [actor.language, character ? `as ${character}` : ""].filter(Boolean).join(" · "), image: actor.person?.images?.jpg?.image_url || actor.person?.images?.webp?.image_url || "", url: actor.person?.url, ref: actor.person?.mal_id ? { type: "person", id: `jikan-person:${actor.person.mal_id}`, title: actor.person.name, extra: { source: "jikan" } } : null }));
      const episodes = (episodeResponse.data || []).map((ep, index) => {
        const number = Number(ep.mal_id) || index + 1, name = ep.title || ep.title_romanji || ep.title_japanese || `Episode ${index + 1}`;
        return { id: `jikan-episode:${id}:${number}`, season: 1, number: index + 1, title: name, airdate: ep.aired?.from || "", rating: Number(ep.score) || 0, description: clean(ep.synopsis), image: "", ref: { type: "episode", id: number, title: name, extra: { source: "jikan", animeId: id, number: index + 1, series: title, category: item.category } } };
      });
      const genres = [...(anime.genres || []), ...(anime.themes || [])].map(row => row.name).filter(Boolean);
      const image = anime.images?.webp?.large_image_url || anime.images?.jpg?.large_image_url || "";
      const episodeCount = Number(anime.episodes) || episodes.length;
      const fields = [["Format", anime.type], ["Genres", (anime.genres || []).map(row => row.name)], ["Themes", (anime.themes || []).map(row => row.name)], ["Status", anime.status], ["Aired", anime.aired?.string], ["Season", anime.season], ["Year", anime.year], ["Source", anime.source], ["Studios", (anime.studios || []).map(row => row.name)], ["Producers", (anime.producers || []).map(row => row.name)], ["Episodes", anime.episodes], ["Duration", anime.duration], ["Rating", anime.rating], ["Rank", anime.rank], ["Popularity", anime.popularity], ["Members", anime.members]].map(([label, value]) => ({ label, value }));
      return details("jikan", item, { title, description: anime.synopsis, image, year: anime.year || String(anime.aired?.from || "").slice(0, 4), rating: Number(anime.score) || 0, goal: item.category === "series" ? episodeCount : 0, url: anime.url, tags: genres, links: [{ label: "MyAnimeList", url: anime.url }], watch: { runtimeMinutes: numberFrom(String(anime.duration || "").replace(/(\d+)\s*hr\.?\s*(\d+)?\s*min\.?/i, (_, h, m) => String(Number(h) * 60 + Number(m || 0)))), episodeCount: item.category === "series" ? episodeCount : 0, seasonCount: item.category === "series" && episodeCount ? 1 : 0 }, fields,
        sections: [
          { title: "Cast", kind: "carousel", items: voiceActors },
          { title: "Characters", kind: "carousel", items: characterItems },
          { title: "Staff", kind: "carousel", items: staffItems },
          { title: "Pictures", kind: "gallery", items: pictureItems },
          ...(episodes.length ? [{ title: `Episode guide (${episodeCount || episodes.length})`, kind: "episodes", seasons: { 1: { name: "Episodes" } }, items: episodes }, { title: "Episode ratings", kind: "ratings", items: episodes.map(({ id, season, number, title, rating, ref }) => ({ id, season, number, title, rating, ref })) }] : []),
          { title: "You might also like", kind: "carousel", items: similarItems }
        ] });
    },

    // ---- Kitsu anime catalogue ----
    kitsu: async (item, s) => {
      const id = encode(item.providerId), include = s.background ? "" : "?include=characters.character,staff.person", response = await get(`https://kitsu.io/api/edge/anime/${id}${include}`, s), anime = response.data;
      if (!anime) throw new Error("Kitsu could not load this anime.");
      const attributes = anime.attributes || {}, poster = attributes.posterImage || {}, title = attributes.titles?.en || attributes.titles?.en_jp || attributes.canonicalTitle || item.title || "Anime";
      let episodeRows = [];
      if (item.category === "series" && !s.background) {
        try {
          let next = `https://kitsu.io/api/edge/anime/${id}/episodes?page[limit]=20&page[offset]=0&sort=number`;
          const visitedPages = new Set();
          while (next && !visitedPages.has(next)) {
            visitedPages.add(next);
            const page = await get(next, s);
            episodeRows.push(...(page.data || []));
            const nextUrl = page.links?.next ? new URL(page.links.next, next) : null;
            next = nextUrl?.hostname === "kitsu.io" ? nextUrl.href : "";
          }
        } catch (_) { /* Keep the episodes already loaded from earlier pages. */ }
      }
      const episodes = episodeRows.map((row, index) => {
        const ep = row.attributes || {}, number = Number(ep.number) || index + 1, name = ep.canonicalTitle || ep.titles?.en || `Episode ${number}`;
        return { id: `kitsu-episode:${row.id}`, season: 1, number, title: name, airdate: ep.airDate || "", image: ep.thumbnail?.original || ep.thumbnail?.large || "", description: clean(ep.synopsis || ep.description), ref: { type: "episode", id: row.id, title: name, extra: { source: "kitsu", animeId: id, number, series: title, category: item.category } } };
      });
      let genreRows = [];
      if (!s.background) try { const genres = await get(`https://kitsu.io/api/edge/anime/${id}/genres?page[limit]=20`, s); genreRows = (genres.data || []).map(row => row.attributes?.name).filter(Boolean); } catch (_) {}
      const included = response.included || [];
      // Kitsu joins media to people through "mediaCharacters" / "mediaStaff" rows; the character and person are the included
      // records those rows point to, and the join row carries the role (main / supporting, producer / director ...).
      const byKey = new Map(included.map(row => [`${row.type}:${row.id}`, row]));
      const characterItems = included.filter(row => row.type === "mediaCharacters").slice(0, 60).map(row => {
        const character = byKey.get(`characters:${row.relationships?.character?.data?.id}`); if (!character) return null;
        const role = row.attributes?.role ? String(row.attributes.role).replace(/^./, c => c.toUpperCase()) : "";
        return { title: character.attributes?.name || "Character", meta: role, image: character.attributes?.image?.original || character.attributes?.image?.large || "", ref: { type: "character", id: `kitsu-character:${character.id}`, title: character.attributes?.name || "Character", extra: { source: "kitsu" } } };
      }).filter(Boolean);
      const staffItems = included.filter(row => row.type === "mediaStaff").slice(0, 60).map(row => {
        const person = byKey.get(`people:${row.relationships?.person?.data?.id}`); if (!person) return null;
        return { title: person.attributes?.name || "Staff", meta: row.attributes?.role || "", image: person.attributes?.image?.original || person.attributes?.image?.large || "", ref: { type: "person", id: `kitsu-person:${person.id}`, title: person.attributes?.name || "Staff", extra: { source: "kitsu" } } };
      }).filter(Boolean);
      const rating = Number(attributes.averageRating) / 10 || 0, image = poster.large || poster.medium || poster.small || "";
      const episodeCount = Number(attributes.episodeCount) || episodes.length;
      const fields = [["Format", attributes.subtype], ["Genres", genreRows], ["Status", attributes.status], ["Aired", [attributes.startDate, attributes.endDate].filter(Boolean).join(" – ")], ["Season", attributes.season], ["Episodes", attributes.episodeCount], ["Episode length", attributes.episodeLength ? `${attributes.episodeLength} min` : ""], ["Age rating", attributes.ageRating], ["Age guide", attributes.ageRatingGuide], ["Popularity", attributes.userCount], ["Favorites", attributes.favoritesCount]].map(([label, value]) => ({ label, value }));
      return details("kitsu", item, { title, description: attributes.synopsis || attributes.description, image, year: String(attributes.startDate || "").slice(0, 4), rating, goal: item.category === "series" ? episodeCount : 0, url: `https://kitsu.io/anime/${attributes.slug || id}`, tags: genreRows, links: [{ label: "Kitsu", url: `https://kitsu.io/anime/${attributes.slug || id}` }], watch: { runtimeMinutes: Number(attributes.episodeLength) || 0, episodeCount: item.category === "series" ? episodeCount : 0, seasonCount: item.category === "series" && episodeCount ? 1 : 0 }, fields,
        sections: [
          { title: "Staff", kind: "carousel", items: staffItems },
          { title: "Characters", kind: "carousel", items: characterItems },
          { title: `Episode guide (${episodeCount || episodes.length})`, kind: "episodes", seasons: { 1: { name: "Episodes" } }, items: episodes }
        ] });
    },

    // ---- TMDB: movies and series (needs a key) ----
    tmdb: async (item, s) => {
      const kind = item.category === "movie" ? "movie" : "tv";
      const append = s.background
        ? kind === "movie" ? "external_ids,release_dates" : "external_ids,content_ratings"
        : kind === "movie" ? "credits,images,recommendations,external_ids,videos,keywords,release_dates" : "credits,images,recommendations,external_ids,videos,keywords,content_ratings";
      const d = await controller.tmdbGet(`/${kind}/${encode(item.providerId)}?append_to_response=${append}`, s);
      const img = (path, size = "w500") => path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
      const people = (d.credits?.cast || []).slice(0, 80).map(row => ({ title: row.name, meta: row.character ? `as ${row.character}` : "", image: img(row.profile_path, "w185"), url: `https://www.themoviedb.org/person/${row.id}`, ref: { type: "person", id: `tmdb:${row.id}`, title: row.name } }));
      // Big films list hundreds of crew: keep the key roles first and cap the rest so records and the Staff rail stay small.
      const crewRank = job => { const index = ["Director", "Creator", "Writer", "Screenplay", "Story", "Producer", "Executive Producer", "Director of Photography", "Original Music Composer", "Editor", "Production Design", "Costume Design"].indexOf(job); return index < 0 ? 99 : index; };
      const crew = unique(d.credits?.crew || [], row => `${row.id}:${row.job}`).sort((a, b) => crewRank(a.job) - crewRank(b.job)).slice(0, 60).map(row => ({ title: row.name, meta: row.job, image: img(row.profile_path, "w185"), url: `https://www.themoviedb.org/person/${row.id}`, ref: { type: "person", id: `tmdb:${row.id}`, title: row.name } }));
      const imageRows = rows => rows.map((row, index) => ({ title: `Image ${index + 1}`, image: img(row.file_path, "w780"), imageType: row.iso_639_1 ? "localized" : "original", language: row.iso_639_1 || "" }));
      const shots = imageRows(d.images?.backdrops || []), posters = imageRows(d.images?.posters || []), logos = imageRows(d.images?.logos || []);
      // TMDB has no character endpoint: the character page is built from the credit itself (who plays them, which title) and links to the actor.
      const characters = unique((d.credits?.cast || []).filter(row => row.character), row => `${row.character}:${row.id}`).slice(0, 80).map(row => ({ title: row.character, meta: row.name ? `played by ${row.name}` : "", image: img(row.profile_path, "w185"), ref: { type: "character", id: `tmdb-character:${d.id}:${row.id}`, title: row.character, extra: { source: "tmdb", image: img(row.profile_path, "w342"), actor: { id: row.id, name: row.name }, show: { id: d.id, title: d.title || d.name, image: img(d.poster_path, "w342"), category: kind === "movie" ? "movie" : "series" } } } }));
      // Season 0 is TMDB's optional specials bucket. Its season endpoint commonly
      // returns 404 even while the parent series is valid, so leave it out here.
      const seasonRows = (d.seasons || []).filter(row => Number(row.season_number) > 0);
      const seasonData = kind === "tv" ? await mapLimit(seasonRows, 4, async row => {
        try { return [row.season_number, await controller.tmdbGet(`/tv/${encode(item.providerId)}/season/${encode(row.season_number)}`, s)]; }
        catch (error) {
          if (Number(error?.status) === 404) return [row.season_number, null];
          return [row.season_number, { _fetchError: String(error?.message || error) }];
        }
      }) : [];
      const failedSeason = seasonData.find(([, season]) => season?._fetchError);
      if (failedSeason) throw new Error(`TMDB could not load season ${failedSeason[0]}: ${failedSeason[1]._fetchError}`);
      const seasonDetails = Object.fromEntries(seasonData.filter(([, season]) => season));
      const recommendationPages = s.background ? 0 : Number(d.recommendations?.total_pages) || 1;
      // The detail UI only needs a short suggestions shelf. Fetching every page can fan out
      // hundreds of requests and block a title refresh without adding useful detail data.
      const additionalRecommendationPages = recommendationPages > 1 ? await mapLimit(Array.from({ length: Math.min(recommendationPages, 3) - 1 }, (_, index) => index + 2), 3, async page => {
        try { return await controller.tmdbGet(`/${kind}/${encode(item.providerId)}/recommendations?page=${page}`, s); }
        catch (error) { return { page, error: String(error?.message || error) }; }
      }) : [];
      const recommendationData = s.background ? [] : [d.recommendations, ...additionalRecommendationPages];
      const recommendationRows = recommendationData.flatMap(page => page?.results || []);
      // The other films of a TMDB collection, so the ones missing from the library are visible.
      let collection = [];
      if (d.belongs_to_collection?.id && !s.background) try {
        const set = await controller.tmdbGet(`/collection/${encode(d.belongs_to_collection.id)}`, s);
        collection = (set.parts || []).slice().sort((a, b) => String(a.release_date || "9999").localeCompare(String(b.release_date || "9999")))
          .map(row => ({ id: row.id, title: row.title, meta: String(row.release_date || "").slice(0, 4), image: img(row.poster_path, "w342"), url: `https://www.themoviedb.org/movie/${row.id}`, ref: { type: "show", id: row.id, source: "tmdb", category: "movie" } }));
      } catch (_) {}
      const similar = unique(recommendationRows, row => row.id).slice(0, 40).map(row => { const title = row.title || row.name, category = kind === "movie" ? "movie" : "series"; return { id: row.id, title, meta: String(row.release_date || row.first_air_date || "").slice(0, 4), image: img(row.poster_path, "w342"), url: `https://www.themoviedb.org/${kind}/${row.id}`, ref: { type: "show", id: row.id, title, extra: { source: "tmdb", category } } }; });
      const episodeRows = seasonRows.flatMap(season => (seasonDetails[season.season_number]?.episodes || []).map(ep => ({
        id: `tmdb-${d.id}-s${ep.season_number ?? season.season_number}-e${ep.episode_number}`,
        season: Number(ep.season_number ?? season.season_number), number: Number(ep.episode_number) || 0,
        title: ep.name || `Episode ${ep.episode_number}`, airdate: ep.air_date || "", runtime: Number(ep.runtime) || 0,
        rating: Number(ep.vote_average) || 0, image: img(ep.still_path, "w500"), description: ep.overview || "",
        ref: { type: "episode", id: `tmdb-episode:${d.id}:${Number(ep.season_number ?? season.season_number)}:${Number(ep.episode_number)}`, title: ep.name || `Episode ${ep.episode_number}`, extra: { source: "tmdb", showId: d.id, season: Number(ep.season_number ?? season.season_number), episode: Number(ep.episode_number) } }
      })).filter(ep => ep.number > 0)).sort((a, b) => a.season - b.season || a.number - b.number);
      const episodeRaw = Object.values(seasonDetails).flatMap(season => season?.episodes || []);
      const seasons = seasonRows.map(row => ({ title: row.name, meta: [row.episode_count ? `${row.episode_count} episodes` : "", String(row.air_date || "").slice(0, 4)].filter(Boolean).join(" · "), image: img(row.poster_path, "w342"), ref: { type: "season", id: `tmdb-season:${d.id}:${row.season_number}`, title: row.name, extra: { previewOnly: true, source: "TMDB", image: img(row.poster_path, "w342"), role: [row.episode_count ? `${row.episode_count} episodes` : "", String(row.air_date || "").slice(0, 4)].filter(Boolean).join(" · ") } } }));
      const trailer = (d.videos?.results || []).find(row => row.site === "YouTube" && /trailer/i.test(row.type));
      const links = [{ label: "TMDB", url: `https://www.themoviedb.org/${kind}/${d.id}` }];
      if (d.external_ids?.imdb_id) links.push({ label: "IMDb", url: `https://www.imdb.com/title/${d.external_ids.imdb_id}/` });
      if (d.homepage) links.push({ label: "Official site", url: d.homepage });
      if (trailer) links.push({ label: "Trailer", url: `https://www.youtube.com/watch?v=${trailer.key}` });
      // Newer TMDB series often leave episode_run_time empty: fall back to the latest episode, then the median of the guide.
      const episodeRuntimes = episodeRows.map(row => row.runtime).filter(value => value > 0).sort((a, b) => a - b);
      const runtime = d.runtime || d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || d.next_episode_to_air?.runtime || episodeRuntimes[Math.floor(episodeRuntimes.length / 2)] || 0;
      const tmdbKeywords = (d.keywords?.keywords || d.keywords?.results || []).map(row => row.name).filter(Boolean);
      const releaseCertifications = (d.release_dates?.results || []).flatMap(country => (country.release_dates || []).map(entry => entry.certification).filter(Boolean));
      const contentCertifications = (d.content_ratings?.results || []).map(row => row.rating).filter(Boolean);
      return details("tmdb", item, {
        title: d.title || d.name, description: d.overview, trailer: trailer ? { url: `https://www.youtube.com/watch?v=${trailer.key}`, title: trailer.name, image: `https://img.youtube.com/vi/${trailer.key}/hqdefault.jpg` } : null, image: img(d.poster_path), landscapeImage: img(d.backdrop_path, "w1280"), year: String(d.release_date || d.first_air_date || "").slice(0, 4), rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : 0, ratingCount: d.vote_count, url: links[0].url, links, goal: kind === "tv" ? (episodeRows.length || d.number_of_episodes || 0) : 0,
        watch: { runtimeMinutes: runtime, episodeCount: kind === "tv" ? (episodeRows.length || d.number_of_episodes || 0) : 0, seasonCount: d.number_of_seasons || seasons.length },
        sections: [...(collection.length > 1 ? [{ title: "In this franchise", kind: "carousel", items: collection }] : []), { title: "Screenshots", kind: "gallery", items: shots }, { title: "Episode ratings", kind: "ratings", items: kind === "tv" ? episodeRows.map(({ id, season, number, title, rating, ref }) => ({ id, season, number, title, rating, ref })) : [] }, { title: "Cast", kind: "carousel", items: people }, ...(kind === "tv" ? [{ title: "Characters", kind: "carousel", items: characters }] : []), { title: "Staff", kind: "carousel", items: crew }, ...(kind === "tv" ? [{ title: `Episode guide (${episodeRows.length || d.number_of_episodes || 0})`, kind: "episodes", seasons: Object.fromEntries(seasonRows.map(row => [row.season_number, { premiere: row.air_date, name: row.name }])), items: episodeRows }] : []), { title: "Posters", kind: "gallery", items: posters }, ...(logos.length ? [{ title: "Logos", kind: "gallery", items: logos }] : []), { title: "You might also like", kind: "carousel", items: similar }],
        badge: [...releaseCertifications, ...contentCertifications][0] || "", tags: [...(d.genres || []).map(row => row.name), ...tmdbKeywords],
        raw: { title: d, seasons: seasonDetails, episodes: episodeRaw, recommendations: recommendationData },
        fields: [["Tagline", d.tagline], ["Franchise", d.belongs_to_collection?.name], ["Status", d.status], ["Released", d.release_date || d.first_air_date], ["Last aired", d.last_air_date], ["Runtime", runtime ? `${runtime}${kind === "tv" ? " min per episode" : " min"}` : ""], ["Genres", (d.genres || []).map(row => row.name)], ["Network", (d.networks || []).map(row => row.name)], ["Studio", (d.production_companies || []).map(row => row.name)], ["Country", (d.production_countries || []).map(row => row.name)], ["Language", d.original_language], ["Original title", d.original_title || d.original_name], ["Seasons", kind === "tv" ? (d.number_of_seasons || seasons.length) : ""], ["Episodes", kind === "tv" ? (episodeRows.length || d.number_of_episodes) : ""], ["Budget", d.budget ? `$${Number(d.budget).toLocaleString()}` : ""], ["Box office", d.revenue ? `$${Number(d.revenue).toLocaleString()}` : ""], ["Keywords", tmdbKeywords], ["Certification", [...releaseCertifications, ...contentCertifications]]].map(([label, value]) => ({ label, value }))
      });
    },

    // ---- TheTVDB: series and movies (needs a key) ----
    tvdb: async (item, s) => {
      const kind = item.category === "movie" ? "movies" : "series";
      const seriesId = encode(item.providerId);
      // Movie library sync only needs core facts; the full artwork/cast record can
      // load when the user opens details. Series still need their episode guide.
      const query = kind === "series" ? "?meta=episodes" : s.background ? "?short=true" : "";
      const d = (await controller.tvdbGet(`/${kind}/${seriesId}/extended${query}`, s)).data || {};
      let rawEpisodes = kind === "series" && Array.isArray(d.episodes) ? d.episodes : [];
      if (kind === "series" && !rawEpisodes.length) {
        const pages = [];
        for (let page = 0; page < 100; page += 1) {
          const response = await controller.tvdbGet(`/series/${seriesId}/episodes/default?page=${page}`, s);
          const rows = response.data?.episodes || [];
          if (!rows.length) break;
          pages.push(...rows);
          if (!response.links?.next) break;
          if (page === 99) throw new Error("TheTVDB episode list exceeded the page limit; refresh again to avoid saving an incomplete guide.");
        }
        rawEpisodes = pages;
      }
      const remote = Object.fromEntries((d.remoteIds || []).map(row => [row.sourceName, row.id]));
      const isActing = row => !row.peopleType || /^(actor|actress|guest star|voice|self)/i.test(String(row.peopleType));
      const tvdbPerson = row => ({ title: row.personName, meta: row.name ? `as ${row.name}` : row.peopleType, image: row.personImgURL || row.image || "", url: row.peopleId ? `https://thetvdb.com/people/${row.peopleId}` : "", ref: row.peopleId ? { type: "person", id: `tvdb:${row.peopleId}`, title: row.personName } : null });
      const tvdbStaff = unique((d.characters || []).filter(row => row.personName && !isActing(row)), row => `${row.peopleId}:${row.peopleType}`).slice(0, 40).map(tvdbPerson);
      const people = unique((d.characters || []).filter(isActing), row => `${row.peopleId}:${row.name}`).filter(row => row.personName).slice(0, 80).map(row => ({ title: row.personName, meta: row.name ? `as ${row.name}` : row.peopleType, image: row.personImgURL || row.image || "", url: row.peopleId ? `https://thetvdb.com/people/${row.peopleId}` : "", ref: row.peopleId ? { type: "person", id: `tvdb:${row.peopleId}`, title: row.personName } : null }));
      const shots = (d.artworks || []).filter(row => [3, 15, 16, 7, 8].includes(row.type) || /background|fanart/i.test(String(row.type))).slice(0, 20).map((row, index) => ({ title: `Image ${index + 1}`, image: row.image }));
      const officialSeasons = (d.seasons || []).filter(row => String(row.type?.type || row.type || "").toLowerCase() === "official");
      const seasonRows = officialSeasons.length ? officialSeasons : (d.seasons || []);
      const seasonInfo = Object.fromEntries(seasonRows.map(row => [Number(row.number), { name: row.name || `Season ${row.number}`, premiere: row.year || "", image: row.image || "" }]));
      const seasons = seasonRows.map(row => ({ title: row.name || `Season ${row.number}`, meta: row.year || "", image: row.image || "", ref: { type: "season", id: `tvdb-season:${seriesId}:${row.number}`, title: row.name || `Season ${row.number}`, extra: { previewOnly: true, source: "TheTVDB", image: row.image || "", role: row.year || `Season ${row.number}` } } }));
      const episodeItems = unique(rawEpisodes.map(ep => {
        const season = Number(ep.seasonNumber ?? ep.seasons?.[0]?.number) || 0, number = Number(ep.number) || 0;
        if (!ep.id || !number || !season) return null; // season 0 (specials) would inflate the checklist: 80 instead of 62 for Breaking Bad
        const id = String(ep.id), title = ep.name || `Episode ${number}`;
        return { id: `tvdb-episode:${id}`, season, number, title, airdate: ep.aired || "", runtime: Number(ep.runtime) || 0, rating: Number(ep.score) || 0, image: ep.image || "", description: clean(ep.overview || ""), ref: { type: "episode", id, title, extra: { source: "tvdb", series: d.name || item.title, season, number } } };
      }).filter(Boolean), row => row.id).sort((a, b) => (a.season === 0) - (b.season === 0) || a.season - b.season || a.number - b.number); // specials (season 0) go last
      const links = [{ label: "TheTVDB", url: `https://thetvdb.com/${kind === "movies" ? "movies" : "series"}/${d.slug || d.id}` }];
      if (remote.IMDB) links.push({ label: "IMDb", url: `https://www.imdb.com/title/${remote.IMDB}/` });
      const runtime = d.averageRuntime || d.runtime || 0;
      if (!Object.keys(seasonInfo).length && episodeItems.length) episodeItems.forEach(ep => { seasonInfo[ep.season] ||= { name: `Season ${ep.season}` }; });
      return details("tvdb", item, {
        trailer: (() => { const list = d.trailers || [], pick = list.find(row => /^eng/i.test(row.language || "")) || list[0]; if (!pick?.url) return null; const yt = String(pick.url).match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/); return { url: pick.url, title: pick.name || "Official trailer", image: yt ? `https://img.youtube.com/vi/${yt[1]}/hqdefault.jpg` : "" }; })(),
        title: d.name, description: (d.translations?.overviewTranslations || []).find(row => row.language === "eng")?.overview || d.overview, image: d.image, year: String(d.year || d.first_release?.date || d.firstAired || "").slice(0, 4), rating: 0, url: links[0].url, links, tags: (d.genres || []).map(row => row.name),
        goal: kind === "series" ? episodeItems.length : 0,
        watch: { runtimeMinutes: runtime, episodeCount: episodeItems.length, seasonCount: Object.keys(seasonInfo).length || seasons.length },
        sections: [{ title: "Images", kind: "gallery", items: shots }, { title: "Cast", kind: "carousel", items: people }, { title: "Staff", kind: "carousel", items: tvdbStaff }, ...(seasons.length ? [{ title: "Seasons", kind: "carousel", items: seasons }] : []), ...(episodeItems.length ? [{ title: `Episode guide (${episodeItems.length})`, kind: "episodes", seasons: seasonInfo, items: episodeItems }, { title: "Episode ratings", kind: "ratings", items: episodeItems.map(({ id, season, number, title, rating, ref }) => ({ id, season, number, title, rating, ref })) }] : [])],
        raw: { title: d, episodes: rawEpisodes },
        fields: [["Status", d.status?.name], ["First aired", d.firstAired], ["Last aired", d.lastAired], ["Runtime", runtime ? `${runtime} min` : ""], ["Genres", (d.genres || []).map(row => row.name)], ["Network", d.originalNetwork?.name], ["Country", d.originalCountry], ["Language", d.originalLanguage], ["Seasons", Object.keys(seasonInfo).length || seasons.length], ["Episodes", episodeItems.length], ["Also known as", (d.aliases || []).map(row => row.name).slice(0, 8)]].map(([label, value]) => ({ label, value }))
      });
    },

    // ---- IMDb and Rotten Tomatoes: unofficial, read from the public page's structured data ----
    imdb: async (item, s) => {
      const id = String(item.providerId);
      // When IMDb blocks the request (403 / 202 / bot check) the same title is loaded from a catalogue that knows its IMDb id.
      const viaCounterpart = async reason => {
        const match = await imdbCounterpart(id, item.category, s);
        if (!match) throw new Error(reason);
        const base = await loaders[match.source]({ ...item, metadataSource: match.source, providerId: match.id }, s);
        const links = [{ label: "IMDb", url: `https://www.imdb.com/title/${id}/` }, ...(base.links || []).filter(link => link.label !== "IMDb")];
        // People still open through IMDb: their IMDb id is found by name when the page is opened.
        const viaImdb = row => row.ref?.type === "person" && !String(row.ref.id).startsWith("imdb:") ? { ...row, ref: { ...row.ref, extra: { ...(row.ref.extra || {}), via: "imdb" } } } : row;
        const sections = (base.sections || []).map(section => /^(cast|staff|crew)/i.test(section.title || "") ? { ...section, items: (section.items || []).map(viaImdb) } : section);
        return { ...base, sections, links, url: `https://www.imdb.com/title/${id}/`, facts: { ...base.facts, source: "imdb" }, source: `IMDb (via ${base.source || match.source})` };
      };
      let page;
      try { page = await controller.sourceText("imdb", `https://www.imdb.com/title/${encode(id)}/`, s, { noCache: true }); }
      catch (error) { return viaCounterpart(error?.status === 403 || error?.status === 202 ? "IMDb blocked this request. Open IMDb below, complete any prompt, then ScreenMark will retry." : error?.message || "IMDb could not be reached."); }
      const ld = ldJsonType(page, item.category === "series" ? "TVSeries" : "Movie") || ldJson(page), person = (row, role = "Actor") => (Array.isArray(row) ? row : row ? [row] : []).map(entry => { const url = imdbNameUrl(entry), personId = url.match(/\/name\/(nm\d+)/i)?.[1]; return { title: entry.name, meta: entry.characterName || entry.character ? `as ${entry.characterName || entry.character}` : entry.job || role, url, ref: personId ? { type: "person", id: `imdb:${personId}`, title: entry.name } : null }; }).filter(entry => entry.title);
      if (!ld) return viaCounterpart("IMDb returned a bot check instead of title details. Open IMDb below, complete any prompt, then ScreenMark will retry.");
      // The exact IMDb id decides which TVmaze show this is; a title-name search can pick a different show with the same name.
      let exactTvmaze = null;
      if (item.category === "series") { try { exactTvmaze = await get(`https://api.tvmaze.com/lookup/shows?imdb=${encode(id)}`, { ...s, followRedirect: true }); } catch (_) {} }
      const isSeries = item.category === "series" || [].concat(ld["@type"] || []).some(type => /TVSeries|TVMiniSeries/i.test(String(type)));
      let guideEpisodes = structuredEpisodes(ld).map(ep => {
        const episodeId = String(ep.url || ep.sameAs || ep.identifier || "").match(/tt\d+/i)?.[0] || "";
        const season = Number(ep.__seasonNumber || ep.partOfSeason?.seasonNumber) || 1, number = Number(ep.episodeNumber || ep.position) || 0;
        if (!number) return null;
        const id = episodeId ? `imdb-episode:${episodeId}` : `imdb-${season}-${number}`;
        const rating = Number(ep.aggregateRating?.ratingValue) || 0, image = rtImage(ep.image), description = clean(ep.description || ep.abstract || "");
        return { id, season, number, title: ep.name || `Episode ${number}`, airdate: ep.datePublished || ep.dateCreated || "", runtime: isoMinutes(ep.duration), rating, image, description, ref: { type: "episode", id, title: ep.name || `Episode ${number}`, extra: { source: "imdb", series: ld.name || item.title, imdbId: episodeId, episode: { airdate: ep.datePublished || ep.dateCreated || "", runtime: isoMinutes(ep.duration), rating, image, description } } } };
      }).filter(Boolean);
      let seasonInfo = Object.fromEntries(structuredSeasons(ld).map(row => {
        const season = Number(row.seasonNumber || String(row.name || "").match(/season\s+(\d+)/i)?.[1]) || 0;
        return season ? [season, { name: row.name || `Season ${season}`, premiere: row.datePublished || "" }] : null;
      }).filter(Boolean));
      if (isSeries) {
        try {
          const normalizeTitle = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
          const search = exactTvmaze?.id ? [] : await get(`https://api.tvmaze.com/search/shows?q=${encode(ld.name || item.title)}`, s);
          const matches = (search || []).map(row => row.show).filter(show => normalizeTitle(show?.name) === normalizeTitle(ld.name || item.title));
          const year = String(ld.datePublished || ld.startDate || item.year || "").slice(0, 4);
          const match = exactTvmaze?.id ? exactTvmaze : matches.find(show => String(show.premiered || "").slice(0, 4) === year) || (matches.length === 1 ? matches[0] : null);
          if (match?.id) {
            const show = await get(`https://api.tvmaze.com/shows/${encode(match.id)}?embed[]=episodes&embed[]=seasons`, s);
            const episodes = show._embedded?.episodes || [], seasons = show._embedded?.seasons || [];
            if (episodes.length > guideEpisodes.length) {
              guideEpisodes = episodes.map(ep => {
                const season = Number(ep.season) || 1, number = Number(ep.number) || 0, imdbId = ep.externals?.imdb || "";
                const id = imdbId ? `imdb-episode:${imdbId}` : `tvmaze-episode:${ep.id}`;
                const image = ep.image?.original || ep.image?.medium || "", description = clean(ep.summary), rating = Number(ep.rating?.average) || 0;
                return { id, season, number, title: ep.name || `Episode ${number}`, airdate: ep.airdate || "", runtime: Number(ep.runtime) || 0, rating, image, description, ref: { type: "episode", id: imdbId ? id : ep.id, title: ep.name || `Episode ${number}`, extra: imdbId ? { source: "imdb", series: ld.name || item.title, imdbId, episode: { airdate: ep.airdate || "", runtime: Number(ep.runtime) || 0, rating, ratingSource: "TVmaze", image, description } } : { source: "tvmaze" } } };
              }).filter(ep => ep.number > 0);
            }
            if (seasons.length) seasonInfo = Object.fromEntries(seasons.map(row => [Number(row.number) || 1, { name: row.name || `Season ${row.number}`, premiere: row.premiereDate || "" }]));
          }
        } catch (_) {}
        if (!Object.keys(seasonInfo).length) seasonInfo = Object.fromEntries([...new Set(guideEpisodes.map(ep => ep.season))].map(season => [season, { name: `Season ${season}` }]));
      }
      const imdbOut = details("imdb", item, {
        trailer: ld.trailer?.url ? { url: String(ld.trailer.url).startsWith("/") ? `https://www.imdb.com${ld.trailer.url}` : ld.trailer.url, title: ld.trailer.name || "Official trailer", image: ld.trailer.thumbnailUrl || "" } : null,
        title: ld.name, description: ld.description, image: rtImage(ld.image), year: String(ld.datePublished || ld.startDate || "").slice(0, 4), rating: ld.aggregateRating?.ratingValue, ratingCount: ld.aggregateRating?.ratingCount, url: `https://www.imdb.com/title/${id}/`, links: [{ label: "IMDb", url: `https://www.imdb.com/title/${id}/` }], tags: toList(ld.genre), badge: ld.contentRating,
        goal: isSeries ? guideEpisodes.length : 0, watch: { runtimeMinutes: isoMinutes(ld.duration), episodeCount: guideEpisodes.length, seasonCount: Object.keys(seasonInfo).length },
        sections: [{ title: "Cast", kind: "carousel", items: person(ld.actor, "Actor") }, { title: "Staff", kind: "carousel", items: unique([...person(ld.director, "Director"), ...person(ld.creator, "Creator"), ...person(ld.writer, "Writer"), ...person(ld.producer, "Producer")], row => row.title.toLowerCase()) }, ...(isSeries && guideEpisodes.length ? [{ title: `Episode guide (${guideEpisodes.length})`, kind: "episodes", seasons: seasonInfo, items: guideEpisodes }, { title: "Episode ratings", kind: "ratings", items: guideEpisodes.map(row => ({ id: row.ref.id, season: row.season, number: row.number, title: row.title, rating: row.rating, ref: row.ref })) }] : [])],
        fields: [["Released", ld.datePublished || ld.startDate], ["Runtime", isoMinutes(ld.duration) ? `${isoMinutes(ld.duration)} min` : ""], ["Genres", toList(ld.genre)], ["Keywords", toList(ld.keywords).slice(0, 10)], ["Seasons", isSeries ? Object.keys(seasonInfo).length : ""], ["Episodes", isSeries ? guideEpisodes.length : ""]].map(([label, value]) => ({ label, value }))
      });
      // The page's structured data lists only a handful of actors (no roles) and no artwork: add the full cast, characters,
      // crew and images from the catalogue that shares this IMDb id. The IMDb overview, rating and guide stay as they are.
      if (!s.background) try {
        const match = await imdbCounterpart(id, item.category, s);
        if (match) {
          const alt = await loaders[match.source]({ ...item, metadataSource: match.source, providerId: match.id }, { ...s, background: false });
          const castLike = /^(cast|characters|staff)/i, count = title => (imdbOut.sections.find(section => section.title === title)?.items || []).length;
          for (const section of alt.sections || []) {
            if (!section.items?.length) continue;
            if (castLike.test(section.title)) {
              const own = imdbOut.sections.findIndex(row => row.title === section.title);
              if (own < 0) imdbOut.sections.push(section);
              else if (section.items.length > count(section.title)) {
                // Keep IMDb's own profile link for everyone IMDb lists; the catalogue's profile stays as a fallback for when IMDb blocks the page.
                const norm = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
                const mine = new Map((imdbOut.sections[own].items || []).filter(row => row.ref?.id).map(row => [norm(row.title), row]));
                imdbOut.sections[own] = { ...section, items: section.items.map(row => {
                  const imdbRow = mine.get(norm(row.title));
                  return imdbRow ? { ...row, url: imdbRow.url || row.url, ref: { ...imdbRow.ref, extra: { ...(imdbRow.ref.extra || {}), ...(row.ref?.id ? { alt: row.ref } : {}) } } } : row;
                }) };
              }
            } else if (section.kind === "gallery" && !imdbOut.sections.some(row => row.title === section.title)) imdbOut.sections.push(section);
          }
          if (!imdbOut.landscapeImage && alt.landscapeImage) imdbOut.landscapeImage = alt.landscapeImage;
          if (!imdbOut.image && alt.image) { imdbOut.image = alt.image; imdbOut.portraitImage = alt.portraitImage || alt.image; }
          imdbOut.facts = deriveFacts(imdbOut, "imdb");
        }
      } catch (_) { /* the IMDb-only details are still complete enough to show */ }
      return imdbOut;
    },
    rottentomatoes: async (item, s) => {
      const path = String(item.providerId).startsWith("/") ? String(item.providerId) : `/${item.providerId}`;
      const page = await controller.sourceText("rottentomatoes", `https://www.rottentomatoes.com${path}`, s, { noCache: true }).catch(error => { throw new Error(error?.status === 403 ? "Rotten Tomatoes blocked this request. Open Rotten Tomatoes below, complete any prompt, then ScreenMark will retry." : error?.message || "Rotten Tomatoes could not be reached."); });
      const ld = ldJson(page); if (!ld) throw new Error("Rotten Tomatoes did not return readable title details. Open the source below, complete any prompt, then ScreenMark will retry.");
      const score = name => rtScore(page, name) || "";
      const critics = score("tomatometer") || ld.aggregateRating?.ratingValue || "", audience = score("audience");
      const person = rows => (Array.isArray(rows) ? rows : rows ? [rows] : []).map(entry => { const url = String(entry.sameAs || entry.url || ""), personId = url.match(/\/name\/(nm\d+)/i)?.[1], celebrity = url.match(/rottentomatoes\.com\/celebrity\/([a-z0-9_.-]+)/i)?.[1]; return { title: entry.name, image: rtImage(entry.image), url, ref: personId ? { type: "person", id: `imdb:${personId}`, title: entry.name, extra: { source: "imdb" } } : celebrity ? { type: "person", id: `rt-celebrity:${celebrity}`, title: entry.name, extra: { source: "rottentomatoes", image: rtImage(entry.image) } } : null }; }).filter(entry => entry.title);
      const isSeries = item.category === "series" || /TVSeries/i.test([].concat(ld["@type"] || []).join(" ")) || path.startsWith("/tv/");
      const seriesName = ld.name || item.title;
      const declaredSeasons = [].concat(ld.containsSeason || []).filter(Boolean);
      const seasonPaths = [...page.matchAll(/href=["']([^"']*\/tv\/[^"']+\/s\d{1,3}(?:[?#][^"']*)?)["']/gi)]
        .map(([, href]) => { try { return new URL(href, "https://www.rottentomatoes.com").pathname; } catch (_) { return ""; } })
        .filter(href => href && !/\/e\d+(?:\/|$)/i.test(href));
      const seasonRefs = unique([
        ...declaredSeasons.map(row => ({ row, path: (() => { const raw = row.url || row.sameAs || ""; if (raw) { try { return new URL(raw, "https://www.rottentomatoes.com").pathname; } catch (_) {} } const number = Number(row.seasonNumber || String(row.name || "").match(/season\s+(\d+)/i)?.[1]); return number ? `${path}/s${String(number).padStart(2, "0")}` : ""; })() })),
        ...seasonPaths.map(seasonPath => ({ row: {}, path: seasonPath })),
        ...(isSeries ? Array.from({ length: Math.min(120, Number(ld.numberOfSeasons) || 0) }, (_, index) => { const number = index + 1; return { row: { seasonNumber: number }, path: `${path}/s${String(number).padStart(2, "0")}` }; }) : [])
      ].filter(entry => entry.path || entry.row.seasonNumber || entry.row.name), entry => entry.path || entry.row.seasonNumber || entry.row.name);
      const seasonPayloads = isSeries ? await mapLimit(seasonRefs, 3, async entry => {
        if (!entry.path) return { ...entry, html: "", ld: entry.row };
        const html = await controller.sourceText("rottentomatoes", `https://www.rottentomatoes.com${entry.path}`, s, { noCache: true }).catch(() => "");
        return { ...entry, html, ld: ldJson(html) || entry.row };
      }) : [];
      const episodeItems = unique(seasonPayloads.flatMap(({ row, path: seasonPath, html, ld: seasonLd }) => {
        const seasonMatch = seasonPath.match(/\/s(\d{1,3})(?:\/|$)/i);
        const season = Number(seasonLd.seasonNumber || row.seasonNumber || seasonMatch?.[1] || String(row.name || "").match(/season\s+(\d+)/i)?.[1]) || 1;
        const structured = structuredEpisodes(seasonLd, season).map(ep => {
          const number = Number(ep.episodeNumber || ep.position || String(ep.url || "").match(/\/e(\d+)/i)?.[1]) || 0;
          if (!number) return null;
          const epPath = (() => { try { return new URL(ep.url || ep.sameAs || "", "https://www.rottentomatoes.com").pathname; } catch (_) { return ""; } })() || (seasonPath ? `${seasonPath}/e${String(number).padStart(2, "0")}` : `${path}/s${String(season).padStart(2, "0")}/e${String(number).padStart(2, "0")}`);
          const episodeRating = Number(ep.aggregateRating?.ratingValue || ep.review?.reviewRating?.ratingValue) || 0;
          const episodeSeason = Number(ep.__seasonNumber) || season;
          return { id: epPath, season: episodeSeason, number, title: ep.name || `Episode ${number}`, airdate: ep.datePublished || ep.dateCreated || "", runtime: isoMinutes(ep.duration), rating: episodeRating > 10 ? Math.round(episodeRating) / 10 : episodeRating, image: rtImage(ep.image), description: clean(ep.description || ep.abstract || ""), ref: { type: "episode", id: epPath, title: ep.name || `Episode ${number}`, extra: { source: "rottentomatoes", series: seriesName } } };
        }).filter(Boolean);
        return structured.length ? structured : rtEpisodeLinks(html, seasonPath, season).map(ep => ({ ...ep, ref: { ...ep.ref, extra: { ...ep.ref.extra, series: seriesName } } }));
      }), ep => ep.id);
      const seasons = Object.fromEntries(seasonPayloads.map(({ row, path: seasonPath, ld: seasonLd }) => {
        const season = Number(seasonLd.seasonNumber || row.seasonNumber || seasonPath.match(/\/s(\d{1,3})(?:\/|$)/i)?.[1] || String(row.name || "").match(/season\s+(\d+)/i)?.[1]) || 1;
        return [season, { name: row.name || seasonLd.name || `Season ${season}`, premiere: row.datePublished || seasonLd.datePublished || "", rating: Number(seasonLd.aggregateRating?.ratingValue || row.aggregateRating?.ratingValue) || 0 }];
      }));
      let guideEpisodes = episodeItems, guideSeasons = seasons;
      if (isSeries) {
        try {
          // RT's series schema can flatten every episode into one season. Use the keyless TVmaze episode catalog only after an exact title/year match; episode links still open the matching RT episode page.
          const normalizeTitle = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
          const tvSearch = await get(`https://api.tvmaze.com/search/shows?q=${encode(ld.name || item.title)}`, s);
          const exact = (tvSearch || []).map(row => row.show).filter(show => normalizeTitle(show?.name) === normalizeTitle(ld.name || item.title));
          const titleYear = String(ld.dateCreated || ld.datePublished || item.year || "").slice(0, 4);
          const tvMatch = exact.find(show => String(show.premiered || "").slice(0, 4) === titleYear) || (exact.length === 1 ? exact[0] : null);
          if (tvMatch?.id) {
            const tvShow = await get(`https://api.tvmaze.com/shows/${encode(tvMatch.id)}?embed[]=episodes&embed[]=seasons`, s);
            const tvEpisodes = tvShow._embedded?.episodes || [], tvSeasonRows = tvShow._embedded?.seasons || [];
            if (tvEpisodes.length) {
              const rtByEpisode = new Map(episodeItems.filter(ep => ep.rating > 0).map(ep => [`${ep.season}:${ep.number}`, ep.rating]));
              guideEpisodes = tvEpisodes.map(ep => {
                const season = Number(ep.season) || 1, number = Number(ep.number) || 0;
                const rtPath = `${path}/s${String(season).padStart(2, "0")}/e${String(number).padStart(2, "0")}`;
                const rtRating = rtByEpisode.get(`${season}:${number}`) || 0, rating = rtRating || Number(ep.rating?.average) || 0, ratingSource = rtRating ? "Rotten Tomatoes" : "TVmaze", image = ep.image?.original || ep.image?.medium || "", description = clean(ep.summary);
                return { id: rtPath, season, number, title: ep.name || `Episode ${number}`, airdate: ep.airdate || ep.airstamp || "", runtime: Number(ep.runtime) || 0, rating, ratingSource, image, description, ref: { type: "episode", id: rtPath, title: ep.name || `Episode ${number}`, extra: { source: "rottentomatoes", series: seriesName, episode: { airdate: ep.airdate || "", runtime: Number(ep.runtime) || 0, rating, ratingSource, image, description } } } };
              }).filter(ep => ep.number > 0);
              guideSeasons = Object.fromEntries(tvSeasonRows.map(season => [Number(season.number) || 1, { name: season.name || `Season ${season.number}`, premiere: season.premiereDate || "", end: season.endDate || "" }]));
              if (!Object.keys(guideSeasons).length) guideSeasons = Object.fromEntries([...new Set(guideEpisodes.map(ep => ep.season))].map(number => [number, { name: `Season ${number}` }]));
            }
          }
        } catch (_) {}
      }
      return details("rottentomatoes", item, {
        trailer: (ld.trailer?.url || ld.video?.contentUrl || ld.video?.url) ? { url: ld.trailer?.url || ld.video?.contentUrl || ld.video?.url, title: ld.trailer?.name || ld.video?.name || "Official trailer", image: ld.trailer?.thumbnailUrl || ld.video?.thumbnailUrl || "" } : null,
        title: ld.name, description: ld.description, image: rtImage(ld.image), year: String(ld.dateCreated || ld.datePublished || "").slice(0, 4), rating: critics ? Math.round(Number(critics)) / 10 : 0, url: `https://www.rottentomatoes.com${path}`, links: [{ label: "Rotten Tomatoes", url: `https://www.rottentomatoes.com${path}` }], tags: toList(ld.genre), badge: ld.contentRating,
        goal: isSeries ? (guideEpisodes.length || Number(ld.numberOfEpisodes) || item.goal || 0) : 0,
        watch: { episodeCount: guideEpisodes.length || Number(ld.numberOfEpisodes) || 0, seasonCount: Object.keys(guideSeasons).length || Number(ld.numberOfSeasons) || declaredSeasons.length },
        sections: [{ title: "Cast", kind: "carousel", items: person(ld.actor || ld.actors) }, { title: "Staff", kind: "carousel", items: [...person(ld.director || ld.directors).map(row => ({ ...row, meta: "Director" })), ...person(ld.producer).map(row => ({ ...row, meta: "Producer" }))] }, ...(guideEpisodes.length ? [{ title: `Episode guide (${guideEpisodes.length})`, kind: "episodes", seasons: guideSeasons, items: guideEpisodes }, { title: "Episode ratings", kind: "ratings", items: guideEpisodes.map(({ id, season, number, title, rating, ref }) => ({ id, season, number, title, rating, ref })) }] : [])],
        fields: [["Tomatometer", critics ? `${critics}%` : ""], ["Audience score", audience ? `${audience}%` : ""], ["Released", ld.dateCreated], ["Genres", toList(ld.genre)], ["Rated", ld.contentRating]].map(([label, value]) => ({ label, value }))
      });
    },

    // ---- OMDb: movies and series (needs a key) ----
    omdb: async (item, s) => {
      const key = s.apiKeys?.omdb?.trim(); if (!key) throw new Error("Add an OMDb API key in Settings → Metadata Sources.");
      const d = await get(`https://www.omdbapi.com/?apikey=${encode(key)}&i=${encode(item.providerId)}&plot=full`, s).catch(error => { throw error?.status === 401 ? new Error("OMDb rejected your API key. Check it in Metadata Sources.") : error; });
      if (d.Response === "False") throw new Error(d.Error || "OMDb details not found.");
      const na = value => value && value !== "N/A" ? value : "";
      const ratings = (d.Ratings || []).filter(row => row.Source && row.Value);
      const rotten = ratings.find(row => /rotten/i.test(row.Source))?.Value;
      const runtime = numberFrom(na(d.Runtime));
      const seasons = numberFrom(na(d.totalSeasons));
      const isSeries = na(d.Type).toLowerCase() === "series" || item.category === "series";
      const seasonResults = isSeries && seasons ? await mapLimit(Array.from({ length: seasons }, (_, index) => index + 1), 4, async season => {
        try {
          const response = await get(`https://www.omdbapi.com/?apikey=${encode(key)}&i=${encode(item.providerId)}&Season=${season}`, s);
          if (response.Response === "False") {
            const message = String(response.Error || "");
            if (/series or season not found|season not found|invalid season/i.test(message)) return { Season: String(season), _missing: true };
            throw new Error(message || `Season ${season} was not returned.`);
          }
          return response;
        } catch (error) {
          if (/series or season not found|season not found|invalid season/i.test(String(error?.message || error))) return { Season: String(season), _missing: true };
          return { Season: String(season), _fetchError: String(error?.message || error) };
        }
      }) : [];
      const failedSeason = seasonResults.find(row => row?._fetchError);
      if (failedSeason) throw new Error(`OMDb could not load season ${failedSeason.Season}: ${failedSeason._fetchError}`);
      const episodeRows = seasonResults.flatMap((seasonData, index) => (seasonData?.Episodes || []).map(ep => ({
        id: `omdb-${ep.imdbID || `${item.providerId}-s${index + 1}-e${ep.Episode}`}`,
        season: index + 1, number: numberFrom(ep.Episode), title: na(ep.Title) || `Episode ${ep.Episode}`,
        airdate: na(ep.Released), runtime: 0, rating: numberFrom(na(ep.imdbRating)), image: "", description: "",
        ref: { type: "episode", id: ep.imdbID || `${item.providerId}-s${index + 1}-e${ep.Episode}`, title: na(ep.Title) }
      })).filter(ep => ep.number > 0)).sort((a, b) => a.season - b.season || a.number - b.number);
      const episodeDetails = await mapLimit(episodeRows, 3, async episode => {
        const episodeImdbId = episode.ref.id;
        if (!/^tt\d+$/i.test(String(episodeImdbId))) return { _fetchError: "OMDb did not provide an IMDb episode ID." };
        try { return await get(`https://www.omdbapi.com/?apikey=${encode(key)}&i=${encode(episodeImdbId)}&plot=full`, s); }
        catch (error) { return { _fetchError: String(error?.message || error) }; }
      });
      episodeRows.forEach((episode, index) => {
        const raw = episodeDetails[index];
        if (!raw || raw.Response === "False" || raw._fetchError) return;
        episode.raw = raw;
        episode.airdate = na(raw.Released) || episode.airdate;
        episode.runtime = numberFrom(na(raw.Runtime)) || episode.runtime;
        episode.rating = numberFrom(na(raw.imdbRating)) || episode.rating;
        episode.image = na(raw.Poster) || episode.image;
        episode.description = na(raw.Plot) || episode.description;
      });
      const episodeCounts = seasonResults.map((seasonData, index) => [index + 1, { premiere: seasonData?.Episodes?.find(ep => na(ep.Released))?.Released || "" }]);
      const breakdown = ratings.map(row => ({ label: row.Source.replace("Internet Movie Database", "IMDb"), percent: /%/.test(row.Value) ? numberFrom(row.Value) : /\/10$/.test(row.Value) ? numberFrom(row.Value) * 10 : /\/100$/.test(row.Value) ? numberFrom(row.Value) : 0 }));
      // OMDb only returns names: each opens a profile resolved from TMDB (with a key) or TVmaze by that name.
      const personRef = (name, role) => ({ type: "person", id: `omdb-person:${encodeURIComponent(name)}`, title: name, extra: { source: "omdb", role } });
      const cast = toList(na(d.Actors)).map(name => ({ title: name, meta: "Actor", image: "", ref: personRef(name, "Actor") }));
      const staff = [
        ...toList(na(d.Director)).map(name => ({ title: name, meta: "Director", image: "", ref: personRef(name, "Director") })),
        ...toList(na(d.Writer)).map(name => ({ title: name, meta: "Writer", image: "", ref: personRef(name, "Writer") }))
      ].filter((row, index, rows) => rows.findIndex(candidate => candidate.title.toLowerCase() === row.title.toLowerCase()) === index);
      return details("omdb", item, {
        title: d.Title, description: na(d.Plot), image: na(d.Poster), year: na(d.Year).slice(0, 4), rating: na(d.imdbRating) ? Number(d.imdbRating) : 0, url: `https://www.imdb.com/title/${d.imdbID}/`,
        links: [{ label: "IMDb", url: `https://www.imdb.com/title/${d.imdbID}/` }, ...(na(d.Website) ? [{ label: "Website", url: d.Website }] : [])],
        tags: toList(na(d.Genre)), badge: na(d.Rated) ? `Rated ${d.Rated}` : "", ratingBreakdown: breakdown, ratingCount: numberFrom(na(d.imdbVotes)),
        raw: { title: d, seasons: seasonResults, episodes: episodeDetails },
        watch: { runtimeMinutes: runtime, episodeCount: isSeries ? (episodeRows.length || numberFrom(na(d.totalEpisodes))) : 0, seasonCount: isSeries ? seasons : 0 }, sections: [{ title: "Cast", kind: "carousel", items: cast }, { title: "Staff", kind: "carousel", items: staff }, ...(isSeries && episodeRows.length ? [{ title: `Episode guide (${episodeRows.length})`, kind: "episodes", seasons: Object.fromEntries(episodeCounts), items: episodeRows }, { title: "Episode ratings", kind: "ratings", items: episodeRows.map(({ id, season, number, title, rating, ref }) => ({ id, season, number, title, rating, ref })) }] : [])],
        goal: isSeries ? episodeRows.length : 0,
        fields: [["Type", na(d.Type)], ["Released", na(d.Released)], ["Runtime", runtime ? `${runtime}${isSeries ? " min per episode" : " min"}` : ""], ["Genres", na(d.Genre)], ["Director", na(d.Director)], ["Writer", na(d.Writer)], ["Language", na(d.Language)], ["Country", na(d.Country)], ["Awards", na(d.Awards)], ["Metascore", na(d.Metascore)], ["Rotten Tomatoes", rotten || ""], ["IMDb votes", na(d.imdbVotes)], ["Seasons", isSeries ? seasons : ""], ["Episodes", isSeries ? (episodeRows.length || numberFrom(na(d.totalEpisodes))) : ""], ["Box office", na(d.BoxOffice)], ["Production", na(d.Production)]].map(([label, value]) => ({ label, value }))
      });
    }
  };
  function unique(list, keyOf) { const seen = new Set(); return list.filter(entry => { const key = keyOf(entry); if (key == null || key === "" || seen.has(key)) return false; seen.add(key); return true; }); }


  // In-app TVmaze pages opened from cast, characters, staff, episodes and suggestions.
  const idFromHref = href => String(href || "").match(/\/(\d+)(?:\?|$)/)?.[1] || "";
  const showCard = show => ({ id: show.id, title: show.name, meta: [show.premiered?.slice(0, 4), show.rating?.average ? `★ ${show.rating.average}` : ""].filter(Boolean).join(" · "), image: show.image?.medium || show.image?.original || "", year: show.premiered?.slice(0, 4) || "", description: clean(show.summary), url: show.url });
  const loadRef = async (ref, settings = {}) => {
    const base = "https://api.tvmaze.com", id = encode(ref.id);
    if (ref.extra?.previewOnly) {
      const preview = ref.extra;
      return { type: ref.type || "person", source: preview.source || "ScreenMark", title: ref.title || preview.name || "Details", image: preview.image || "", subtitle: preview.role || "", url: preview.url || "", facts: preview.role ? [[ref.type === "season" ? "Season details" : "Role", preview.role]] : [], sections: [] };
    }
    if (ref.type === "character" && /^tmdb-character:/.test(String(ref.id)) && ref.extra?.actor) {
      const { actor, show, image } = ref.extra;
      return { type: "character", source: "TMDB", title: ref.title || "Character", image: image || "", subtitle: show?.title || "", url: `https://www.themoviedb.org/person/${actor.id}`, facts: [["Played by", actor.name], ["Appears in", show?.title]].filter(([, value]) => value),
        sections: [{ title: "Played by", kind: "people", items: [{ title: actor.name, meta: "Actor", image: image || "", ref: { type: "person", id: `tmdb:${actor.id}`, title: actor.name } }] }, ...(show?.id ? [{ title: "Appears in", kind: "shows", items: [{ id: show.id, title: show.title, image: show.image || "", ref: { type: "show", id: show.id, title: show.title, extra: { source: "tmdb", category: show.category } } }] }] : [])] };
    }
    if (ref.type === "person" && ref.extra?.via === "imdb" && !ref.extra.viaDone) {
      const plain = { ...ref, extra: { ...ref.extra, viaDone: true } };
      const wanted = String(ref.title || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
      let nm = "";
      try {
        const slug = String(ref.title || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        const found = (await get(`https://v2.sg.media-imdb.com/suggestion/${encode(slug.charAt(0) || "a")}/${encode(slug)}.json`, settings)).d || [];
        nm = (found.find(row => /^nm\d+$/.test(row.id || "") && String(row.l || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "") === wanted) || {}).id || "";
      } catch (_) { /* no IMDb id: use the catalogue profile below */ }
      if (nm) return loadRef({ type: "person", id: `imdb:${nm}`, title: ref.title, extra: { source: "imdb", alt: plain } }, settings);
      const direct = await loadRef(plain, settings);
      return { ...direct, source: `IMDb (via ${direct.source || "catalogue"})` };
    }
    if (ref.type === "person" && /^omdb-person:/i.test(String(ref.id))) {
      const name = decodeURIComponent(String(ref.id).slice("omdb-person:".length)), role = ref.extra?.role || "";
      const norm = value => String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
      const label = base => ({ ...base, source: `OMDb (via ${base.source || "catalogue"})`, subtitle: base.subtitle || role });
      if (settings.apiKeys?.tmdb?.trim()) {
        try {
          const found = (await controller.tmdbGet(`/search/person?query=${encode(name)}`, settings)).results || [];
          const match = found.find(row => norm(row.name) === norm(name)) || found[0];
          if (match?.id) return label(await loadRef({ type: "person", id: `tmdb:${match.id}`, title: name }, settings));
        } catch (_) { /* fall through to TVmaze */ }
      }
      try {
        const found = (await get(`${base}/search/people?q=${encode(name)}`, settings) || []).map(row => row.person).filter(Boolean);
        const match = found.find(row => norm(row.name) === norm(name)) || found[0];
        if (match?.id) return label(await loadRef({ type: "person", id: match.id, title: name }, settings));
      } catch (_) { /* basic profile below */ }
      return { type: "person", source: "OMDb", title: name, image: "", subtitle: role, facts: role ? [["Role", role]] : [], description: "OMDb lists only names. No matching profile was found in TVmaze (or TMDB when a key is saved).", sections: [] };
    }
    if (ref.type === "person" && /^rt-celebrity:/i.test(String(ref.id))) {
      const slug = String(ref.id).split(":")[1], pageUrl = `https://www.rottentomatoes.com/celebrity/${encode(slug)}`;
      const html = await controller.sourceText("rottentomatoes", pageUrl, settings, { noCache: true }).catch(error => { throw new Error(error?.status === 403 ? "Rotten Tomatoes blocked this profile request. Open Rotten Tomatoes below, complete any prompt, then ScreenMark will retry." : error?.message || "Rotten Tomatoes profile could not be loaded."); });
      const person = ldJsonType(html, "Person") || ldJson(html) || {};
      const block = name => { const match = html.match(new RegExp(`data-qa="celebrity-bio-${name}"[^>]*>([\\s\\S]*?)</p>`, "i")); return match ? clean(match[1]).replace(/^[A-Za-z ]+:\s*/, "").replace(/\s+/g, " ").trim() : ""; };
      const portrait = html.match(/celebrity-bio__hero-img"[^>]*\ssrc="([^"]+)"/i)?.[1] || html.match(/<rt-img[^>]*class="celebrity-bio__hero-img"[^>]*src="([^"]+)"/i)?.[1] || ref.extra?.image || "";
      const lists = [].concat(person.itemListElement || []).filter(list => Array.isArray(list?.itemListElement));
      // Credits whose structured image is Rotten Tomatoes' placeholder get the real poster from the page's own poster tiles when it has one.
      const posters = new Map([...html.matchAll(/<rt-img[^>]*alt="([^"]+?) poster image"[^>]*\ssrc="([^"]+)"/gi)].map(([, name, src]) => [clean(name).toLowerCase(), src]));
      const credit = (row, kind) => {
        const link = String(row.url || ""), path = link.replace(/^https?:\/\/www\.rottentomatoes\.com/i, ""), category = /^\/tv\//i.test(path) || /TV/i.test(kind) ? "series" : "movie";
        const score = Number(row.aggregateRating?.ratingValue);
        const structuredImage = rtImage(row.image), image = /rtvideodefault|poster-default|default-thumbnail/i.test(structuredImage) || !structuredImage ? (posters.get(String(row.name).toLowerCase()) || "") : structuredImage;
        return { id: path, title: row.name, image, url: link, meta: [row.dateCreated || row.datePublished, Number.isFinite(score) && score > 0 ? `${score}%` : ""].filter(Boolean).join(" · "),
          ref: path.startsWith("/") ? { type: "show", id: path, title: row.name, extra: { source: "rottentomatoes", category } } : null };
      };
      const sections = lists.map(list => ({ title: `${list.name || "Credits"} (${list.itemListElement.length})`, kind: "shows", items: list.itemListElement.filter(row => row?.name).map(row => credit(row, list.name || "")) })).filter(section => section.items.length);
      // Photos carousel: each tile carries a caption and a resized URL whose last segment is the original image.
      const photos = [...html.matchAll(/<tile-photo[\s\S]*?<\/tile-photo>/gi)].map(([tile]) => {
        const src = tile.match(/<rt-img[^>]*\ssrc="([^"]+)"/i)?.[1] || "", original = src.split(",")[0].split(/\/v2\/(?=https?:)/).pop(), caption = clean(tile.match(/<span class="sr-only">([\s\S]*?)<\/span>/i)?.[1] || "");
        const image = /^https:/i.test(original) ? original : src.split(",")[0]; // plain-http originals are blocked: use the https resized copy
        return /^https:/i.test(image) ? { title: caption || person.name || ref.title, image, url: image } : null;
      }).filter(Boolean);
      if (photos.length) sections.unshift({ title: `Photos (${photos.length})`, kind: "gallery", items: photos });
      const facts = [["Born", person.birthDate || block("bday")], ["Birthplace", person.birthPlace?.name || block("birthplace")], ["Highest rated", block("highest-rated")], ["Lowest rated", block("lowest-rated")]].filter(([, value]) => value);
      const bio = block("summary");
      if (!person.name && !bio && !sections.length) throw new Error("Rotten Tomatoes did not return readable profile details. Open Rotten Tomatoes below, complete any prompt, then ScreenMark will retry.");
      return { type: "person", source: "Rotten Tomatoes", title: person.name || ref.title, image: portrait, url: pageUrl, description: bio, facts, sections };
    }
    if (ref.type === "person") {
      const jikanPerson = String(ref.id).match(/^jikan-person:(\d+)$/), kitsuPerson = String(ref.id).match(/^kitsu-person:([^:]+)$/);
      if (jikanPerson) {
        const personId = jikanPerson[1], person = (await jikanGet(`https://api.tenrai.org/v1/people/${personId}/full`, settings)).data;
        if (!person) throw new Error("Tenrai could not load this profile.");
        const media = (person.anime || []).slice(0, 40).map(row => ({ title: row.anime?.title || "Anime", meta: row.position || "", image: row.anime?.images?.jpg?.image_url || "", ref: row.anime?.mal_id ? { type: "show", id: row.anime.mal_id, title: row.anime.title, extra: { source: "jikan", category: "series" } } : null }));
        const roles = (person.voices || []).slice(0, 50).map(row => ({ title: row.character?.name || "Character", meta: [row.role, row.anime?.title].filter(Boolean).join(" · "), image: row.character?.images?.jpg?.image_url || "", ref: row.character?.mal_id ? { type: "character", id: `jikan-character:${row.character.mal_id}`, title: row.character.name, extra: { source: "jikan" } } : null }));
        return { type: "person", source: "MyAnimeList (Tenrai)", title: person.name || ref.title, image: person.images?.jpg?.image_url || "", url: person.url, description: clean(person.about || ""), facts: [["Birthday", person.birthday], ["Website", person.website_url], ["Favorites", person.favorites]].filter(([, value]) => value), sections: [{ title: "Anime credits", kind: "shows", items: media }, { title: "Voice roles", kind: "carousel", items: roles }].filter(section => section.items.length) };
      }
      if (kitsuPerson) {
        const personId = kitsuPerson[1], person = (await get(`https://kitsu.io/api/edge/people/${encode(personId)}`, settings)).data, attrs = person?.attributes || {};
        if (!person) throw new Error("Kitsu could not load this profile.");
        let credits = [];
        try { credits = kitsuCredits(await get(`https://kitsu.io/api/edge/people/${encode(personId)}/staff?include=media&page[limit]=20`, settings), row => row.attributes?.role || ""); } catch (_) {}
        return { type: "person", source: "Kitsu", title: attrs.name || ref.title, image: attrs.image?.original || attrs.image?.large || "", url: `https://kitsu.io/people/${personId}`, description: clean(attrs.description || ""), facts: [["Born", attrs.birthday]].filter(([, value]) => value), sections: [{ title: "Staff credits", kind: "shows", items: credits }].filter(section => section.items.length) };
      }
      const anilistPerson = String(ref.id).match(/^anilist-(staff|character):(\d+)$/);
      if (anilistPerson) {
        const [, entity, personId] = anilistPerson;
        const query = entity === "staff"
          ? `query($id:Int){Staff(id:$id){id name{full native} language image{large medium} description yearsActive homeTown primaryOccupations siteUrl characterMedia(perPage:25,sort:POPULARITY_DESC){edges{characterRole characters{name{full}} node{id title{english romaji} format startDate{year} coverImage{medium}}}} staffMedia(perPage:20,sort:POPULARITY_DESC){edges{staffRole node{id title{english romaji} format startDate{year} coverImage{medium}}}}}}`
          : `query($id:Int){Character(id:$id){id name{full native} image{large medium} description siteUrl media(sort:POPULARITY_DESC,perPage:15){nodes{id title{english romaji}format startDate{year}coverImage{medium}}}}}`;
        const result = anilistResponse(await get("https://graphql.anilist.co", { ...settings, method: "POST", headers: POST_JSON, body: JSON.stringify({ query, variables: { id: Number(personId) } }) }));
        const person = result[entity === "staff" ? "Staff" : "Character"];
        if (!person) throw new Error("AniList could not load this profile.");
        const name = person.name?.full || ref.title || "Unknown";
        const mediaCard = (row, role = "") => {
          const category = row.format === "MOVIE" ? "movie" : "series", title = row.title?.english || row.title?.romaji || "Untitled";
          return { id: row.id, title, image: row.coverImage?.medium || "", meta: [role, row.format, row.startDate?.year].filter(Boolean).join(" · "), ref: { type: "show", id: row.id, title, extra: { source: "anilist", category } } };
        };
        const media = (person.media?.nodes || []).map(row => mediaCard(row));
        // Voice actors and staff list their credits as edges (role + the title), not as a plain media list.
        const voiceCredits = unique((person.characterMedia?.edges || []).filter(edge => edge.node), edge => edge.node.id).map(edge => mediaCard(edge.node, edge.characters?.[0]?.name?.full ? `as ${edge.characters[0].name.full}` : ""));
        const staffCredits = unique((person.staffMedia?.edges || []).filter(edge => edge.node), edge => edge.node.id).map(edge => mediaCard(edge.node, edge.staffRole || ""));
        const facts = entity === "staff"
          ? [["Occupations", person.primaryOccupations], ["Language", person.language], ["Years active", (person.yearsActive || []).join("–")], ["Hometown", person.homeTown]]
          : [["Also known as", person.name?.native]];
        return { type: entity === "character" ? "character" : "person", source: "AniList", title: name, image: person.image?.large || person.image?.medium || "", url: person.siteUrl || `https://anilist.co/${entity}/${personId}`, description: clean(person.description || ""), facts: facts.filter(([, value]) => value), sections: [{ title: "Appears in", kind: "shows", items: media }, { title: "Voice roles", kind: "shows", items: voiceCredits }, { title: "Staff credits", kind: "shows", items: staffCredits }].filter(section => section.items.length) };
      }
      if (/^tvdb:\d+$/i.test(String(ref.id))) {
        const personId = String(ref.id).split(":")[1];
        const person = (await controller.tvdbGet(`/people/${encode(personId)}/extended`, settings)).data || {};
        const biography = (person.biographies || []).find(row => /^eng/i.test(row.language || "")) || (person.biographies || [])[0];
        const bio = biography?.biography || biography?.overview || biography?.text || "";
        const remote = Object.fromEntries((person.remoteIds || []).map(row => [String(row.sourceName || "").toLowerCase(), row.id]));
        const links = remote.imdb ? [{ label: "IMDb", url: `https://www.imdb.com/name/${remote.imdb}/` }] : [];
        const facts = [["Born", person.birth], ["Died", person.death], ["Birthplace", person.birthPlace], ["Also known as", (person.aliases || []).map(row => row.name).filter(Boolean)]]
          .filter(([, value]) => Array.isArray(value) ? value.length : value);
        return { type: "person", source: "TheTVDB", title: person.name || ref.title, image: person.image || "", url: `https://thetvdb.com/people/${personId}`, description: clean(bio || person.overview || ""), facts, links, sections: [{ title: "Appears in", kind: "shows", items: unique((person.characters || []).filter(row => row.seriesId || row.movieId), row => `${row.seriesId || row.movieId}`).slice(0, 40).map(row => { const isMovie = Boolean(row.movieId), id = row.seriesId || row.movieId, title = row.series?.name || row.movie?.name || row.name || "Title"; return { id, title, meta: row.name ? `as ${row.name}` : "", image: row.series?.image || row.movie?.image || row.image || "", ref: { type: "show", id, title, extra: { source: "tvdb", category: isMovie ? "movie" : "series" } } }; }) }].filter(section => section.items.length), raw: person };
      }
      if (/^imdb:nm\d+$/i.test(String(ref.id))) {
        const personId = String(ref.id).split(":")[1];
        // A blocked IMDb profile page falls back to TMDB's profile for the same IMDb name id (credits included) when a key is saved.
        const viaTmdb = async reason => {
          if (settings.apiKeys?.tmdb?.trim()) {
            try {
              const found = await controller.tmdbGet(`/find/${encode(personId)}?external_source=imdb_id`, settings);
              const match = found.person_results?.[0];
              if (match?.id) return { ...(await loadRef({ ...ref, id: `tmdb:${match.id}` }, settings)), source: "IMDb (via TMDB)", url: `https://www.imdb.com/name/${personId}/` };
            } catch (_) {}
          }
          // The same person from the catalogue that supplied the cast list (e.g. TVmaze) is the next best thing to IMDb's own page.
          if (ref.extra?.alt?.id) { try { const alt = await loadRef({ ...ref.extra.alt }, settings); return { ...alt, source: `IMDb (via ${alt.source || "catalogue"})`, url: `https://www.imdb.com/name/${personId}/` }; } catch (_) {} }
          // No TMDB fallback: still open a basic profile (name + IMDb link) instead of a dead-end error.
          return { type: "person", source: "IMDb", title: ref.title || "Cast member", image: "", url: `https://www.imdb.com/name/${personId}/`, description: `${reason} Use the link to open the full profile on IMDb, or add a TMDB API key in Metadata Sources to load it here.`, facts: [], sections: [] };
        };
        let html;
        try { html = await controller.sourceText("imdb", `https://www.imdb.com/name/${encode(personId)}/`, settings, { noCache: true }); }
        catch (error) { return viaTmdb(error?.status === 403 || error?.status === 202 ? "IMDb blocked this profile request. Open IMDb below, complete any prompt, then ScreenMark will retry." : error?.message || "IMDb profile could not be loaded."); }
        const person = ldJsonType(html, "Person") || ldJson(html);
        if (!person) return viaTmdb("IMDb did not return readable profile details.");
        const facts = [["Job", person.jobTitle], ["Known for", person.knowsAbout], ["Born", person.birthDate], ["Birthplace", person.birthPlace?.name || person.birthPlace], ["Also known as", person.alternateName]].filter(([, value]) => value);
        const profile = { type: "person", source: "IMDb", title: person.name || ref.title, image: rtImage(person.image), url: `https://www.imdb.com/name/${personId}/`, description: clean(person.description || ""), facts, sections: [] };
        // IMDb often exposes only a short Person JSON-LD record. When a TMDB key is configured,
        // enrich that otherwise-empty cast page with the same external-ID mapping used on failure.
        if (settings.apiKeys?.tmdb?.trim()) {
          try {
            const found = await controller.tmdbGet(`/find/${encode(personId)}?external_source=imdb_id`, settings);
            const match = found.person_results?.[0];
            if (match?.id) {
              const credits = await loadRef({ ...ref, id: `tmdb:${match.id}`, title: profile.title }, settings);
              return { ...credits, source: "IMDb + TMDB", title: profile.title, image: profile.image || credits.image, url: profile.url, description: profile.description || credits.description, facts: [...profile.facts, ...(credits.facts || [])] };
            }
          } catch (_) {}
        }
        return profile;
      }
      if (/^tmdb:\d+$/i.test(String(ref.id))) {
        const personId = String(ref.id).split(":")[1];
        const person = await controller.tmdbGet(`/person/${encode(personId)}?append_to_response=combined_credits,images,external_ids`, settings);
        const image = path => path ? `https://image.tmdb.org/t/p/w342${path}` : "";
        const card = row => {
          const mediaType = row.media_type || (row.title ? "movie" : "tv"), category = mediaType === "movie" ? "movie" : "series";
          const title = row.title || row.name || "Untitled", year = String(row.release_date || row.first_air_date || "").slice(0, 4);
          return { id: row.id, title, meta: [row.character ? `as ${row.character}` : "", year, row.vote_average ? `★ ${Number(row.vote_average).toFixed(1)}` : ""].filter(Boolean).join(" · "), image: image(row.poster_path), url: `https://www.themoviedb.org/${mediaType}/${row.id}`, ref: { type: "show", id: row.id, title, extra: { source: "tmdb", category } } };
        };
        const cast = person.combined_credits?.cast || [], crew = person.combined_credits?.crew || [];
        const movieCredits = unique(cast.filter(row => row.media_type === "movie"), row => row.id).map(card);
        const seriesCredits = unique(cast.filter(row => row.media_type === "tv"), row => row.id).map(card);
        const crewCredits = unique(crew, row => `${row.id}:${row.job}:${row.media_type}`).map(row => ({ ...card(row), meta: [row.job, String(row.release_date || row.first_air_date || "").slice(0, 4)].filter(Boolean).join(" · ") }));
        const facts = [["Known for", person.known_for_department], ["Born", person.birthday], ["Died", person.deathday], ["Birthplace", person.place_of_birth], ["Gender", person.gender === 1 ? "Female" : person.gender === 2 ? "Male" : person.gender ? "Non-binary" : ""], ["Also known as", person.also_known_as], ["Popularity", person.popularity]].filter(([, value]) => value);
        return { type: "person", source: "TMDB", title: person.name || ref.title, image: image(person.profile_path), url: person.homepage || `https://www.themoviedb.org/person/${personId}`, description: clean(person.biography), facts, sections: [{ title: `Series (${seriesCredits.length})`, kind: "shows", items: seriesCredits }, { title: `Movies (${movieCredits.length})`, kind: "shows", items: movieCredits }, { title: `Crew credits (${crewCredits.length})`, kind: "shows", items: crewCredits }].filter(section => section.items.length), raw: person };
      }
      const [person, cast, crew, guest] = await Promise.all([
        get(`${base}/people/${id}`, settings),
        get(`${base}/people/${id}/castcredits?embed[]=show&embed[]=character`, settings).catch(() => []),
        get(`${base}/people/${id}/crewcredits?embed=show`, settings).catch(() => []),
        get(`${base}/people/${id}/guestcastcredits?embed[]=episode&embed[]=character`, settings).catch(() => [])
      ]);
      const roleOf = row => row._embedded?.character?.name ? `as ${row._embedded.character.name}` : "";
      const castShows = unique(cast, row => row._embedded?.show?.id).map(row => ({ ...showCard(row._embedded.show), meta: [roleOf(row), row._embedded.show.premiered?.slice(0, 4)].filter(Boolean).join(" · ") }));
      const crewShows = unique(crew, row => `${row._embedded?.show?.id}:${row.type}`).map(row => ({ ...showCard(row._embedded.show), meta: [row.type, row._embedded.show.premiered?.slice(0, 4)].filter(Boolean).join(" · ") }));
      const guestRows = unique(guest, row => row._embedded?.episode?.id).slice(0, 60);
      const showIds = [...new Set(guestRows.map(row => idFromHref(row._embedded.episode._links?.show?.href)).filter(Boolean))].slice(0, 24);
      const names = Object.fromEntries(await Promise.all(showIds.map(showId => get(`${base}/shows/${showId}`, settings).then(row => [showId, row]).catch(() => [showId, null]))));
      const guestEpisodes = guestRows.map(row => {
        const ep = row._embedded.episode, parent = names[idFromHref(ep._links?.show?.href)];
        return { id: ep.id, title: `${parent?.name ? `${parent.name} · ` : ""}S${ep.season}E${ep.number} · ${ep.name}`, meta: [roleOf(row), ep.airdate].filter(Boolean).join(" · "), image: ep.image?.medium || parent?.image?.medium || "", ref: { type: "episode", id: ep.id, title: ep.name } };
      });
      const facts = [["Born", person.birthday], ["Died", person.deathday], ["Country", person.country?.name], ["Gender", person.gender]].filter(([, value]) => value);
      return { type: "person", source: "TVmaze", title: person.name, image: person.image?.original || person.image?.medium || "", url: person.url, facts, sections: [
        { title: `Series (${castShows.length})`, kind: "shows", items: castShows },
        { title: `Crew credits (${crewShows.length})`, kind: "shows", items: crewShows },
        { title: `Guest appearances (${guestEpisodes.length})`, kind: "episodes-list", items: guestEpisodes }
      ].filter(section => section.items.length) };
    }
    if (ref.type === "character") {
      const jikanCharacter = String(ref.id).match(/^jikan-character:(\d+)$/), kitsuCharacter = String(ref.id).match(/^kitsu-character:([^:]+)$/);
      if (jikanCharacter) {
        const characterId = jikanCharacter[1], character = (await jikanGet(`https://api.tenrai.org/v1/characters/${characterId}/full`, settings)).data;
        if (!character) throw new Error("Tenrai could not load this character.");
        const media = (character.anime || []).slice(0, 40).map(row => ({ title: row.anime?.title || "Anime", meta: row.role || "", image: row.anime?.images?.jpg?.image_url || "", ref: row.anime?.mal_id ? { type: "show", id: row.anime.mal_id, title: row.anime.title, extra: { source: "jikan", category: "series" } } : null }));
        const actors = (character.voices || []).slice(0, 30).map(row => ({ title: row.person?.name || "Voice actor", meta: row.language || "", image: row.person?.images?.jpg?.image_url || "", ref: row.person?.mal_id ? { type: "person", id: `jikan-person:${row.person.mal_id}`, title: row.person.name, extra: { source: "jikan" } } : null }));
        return { type: "character", source: "MyAnimeList (Tenrai)", title: character.name || ref.title, image: character.images?.jpg?.image_url || "", url: character.url, description: clean(character.about || ""), facts: character.name_kanji ? [["Name", character.name_kanji]] : [], sections: [{ title: "Voice actors", kind: "people", items: actors }, { title: "Appears in", kind: "shows", items: media }].filter(section => section.items.length) };
      }
      if (kitsuCharacter) {
        const characterId = kitsuCharacter[1], character = (await get(`https://kitsu.io/api/edge/characters/${encode(characterId)}`, settings)).data, attrs = character?.attributes || {};
        if (!character) throw new Error("Kitsu could not load this character.");
        let appearances = [];
        try { appearances = kitsuCredits(await get(`https://kitsu.io/api/edge/characters/${encode(characterId)}/media-characters?include=media&page[limit]=20`, settings), row => row.attributes?.role ? String(row.attributes.role).replace(/^./, c => c.toUpperCase()) : ""); } catch (_) {}
        return { type: "character", source: "Kitsu", title: attrs.name || ref.title, image: attrs.image?.original || attrs.image?.large || "", url: `https://kitsu.io/characters/${characterId}`, description: clean(attrs.description || ""), facts: [["Japanese name", attrs.names?.ja_jp]].filter(([, value]) => value), sections: [{ title: "Appears in", kind: "shows", items: appearances }].filter(section => section.items.length) };
      }
      const anilistCharacter = String(ref.id).match(/^anilist-character:(\d+)$/);
      if (anilistCharacter) {
        const characterId = Number(anilistCharacter[1]);
        const query = `query($id:Int){Character(id:$id){id name{full native} image{large medium} description siteUrl media(sort:POPULARITY_DESC,perPage:15){nodes{id title{english romaji}format startDate{year}coverImage{medium}}}}}`;
        const result = anilistResponse(await get("https://graphql.anilist.co", { ...settings, method: "POST", headers: POST_JSON, body: JSON.stringify({ query, variables: { id: characterId } }) }));
        const character = result.Character;
        if (!character) throw new Error("AniList could not load this character.");
        const media = (character.media?.nodes || []).map(row => {
          const category = row.format === "MOVIE" ? "movie" : "series", title = row.title?.english || row.title?.romaji || "Untitled";
          return { id: row.id, title, image: row.coverImage?.medium || "", meta: [row.format, row.startDate?.year].filter(Boolean).join(" · "), ref: { type: "show", id: row.id, title, extra: { source: "anilist", category } } };
        });
        return { type: "character", source: "AniList", title: character.name?.full || ref.title || "Unknown", image: character.image?.large || character.image?.medium || "", url: character.siteUrl || `https://anilist.co/character/${characterId}`, description: clean(character.description || ""), facts: character.name?.native ? [["Also known as", character.name.native]] : [], sections: media.length ? [{ title: "Appears in", kind: "shows", items: media }] : [] };
      }
      const character = await get(`${base}/characters/${id}`, settings), extra = ref.extra || {};
      const actors = extra.person ? [{ title: extra.person.name, image: extra.person.image || "", ref: { type: "person", id: extra.person.id, title: extra.person.name } }] : [];
      const shows = extra.show ? [{ id: extra.show.id, title: extra.show.name, image: extra.show.image || "", meta: "Series" }] : [];
      return { type: "character", source: "TVmaze", title: character.name, image: character.image?.original || character.image?.medium || "", url: character.url, facts: [], sections: [{ title: "Played by", kind: "people", items: actors }, { title: "Appears in", kind: "shows", items: shows }].filter(section => section.items.length) };
    }
    if (ref.type === "episode") {
      if (ref.extra?.source === "jikan") {
        const animeId = Number(ref.extra.animeId), episodeNumber = Number(ref.extra.number || ref.id);
        if (!Number.isSafeInteger(animeId) || animeId <= 0 || !Number.isSafeInteger(episodeNumber) || episodeNumber <= 0) throw new Error("Tenrai did not provide a valid episode reference.");
        const episode = (await jikanGet(`https://api.tenrai.org/v1/anime/${animeId}/episodes/${episodeNumber}`, settings)).data;
        if (!episode) throw new Error("Tenrai could not load this episode.");
        const row = episode.episode || episode, seriesTitle = ref.extra.series || "Anime";
        const series = [{ title: seriesTitle, meta: "Series", ref: { type: "show", id: animeId, title: seriesTitle, extra: { source: "jikan", category: ref.extra.category || "series" } } }];
        return { type: "episode", source: "MyAnimeList (Tenrai)", title: row.title || ref.title || `Episode ${episodeNumber}`, subtitle: `${seriesTitle} · Episode ${episodeNumber}`, image: row.images?.jpg?.image_url || "", url: row.url, description: clean(row.synopsis || ""), facts: [["Aired", row.aired?.from || row.aired], ["Rating", row.score ? `★ ${row.score}` : ""], ["Episode", episodeNumber], ["Filler", row.filler ? "Yes" : ""], ["Recap", row.recap ? "Yes" : ""]].filter(([, value]) => value), sections: [{ title: "Series", kind: "shows", items: series }], raw: row };
      }
      if (ref.extra?.source === "kitsu") {
        const episodeId = String(ref.id), response = await get(`https://kitsu.io/api/edge/episodes/${encode(episodeId)}?include=media`, settings), row = response.data, attrs = row?.attributes || {};
        if (!row) throw new Error("Kitsu could not load this episode.");
        const media = (response.included || []).find(entry => entry.type === "anime"), mediaAttrs = media?.attributes || {}, seriesTitle = ref.extra.series || mediaAttrs.titles?.en || mediaAttrs.canonicalTitle || "Anime";
        const series = [{ title: seriesTitle, meta: "Series", image: mediaAttrs.posterImage?.small || "", ref: { type: "show", id: media?.id || ref.extra.animeId, title: seriesTitle, extra: { source: "kitsu", category: ref.extra.category || "series" } } }];
        return { type: "episode", source: "Kitsu", title: attrs.canonicalTitle || attrs.titles?.en || ref.title || `Episode ${attrs.number || ""}`, subtitle: `${seriesTitle} · Episode ${attrs.number || ref.extra.number || ""}`, image: attrs.thumbnail?.original || attrs.thumbnail?.large || "", url: `https://kitsu.io/episodes/${episodeId}`, description: clean(attrs.synopsis || attrs.description || ""), facts: [["Aired", attrs.airDate], ["Number", attrs.number], ["Length", attrs.length ? `${attrs.length} min` : ""]].filter(([, value]) => value), sections: [{ title: "Series", kind: "shows", items: series }], raw: row };
      }
      if (ref.extra?.source === "tenrai") {
        const malId = Number(ref.extra.malId), episodeId = Number(ref.id);
        if (!Number.isSafeInteger(malId) || malId <= 0 || !Number.isSafeInteger(episodeId) || episodeId <= 0) throw new Error("AniList did not provide a valid episode reference.");
        const episode = (await animeEpisodeGet(`https://api.tenrai.org/v1/anime/${malId}/episodes/${episodeId}`, settings)).data;
        if (!episode) throw new Error("MyAnimeList could not load this episode.");
        const series = ref.extra.anilistId ? [{ id: ref.extra.anilistId, title: ref.extra.series || "Series", meta: "Series", ref: { type: "show", id: ref.extra.anilistId, title: ref.extra.series || "Series", extra: { source: "anilist", category: "series" } } }] : [];
        const url = episode.url || ref.extra.url || `https://myanimelist.net/anime/${malId}`;
        const runtime = Math.round((Number(episode.duration) || 0) / 60), image = episode.images?.jpg?.image_url || episode.images?.webp?.image_url || "";
        return { type: "episode", source: "MyAnimeList", title: episode.title || ref.title || `Episode ${ref.extra.number || episodeId}`, subtitle: `${ref.extra.series || "Series"} · Episode ${ref.extra.number || episodeId}`, image, url, description: clean(episode.synopsis || ref.extra.episode?.description || ""), facts: [["Aired", episode.aired?.from || episode.aired], ["Runtime", runtime ? `${runtime} min` : ""], ["Rating", episode.score ? `★ ${episode.score}` : ""], ["Episode", ref.extra.number || episodeId]].filter(([, value]) => value), sections: [{ title: "Series", kind: "shows", items: series }].filter(section => section.items.length), raw: episode };
      }
      if (ref.extra?.source === "tvdb") {
        const row = (await controller.tvdbGet(`/episodes/${encode(ref.id)}/extended`, settings)).data || {};
        const people = unique(row.characters || [], person => `${person.peopleId}:${person.name}`).filter(person => person.personName).map(person => ({ title: person.personName, meta: person.name ? `as ${person.name}` : person.peopleType || "Actor", image: person.personImgURL || person.image || "", url: person.peopleId ? `https://thetvdb.com/people/${person.peopleId}` : "", ref: person.peopleId ? { type: "person", id: `tvdb:${person.peopleId}`, title: person.personName } : null }));
        const seriesId = row.seriesId || ref.extra?.seriesId;
        const series = seriesId ? [{ id: seriesId, title: ref.extra?.series || "Series", meta: "Series", ref: { type: "show", id: seriesId, title: ref.extra?.series || "Series", extra: { source: "tvdb", category: "series" } } }] : [];
        const image = row.image || "";
        const facts = [["Aired", row.aired], ["Runtime", row.runtime ? `${row.runtime} min` : ""], ["Season", row.seasonNumber ?? ref.extra?.season], ["Episode", row.number ?? ref.extra?.number], ["Production code", row.productionCode], ["Content rating", row.contentRatings?.[0]?.name]].filter(([, value]) => value !== undefined && value !== null && value !== "");
        return { type: "episode", source: "TheTVDB", title: row.name || ref.title || "Episode", subtitle: `${ref.extra?.series || "Series"} · S${row.seasonNumber ?? ref.extra?.season}E${row.number ?? ref.extra?.number}`, image, description: clean(row.overview || ""), url: `https://thetvdb.com/episodes/${ref.id}`, facts, sections: [{ title: "Series", kind: "shows", items: series }, { title: "Cast", kind: "people", items: people }].filter(section => section.items.length), raw: row };
      }
      if (ref.extra?.source === "imdb" || /^imdb-episode:tt\d+$/i.test(String(ref.id))) {
        const imdbId = ref.extra?.imdbId || String(ref.id).match(/tt\d+/i)?.[0] || "";
        if (!imdbId) throw new Error("IMDb did not provide an episode ID for this entry.");
        // When IMDb blocks the page, the episode is rebuilt from what the guide already saved plus OMDb (by episode id, when a key exists).
        const savedEpisode = async reason => {
          const fb = ref.extra?.episode || {}, key = settings.apiKeys?.omdb?.trim();
          let o = null;
          if (key) { try { o = await get(`https://www.omdbapi.com/?apikey=${encode(key)}&i=${encode(imdbId)}&plot=full`, settings); if (o?.Response === "False") o = null; } catch (_) {} }
          if (!o && !fb.description && !fb.airdate && !fb.image) throw new Error(reason);
          const na = value => value && value !== "N/A" ? value : "", people = (value, meta) => toList(na(value)).map(name => ({ title: name, meta }));
          const rating = numberFrom(na(o?.imdbRating)) || Number(fb.rating) || 0, number = Number(o?.Episode || ref.extra?.number) || 0, season = Number(o?.Season || ref.extra?.season) || 0;
          return { type: "episode", source: o ? "IMDb (via OMDb)" : "IMDb (saved guide)", title: na(o?.Title) || ref.title || `Episode ${number}`, subtitle: `${ref.extra?.series || na(o?.Series) || "Series"}${season ? ` · S${season}` : ""}${number ? `E${number}` : ""}`, image: na(o?.Poster) || fb.image || "", description: na(o?.Plot) || fb.description || "", url: `https://www.imdb.com/title/${encode(imdbId)}/`, facts: [["Aired", na(o?.Released) || fb.airdate], ["Runtime", na(o?.Runtime) || (Number(fb.runtime) ? `${fb.runtime} min` : "")], ["IMDb rating", rating ? `★ ${rating.toFixed(1)}` : ""], ["Votes", na(o?.imdbVotes)], ["Season", season], ["Episode", number]].filter(([, value]) => value), sections: [{ title: "Cast", kind: "people", items: people(o?.Actors, "Actor") }, { title: "Staff", kind: "people", items: [...people(o?.Director, "Director"), ...people(o?.Writer, "Writer")] }].filter(section => section.items.length) };
        };
        let html;
        try { html = await controller.sourceText("imdb", `https://www.imdb.com/title/${encode(imdbId)}/`, settings, { noCache: true }); }
        catch (error) { return savedEpisode(error?.status === 403 || error?.status === 202 ? "IMDb blocked this episode request. Open IMDb below, complete any prompt, then ScreenMark will retry." : error?.message || "IMDb episode details could not be loaded."); }
        const ep = ldJsonType(html, "TVEpisode") || ldJson(html);
        if (!ep) return savedEpisode("IMDb did not return readable episode details. Open IMDb below, complete any prompt, then retry.");
        const fallback = ref.extra?.episode || {}, episodeNumber = Number(ep.episodeNumber || ref.extra?.number) || 0;
        const season = Number(ep.partOfSeason?.seasonNumber || ref.extra?.season) || 0;
        const rating = Number(ep.aggregateRating?.ratingValue) || Number(fallback.rating) || 0;
        const image = rtImage(ep.image) || fallback.image || "";
        const actors = row => (Array.isArray(row) ? row : row ? [row] : []).map(person => ({ title: person.name, meta: person.characterName || person.character ? `as ${person.characterName || person.character}` : "Actor", url: imdbNameUrl(person) })).filter(person => person.title);
        const description = clean(ep.description || ep.abstract || "") || fallback.description || "";
        const seriesName = ep.partOfSeries?.name || ref.extra?.series || "Series";
        return { type: "episode", source: "IMDb", title: ep.name || ref.title || `Episode ${episodeNumber}`, subtitle: `${seriesName}${season ? ` · S${season}` : ""}${episodeNumber ? `E${episodeNumber}` : ""}`, image, description, url: `https://www.imdb.com/title/${encode(imdbId)}/`, facts: [["Aired", ep.datePublished || ep.dateCreated || fallback.airdate], ["Runtime", isoMinutes(ep.duration) ? `${isoMinutes(ep.duration)} min` : Number(fallback.runtime) ? `${fallback.runtime} min` : ""], ["IMDb rating", rating ? `★ ${rating.toFixed(1)}` : ""], ["Votes", ep.aggregateRating?.ratingCount], ["Season", season], ["Episode", episodeNumber], ["Rated", ep.contentRating]].filter(([, value]) => value), sections: [{ title: "Cast", kind: "people", items: actors(ep.actor) }, { title: "Staff", kind: "people", items: [...actors(ep.director).map(row => ({ ...row, meta: "Director" })), ...actors(ep.creator).map(row => ({ ...row, meta: "Creator" }))] }].filter(section => section.items.length), raw: ep };
      }
      if (ref.extra?.source === "rottentomatoes" || /^\/tv\/[^/]+\/s\d{1,3}\/e\d{1,3}/i.test(String(ref.id))) {
        const path = String(ref.id).startsWith("/") ? String(ref.id) : `/${ref.id}`;
        const html = await controller.sourceText("rottentomatoes", `https://www.rottentomatoes.com${path}`, settings, { noCache: true });
        const ep = ldJson(html);
        if (!ep) throw new Error("Rotten Tomatoes did not return readable episode details.");
        const critics = rtScore(html, "tomatometer") || Number(ep.aggregateRating?.ratingValue) || 0;
        const rating = critics > 10 ? Math.round(critics) / 10 : critics;
        const score = rtScore(html, "audience");
        const epNumber = Number(ep.episodeNumber || path.match(/\/e(\d+)/i)?.[1]) || 0;
        const season = Number(ep.partOfSeason?.seasonNumber || path.match(/\/s(\d+)/i)?.[1]) || 0;
        const episodeFallback = ref.extra?.episode || {};
        const parentTitle = ep.partOfSeries?.name || ref.extra?.series || "Series";
        const image = rtImage(ep.image) || episodeFallback.image || "";
        const people = value => (Array.isArray(value) ? value : value ? [value] : []).map(row => ({ title: row.name || row.title, url: row.sameAs || "" })).filter(row => row.title);
        const rawDescription = clean(ep.description || ep.abstract || ""), description = /discover reviews, ratings, and trailers/i.test(rawDescription) ? episodeFallback.description || "" : rawDescription || episodeFallback.description || "";
        const fallbackRuntime = Number(episodeFallback.runtime) || 0, fallbackRating = Number(episodeFallback.rating) || 0;
        return { type: "episode", source: "Rotten Tomatoes", title: ep.name || ref.title || `Episode ${epNumber}`, subtitle: `${parentTitle}${season ? ` · S${season}` : ""}${epNumber ? `E${epNumber}` : ""}`, image, description, url: `https://www.rottentomatoes.com${path}`, facts: [["Aired", ep.datePublished || ep.dateCreated || episodeFallback.airdate], ["Runtime", isoMinutes(ep.duration) ? `${isoMinutes(ep.duration)} min` : fallbackRuntime ? `${fallbackRuntime} min` : ""], ["Tomatometer", critics ? `${critics}%` : ""], [episodeFallback.ratingSource === "TVmaze" ? "TVmaze rating" : "Rating", rating ? `★ ${rating.toFixed(1)}` : fallbackRating ? `★ ${fallbackRating.toFixed(1)}` : ""], ["Audience score", score ? `${score}%` : ""], ["Season", season], ["Episode", epNumber], ["Rated", ep.contentRating]].filter(([, value]) => value), sections: [{ title: "Cast", kind: "people", items: people(ep.actor) }, { title: "Staff", kind: "people", items: [...people(ep.director).map(row => ({ ...row, meta: "Director" })), ...people(ep.producer).map(row => ({ ...row, meta: "Producer" }))] }].filter(section => section.items.length), raw: ep };
      }
      if (/^tt\d+$/i.test(String(ref.id))) {
        const key = settings.apiKeys?.omdb?.trim();
        if (!key) throw new Error("Add an OMDb API key in Settings → Metadata Sources to load this episode.");
        const row = await get(`https://www.omdbapi.com/?apikey=${encode(key)}&i=${encode(ref.id)}&plot=full`, settings);
        if (row.Response === "False") throw new Error(row.Error || "OMDb could not find this episode.");
        const na = value => value && value !== "N/A" ? value : "";
        const asPeople = (value, meta) => toList(na(value)).map(name => ({ title: name, meta, image: "" }));
        const season = na(row.Season), episode = na(row.Episode);
        return { type: "episode", source: "OMDb", title: na(row.Title) || ref.title, subtitle: [na(row.Series), season && episode ? `S${season}E${episode}` : ""].filter(Boolean).join(" · "), image: na(row.Poster), description: na(row.Plot), url: row.imdbID ? `https://www.imdb.com/title/${row.imdbID}/` : "", facts: [["Aired", na(row.Released)], ["Runtime", na(row.Runtime)], ["Rating", na(row.imdbRating) ? `★ ${row.imdbRating}` : ""], ["Votes", na(row.imdbVotes)], ["Rated", na(row.Rated)], ["Season", season], ["Episode", episode]].filter(([, value]) => value), sections: [{ title: "Cast", kind: "people", items: asPeople(row.Actors, "Actor") }, { title: "Staff", kind: "people", items: [...asPeople(row.Director, "Director"), ...asPeople(row.Writer, "Writer")] }].filter(section => section.items.length), raw: row };
      }
      const tmdbEpisodeRef = String(ref.id).match(/^tmdb-episode:(\d+):(\d+):(\d+)$/);
      if (ref.extra?.source === "tmdb" || tmdbEpisodeRef) {
        const { showId, season, episode } = ref.extra?.source === "tmdb" ? ref.extra : { showId: tmdbEpisodeRef[1], season: tmdbEpisodeRef[2], episode: tmdbEpisodeRef[3] };
        const row = await controller.tmdbGet(`/tv/${encode(showId)}/season/${encode(season)}/episode/${encode(episode)}?append_to_response=credits,images`, settings);
        const tmdbImage = path => path ? `https://image.tmdb.org/t/p/w500${path}` : "";
        const episodeCast = (row.credits?.cast || row.guest_stars || []).map(person => ({ title: person.name, meta: person.character ? `as ${person.character}` : "", image: tmdbImage(person.profile_path), url: `https://www.themoviedb.org/person/${person.id}`, ref: { type: "person", id: `tmdb:${person.id}`, title: person.name } }));
        const episodeCrew = (row.credits?.crew || []).map(person => ({ title: person.name, meta: person.job || person.department || "Crew", image: tmdbImage(person.profile_path), url: `https://www.themoviedb.org/person/${person.id}`, ref: { type: "person", id: `tmdb:${person.id}`, title: person.name } }));
        const stills = (row.images?.stills || []).map((still, index) => ({ title: `Still ${index + 1}`, image: tmdbImage(still.file_path) }));
        return { type: "episode", source: "TMDB", title: row.name || ref.title, subtitle: `${row.show_name || "Series"} · S${season}E${episode}`, image: tmdbImage(row.still_path), landscape: Boolean(row.still_path), url: `https://www.themoviedb.org/tv/${showId}/season/${season}/episode/${episode}`, description: clean(row.overview), facts: [["Aired", row.air_date], ["Runtime", row.runtime ? `${row.runtime} min` : ""], ["Rating", row.vote_average ? `★ ${row.vote_average}` : ""], ["Votes", row.vote_count], ["Production code", row.production_code]].filter(([, value]) => value), sections: [{ title: "Cast", kind: "people", items: episodeCast }, { title: "Crew", kind: "people", items: episodeCrew }, { title: "Screenshots", kind: "gallery", items: stills }].filter(section => section.items.length), raw: row };
      }
      const [ep, guestCast, guestCrew] = await Promise.all([get(`${base}/episodes/${id}?embed=show`, settings), get(`${base}/episodes/${id}/guestcast?embed[]=person&embed[]=character`, settings).catch(() => []), get(`${base}/episodes/${id}/guestcrew?embed=person`, settings).catch(() => [])]);
      const parent = ep._embedded?.show;
      const asRef = person => person?.id ? { type: "person", id: person.id, title: person.name } : null;
      const guests = unique(guestCast, row => `${row.person?.id}:${row.character?.id}`).map(row => ({ title: row.person?.name, meta: row.character?.name ? `as ${row.character.name}` : "", image: row.person?.image?.medium || "", url: row.person?.url, ref: asRef(row.person) }));
      const crewRows = unique(guestCrew, row => `${row.person?.id}:${row.type}`).map(row => ({ title: row.person?.name, meta: row.type, image: row.person?.image?.medium || "", url: row.person?.url, ref: asRef(row.person) }));
      return { type: "episode", source: "TVmaze", title: ep.name, subtitle: `${parent?.name ? `${parent.name} · ` : ""}S${ep.season}E${ep.number}`, image: ep.image?.original || ep.image?.medium || "", landscape: !!ep.image, url: ep.url, description: clean(ep.summary),
        facts: [["Aired", ep.airdate], ["Runtime", ep.runtime ? `${ep.runtime} min` : ""], ["Rating", ep.rating?.average ? `★ ${ep.rating.average}` : ""], ["Type", ep.type !== "regular" ? ep.type : ""]].filter(([, value]) => value),
        sections: [{ title: "Show", kind: "shows", items: parent ? [showCard(parent)] : [] }, { title: "Guest cast", kind: "people", items: guests }, { title: "Guest crew", kind: "people", items: crewRows }].filter(section => section.items.length) };
    }
    throw new Error("This link type cannot be opened in the app.");
  };

  const load = async (item, settings = {}) => {
    if (!item?.metadataSource || !item?.providerId) throw new Error("This entry has no source ID to load details from.");
    const source = metadata.providers.find(row => row.key === item.metadataSource && row.categories.includes(item.category));
    if (source?.custom) {
      if (!metadata.isEnabled(source.key, settings)) throw new Error(`${source.name} is disabled in Metadata Sources.`);
      const config = source.config, loaded = await controller.loadCustomDetails(config, item, settings);
      const map = config.detailMap || {}, root = loaded?.root || {}, text = path => loaded?.pickText(root, path) || "", list = path => loaded?.pickList(root, path) || [];
      const shots = list(map.screenshots).map((image, index) => ({ title: `Image ${index + 1}`, image, url: image })).filter(row => /^https?:/i.test(row.image));
      const runtime = numberFrom(text(map.runtime)), episodes = numberFrom(text(map.episodes));
      return details(source.key, item, { title: text(map.title) || item.title, description: text(map.description) || item.description, image: text(map.image) || item.image, year: text(map.released).slice(0, 4) || item.year, rating: Number(text(map.rating)) || 0, url: text(map.url) || item.url, goal: episodes || item.goal, sections: shots.length ? [{ title: "Images", kind: "gallery", items: shots }] : [], tags: list(map.tags), links: item.url ? [{ label: `Open on ${source.name}`, url: item.url }] : [], watch: { runtimeMinutes: runtime, episodeCount: episodes, seasonCount: numberFrom(text(map.seasons)) }, fields: [["Released", text(map.released)], ["Genres", list(map.genres)], ["Director", list(map.directors)], ["Cast", list(map.cast)], ["Network", text(map.network)], ["Runtime", runtime ? `${runtime} min` : ""], ["Episodes", episodes || ""], ["Seasons", text(map.seasons)], ["Language", text(map.language)], ["Country", text(map.country)], ["Awards", text(map.awards)]].map(([label, value]) => ({ label, value })) });
    }
    if (!source || typeof loaders[source.key] !== "function") throw new Error(`This ${appKey} app does not support ${item.metadataSource} details for ${item.category}.`);
    if (!metadata.isEnabled(source.key, settings)) throw new Error(`${source.name} is disabled in Metadata Sources.`);
    const id = String(item.providerId);
    const normalizedItem = id.startsWith(`${source.key}:`) ? { ...item, providerId: id.slice(source.key.length + 1) } : item;
    const loaded = await loaders[source.key](normalizedItem, settings);
    return await fillMissingEpisodeStills(normalizedItem, loaded, settings);
  };

  // Some catalogue sources expose the series cover but no episode stills. Resolve
  // those gaps from an exact TVmaze title match, preserving the original episode
  // IDs and never substituting series artwork for a still.
  const normalizeTitle = value => String(value || "").normalize("NFKD").toLocaleLowerCase().replace(/[\p{M}\p{P}\p{S}\p{Z}]+/gu, "");
  const fillMissingEpisodeStills = async (item, loaded, settings) => {
    const guide = loaded?.sections?.find(section => section.kind === "episodes"), rows = guide?.items || [];
    // IMDb already resolves its guide from the exact IMDb ID. A title search
    // here could attach stills from a different series with a duplicate name.
    if (item.category !== "series" || item.metadataSource === "imdb" || !rows.some(row => !row.image) || settings.background) return loaded;
    const aliases = [...new Set([loaded.title, item.title].map(value => String(value || "").trim()).filter(Boolean))].slice(0, 2);
    const candidates = new Map();
    for (const alias of aliases) {
      let results;
      try { results = await get(`https://api.tvmaze.com/search/shows?q=${encode(alias)}`, settings); } catch (_) { continue; }
      for (const result of Array.isArray(results) ? results : []) {
        const show = result?.show;
        if (!show?.id || normalizeTitle(show.name) !== normalizeTitle(alias)) continue;
        const expectedYear = String(loaded.year || item.year || "").slice(0, 4), actualYear = String(show.premiered || "").slice(0, 4);
        if (expectedYear && actualYear && expectedYear !== actualYear) continue;
        candidates.set(String(show.id), show);
      }
      if (candidates.size > 1) break;
    }
    if (candidates.size !== 1) return loaded;
    const show = [...candidates.values()][0];
    let episodes;
    try { episodes = (await get(`https://api.tvmaze.com/shows/${encode(show.id)}?embed[]=episodes`, settings))._embedded?.episodes || []; }
    catch (_) { return loaded; }
    if (!episodes.length) return loaded;
    const stillByPosition = new Map(episodes.filter(ep => ep.image?.original || ep.image?.medium)
      .map(ep => [`${Number(ep.season) || 1}:${Number(ep.number) || 0}`, ep.image?.original || ep.image?.medium]));
    let changed = false;
    guide.items = rows.map(row => {
      if (row.image) return row;
      const still = stillByPosition.get(`${Number(row.season) || 1}:${Number(row.number) || 0}`);
      if (!still) return row;
      changed = true;
      return { ...row, image: still, imageSource: "TVmaze" };
    });
    return changed ? { ...loaded, sections: loaded.sections.map(section => section === guide ? guide : section) } : loaded;
  };
  window.SplitAppDetailController = Object.freeze({ load, loadRef });
})();
