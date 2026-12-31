# ScreenMark metadata sources

The registry in `frontend/backend/features/metadata.js` is the source of truth. Source availability and API-key needs are shown in **Settings → Metadata Sources**.

| Key | Source | Types | Key |
|---|---|---|---|
| `tvmaze` | TVmaze | TV series | No |
| `anilist` | AniList | TV series (anime), Movies (anime) | No |
| `jikan` | MyAnimeList (Tenrai) | TV series (anime), Movies (anime) | No |
| `kitsu` | Kitsu | TV series (anime), Movies (anime) | No |
| `tmdb` | The Movie Database | Movies, TV series | Yes |
| `tvdb` | TheTVDB | Movies, TV series | Yes |
| `imdb` | IMDb (unofficial) | Movies, TV series | No |
| `rottentomatoes` | Rotten Tomatoes (unofficial) | Movies, TV series | No |
| `omdb` | OMDb | Movies, TV series | Required — [get a key](https://www.omdbapi.com/apikey.aspx) |

Suggestions on Discover also use TVmaze schedules and the public iTunes top-movies chart (no key). Search results remain grouped by their originating metadata source.

## What each source returns

- **TVmaze:** poster, summary, genres, status, network and country, schedule, runtime, language, season and episode counts, cast carousel, a full episode guide (tap to mark watched), links to the official site, TVmaze, IMDb and TheTVDB.
- **AniList:** cover and banner, description, format, status, studio, episodes and duration, score, popularity, tags, characters, staff, relations and recommendations, trailer and external links. For anime series, ScreenMark uses AniList's MyAnimeList ID to fetch titled episode records from Tenrai's read-only public anime catalogue, including paginated guides. Requests are serialized and paced, with one retry for transient failures. If no usable guide is returned, ScreenMark tries alternate AniList titles against TVmaze and accepts only exact, unambiguous matches, preferring the matching release year. Tenrai is an unofficial beta public service and can be unavailable; the AniList overview and episode count remain available when no guide provider responds.
- **MyAnimeList (Tenrai):** anime and movie details, synopsis, genres, score, studios, producers, cast/voice actors, characters and a paginated episode guide. Voice actor, character and episode cards open in ScreenMark detail pages. Jikan requests are paced and retry once after rate limiting.
- **Kitsu:** anime and movie details, synopsis, genre, rating and a paginated episode guide. Episode cards open in ScreenMark detail pages. Kitsu does not expose every cast or character relationship for every title, so those sections appear only when available from the selected provider.
- **OMDb:** plot, poster, rated, runtime, genre, director, writer, cast, language, country, awards, Metascore, Rotten Tomatoes and IMDb ratings and votes, seasons, box office, production. An invalid key shows "OMDb rejected your API key". Missing season endpoints are skipped while the rest of the title details load.
- **TMDB:** movie and series details, season and episode guides, cast and crew, episode stills, ratings and person credits. Missing season endpoints (including unavailable specials) are skipped while the rest of the title details load. Add a TMDB API key in Metadata Sources.
- **IMDb:** title and episode structured data, cast and crew, ratings and season information where the page exposes it. IMDb person links open the profile when an IMDb ID is available and otherwise open a name search.
- **Discover shelves (0.2.0):** `trending(category, settings, sourceKey)` builds shelves per source. TMDB uses its official list endpoints (`/{movie|tv}/popular`, `now_playing`, `upcoming`, `on_the_air`, and `discover` with `watch_region=US` and `with_watch_monetization_types` = `flatrate`, `rent` or `free`). Kitsu uses `/trending/anime` and `anime` with `filter[status]`, `ratingRank` and `popularityRank` sorts. Rotten Tomatoes reads the poster shelves (`<section class="dynamic-poster-list">` with `<media-info-tile>` rows) from its home page; movie pages are `/m/…` and series `/tv/…`. IMDb's home page sits behind a bot check, so its shelves are read only when the in-app IMDb session passes it and are otherwise skipped. A shelf with fewer than three titles is dropped, and a failing source never blocks the others.
- **Rotten Tomatoes:** title and series, season and episode data, ratings, cast and crew where available. The public site may limit requests; Android source sessions let you complete a provider prompt yourself before retrying.
- **TheTVDB:** provider-backed movie and series metadata using your API key.

Every loader returns the same detail shape (`schemaVersion: 2`) with `watch` (`runtimeMinutes`, `episodeCount`, `seasonCount`) and a derived `facts` summary. Runtime, episode and season counts, total minutes, genres, release date, directors, writers, networks, languages, countries, status, age rating, rating, awards, box office, tags and alternative names may be saved with the title. Cast/person data is shown from the live provider response and is not persisted for offline use. Detail pages share a Links section with provider pills across titles, episodes and cast/person pages.

## Source-specific results

Each search source returns its own result set and source-specific View all page. Adding a result saves that provider's metadata on a distinct library entry. Same-name entries can coexist when they come from different sources or release years; detail records are not merged across library entries. AniList episode guides are supplemental episode data linked through the title's MyAnimeList ID; the app continues to store the guide with that AniList library record.

## Custom sources

Stored in `preferences.customSources` and registered at runtime as `custom:<id>`:

```json
{
  "id": "a1b2c3d4", "name": "My movie database", "categories": ["movie", "series"],
  "searchUrl": "https://api.example.com/titles?search={query}&key={apikey}",
  "apiKey": "", "apiKeyHeader": "", "resultsPath": "data.results",
  "map": { "title": "name", "id": "id", "image": "poster", "year": "released", "description": "overview", "rating": "rating", "url": "url", "subtitle": "genre" },
  "imageTemplate": "https://img.example.com/{id}.jpg", "suggestionsUrl": "",
  "detailUrl": "https://api.example.com/titles/{id}", "detailRoot": "data",
  "detailMap": { "genres": "genres", "directors": "directors", "cast": "cast", "runtime": "runtime", "episodes": "episode_count" }
}
```

Paths use dots and `[index]`. Only `http(s)` URLs are used; nothing from a custom source is executed. In a PC browser the API must send CORS headers. Local preview calls a custom source endpoint directly and applies that same CORS policy; the fixed-provider proxy is used only for its allowlisted metadata APIs (including the internal Tenrai anime episode endpoint) and image hosts.

## Search, "All" and caching

Search runs enabled sources for the chosen type concurrently and displays each source's results separately. Sources that need a key and have none are skipped. Successful JSON GET responses are cached in Cache Storage (`splitapp_screenmark_metadata`) for six hours; the cache step can never stall a request. The local preview server (`dev-server.js`) proxies the allowlisted built-in metadata APIs and image hosts; user-configured custom endpoints are requested directly and must permit the preview origin through CORS.

## Per-source options

Settings → Metadata Sources → a source's ⚙ page stores `preferences.sourceOptions[key] = { domain, userAgent, cookies }`. The Android app can send source cookies and user-agent headers through its provider-session bridge; the local preview server forwards the corresponding headers. A plain browser may drop them. IMDb and Rotten Tomatoes are read from public pages and may answer with a bot check or require you to complete a prompt in the provider page before retrying.

## Source behavior notes (0.1.5 review)

- **IMDb** reads the public title page, then enriches it by IMDb id: TVmaze (`/lookup/shows?imdb=`, no key), TMDB (`/find`) or OMDb. If the page is blocked, the same catalogue supplies the whole title and its episode pages fall back to the saved guide / OMDb.
- **Tenrai** is queued (2 requests per second, within Tenrai's 120 per minute) and trips a 3-minute fast-fail breaker after two network-level failures, in case `api.tenrai.org` is unreachable; the public Jikan API closed on 1 October 2026.
- **Kitsu** pages are limited to 20 rows; characters / staff come from `mediaCharacters` / `mediaStaff` joins.
- **TheTVDB** exposes no user rating and no episode scores, so those sections are hidden; specials (season 0) are not part of the guide.
- **Developer probe:** `ROOT=$PWD OMDB=… TMDB=… TVDB=… PLAN='[["tmdb","series","breaking bad","Breaking Bad"]]' DEEP=1 node tests/tools/probe-sources.js` loads real data through the app's own loaders; `tests/tools/probe-discover.js` checks every Discover shelf and search.
- **Tenrai fallback:** if `api.tenrai.org` cannot be reached, Tenrai search, Discover shelves and details are served from AniList by MAL id, labelled "via AniList"; person / character / episode pages from before the outage may still need Jikan.

## Cast, crew and character pages by source (0.1.12)

| Source | Cast / crew card opens | Notes |
|---|---|---|
| TVmaze | TVmaze person (series, crew credits, guest appearances) and character pages | Guest appearances render as an episode list. |
| AniList / Tenrai / Kitsu | The source's own staff, voice-actor and character pages | Person ids are prefixed (`anilist-staff:`, `jikan-person:`, `kitsu-person:`) and the page checks that source, not the parent title's. |
| TMDB / TheTVDB | `tmdb:` / `tvdb:` person pages with filmography | Need the source's API key. |
| IMDb | `imdb:nm…` profile scraped from the IMDb name page | If IMDb blocks the page, the TMDB profile (with a key) is used, then the catalogue's profile labelled "IMDb (via …)" linking to the IMDb page, then a basic profile. When IMDb blocks the title itself, people are still looked up on IMDb by name through IMDb's name-suggestion service. |
| Rotten Tomatoes | `rt-celebrity:<slug>` profile read from the person's Rotten Tomatoes page | Portrait, birthday, birthplace, highest/lowest rated, biography, Photos gallery and movie credits (structured data lists movies only; placeholder artwork is replaced by the page's poster tile when present). Photos are shown whole on the first page; only credits are paged. |
| OMDb | `omdb-person:<name>` resolved by name | OMDb returns names only. The profile comes from TMDB (key saved) or TVmaze people search and is labelled "OMDb (via …)"; with no match a basic profile explains why. |

Grouping Shows or Movies by status (eye button) orders sections In Progress, On Hold, custom statuses, Completed, Dropped, Watchlist.
