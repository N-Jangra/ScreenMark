// Says where every saved title of one kind stands in the metadata sync, so the numbers always add up to the library.
(() => {
  const summarize = ({ items, entries, category, blockedReason, isStale }) => {
    const rows = new Map((entries || []).map(row => [String(row.id), row]));
    const result = { total: 0, synced: 0, waiting: 0, failed: 0, current: 0, due: 0, blocked: [] };
    for (const item of items || []) {
      if (item.category !== category) continue;
      result.total++;
      const status = rows.get(String(item.id))?.status;
      if (status === "done" || status === "checked") result.synced++;
      else if (status === "queued" || status === "running") result.waiting++;
      else if (status === "failed") result.failed++;
      else {
        const reason = blockedReason(item);
        if (reason) result.blocked.push({ id: String(item.id), title: String(item.title || "Saved title"), reason });
        else if (isStale(item)) result.due++;
        else result.current++;
      }
    }
    return result;
  };

  const markup = (data, category, esc) => {
    if (!data.total) return "";
    const noun = category === "movie" ? "movies" : "shows";
    const ready = data.synced + data.current;
    const parts = [
      data.synced && `${data.synced} synced`, data.current && `${data.current} already up to date`,
      data.waiting && `${data.waiting} waiting`, data.due && `${data.due} due for a sync`,
      data.failed && `${data.failed} failed`, data.blocked.length && `${data.blocked.length} can’t sync`
    ].filter(Boolean);
    const reasons = new Map();
    data.blocked.forEach(row => reasons.set(row.reason, [...(reasons.get(row.reason) || []), row.title]));
    const blocked = data.blocked.length ? `<details class="sync-coverage-blocked"><summary>Why ${data.blocked.length} can’t sync</summary>${[...reasons].map(([reason, titles]) => `<p><strong>${esc(reason)} (${titles.length})</strong>${esc(titles.slice(0, 20).join(", "))}${titles.length > 20 ? ` and ${titles.length - 20} more` : ""}</p>`).join("")}</details>` : "";
    return `<div class="sync-coverage" aria-live="polite"><strong>${ready} of ${data.total} ${noun} are up to date</strong><progress max="${data.total}" value="${ready}"></progress><small>${parts.join(" · ")}</small>${blocked}</div>`;
  };

  window.SplitAppSyncCoverage = Object.freeze({ summarize, markup });
})();
