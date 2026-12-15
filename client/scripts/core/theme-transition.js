let transitionGen = 0;
let activeWaveRaf = 0;
let activeWaveCleanupTimer = 0;
let activeWaveCanvas = null;
let activeFallbackTimer = 0;
let activeReducedTimer = 0;
let activeViewTransition = null;

function isReducedMotionActive() {
  if (typeof document !== "undefined" && document.documentElement?.dataset?.motionPref === "reduce") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  }
  return false;
}

function easeOutExpoish(t) {
  const k = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - k, 3.2);
}

function cleanupWaveArtifacts() {
  if (activeViewTransition) {
    const prevVt = activeViewTransition;
    activeViewTransition = null;
    try {
      if (typeof prevVt.skipTransition === "function") prevVt.skipTransition();
    } catch {}
  }
  if (activeWaveRaf) {
    cancelAnimationFrame(activeWaveRaf);
    activeWaveRaf = 0;
  }
  if (activeWaveCleanupTimer) {
    clearTimeout(activeWaveCleanupTimer);
    activeWaveCleanupTimer = 0;
  }
  if (activeFallbackTimer) {
    clearTimeout(activeFallbackTimer);
    activeFallbackTimer = 0;
  }
  if (activeReducedTimer) {
    clearTimeout(activeReducedTimer);
    activeReducedTimer = 0;
  }
  if (activeWaveCanvas) {
    try {
      activeWaveCanvas.remove();
    } catch {}
    activeWaveCanvas = null;
  }
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.remove(
      "mb-vt-theme",
      "mb-vt-glass",
      "mb-theme-switching",
      "mb-theme-reduced-fade"
    );
  }
}

export function isThemeTransitionActive() {
  return Boolean(activeViewTransition || activeWaveCanvas || activeReducedTimer || activeFallbackTimer);
}

export function cancelThemeTransition() {
  transitionGen += 1;
  cleanupWaveArtifacts();
}

function launchGlassWaveRing({ ox, oy, maxRadius, durationMs, enteringGlass, myGen }) {
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement("canvas");
  canvas.className = "mb-theme-wave-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.max(2, Math.round(vw * dpr));
  canvas.height = Math.max(2, Math.round(vh * dpr));
  canvas.style.width = `${vw}px`;
  canvas.style.height = `${vh}px`;
  document.body.appendChild(canvas);
  activeWaveCanvas = canvas;

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    canvas.remove();
    activeWaveCanvas = null;
    return;
  }

  const startTime = performance.now();
  const ringLeadColor = enteringGlass ? [255, 248, 232] : [246, 130, 31];
  const ringWarmColor = enteringGlass ? [255, 229, 56] : [232, 185, 49];
  const ringCoolColor = enteringGlass ? [210, 236, 255] : [223, 208, 186];

  const drawFrame = (now) => {
    if (myGen !== transitionGen || activeWaveCanvas !== canvas) {
      return;
    }
    const rawT = Math.min(1, (now - startTime) / durationMs);
    const p = easeOutExpoish(rawT);
    const radius = Math.max(2, p * maxRadius);
    const fade = Math.pow(1 - rawT, 1.35);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    if (fade > 0.01) {
      const bandWidth = 10 + 18 * (1 - p);

      ctx.beginPath();
      ctx.arc(ox, oy, Math.max(1, radius - bandWidth * 0.42), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.5, bandWidth * 0.34);
      ctx.strokeStyle = `rgba(${ringWarmColor[0]}, ${ringWarmColor[1]}, ${ringWarmColor[2]}, ${(0.34 * fade).toFixed(3)})`;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ox, oy, Math.max(1, radius + bandWidth * 0.18), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.2, bandWidth * 0.24);
      ctx.strokeStyle = `rgba(${ringCoolColor[0]}, ${ringCoolColor[1]}, ${ringCoolColor[2]}, ${(0.28 * fade).toFixed(3)})`;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.5, 3.2 * fade + 0.8);
      ctx.strokeStyle = `rgba(${ringLeadColor[0]}, ${ringLeadColor[1]}, ${ringLeadColor[2]}, ${(0.78 * fade).toFixed(3)})`;
      ctx.stroke();
    }

    if (rawT < 1) {
      activeWaveRaf = requestAnimationFrame(drawFrame);
    } else {
      activeWaveRaf = 0;
      if (activeWaveCleanupTimer) {
        clearTimeout(activeWaveCleanupTimer);
        activeWaveCleanupTimer = 0;
      }
      if (activeWaveCanvas === canvas) {
        canvas.remove();
        activeWaveCanvas = null;
      }
    }
  };

  activeWaveRaf = requestAnimationFrame(drawFrame);
  if (activeWaveCleanupTimer) clearTimeout(activeWaveCleanupTimer);
  activeWaveCleanupTimer = setTimeout(() => {
    activeWaveCleanupTimer = 0;
    if (myGen !== transitionGen) return;
    if (activeWaveRaf) {
      cancelAnimationFrame(activeWaveRaf);
      activeWaveRaf = 0;
    }
    if (activeWaveCanvas === canvas) {
      try {
        canvas.remove();
      } catch {}
      activeWaveCanvas = null;
    }
  }, durationMs + 80);
}

export function triggerCrossTabThemeFade() {
  if (typeof document === "undefined" || !document.documentElement) return;
  if (isReducedMotionActive()) return;
  const root = document.documentElement;
  root.classList.add("mb-theme-switching");
  if (activeFallbackTimer) clearTimeout(activeFallbackTimer);
  activeFallbackTimer = setTimeout(() => {
    activeFallbackTimer = 0;
    root.classList.remove("mb-theme-switching");
  }, 360);
}

export function runThemeTransition({ fromTheme, toTheme, applyDom, onSettled = null, originEl = null } = {}) {
  if (typeof applyDom !== "function") return;
  let applied = false;
  const applyOnce = () => {
    if (applied) return;
    applied = true;
    applyDom();
  };
  let settled = false;
  const settleOnce = () => {
    if (settled) return;
    settled = true;
    if (typeof onSettled === "function") {
      try {
        onSettled();
      } catch {}
    }
  };

  if (fromTheme === toTheme || typeof document === "undefined" || !document.documentElement) {
    applyOnce();
    settleOnce();
    return;
  }

  const myGen = ++transitionGen;
  if (typeof window !== "undefined" && typeof window.__mbClearToasts === "function") {
    try {
      window.__mbClearToasts();
    } catch {}
  }
  cleanupWaveArtifacts();

  const root = document.documentElement;

  if (isReducedMotionActive()) {
    root.classList.add("mb-theme-reduced-fade");
    applyOnce();
    activeReducedTimer = setTimeout(() => {
      if (myGen !== transitionGen) return;
      activeReducedTimer = 0;
      root.classList.remove("mb-theme-reduced-fade");
      settleOnce();
    }, 160);
    return;
  }

  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  let ox = vw * 0.5;
  let oy = vh * 0.5;
  if (originEl && typeof originEl.getBoundingClientRect === "function") {
    const r = originEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      ox = Math.max(0, Math.min(vw, r.left + r.width * 0.5));
      oy = Math.max(0, Math.min(vh, r.top + r.height * 0.5));
    }
  }
  const maxRadius = Math.hypot(Math.max(ox, vw - ox), Math.max(oy, vh - oy));
  const involvesGlass = fromTheme === "liquid-glass" || toTheme === "liquid-glass";
  const durationMs = involvesGlass ? 480 : 360;

  if (typeof document.startViewTransition === "function") {
    root.style.setProperty("--mb-tx", `${ox.toFixed(1)}px`);
    root.style.setProperty("--mb-ty", `${oy.toFixed(1)}px`);
    root.style.setProperty("--mb-tr", `${Math.ceil(maxRadius)}px`);
    root.classList.add("mb-vt-theme");
    if (involvesGlass) root.classList.add("mb-vt-glass");

    let vt = null;
    try {
      vt = document.startViewTransition(() => {
        applyOnce();
      });
    } catch {
      root.classList.remove("mb-vt-theme", "mb-vt-glass");
      applyOnce();
      settleOnce();
      return;
    }

    activeViewTransition = vt;

    const scheduleFallback = (delayMs) => {
      if (activeFallbackTimer) clearTimeout(activeFallbackTimer);
      activeFallbackTimer = setTimeout(() => {
        if (myGen !== transitionGen) return;
        transitionGen += 1;
        applyOnce();
        cleanupWaveArtifacts();
        settleOnce();
      }, delayMs);
    };

    scheduleFallback(Math.max(950, durationMs + 500));

    if (vt && vt.ready && typeof vt.ready.then === "function") {
      vt.ready
        .then(() => {
          if (myGen !== transitionGen) return;
          scheduleFallback(durationMs + 450);
          try {
            root.animate(
              {
                clipPath: [
                  `circle(0px at ${ox.toFixed(1)}px ${oy.toFixed(1)}px)`,
                  `circle(${Math.ceil(maxRadius)}px at ${ox.toFixed(1)}px ${oy.toFixed(1)}px)`
                ]
              },
              {
                duration: durationMs,
                easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                pseudoElement: "::view-transition-new(root)"
              }
            );
          } catch {}
          if (involvesGlass) {
            launchGlassWaveRing({
              ox,
              oy,
              maxRadius,
              durationMs,
              enteringGlass: toTheme === "liquid-glass",
              myGen
            });
          }
        })
        .catch(() => {
          if (myGen !== transitionGen) return;
          transitionGen += 1;
          applyOnce();
          cleanupWaveArtifacts();
          settleOnce();
        });
    }

    if (vt && vt.finished && typeof vt.finished.finally === "function") {
      vt.finished.finally(() => {
        if (myGen !== transitionGen) return;
        applyOnce();
        activeViewTransition = null;
        cleanupWaveArtifacts();
        settleOnce();
      });
    }
    return;
  }

  root.classList.add("mb-theme-switching");
  applyOnce();
  if (involvesGlass) {
    launchGlassWaveRing({
      ox,
      oy,
      maxRadius,
      durationMs,
      enteringGlass: toTheme === "liquid-glass",
      myGen
    });
  }
  activeFallbackTimer = setTimeout(() => {
    if (myGen !== transitionGen) return;
    cleanupWaveArtifacts();
    settleOnce();
  }, durationMs + 40);
}
