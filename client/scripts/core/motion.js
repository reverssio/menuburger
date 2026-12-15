import { CUSTOMER_UI_PREFS_KEY } from "/shared/config.js";
import { registerLenis } from "./scroll-lock.js";

export function isReducedMotion() {
  if (typeof document !== "undefined") {
    const pref = document.documentElement?.dataset?.motionPref;
    if (pref === "reduce") return true;
    if (pref === "no-preference") return false;
  }
  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(window.localStorage.getItem(CUSTOMER_UI_PREFS_KEY) || "{}");
      if (saved?.motionPref === "reduce") return true;
      if (saved?.motionPref === "no-preference") return false;
    } catch {}
  }
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function animateHeightCollapse(el, open) {
  if (!el) return;
  if (isReducedMotion() || !window.gsap) {
    el.hidden = !open;
    el.style.height = "";
    el.style.opacity = "";
    el.style.overflow = "";
    return;
  }
  window.gsap.killTweensOf(el);
  if (open) {
    el.hidden = false;
    el.style.overflow = "hidden";
    el.style.height = "auto";
    const fullH = el.scrollHeight;
    window.gsap.fromTo(
      el,
      { height: 0, opacity: 0 },
      {
        height: fullH,
        opacity: 1,
        duration: 0.34,
        ease: "expo.out",
        onComplete: () => {
          el.style.height = "";
          el.style.overflow = "";
        }
      }
    );
  } else {
    el.style.overflow = "hidden";
    window.gsap.to(el, {
      height: 0,
      opacity: 0,
      duration: 0.26,
      ease: "power2.inOut",
      onComplete: () => {
        el.hidden = true;
        el.style.height = "";
        el.style.opacity = "";
        el.style.overflow = "";
      }
    });
  }
}

export function animateNumberTick(el, nextValue, prevValue, formatFn = (v) => String(v)) {
  if (!el) return;
  const formatted = formatFn(nextValue);

  if (
    isReducedMotion() ||
    prevValue === undefined ||
    prevValue === null ||
    prevValue === nextValue ||
    typeof el.animate !== "function"
  ) {
    el.textContent = formatted;
    return;
  }

  const nextNum = Number(nextValue);
  const prevNum = Number(prevValue);
  const goingUp = Number.isFinite(nextNum) && Number.isFinite(prevNum) ? nextNum >= prevNum : true;
  const startY = goingUp ? 10 : -10;

  if (el._mbTickAnim) el._mbTickAnim.cancel();

  el.textContent = formatted;
  el._mbTickAnim = el.animate(
    [
      { opacity: 0.25, transform: `translateY(${startY}px)` },
      { opacity: 1, transform: "translateY(0)" }
    ],
    {
      duration: 210,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)"
    }
  );
}

function settleTarget(targetEl) {
  if (!targetEl || isReducedMotion() || typeof targetEl.animate !== "function") return;
  targetEl.animate(
    [
      { transform: "scale(1)" },
      { transform: "scale(1.08)" },
      { transform: "scale(1)" }
    ],
    {
      duration: 220,
      easing: "cubic-bezier(0.22, 1.12, 0.36, 1)"
    }
  );
}

export function flyElementToTarget(sourceImgEl, targetEl) {
  if (!sourceImgEl || !targetEl || typeof document === "undefined") {
    return Promise.resolve();
  }
  if (isReducedMotion() || typeof Element === "undefined" || typeof Element.prototype.animate !== "function") {
    return Promise.resolve();
  }

  const srcRect = sourceImgEl.getBoundingClientRect();
  const dstRect = targetEl.getBoundingClientRect();

  if (srcRect.width < 2 || srcRect.height < 2 || dstRect.width < 2 || dstRect.height < 2) {
    settleTarget(targetEl);
    return Promise.resolve();
  }

  const clone = document.createElement("img");
  clone.src = sourceImgEl.currentSrc || sourceImgEl.src || "";
  clone.alt = "";
  clone.setAttribute("aria-hidden", "true");
  clone.style.position = "fixed";
  clone.style.left = `${srcRect.left}px`;
  clone.style.top = `${srcRect.top}px`;
  clone.style.width = `${srcRect.width}px`;
  clone.style.height = `${srcRect.height}px`;
  clone.style.objectFit = "contain";
  clone.style.pointerEvents = "none";
  clone.style.zIndex = "180";
  clone.style.margin = "0";
  clone.style.transformOrigin = "center center";

  document.body.appendChild(clone);

  const dx = (dstRect.left + dstRect.width / 2) - (srcRect.left + srcRect.width / 2);
  const dy = (dstRect.top + dstRect.height / 2) - (srcRect.top + srcRect.height / 2);
  const midX = dx * 0.48;
  const midY = Math.min(dy * 0.42, 0) - 46;

  const anim = clone.animate(
    [
      { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1, offset: 0 },
      { transform: `translate3d(${midX}px, ${midY}px, 0) scale(0.66)`, opacity: 0.94, offset: 0.46 },
      { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.2)`, opacity: 0.14, offset: 1 }
    ],
    {
      duration: 420,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      fill: "forwards"
    }
  );

  return anim.finished
    .catch(() => {})
    .finally(() => {
      clone.remove();
      settleTarget(targetEl);
    });
}

export function flipReflow(container, mutateFn) {
  if (!container || typeof mutateFn !== "function") {
    if (typeof mutateFn === "function") mutateFn();
    return;
  }
  if (isReducedMotion() || typeof Element === "undefined" || typeof Element.prototype.animate !== "function") {
    mutateFn();
    return;
  }

  const firstRects = new Map();
  for (const child of container.children) {
    firstRects.set(child, child.getBoundingClientRect());
  }
  mutateFn();
  for (const child of container.children) {
    const first = firstRects.get(child);
    if (!first) continue;
    const last = child.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

    child.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
        { transform: "translate3d(0, 0, 0)" }
      ],
      {
        duration: 280,
        easing: "cubic-bezier(0.16, 1, 0.3, 1)"
      }
    );
  }
}

export function animateSheetDrag(sheetEl, handleEl, onDismiss) {
  if (!sheetEl || !handleEl) return () => {};
  let activePointerId = null;
  let startY = 0;
  let lastY = 0;
  let startTime = 0;
  let dragging = false;

  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    activePointerId = event.pointerId;
    startY = event.clientY;
    lastY = event.clientY;
    startTime = performance.now();
    dragging = true;
    sheetEl.style.transition = "none";
    if (typeof handleEl.setPointerCapture === "function") {
      try {
        handleEl.setPointerCapture(activePointerId);
      } catch {}
    }
  };

  const onPointerMove = (event) => {
    if (!dragging || event.pointerId !== activePointerId) return;
    lastY = event.clientY;
    const dy = Math.max(0, lastY - startY);
    sheetEl.style.transform = `translateY(${dy}px)`;
  };

  const finishDrag = (event, cancelled) => {
    if (!dragging || event.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    const dy = Math.max(0, lastY - startY);
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = dy / elapsed;

    if (!cancelled && (dy >= 96 || (dy > 28 && velocity > 0.45))) {
      sheetEl.style.transition = "";
      sheetEl.style.transform = "";
      if (typeof onDismiss === "function") onDismiss();
      return;
    }

    if (dy > 0 && !isReducedMotion() && typeof sheetEl.animate === "function") {
      sheetEl.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
        { duration: 240, easing: "cubic-bezier(0.22, 1.12, 0.36, 1)" }
      ).finished.catch(() => {}).finally(() => {
        sheetEl.style.transition = "";
        sheetEl.style.transform = "";
      });
    } else {
      sheetEl.style.transition = "";
      sheetEl.style.transform = "";
    }
  };

  const onPointerUp = (e) => finishDrag(e, false);
  const onPointerCancel = (e) => finishDrag(e, true);

  handleEl.addEventListener("pointerdown", onPointerDown);
  handleEl.addEventListener("pointermove", onPointerMove);
  handleEl.addEventListener("pointerup", onPointerUp);
  handleEl.addEventListener("pointercancel", onPointerCancel);

  return () => {
    handleEl.removeEventListener("pointerdown", onPointerDown);
    handleEl.removeEventListener("pointermove", onPointerMove);
    handleEl.removeEventListener("pointerup", onPointerUp);
    handleEl.removeEventListener("pointercancel", onPointerCancel);
    sheetEl.style.transition = "";
    sheetEl.style.transform = "";
  };
}

export function animateSharedElementOpen(triggerImgEl, targetImgEl) {
  if (!triggerImgEl || !targetImgEl || isReducedMotion() || typeof targetImgEl.animate !== "function") return;
  const from = triggerImgEl.getBoundingClientRect();
  const to = targetImgEl.getBoundingClientRect();
  if (from.width < 2 || from.height < 2 || to.width < 2 || to.height < 2) return;

  const dx = (from.left + from.width / 2) - (to.left + to.width / 2);
  const dy = (from.top + from.height / 2) - (to.top + to.height / 2);
  const sx = Math.max(0.24, Math.min(2.4, from.width / to.width));
  const sy = Math.max(0.24, Math.min(2.4, from.height / to.height));

  targetImgEl.animate(
    [
      { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
      { transform: "translate3d(0, 0, 0) scale(1, 1)" }
    ],
    {
      duration: 340,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)"
    }
  );
}

export function attachStageParallax(rootEl = typeof document !== "undefined" ? document : null) {
  if (!rootEl || isReducedMotion() || typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
    return () => {};
  }

  const visible = new Set();
  const observed = new Set();
  let rafId = 0;

  const update = () => {
    rafId = 0;
    const vh = window.innerHeight || 1;
    for (const stage of visible) {
      const rect = stage.getBoundingClientRect();
      const centerRatio = ((rect.top + rect.height / 2) / vh - 0.5) * 2;
      const clamped = Math.max(-1, Math.min(1, centerRatio));
      stage.style.setProperty("--stage-py", `${(clamped * -6).toFixed(2)}px`);
    }
  };

  const scheduleUpdate = () => {
    if (!rafId && visible.size > 0) rafId = window.requestAnimationFrame(update);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      scheduleUpdate();
    },
    { rootMargin: "80px 0px" }
  );

  for (const stage of rootEl.querySelectorAll(".flame-stage")) {
    observed.add(stage);
    observer.observe(stage);
  }

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });

  return () => {
    observer.disconnect();
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener("scroll", scheduleUpdate);
    window.removeEventListener("resize", scheduleUpdate);
    for (const stage of observed) stage.style.removeProperty("--stage-py");
    visible.clear();
    observed.clear();
  };
}

export function animateNewSticker(stickerEl) {
  if (!stickerEl || typeof window === "undefined") return () => {};
  if (isReducedMotion() || typeof IntersectionObserver === "undefined") {
    stickerEl.classList.add("is-stamped");
    return () => {};
  }

  let inView = false;
  let stamped = false;
  let rafId = 0;

  const updateTilt = () => {
    rafId = 0;
    if (!inView) return;
    const vh = window.innerHeight || 1;
    const rect = stickerEl.getBoundingClientRect();
    const ratio = Math.max(-1, Math.min(1, ((rect.top + rect.height / 2) / vh - 0.5) * 2));
    stickerEl.style.setProperty("--sticker-tilt", `${(ratio * 2.4).toFixed(2)}deg`);
  };

  const onScroll = () => {
    if (inView && !rafId) rafId = window.requestAnimationFrame(updateTilt);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        inView = entry.isIntersecting;
        if (inView && !stamped) {
          stamped = true;
          stickerEl.classList.add("is-stamped");
          if (window.gsap) {
            window.gsap.fromTo(
              stickerEl,
              { scale: 1.25, y: -14, rotate: -18, opacity: 0 },
              { scale: 1, y: 0, rotate: -8, opacity: 1, duration: 0.52, ease: "back.out(1.9)" }
            );
          }
        }
        if (inView) onScroll();
      }
    },
    { threshold: 0.2 }
  );

  observer.observe(stickerEl);
  window.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", onScroll);
    if (rafId) window.cancelAnimationFrame(rafId);
    stickerEl.style.removeProperty("--sticker-tilt");
  };
}

export function revealTextWithSplitType(elements, { stagger = 0.028, y = 26, duration = 0.65, delay = 0 } = {}) {
  if (!elements || isReducedMotion() || !window.gsap) return () => {};
  const list = Array.isArray(elements) ? elements : [elements];
  const splits = [];
  const tweens = [];

  for (const el of list) {
    if (!el) continue;
    if (window.SplitType) {
      const split = new window.SplitType(el, { types: "words" });
      splits.push(split);
      if (split.words && split.words.length) {
        tweens.push(
          window.gsap.fromTo(
            split.words,
            { y, opacity: 0 },
            { y: 0, opacity: 1, duration, stagger, delay, ease: "expo.out", clearProps: "transform" }
          )
        );
        continue;
      }
    }
    tweens.push(
      window.gsap.fromTo(
        el,
        { y: Math.min(20, y), opacity: 0 },
        { y: 0, opacity: 1, duration: duration * 0.85, delay, ease: "expo.out", clearProps: "transform" }
      )
    );
  }

  return () => {
    for (const tw of tweens) tw.kill();
    for (const sp of splits) {
      try {
        sp.revert();
      } catch {}
    }
  };
}

export function staggerCardsOnScroll(cards, { y = 24, duration = 0.48 } = {}) {
  if (!cards || !cards.length || isReducedMotion() || !window.gsap) return () => {};
  const list = Array.from(cards);
  const revealed = new Set();

  const revealBatch = (batchEls) => {
    const pending = batchEls.filter((el) => el && !revealed.has(el));
    if (!pending.length) return;
    pending.forEach((el) => revealed.add(el));
    window.gsap.to(pending, {
      opacity: 1,
      y: 0,
      duration,
      stagger: 0.045,
      ease: "power3.out",
      overwrite: "auto",
      clearProps: "transform,opacity"
    });
  };

  if (typeof IntersectionObserver === "undefined") {
    window.gsap.fromTo(
      list,
      { opacity: 0, y },
      { opacity: 1, y: 0, duration, stagger: 0.04, ease: "power3.out", clearProps: "transform,opacity" }
    );
    return () => {};
  }

  const vh = window.innerHeight || 900;
  const belowFold = [];
  const inViewNow = [];
  for (const card of list) {
    const rect = card.getBoundingClientRect();
    if (rect.top <= vh + 120) {
      inViewNow.push(card);
    } else {
      belowFold.push(card);
    }
  }

  if (belowFold.length) {
    window.gsap.set(belowFold, { opacity: 0, y });
  }
  if (inViewNow.length) {
    window.gsap.fromTo(
      inViewNow,
      { opacity: 0, y: Math.min(16, y) },
      { opacity: 1, y: 0, duration: duration * 0.85, stagger: 0.035, ease: "power3.out", clearProps: "transform,opacity" }
    );
    inViewNow.forEach((el) => revealed.add(el));
  }

  const observer = new IntersectionObserver(
    (entries) => {
      const entering = [];
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entering.push(entry.target);
          observer.unobserve(entry.target);
        }
      }
      if (entering.length) revealBatch(entering);
    },
    { rootMargin: "140px 0px", threshold: 0.01 }
  );

  for (const card of belowFold) observer.observe(card);

  const onScrollSafety = () => {
    const viewBottom = window.innerHeight + 160;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
    const due = [];
    for (const card of belowFold) {
      if (revealed.has(card)) continue;
      if (atBottom || card.getBoundingClientRect().top <= viewBottom) {
        due.push(card);
        observer.unobserve(card);
      }
    }
    if (due.length) revealBatch(due);
  };

  window.addEventListener("scroll", onScrollSafety, { passive: true });
  window.addEventListener("resize", onScrollSafety, { passive: true });

  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", onScrollSafety);
    window.removeEventListener("resize", onScrollSafety);
    for (const card of list) {
      window.gsap.killTweensOf(card);
      card.style.opacity = "";
      card.style.transform = "";
    }
  };
}

export function createSubpageLenis() {
  if (isReducedMotion() || !window.Lenis || !window.gsap) {
    return { lenis: null, destroy: () => {} };
  }
  const lenis = new window.Lenis({
    lerp: 0.1,
    wheelMultiplier: 0.95,
    smoothTouch: false
  });
  const unregister = registerLenis(lenis);
  if (window.ScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    lenis.on("scroll", window.ScrollTrigger.update);
  }
  const tick = (time) => lenis.raf(time * 1000);
  window.gsap.ticker.add(tick);
  window.gsap.ticker.lagSmoothing(0);

  return {
    lenis,
    destroy: () => {
      unregister();
      window.gsap.ticker.remove(tick);
      try {
        lenis.destroy();
      } catch {}
    }
  };
}

export function attachCardDepthTilt(elements, { maxTilt = 5, liftPx = 8 } = {}) {
  if (!elements || typeof window === "undefined") return () => {};
  const list = Array.from(elements).filter(Boolean);
  if (!list.length) return () => {};

  const reduced = isReducedMotion();
  const finePointer =
    !reduced &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: fine)").matches;

  const cleanups = [];

  for (const card of list) {
    let rafId = 0;
    let nextRx = 0;
    let nextRy = 0;
    let nextPx = 0;
    let nextPy = 0;

    const flush = () => {
      rafId = 0;
      card.style.setProperty("--card-rx", `${nextRx.toFixed(2)}deg`);
      card.style.setProperty("--card-ry", `${nextRy.toFixed(2)}deg`);
      card.style.setProperty("--stage-px", `${nextPx.toFixed(2)}px`);
      card.style.setProperty("--stage-py", `${nextPy.toFixed(2)}px`);
    };

    const onPointerDown = () => {
      card.classList.add("is-pressing");
    };
    const clearPress = () => {
      card.classList.remove("is-pressing");
    };

    card.addEventListener("pointerdown", onPointerDown, { passive: true });
    card.addEventListener("pointerup", clearPress, { passive: true });
    card.addEventListener("pointercancel", clearPress, { passive: true });

    let onPointerMove = null;
    let onPointerLeave = null;

    if (finePointer) {
      onPointerMove = (ev) => {
        const rect = card.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;
        const nx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width - 0.5) * 2));
        const ny = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height - 0.5) * 2));
        nextRy = nx * maxTilt;
        nextRx = -ny * maxTilt;
        nextPx = nx * liftPx;
        nextPy = ny * liftPx * 0.7;
        if (!rafId) rafId = window.requestAnimationFrame(flush);
      };
      onPointerLeave = () => {
        clearPress();
        nextRx = 0;
        nextRy = 0;
        nextPx = 0;
        nextPy = 0;
        if (!rafId) rafId = window.requestAnimationFrame(flush);
      };
      card.addEventListener("pointermove", onPointerMove, { passive: true });
      card.addEventListener("pointerleave", onPointerLeave, { passive: true });
    }

    cleanups.push(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      card.classList.remove("is-pressing");
      card.removeEventListener("pointerdown", onPointerDown);
      card.removeEventListener("pointerup", clearPress);
      card.removeEventListener("pointercancel", clearPress);
      if (onPointerMove) card.removeEventListener("pointermove", onPointerMove);
      if (onPointerLeave) card.removeEventListener("pointerleave", onPointerLeave);
      card.style.removeProperty("--card-rx");
      card.style.removeProperty("--card-ry");
      card.style.removeProperty("--stage-px");
      card.style.removeProperty("--stage-py");
    });
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export function attachScrollDepthScrub(entries) {
  if (!Array.isArray(entries) || !entries.length || isReducedMotion() || !window.gsap || !window.ScrollTrigger) {
    return () => {};
  }
  window.gsap.registerPlugin(window.ScrollTrigger);
  const tweens = [];
  for (const item of entries) {
    if (!item || !item.el) continue;
    const tw = window.gsap.fromTo(
      item.el,
      item.from || {},
      {
        ...(item.to || {}),
        ease: "none",
        scrollTrigger: {
          trigger: item.trigger || item.el,
          start: item.start || "top bottom",
          end: item.end || "bottom top",
          scrub: item.scrub !== undefined ? item.scrub : 0.55
        }
      }
    );
    tweens.push(tw);
  }
  return () => {
    for (const tw of tweens) {
      try {
        if (tw.scrollTrigger) tw.scrollTrigger.kill();
        tw.kill();
      } catch {}
    }
  };
}

export function attachSwipeToRemove(cardEl, { trackEl = null, onRemove, canSwipe = () => true, threshold = 92 } = {}) {
  const surface = trackEl || cardEl;
  if (!cardEl || !surface) return () => {};

  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let startTime = 0;
  let lockedAxis = "";
  let currentDx = 0;

  const resetVisual = (animate) => {
    cardEl.classList.remove("is-swiping");
    cardEl.style.setProperty("--swipe-progress", "0");
    if (animate && !isReducedMotion() && typeof surface.animate === "function" && currentDx < -2) {
      const fromX = currentDx;
      surface.style.transform = "";
      surface.animate(
        [
          { transform: `translate3d(${fromX}px, 0, 0)` },
          { transform: "translate3d(0, 0, 0)" }
        ],
        { duration: 300, easing: "cubic-bezier(0.45, 0.422, 0.269, 1.702)" }
      );
    } else {
      surface.style.transform = "";
    }
    currentDx = 0;
  };

  const onPointerDown = (ev) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    if (typeof canSwipe === "function" && !canSwipe()) return;
    if (ev.target && ev.target.closest("button, a, input, textarea, select")) return;
    pointerId = ev.pointerId;
    startX = ev.clientX;
    startY = ev.clientY;
    lastX = ev.clientX;
    startTime = performance.now();
    lockedAxis = "";
    currentDx = 0;
  };

  const onPointerMove = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    lastX = ev.clientX;

    if (!lockedAxis) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.25 && dx < 0) {
        lockedAxis = "x";
        cardEl.classList.add("is-swiping");
        if (typeof surface.setPointerCapture === "function") {
          try {
            surface.setPointerCapture(pointerId);
          } catch {}
        }
      } else {
        lockedAxis = "y";
        pointerId = null;
        return;
      }
    }

    if (lockedAxis !== "x") return;
    const clamped = Math.max(-160, Math.min(0, dx));
    currentDx = clamped;
    surface.style.transform = `translate3d(${clamped}px, 0, 0)`;
    cardEl.style.setProperty("--swipe-progress", String(Math.min(1, Math.abs(clamped) / threshold).toFixed(3)));
  };

  const finish = (ev, cancelled) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const wasHorizontal = lockedAxis === "x";
    pointerId = null;
    lockedAxis = "";
    if (!wasHorizontal) return;

    const elapsed = Math.max(1, performance.now() - startTime);
    const vx = (lastX - startX) / elapsed;
    const shouldRemove = !cancelled && (Math.abs(currentDx) >= threshold || (Math.abs(currentDx) > 36 && vx < -0.55));

    if (shouldRemove && typeof onRemove === "function") {
      cardEl.classList.remove("is-swiping");
      if (!isReducedMotion() && typeof surface.animate === "function") {
        surface.animate(
          [
            { transform: `translate3d(${currentDx}px, 0, 0)`, opacity: 1 },
            { transform: "translate3d(-108%, 0, 0)", opacity: 0.2 }
          ],
          { duration: 220, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" }
        ).finished.catch(() => {}).finally(() => {
          onRemove();
        });
      } else {
        onRemove();
      }
      currentDx = 0;
      return;
    }

    resetVisual(true);
  };

  const onPointerUp = (ev) => finish(ev, false);
  const onPointerCancel = (ev) => finish(ev, true);

  surface.addEventListener("pointerdown", onPointerDown, { passive: true });
  surface.addEventListener("pointermove", onPointerMove, { passive: true });
  surface.addEventListener("pointerup", onPointerUp, { passive: true });
  surface.addEventListener("pointercancel", onPointerCancel, { passive: true });

  return () => {
    surface.removeEventListener("pointerdown", onPointerDown);
    surface.removeEventListener("pointermove", onPointerMove);
    surface.removeEventListener("pointerup", onPointerUp);
    surface.removeEventListener("pointercancel", onPointerCancel);
    surface.style.transform = "";
    cardEl.classList.remove("is-swiping");
    cardEl.style.removeProperty("--swipe-progress");
  };
}

export function recordSharedCartArrival(productId) {
  if (typeof window === "undefined" || !productId) return;
  window.__mbSharedCartArrival = { productId: String(productId), ts: Date.now() };
}

export function consumeSharedCartArrival(container) {
  if (typeof window === "undefined" || !container) return;
  const pending = window.__mbSharedCartArrival;
  if (!pending || !pending.productId) return;
  window.__mbSharedCartArrival = null;
  if (Date.now() - Number(pending.ts || 0) > 12000) return;

  const targetCard = container.querySelector(`.cart-line[data-product-id="${CSS.escape(pending.productId)}"]`);
  if (!targetCard) return;

  targetCard.classList.add("is-just-arrived");
  setTimeout(() => {
    targetCard.classList.remove("is-just-arrived");
  }, 1100);

  if (isReducedMotion() || !window.gsap) return;
  const img = targetCard.querySelector(".flame-stage__img");
  if (img) {
    window.gsap.fromTo(
      img,
      { scale: 0.78, rotate: -4 },
      { scale: 1, rotate: 0, duration: 0.54, ease: "back.out(1.75)", clearProps: "transform" }
    );
  }
}

export function animateDossierStack(cards) {
  if (!cards || !cards.length || isReducedMotion() || !window.gsap) return () => {};
  const list = Array.from(cards).filter(Boolean);
  if (!list.length) return () => {};
  const revealed = new Set();

  const revealBatch = (batch) => {
    const pending = batch.filter((el) => el && !revealed.has(el));
    if (!pending.length) return;
    pending.forEach((el) => revealed.add(el));
    window.gsap.to(pending, {
      y: 0,
      opacity: 1,
      duration: 0.65,
      stagger: 0.06,
      ease: "power3.out",
      overwrite: "auto",
      clearProps: "transform,opacity"
    });
  };

  const vh = window.innerHeight || 900;
  const inView = [];
  const below = [];
  for (const card of list) {
    if (card.getBoundingClientRect().top <= vh + 100) inView.push(card);
    else below.push(card);
  }

  if (below.length) window.gsap.set(below, { y: 32, opacity: 0 });
  if (inView.length) {
    window.gsap.fromTo(
      inView,
      { y: 24, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.65, stagger: 0.055, ease: "power3.out", clearProps: "transform,opacity" }
    );
    inView.forEach((el) => revealed.add(el));
  }

  if (typeof IntersectionObserver === "undefined" || !below.length) {
    return () => {
      for (const card of list) {
        window.gsap.killTweensOf(card);
        card.style.opacity = "";
        card.style.transform = "";
      }
    };
  }

  const io = new IntersectionObserver(
    (entries) => {
      const entering = [];
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entering.push(entry.target);
          io.unobserve(entry.target);
        }
      }
      if (entering.length) revealBatch(entering);
    },
    { rootMargin: "120px 0px", threshold: 0.01 }
  );

  for (const card of below) io.observe(card);

  const onScrollSafety = () => {
    const viewBottom = window.innerHeight + 140;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
    const due = [];
    for (const card of below) {
      if (revealed.has(card)) continue;
      if (atBottom || card.getBoundingClientRect().top <= viewBottom) {
        due.push(card);
        io.unobserve(card);
      }
    }
    if (due.length) revealBatch(due);
  };

  window.addEventListener("scroll", onScrollSafety, { passive: true });
  window.addEventListener("resize", onScrollSafety, { passive: true });

  return () => {
    io.disconnect();
    window.removeEventListener("scroll", onScrollSafety);
    window.removeEventListener("resize", onScrollSafety);
    for (const card of list) {
      window.gsap.killTweensOf(card);
      card.style.opacity = "";
      card.style.transform = "";
    }
  };
}
