// "Check for updates": compares this install with the latest GitHub release and installs the new APK.
(() => {
  const config = window.APP_CONFIG || {};
  const repo = `N-Jangra/${config.name}`;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const state = { checking: false, checkedAt: 0, installed: "", appId: "", release: null, error: "", progress: -1, note: "" };
  const parts = version => String(version || "").replace(/^v/i, "").split(/[.+-]/).map(part => parseInt(part, 10) || 0);
  const isNewer = (latest, current) => {
    const a = parts(latest), b = parts(current);
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    return false;
  };
  // Only this repository's own release downloads are offered.
  const pickAsset = release => {
    const assets = (release?.assets || []).filter(asset => String(asset.browser_download_url || "").startsWith(`https://github.com/${repo}/releases/download/`) && /\.apk$/i.test(asset.name));
    return assets.find(asset => /release/i.test(asset.name)) || assets.find(asset => !/debug/i.test(asset.name)) || null;
  };
  const installer = () => window.Capacitor?.Plugins?.Updater;

  const section = (title, rows) => `<section class="settings-section"><h2 class="settings-section-title">${title}</h2><div class="settings-list">${rows}</div></section>`;
  // GitHub release notes are Markdown; show headings, bullets and paragraphs without the symbols.
  const notes = text => String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const plain = esc(line.replace(/^#+\s*|^[-*+]\s+/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
    return /^#+\s/.test(line) ? `<h3>${plain}</h3>` : /^[-*+]\s/.test(line) ? `<li>${plain}</li>` : `<p>${plain}</p>`;
  }).join("");

  function body() {
    const release = state.release, asset = pickAsset(release);
    const current = state.installed || config.version || "unknown";
    const latest = String(release?.tag_name || "").replace(/^v/i, "");
    const newer = Boolean(release) && isNewer(latest, current);
    const busy = state.progress >= 0;
    const published = release?.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
    const [tone, glyph, title, help] = state.checking ? ["busy", "refresh-cw", "Checking for updates…", "Asking GitHub for the latest release."]
      : state.error ? ["error", "circle-alert", "Could not check", esc(state.error)]
      : !release ? ["idle", "refresh-cw", "Not checked yet", "Check GitHub for the latest release."]
      : newer ? ["new", "download", `Version ${esc(latest)} is available`, [published && `Released ${published}`, asset && `${(asset.size / 1048576).toFixed(1)} MB`].filter(Boolean).join(" · ")]
      : ["ok", "circle-check", "You're up to date", [`Latest release ${esc(latest)}`, published].filter(Boolean).join(" · ")];
    let primary = "";
    if (newer && !state.checking) {
      primary = !asset ? `<p class="update-hint">This release has no APK attached yet.</p>`
        : installer() ? `<button type="button" class="button primary update-action" data-update-install${busy ? " disabled" : ""}><i data-lucide="download" aria-hidden="true"></i>${busy ? `Downloading ${state.progress}%` : "Download and install"}</button>`
        : `<a class="button primary update-action" href="${esc(asset.browser_download_url)}" target="_blank" rel="noopener"><i data-lucide="download" aria-hidden="true"></i>Download APK</a>`;
    }
    const bar = busy ? `<div class="update-progress" role="progressbar" aria-label="Download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${state.progress}"><span style="width:${state.progress}%"></span></div>` : "";
    const check = `<button type="button" class="button secondary update-action" data-update-check${state.checking || busy ? " disabled" : ""}><i data-lucide="refresh-cw" aria-hidden="true"></i>${state.checking ? "Checking…" : state.error ? "Try again" : release ? "Check again" : "Check for updates"}</button>`;
    const note = state.note ? `<p class="update-hint" role="status">${esc(state.note)}</p>` : "";
    const hero = `<div class="update-card" data-tone="${tone}"><span class="update-badge" aria-hidden="true"><i data-lucide="${glyph}"></i></span><h2>${title}</h2><p>${help}</p><p class="update-installed">Installed version <strong>${esc(current)}</strong></p>${bar}<div class="update-actions">${primary}${check}</div>${note}</div>`;
    const testBuild = state.appId.endsWith(".test") ? `<p class="update-hint">This is a test build. The release installs next to it as a separate app.</p>` : "";
    return `${hero}${testBuild}${newer && release.body ? section("WHAT'S NEW", `<div class="update-notes">${notes(release.body)}</div>`) : ""}<a class="update-all" href="https://github.com/${repo}/releases" target="_blank" rel="noopener">All releases on GitHub</a>`;
  }
  const paint = () => {
    const root = document.getElementById("update-root");
    if (!root) return;
    root.innerHTML = body();
    window.lucide?.createIcons({ root, attrs: { "aria-hidden": "true" } });
  };

  async function check() {
    if (state.checking) return;
    Object.assign(state, { checking: true, error: "", note: "" }); paint();
    try {
      const info = await window.Capacitor?.Plugins?.App?.getInfo?.().catch(() => null);
      state.installed = info?.version || window.APP_INSTALLED_VERSION || config.version || "";
      state.appId = info?.id || "";
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout?.(20000) });
      if (!response.ok) throw new Error(response.status === 403 || response.status === 429 ? "GitHub is limiting requests right now. Try again in a while." : `GitHub answered with ${response.status}.`);
      state.release = await response.json();
      state.checkedAt = Date.now();
    } catch (error) {
      state.release = null;
      state.error = navigator.onLine === false ? "You are offline. Connect and try again." : /fetch|network|abort|timed? ?out/i.test(`${error?.name} ${error?.message}`) ? "GitHub could not be reached. Check your connection." : error?.message || "Something went wrong.";
    }
    state.checking = false; paint();
  }

  async function install() {
    const asset = pickAsset(state.release), plugin = installer();
    if (!asset || !plugin || state.progress >= 0) return;
    Object.assign(state, { progress: 0, note: "" }); paint();
    let listener;
    try {
      listener = await plugin.addListener?.("downloadProgress", event => { state.progress = Math.max(0, Math.min(100, Number(event?.percent) || 0)); paint(); });
      await plugin.downloadAndInstall({ url: asset.browser_download_url });
      state.note = "Downloaded. Confirm the install in the Android window.";
    } catch (error) {
      state.note = error?.message || "The download failed.";
    }
    listener?.remove?.();
    state.progress = -1; paint();
  }

  document.addEventListener("click", event => {
    if (event.target.closest?.("[data-update-check]")) check();
    else if (event.target.closest?.("[data-update-install]")) install();
  });

  window.SplitAppUpdates = { page: header => {
    // Check once the shell is on screen; a recent answer is reused so revisiting does not hammer GitHub.
    queueMicrotask(() => { if (Date.now() - state.checkedAt > 300000) check(); else paint(); });
    return `<section class="settings-page settings-detail-page updates-page">${header}<div id="update-root" class="update-root">${body()}</div></section>`;
  } };
})();
