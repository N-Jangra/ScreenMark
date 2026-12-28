// Image load/error behaviour, named by data-onload / data-onerror. Inline handler attributes are blocked by the page's
// Content-Security-Policy, so markup asks for one of these instead. Both events only reach the document while capturing.
(() => {
  const hide = el => { el.hidden = true; };
  const disable = (el, selector) => { const box = el.closest(selector); box?.removeAttribute("data-detail-image-src"); box?.setAttribute("aria-disabled", "true"); };
  const showNext = el => { if (el.nextElementSibling) el.nextElementSibling.hidden = false; };
  // Tries data-fallback once; true means another picture is on its way.
  const useFallback = el => { const next = el.dataset.fallback; if (!next || el.src === next) return false; delete el.dataset.fallback; el.src = next; return true; };
  const errors = {
    hide,
    remove: el => el.remove(),
    "hide-button": el => { const button = el.closest("button"); if (button) button.hidden = true; },
    "show-next": el => { hide(el); showNext(el); },
    "show-previous": el => { hide(el); if (el.previousElementSibling) el.previousElementSibling.hidden = false; },
    ready: el => el.parentNode.classList.add("is-ready"),
    fallback: el => { if (!useFallback(el)) hide(el); },
    "full-source": el => {
      if (el.dataset.fullSrc && !el.dataset.fullTried) { el.dataset.fullTried = "1"; el.src = el.dataset.fullSrc; return; }
      hide(el); el.style.visibility = "hidden";
    },
    "detail-cover": el => {
      if (useFallback(el)) return;
      hide(el); showNext(el); disable(el, ".detail-cover-trigger"); el.closest(".detail-hero")?.classList.add("no-hero-art");
    },
    "detail-gallery": el => { hide(el); showNext(el); disable(el, ".detail-gallery-image"); },
    "detail-source": el => { hide(el); showNext(el); disable(el, ".detail-source-image"); },
    "video-poster": el => { const image = new Image(); image.className = "ss-media"; image.src = el.dataset.poster; el.replaceWith(image); },
    art: el => window.SplitAppPages.artError(el)
  };
  const loads = {
    ready: errors.ready,
    "show-image": el => { el.style.display = ""; if (el.nextElementSibling) el.nextElementSibling.hidden = true; }
  };
  document.addEventListener("error", event => errors[event.target?.dataset?.onerror]?.(event.target), true);
  document.addEventListener("load", event => loads[event.target?.dataset?.onload]?.(event.target), true);
})();
