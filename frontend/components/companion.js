// App lock, release reminders, the home-screen widget and franchise grouping. The same file is used by both apps.
(() => {
  const plugin = () => window.Capacitor?.Plugins?.Companion;
  let host = null, timer = 0, sentReminders = "", sentWidget = "";
  const DAY_HOUR = 9; // reminders fire at 9 in the morning, local time
  // A completed series can still get a new season; a completed film or game has nothing left to announce.
  const finished = item => new RegExp(item.category === "series" ? "^dropped$" : "^(completed|dropped)$", "i").test(String(item.status || ""));

  // A full calendar date only ("2027-03-05", "5 Mar, 2027"); a bare year or month is not enough to remind on.
  const dayOf = value => {
    const text = String(value || "").trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3], DAY_HOUR).getTime();
    if (!/\d{4}/.test(text) || !/(^|\D)\d{1,2}(\D|$)/.test(text)) return 0;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? 0 : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), DAY_HOUR).getTime();
  };
  const episodesOf = item => window.SplitAppLibrary?.episodeInfo?.(item);
  const nextRelease = (item, now) => {
    if (finished(item)) return null;
    if (item.category === "series") {
      for (const episode of episodesOf(item)?.eps || []) {
        const at = dayOf(episode.airdate);
        if (at > now) return { at, text: `S${episode.season} · E${episode.number} is out today.` };
      }
    }
    const at = dayOf(item.releaseDate || item.facts?.released);
    return at > now ? { at, text: "Releases today." } : null;
  };
  const reminders = (items, now = Date.now()) => items
    .map(item => { const next = nextRelease(item, now); return next && { id: String(item.id), title: String(item.title || ""), ...next }; })
    .filter(Boolean).sort((a, b) => a.at - b.at).slice(0, 60);

  // Status colours in the widget's ring; a status without an entry takes the next spare colour.
  const STATUS_COLORS = { playing: "#2dd4bf", "in progress": "#2dd4bf", completed: "#8b7cf6", backlog: "#f5b942", watchlist: "#f5b942", "on hold": "#60a5fa", dropped: "#f87171" };
  const SPARE_COLORS = ["#f472b6", "#a3e635", "#94a3b8"];
  const segmentsOf = items => {
    const counts = new Map();
    items.forEach(item => { const label = String(item.status || "No status"); counts.set(label, (counts.get(label) || 0) + 1); });
    let spare = 0;
    const rows = [...counts].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, color: STATUS_COLORS[label.toLowerCase()] || SPARE_COLORS[spare++ % SPARE_COLORS.length] }));
    if (rows.length <= 5) return rows;
    return [...rows.slice(0, 4), { label: "Other", value: rows.slice(4).reduce((sum, row) => sum + row.value, 0), color: "#64748b" }];
  };
  // Titles added in each of the last six months, oldest first.
  const monthsOf = (items, now) => {
    const today = new Date(now);
    const months = Array.from({ length: 6 }, (_, index) => new Date(today.getFullYear(), today.getMonth() - 5 + index, 1));
    const values = months.map(() => 0);
    items.forEach(item => {
      const added = new Date(item.createdAt || 0);
      const index = months.findIndex(month => month.getFullYear() === added.getFullYear() && month.getMonth() === added.getMonth());
      if (index >= 0) values[index]++;
    });
    return months.map((month, index) => ({ label: month.toLocaleString("en", { month: "short" }), value: values[index] }));
  };
  const share = (done, total) => Number(total) > 0 ? Math.min(1, Math.max(0, Number(done) / Number(total))) : -1;

  const widget = (items, now = Date.now()) => {
    // Which app this is comes from its categories, so an empty library still gets the right heading.
    const shows = (window.APP_CONFIG?.categories || []).some(row => row.key === "series" || row.key === "movie");
    let title, rows, empty;
    if (shows) {
      title = "Next episode"; empty = "Nothing in progress.";
      rows = items.filter(item => item.category === "series" && !finished(item))
        .map(item => ({ item, info: episodesOf(item) })).filter(row => row.info?.done && row.info.next && !window.SplitAppLibrary.isUpcoming(row.info.next))
        .sort((a, b) => (b.item.updatedAt || 0) - (a.item.updatedAt || 0)).slice(0, 4)
        .map(({ item, info }) => ({ title: String(item.title || ""), detail: `S${info.next.season} E${info.next.number}`, progress: share(info.done, info.eps?.length) }));
    } else {
      title = "Playing now"; empty = "Nothing being played.";
      rows = items.filter(item => item.status === "Playing").sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4)
        .map(item => ({ title: String(item.title || ""), detail: Number(item.progress) > 0 ? `${Number(item.progress)} h` : "", progress: share(item.progress, item.goal) }));
    }
    return {
      title, rows, empty,
      body: rows.map(row => [row.title, row.detail].filter(Boolean).join(" · ")).join("\n") || empty,
      total: items.length, totalLabel: shows ? "titles" : "games",
      segments: segmentsOf(items), months: monthsOf(items, now)
    };
  };

  // ---- Franchises ----
  const franchiseOf = item => String(item.franchise ?? item.facts?.franchise ?? "").trim();
  const franchises = items => {
    const groups = new Map();
    items.forEach(item => {
      const name = franchiseOf(item); if (!name) return;
      const key = name.toLocaleLowerCase();
      if (!groups.has(key)) groups.set(key, { name, items: [] });
      groups.get(key).items.push(item);
    });
    const year = item => Number(String(item.releaseDate || item.facts?.released || item.year || "").match(/(?:19|20)\d{2}/)?.[0]) || 9999;
    return [...groups.values()].map(group => {
      const ordered = group.items.sort((a, b) => year(a) - year(b) || String(a.title).localeCompare(String(b.title)));
      return { name: group.name, items: ordered, done: ordered.filter(item => /^completed$/i.test(item.status || "")).length };
    }).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  };

  // ---- Native bridge ----
  const send = async () => {
    const native = plugin(); if (!native || !host) return;
    const items = host.items(), prefs = host.prefs();
    const list = prefs.releaseReminders ? reminders(items) : [], board = widget(items);
    const listKey = JSON.stringify(list), boardKey = JSON.stringify(board);
    try {
      if (listKey !== sentReminders) { await native.setReminders({ items: list }); sentReminders = listKey; }
      if (boardKey !== sentWidget) { await native.setWidget(board); sentWidget = boardKey; }
    } catch (error) { console.warn("Companion sync failed", error); }
  };
  const changed = () => { clearTimeout(timer); timer = setTimeout(send, 2500); };

  // Both switches need Android to agree first, so the saved preference follows the native answer.
  const toggle = async (key, wanted) => {
    const native = plugin(), prefs = host.prefs();
    let value = false;
    if (!native) host.toast("This needs the Android app.");
    else try {
      if (key === "appLock") value = Boolean((await native.setLock({ enabled: wanted })).enabled);
      else if (wanted) { value = Boolean((await native.allowReminders()).granted); if (!value) host.toast("Allow notifications for this app in Android settings."); }
    } catch (error) { value = key === "appLock" && !wanted; host.toast(error?.message || "That did not work."); }
    prefs[key] = value;
    host.save();
    changed();
  };
  const init = async value => {
    host = value;
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") send(); });
    try {
      const state = await plugin()?.lockState();
      // A restored backup may carry the other value; the phone's own setting wins.
      if (state && Boolean(host.prefs().appLock) !== state.enabled) { host.prefs().appLock = state.enabled; host.save(); }
    } catch (_) {}
    setTimeout(send, 8000);
  };

  window.SplitAppCompanion = Object.freeze({ init, changed, toggle, reminders, widget, franchiseOf, franchises });
})();
