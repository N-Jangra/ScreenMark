// Thumbnails page: progress of the poster + episode-still refresh started from the profile menu.
(() => {
  window.SplitAppPages = window.SplitAppPages || {};
  const pct = (done, total) => total > 0 ? Math.min(100, Math.round(done / total * 100)) : 0;
  const bar = (label, done, total, detail) => `<div class="thumbs-row"><div class="thumbs-row-head"><strong>${label}</strong><span>${done} / ${total}</span></div><div class="thumbs-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(done, total)}"><span style="width:${pct(done, total)}%"></span></div>${detail ? `<small>${detail}</small>` : ""}</div>`;
  window.SplitAppPages.thumbnails = context => {
    const esc = context.esc, job = context.thumbJob;
    if (!job) return `<section class="sync-page thumbs-page">${window.SplitAppSkeleton?.html("rows") || "<p>Loading…</p>"}</section>`;
    const title = { idle: "Ready", posters: "Refreshing posters", episodes: "Refreshing episode stills", folder: "Saving to the folder", packs: "Building series packs", done: "Finished", stopped: "Stopped", failed: "Failed" }[job.phase] || job.phase;
    const heading = `<header class="detail-page-heading analytics-page-heading"><a class="detail-back" href="#profile"><span aria-hidden="true">‹</span> Back</a><strong>Thumbnails</strong>${job.running
      ? `<button type="button" class="sync-refresh-action" data-thumbs-stop aria-label="Stop" title="Stop"><i data-lucide="square" aria-hidden="true"></i></button>`
      : `<button type="button" class="sync-refresh-action" data-thumbs-start aria-label="${job.phase === "idle" ? "Start refresh" : "Run again"}" title="${job.phase === "idle" ? "Start refresh" : "Run again"}" ${job.available ? "" : "disabled"}><i data-lucide="refresh-cw" aria-hidden="true"></i></button>`}</header>`;
const actions = job.running
      ? `<div class="thumbs-actions"><button type="button" class="thumbs-action" ${job.paused ? "data-thumbs-resume" : "data-thumbs-pause"}>${job.paused ? "Resume" : "Pause"}</button><button type="button" class="thumbs-action" data-thumbs-stop>Stop</button></div>`
      : `<div class="thumbs-actions"><button type="button" class="thumbs-action" data-thumbs-start ${job.available ? "" : "disabled"}>${job.phase === "idle" ? "Start" : "Run again"}</button></div>`;
    const p = job.posters, e = job.episodes, pk = job.packs || { total: 0, done: 0, built: 0 }, f = job.folder || { total: 0, done: 0, failed: 0, thumbnails: 0 };
    const rows = [
      bar("Posters", p.done, p.total, `${p.downloaded} downloaded${p.failed ? `, ${p.failed} failed` : ""}${p.missing ? `, ${p.missing} still without a picture` : ""}`),
      bar("Episode stills (shows)", e.titlesDone, e.titles, `${e.cached} of ${e.total} stills cached${e.failed ? `, ${e.failed} failed` : ""}${job.running && job.phase === "episodes" && job.episodes.current ? `, current ${esc(job.episodes.current)}` : ""}`),
      bar("Saved to folder (stills, pack, thumbnail)", f.done, f.total, `${f.thumbnails} with a thumbnail file${f.failed ? `, ${f.failed} failed` : ""}`),
      bar("Series art packs", pk.done, pk.total, `${pk.built} built or updated (movies never get a pack)`)
    ].join("");
    return `<section class="sync-page thumbs-page">${heading}<header class="thumbs-head"><h2>${esc(job.paused ? "Paused" : title)}</h2><p>${job.running && job.current ? `Working on ${esc(job.current)}` : esc(job.message || "Rebuilds list posters, then every show's episode pictures for all seasons.")}</p>${job.online ? "" : `<p class="thumbs-warn">Offline: only saved pictures can be used.</p>`}</header>${actions}${rows}<h3>Activity</h3><ul class="thumbs-log">${job.log.length ? job.log.map(line => `<li>${esc(line)}</li>`).join("") : "<li>Nothing yet.</li>"}</ul></section>`;
  };
})();
