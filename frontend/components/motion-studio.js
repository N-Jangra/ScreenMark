// Animation studio (Settings → Animations): a live preview with a speed slider. The same file is used by both apps.
(() => {
  const clamp = value => Math.max(25, Math.min(300, Number(value) || 100));
  const speedOf = percent => Math.round(180 * clamp(percent) / 100);
  const html = (prefs, control) => {
    const percent = prefs.animationSpeed === "custom" ? clamp(prefs.animationCustom) : prefs.animationSpeed === "fast" ? 60 : prefs.animationSpeed === "slow" ? 170 : 100;
    const off = prefs.animationSpeed === "off" || prefs.reduceMotion;
    return `<section class="settings-section motion-studio" data-motion-studio><h2 class="settings-section-title">PREVIEW</h2>
      <div class="ms-stage is-playing" aria-hidden="true"><div class="ms-tabs"><button type="button" tabindex="-1" class="active">Ongoing</button><button type="button" tabindex="-1">Upcoming</button></div>
      <div class="ms-screen"><i></i><i></i><i></i></div></div>
      <div class="ms-controls"><label>Speed ${control(["Speed", "animationCustom", "range", 25, 300], percent)}</label><button type="button" class="button secondary small" data-ms-replay>Replay</button></div>
      <p class="ms-note">${off ? "Motion is off. Turn off Reduce motion and pick a speed to see it." : "Lower is faster. The preview follows the choices below."}</p></section>`;
  };
  const replay = () => {
    const stage = document.querySelector(".ms-stage");
    if (!stage) return;
    stage.classList.remove("is-playing"); void stage.offsetWidth; stage.classList.add("is-playing");
    // The second tab takes over halfway, so the tab effect is visible too.
    const tabs = [...stage.querySelectorAll(".ms-tabs button")];
    tabs.forEach((tab, index) => tab.classList.toggle("active", index === 0));
    setTimeout(() => tabs.forEach((tab, index) => tab.classList.toggle("active", index === 1)), Math.max(300, parseFloat(getComputedStyle(stage).getPropertyValue("--speed")) * 2 || 0));
  };
  if (typeof document !== "undefined") {
    document.addEventListener("click", event => { if (event.target.closest?.("[data-ms-replay], .ms-stage")) replay(); });
    document.addEventListener("input", event => {
      if (!event.target.matches?.('[data-motion-studio] input[type="range"]')) return;
      const stage = document.querySelector(".ms-stage");
      stage?.style.setProperty("--speed", `${speedOf(event.target.value)}ms`);
      const output = event.target.parentElement.querySelector("output"); if (output) output.textContent = `${event.target.value}%`;
      replay();
    });
  }
  // Pages are redrawn as HTML, which restarts CSS animations. A redrawn tab bar whose open tab did not change is marked as still.
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.body) {
    const bars = ".watchlist-tabs,.detail-tabs,.stats-media-tabs,.screenmark-media-tabs,.explore-mode-tabs,.status-tabs,.steam-tabs,.ss-tabs";
    const seen = new WeakMap(), lastOpen = new Map();
    new MutationObserver(() => document.querySelectorAll(bars).forEach(bar => {
      const open = [...bar.querySelectorAll("button")].findIndex(button => button.matches(".active,.on,.is-active"));
      const name = bar.classList[0];
      if (!seen.has(bar)) { if (lastOpen.get(name) === open) bar.classList.add("ms-still"); }
      else if (seen.get(bar) !== open) bar.classList.remove("ms-still");
      seen.set(bar, open); lastOpen.set(name, open);
    })).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }
  window.SplitAppMotion = Object.freeze({ html, replay, speedOf });
})();
