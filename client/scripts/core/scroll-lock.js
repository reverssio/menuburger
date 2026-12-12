const activeLenisInstances = new Set();
const openOverlayClosers = new Set();
const lockEntries = new Map();

let lockCounter = 0;
let savedScrollY = 0;
let savedPaddingRight = "";
let isBodyLocked = false;
let wheelTrapInstalled = false;

function getScrollbarWidth() {
  if (typeof window === "undefined" || typeof document === "undefined") return 0;
  return Math.max(0, window.innerWidth - document.documentElement.clientWidth);
}

function getTopLockEntry() {
  let last = null;
  for (const entry of lockEntries.values()) last = entry;
  return last;
}

function canScrollInDirection(el, deltaY) {
  if (!el) return false;
  const maxScroll = el.scrollHeight - el.clientHeight;
  if (maxScroll <= 1) return false;
  if (deltaY > 0) return el.scrollTop < maxScroll - 1;
  if (deltaY < 0) return el.scrollTop > 1;
  return false;
}

function findScrollableAncestor(target, boundary) {
  let node = target;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof Element) {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && node.scrollHeight > node.clientHeight + 1) {
        return node;
      }
      if (node === boundary) break;
    }
    node = node.parentNode;
  }
  return boundary && boundary.scrollHeight > boundary.clientHeight + 1 ? boundary : null;
}

let lastTouchY = 0;

function onLockedTouchStart(ev) {
  if (ev.touches && ev.touches.length === 1) {
    lastTouchY = ev.touches[0].clientY;
  }
}

function onLockedWheel(ev) {
  if (!isBodyLocked) return;
  const top = getTopLockEntry();
  if (!top) return;
  const root = top.rootEl;
  const scroller = top.scrollEl;
  if (!root || !root.contains(ev.target)) {
    ev.preventDefault();
    return;
  }
  const activeScroller = findScrollableAncestor(ev.target, scroller);
  if (!activeScroller) {
    ev.preventDefault();
    return;
  }
  if (!canScrollInDirection(activeScroller, ev.deltaY)) {
    ev.preventDefault();
  }
}

function onLockedTouchMove(ev) {
  if (!isBodyLocked) return;
  if (!ev.touches || ev.touches.length !== 1) return;
  const top = getTopLockEntry();
  if (!top) return;
  const currentY = ev.touches[0].clientY;
  const deltaY = lastTouchY - currentY;
  lastTouchY = currentY;

  const root = top.rootEl;
  const scroller = top.scrollEl;
  if (!root || !root.contains(ev.target)) {
    ev.preventDefault();
    return;
  }
  const activeScroller = findScrollableAncestor(ev.target, scroller);
  if (!activeScroller) {
    ev.preventDefault();
    return;
  }
  if (Math.abs(deltaY) > 0.5 && !canScrollInDirection(activeScroller, deltaY)) {
    ev.preventDefault();
  }
}

function installTraps() {
  if (wheelTrapInstalled || typeof window === "undefined") return;
  wheelTrapInstalled = true;
  window.addEventListener("wheel", onLockedWheel, { passive: false, capture: true });
  window.addEventListener("touchstart", onLockedTouchStart, { passive: true, capture: true });
  window.addEventListener("touchmove", onLockedTouchMove, { passive: false, capture: true });
}

function removeTraps() {
  if (!wheelTrapInstalled || typeof window === "undefined") return;
  wheelTrapInstalled = false;
  window.removeEventListener("wheel", onLockedWheel, { capture: true });
  window.removeEventListener("touchstart", onLockedTouchStart, { capture: true });
  window.removeEventListener("touchmove", onLockedTouchMove, { capture: true });
}

function applyBodyLock() {
  if (isBodyLocked || typeof document === "undefined") return;
  isBodyLocked = true;
  savedScrollY = window.scrollY || window.pageYOffset || 0;
  savedPaddingRight = document.body.style.paddingRight || "";
  const sbWidth = getScrollbarWidth();

  for (const lenis of activeLenisInstances) {
    try {
      lenis.stop();
    } catch {}
  }

  document.documentElement.classList.add("mb-scroll-locked");
  document.body.classList.add("mb-scroll-locked");
  document.body.style.position = "fixed";
  document.body.style.top = `-${savedScrollY}px`;
  document.body.style.left = "0";
  document.body.style.right = "0";
  document.body.style.width = "100%";
  if (sbWidth > 0) {
    document.body.style.paddingRight = `${sbWidth}px`;
  }
  installTraps();
}

function releaseBodyLock({ restoreScroll = true } = {}) {
  if (!isBodyLocked || typeof document === "undefined") return;
  isBodyLocked = false;
  removeTraps();

  document.documentElement.classList.remove("mb-scroll-locked");
  document.body.classList.remove("mb-scroll-locked");
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.left = "";
  document.body.style.right = "";
  document.body.style.width = "";
  document.body.style.paddingRight = savedPaddingRight;
  document.body.style.overflow = "";

  if (restoreScroll && typeof window !== "undefined") {
    try {
      window.scrollTo({ top: savedScrollY, left: 0, behavior: "instant" });
    } catch {
      window.scrollTo(0, savedScrollY);
    }
  }

  for (const lenis of activeLenisInstances) {
    try {
      if (typeof lenis.resize === "function") lenis.resize();
      lenis.start();
    } catch {}
  }
}

export function registerLenis(lenis) {
  if (!lenis) return () => {};
  activeLenisInstances.add(lenis);
  if (isBodyLocked) {
    try {
      lenis.stop();
    } catch {}
  }
  return () => {
    activeLenisInstances.delete(lenis);
  };
}

export function unregisterLenis(lenis) {
  activeLenisInstances.delete(lenis);
}

export function acquireScrollLock({ rootEl = null, scrollEl = null } = {}) {
  const id = ++lockCounter;
  if (rootEl) rootEl.setAttribute("data-lenis-prevent", "");
  if (scrollEl) scrollEl.setAttribute("data-lenis-prevent", "");
  lockEntries.set(id, { rootEl, scrollEl });

  if (lockEntries.size === 1) {
    applyBodyLock();
  }

  let released = false;
  return (opts = {}) => {
    if (released) return;
    released = true;
    lockEntries.delete(id);
    if (lockEntries.size === 0) {
      releaseBodyLock({ restoreScroll: opts.restoreScroll !== false });
    }
  };
}

export function registerOverlay(closeFn) {
  if (typeof closeFn !== "function") return () => {};
  openOverlayClosers.add(closeFn);
  return () => {
    openOverlayClosers.delete(closeFn);
  };
}

export function hasOpenOverlays() {
  return openOverlayClosers.size > 0 || lockEntries.size > 0;
}

export function closeAllOverlays({ restoreScroll = false } = {}) {
  const closers = Array.from(openOverlayClosers);
  openOverlayClosers.clear();
  for (const fn of closers) {
    try {
      fn({ skipRestoreScroll: !restoreScroll });
    } catch {}
  }
  if (lockEntries.size > 0) {
    lockEntries.clear();
    releaseBodyLock({ restoreScroll });
  }
}

export function forceReleaseAllScrollLocks({ restoreScroll = false } = {}) {
  lockEntries.clear();
  releaseBodyLock({ restoreScroll });
}
