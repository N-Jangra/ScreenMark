// Motion inside a page: tab switches slide the content below the tabs, search results settle in, and loaded content
// fades in over its placeholder. Page-to-page transitions live in motion.css.
(() => {
  const content = () => document.getElementById("page-content");
  const speed = () => {
    if (document.body.dataset.reducedMotion === "true" || document.documentElement.dataset.perf === "low" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return 0;
    const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--speed"));
    return Number.isFinite(value) ? value : 180;
  };
  // "translate" is separate from "transform", so positioning an element already has is left alone.
  const enter = (element, x, y, from = 0) => {
    const time = speed();
    if (!time || !element?.animate || element.hidden) return;
    element.animate([{ opacity: from, translate: `${x}px ${y}px` }, { opacity: 1, translate: "0px 0px" }], { duration: Math.max(160, time * 1.5), easing: "cubic-bezier(.2,.8,.2,1)" });
  };

  const TABS = ["data-games-tab", "data-steam-tab", "data-watchlist-tab", "data-detail-tab", "data-req-tab", "data-cover-tab", "data-pb-tab", "data-steam-month", "data-discover-category"];
  const tabInfo = target => {
    const tab = target.closest?.(`[role=tab], ${TABS.map(name => `[${name}]`).join(", ")}`);
    if (!tab) return null;
    const name = TABS.find(attribute => tab.hasAttribute(attribute));
    const selector = name ? `[${name}]` : "[role=tab]";
    const all = [...document.querySelectorAll(selector)];
    const active = all.findIndex(row => row.matches('.active, .on, .is-active, [aria-selected="true"], [aria-pressed="true"]'));
    return { selector, index: all.indexOf(tab), active };
  };
  // Capture phase, so the tab that was active is still marked when we look.
  document.addEventListener("click", event => {
    const info = tabInfo(event.target);
    if (!info || info.index === info.active) return;
    const direction = info.active < 0 || info.index > info.active ? 1 : -1;
    requestAnimationFrame(() => {
      let strip = document.querySelector(info.selector)?.parentElement;
      // The tabs may be wrapped (a header around the strip): climb until something follows them.
      while (strip && !strip.nextElementSibling && strip.parentElement !== content()) strip = strip.parentElement;
      let panel = strip?.nextElementSibling;
      for (let count = 0; panel && count < 4; panel = panel.nextElementSibling) if (panel.getClientRects().length) { enter(panel, 22 * direction, 0); count++; }
    });
  }, true);

  // Results are redrawn on every keystroke; settle them once typing pauses rather than flashing on each letter.
  let typing = 0;
  document.addEventListener("input", event => {
    if (!event.target.matches?.('input[type="search"], input[id*="search"], input[id*="query"]')) return;
    clearTimeout(typing);
    typing = setTimeout(() => {
      content()?.querySelectorAll("#discover-results, .profile-collection-grid, .item-list, .steam-list, .setting-search-results").forEach(list => enter(list, 0, 8, .35));
    }, 180);
  });

  const PLACEHOLDER = '[class*="skeleton"], .discover-catalog-loading, .discover-catalog-loading-sections';
  const start = () => {
    const root = content();
    if (!root) return;
    new MutationObserver(records => {
      const targets = new Set();
      for (const record of records) {
        const replaced = [...record.removedNodes].some(node => node.nodeType === 1 && (node.matches(PLACEHOLDER) || node.querySelector(PLACEHOLDER)));
        const added = [...record.addedNodes].filter(node => node.nodeType === 1 && !node.matches(PLACEHOLDER) && !node.querySelector(PLACEHOLDER));
        if (replaced && added.length) added.forEach(node => targets.add(node));
      }
      if (!root.classList.contains("page-route-enter")) [...targets].slice(0, 8).forEach(node => enter(node, 0, 10));
    }).observe(root, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
