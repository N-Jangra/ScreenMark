// Placeholder shapes shown while a page is still waiting for its data.
(() => {
  const many = (count, html) => Array.from({ length: count }, () => html).join("");
  const block = name => `<i class="app-skeleton-block ${name}"></i>`;
  const row = `<div class="app-skeleton-row">${block("is-thumb")}<span>${block("is-line")}${block("is-line is-short")}</span></div>`;
  const grid = count => `<div class="app-skeleton-grid">${many(count, block("is-poster"))}</div>`;
  const rows = count => `<div class="app-skeleton-rows">${many(count, row)}</div>`;
  const tiles = `<div class="app-skeleton-tiles">${many(3, block("is-tile"))}</div>`;
  const section = `<div class="app-skeleton-section">${block("is-title")}${block("is-line")}${block("is-line")}${block("is-line is-short")}</div>`;
  const shapes = {
    grid: () => grid(12),
    tiles: () => grid(9),
    rows: () => rows(8),
    profile: () => `${block("is-hero")}${tiles}${block("is-title")}${grid(3)}${block("is-title")}${grid(3)}`,
    statistics: () => `${tiles}${block("is-hero")}${rows(5)}`,
    details: () => many(3, section)
  };
  // Pages that are empty until the saved library has been read. Pages with their own placeholders are left out, and so
  // is Profile: its header and menu must stay usable while the library loads.
  const byPage = { games: "grid", dashboard: "rows", library: "grid", favorites: "grid", search: "rows", statistics: "statistics", achievements: "tiles", status: "grid", series: "grid", movies: "grid", "series-favorites": "grid", "movie-favorites": "grid" };
  const html = (kind, label = "Loading") => shapes[kind] ? `<div class="app-skeleton" role="status" aria-label="${label}">${shapes[kind]()}</div>` : "";
  window.SplitAppSkeleton = { html, forLoading: (page, loading) => loading && byPage[page] ? html(byPage[page], "Loading library") : "" };
})();
