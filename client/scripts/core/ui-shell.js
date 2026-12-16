import { formatPeso } from "/shared/config.js";
import {
  claimGuestOrders,
  fetchServerCart,
  getCustomerAuthState,
  subscribeCustomerAuth
} from "./customer-auth.js";
import { clearSavedOrderTokens, getSavedOrderTokens } from "./cart-store.js";
import { createIcon, createNewStickerSvg, ensureIconSprite } from "./icons.js";
import { animateNewSticker, animateNumberTick, animateSheetDrag, isReducedMotion } from "./motion.js";
import { acquireScrollLock, registerOverlay } from "./scroll-lock.js";

const stageCleanups = new WeakMap();

export function disposeStageCleanups(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return;
  for (const stage of rootEl.querySelectorAll(".flame-stage")) {
    const fn = stageCleanups.get(stage);
    if (typeof fn === "function") {
      try {
        fn();
      } catch {}
      stageCleanups.delete(stage);
    }
  }
}

const SLAB_TONES = ["gold", "flame", "grill", "crimson"];

function resolveSlabTone(product, explicitTone = "") {
  if (explicitTone && SLAB_TONES.includes(explicitTone)) return explicitTone;
  const cat = String(product?.category || "").toLowerCase();
  if (cat === "combos") return "flame";
  if (cat === "drinks") return "grill";
  const key = String(product?.id || product?.code || product?.name || "");
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return SLAB_TONES[hash % SLAB_TONES.length];
}

export function createProductStage(product, opts = {}) {
  const {
    host = "canvas",
    size = "card",
    showNewSticker = false,
    lazy = true,
    tone = ""
  } = opts;

  const meta = product?.image || {};
  const stage = document.createElement("div");
  const kind = product?.stageKind || (product?.category === "drinks" ? "drink" : product?.category === "combos" ? "combo" : "burger");
  const slabTone = resolveSlabTone(product, tone);
  stage.className = [
    "flame-stage",
    `flame-stage--${size}`,
    `flame-stage--${kind}`,
    `flame-stage--tone-${slabTone}`,
    host === "sheet" ? "flame-stage--on-sheet" : "",
    meta.hasBakedShadow ? "flame-stage--baked-shadow" : "",
    product?.soldOut ? "is-soldout" : ""
  ]
    .filter(Boolean)
    .join(" ");

  const halo = document.createElement("div");
  halo.className = "flame-stage__halo";
  halo.setAttribute("aria-hidden", "true");
  stage.appendChild(halo);

  if (product?.code && size !== "row" && size !== "upsell") {
    const code = document.createElement("span");
    code.className = "flame-stage__code";
    code.textContent = product.code;
    stage.appendChild(code);
  }

  const shadow = document.createElement("div");
  shadow.className = "flame-stage__shadow";
  shadow.setAttribute("aria-hidden", "true");
  if (meta.shadowWidth) shadow.style.setProperty("--shadow-w", `${meta.shadowWidth}%`);
  stage.appendChild(shadow);

  const img = document.createElement("img");
  img.className = "flame-stage__img";
  const useLarge = size === "featured" || size === "detail";
  const srcSm = meta.sm || "";
  const srcLg = meta.lg || srcSm;
  img.src = useLarge ? srcLg : srcSm;
  if (srcSm && srcLg && srcSm !== srcLg) {
    const wSm = meta.smWidth || 300;
    const wLg = meta.lgWidth || 560;
    img.srcset = `${srcSm} ${wSm}w, ${srcLg} ${wLg}w`;
    img.sizes = useLarge ? "(max-width: 720px) 84vw, 460px" : "(max-width: 720px) 44vw, 280px";
  }
  img.width = useLarge ? (meta.lgWidth || 560) : (meta.smWidth || 300);
  img.height = useLarge ? (meta.lgHeight || 420) : (meta.smHeight || 225);
  img.alt = meta.alt || product?.name || "MenuBurger item";
  img.decoding = "async";
  if (lazy && !useLarge) img.loading = "lazy";
  if (meta.scale && meta.scale !== 1) img.style.setProperty("--img-scale", String(meta.scale));
  if (meta.offsetX) img.style.setProperty("--img-offset-x", `${meta.offsetX}%`);
  if (meta.offsetY) img.style.setProperty("--img-offset-y", `${meta.offsetY}px`);
  img.addEventListener("error", () => {
    if (img.dataset.fallbackApplied) return;
    img.dataset.fallbackApplied = "1";
    img.hidden = true;
    const fallback = document.createElement("div");
    fallback.className = "flame-stage__fallback";
    fallback.setAttribute("aria-hidden", "true");
    fallback.appendChild(createIcon("icon-mb-symbol", { size: 52 }));
    stage.appendChild(fallback);
  });
  stage.appendChild(img);

  if ((showNewSticker || product?.isNew) && size !== "row" && size !== "upsell") {
    const stickerWrap = document.createElement("div");
    stickerWrap.className = "flame-stage__sticker";
    stickerWrap.appendChild(createNewStickerSvg("mb-new-sticker"));
    stage.appendChild(stickerWrap);
    const cleanupSticker = animateNewSticker(stickerWrap);
    stageCleanups.set(stage, cleanupSticker);
  }

  if (product?.soldOut) {
    const soldBadge = document.createElement("span");
    soldBadge.className = "flame-stage__soldout";
    soldBadge.textContent = "Sold out";
    stage.appendChild(soldBadge);
  }

  return stage;
}

export function mountOfflineBanner() {
  let banner = document.getElementById("mb-offline-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "mb-offline-banner";
    banner.className = "mb-offline-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.appendChild(createIcon("ico-offline", { size: 18 }));
    const span = document.createElement("span");
    span.textContent = "You appear to be offline. Reconnect to load live branch menus and place orders.";
    banner.appendChild(span);
    document.body.prepend(banner);
  }

  const sync = () => {
    banner.classList.toggle("is-visible", navigator.onLine === false);
  };
  sync();
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);

  return () => {
    window.removeEventListener("online", sync);
    window.removeEventListener("offline", sync);
  };
}

let activeToastState = null;

function syncToastDockClearance(region) {
  if (!region || typeof window === "undefined") return;
  const dock = document.getElementById("mb-bottom-nav");
  let dockClear = 20;
  if (dock && !dock.classList.contains("is-route-hidden") && !dock.classList.contains("is-keyboard-hidden")) {
    const cs = window.getComputedStyle(dock);
    if (cs.display !== "none" && cs.visibility !== "hidden" && Number.parseFloat(cs.opacity) > 0.05) {
      const rect = dock.getBoundingClientRect();
      if (rect.height > 10) {
        dockClear = Math.ceil(rect.height) + 26;
      }
    }
  }
  region.style.setProperty("--mb-dock-clear", `${dockClear}px`);
}

export function clearToasts({ immediate = true } = {}) {
  const prev = activeToastState;
  activeToastState = null;
  if (prev) {
    prev.dismiss(immediate);
  }
  const region = typeof document !== "undefined" ? document.getElementById("mb-toast-region") : null;
  if (region && immediate) {
    region.textContent = "";
  }
}

if (typeof window !== "undefined") {
  window.__mbClearToasts = () => clearToasts({ immediate: true });
}

export function showToast(message, { actionLabel = "", onAction = null, duration = null } = {}) {
  const cleanMsg = String(message || "").trim();
  if (!cleanMsg || typeof document === "undefined") return () => {};

  const hasAction = Boolean(actionLabel && typeof onAction === "function");
  const resolvedDuration = Math.max(1800, Number(duration) || (hasAction ? 5200 : 3400));

  let region = document.getElementById("mb-toast-region");
  if (!region) {
    region = document.createElement("div");
    region.id = "mb-toast-region";
    region.className = "mb-toast-region";
    region.setAttribute("aria-live", "polite");
    region.setAttribute("aria-atomic", "true");
    document.body.appendChild(region);
  }
  syncToastDockClearance(region);

  if (
    activeToastState &&
    activeToastState.message === cleanMsg &&
    activeToastState.actionLabel === (hasAction ? actionLabel : "") &&
    activeToastState.el.isConnected
  ) {
    activeToastState.resetTimer(resolvedDuration);
    return () => activeToastState?.dismiss?.(false);
  }

  if (activeToastState) {
    const prev = activeToastState;
    activeToastState = null;
    prev.dismiss(true);
  }

  const toast = document.createElement("div");
  toast.className = "mb-toast";
  toast.setAttribute("role", "status");
  const text = document.createElement("span");
  text.className = "mb-toast__text";
  text.textContent = cleanMsg;
  toast.appendChild(text);

  let dismissed = false;
  let timerId = 0;
  let remainingMs = resolvedDuration;
  let startedAt = 0;
  let paused = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragging = false;
  let swipedAway = false;

  const stopTimer = () => {
    if (timerId) {
      clearTimeout(timerId);
      timerId = 0;
    }
  };

  const dismiss = (immediate = false) => {
    if (dismissed) return;
    dismissed = true;
    stopTimer();
    if (activeToastState && activeToastState.el === toast) {
      activeToastState = null;
    }
    if (immediate || isReducedMotion() || !window.gsap) {
      toast.remove();
      return;
    }
    window.gsap.killTweensOf(toast);
    window.gsap.to(toast, {
      y: 10,
      opacity: 0,
      duration: 0.18,
      ease: "power2.in",
      onComplete: () => toast.remove()
    });
  };

  const startTimer = (ms) => {
    stopTimer();
    remainingMs = Math.max(400, ms);
    if (paused || dismissed) return;
    startedAt = performance.now();
    timerId = setTimeout(() => {
      timerId = 0;
      dismiss(false);
    }, remainingMs);
  };

  const pauseTimer = () => {
    if (dismissed || paused) return;
    paused = true;
    if (timerId && startedAt) {
      remainingMs = Math.max(400, remainingMs - (performance.now() - startedAt));
    }
    stopTimer();
  };

  const resumeTimer = () => {
    if (dismissed || !paused) return;
    paused = false;
    startTimer(remainingMs);
  };

  if (hasAction) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mb-toast__action";
    btn.textContent = actionLabel;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      try {
        onAction();
      } catch {}
      dismiss(true);
    });
    toast.appendChild(btn);
  }

  toast.addEventListener("pointerenter", pauseTimer);
  toast.addEventListener("pointerleave", resumeTimer);
  toast.addEventListener("focusin", pauseTimer);
  toast.addEventListener("focusout", resumeTimer);
  toast.addEventListener("touchstart", pauseTimer, { passive: true });
  toast.addEventListener("touchend", resumeTimer, { passive: true });

  toast.addEventListener("pointerdown", (e) => {
    if (e.target && e.target.closest && e.target.closest(".mb-toast__action")) return;
    dragging = true;
    swipedAway = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    pauseTimer();
  });

  toast.addEventListener("pointermove", (e) => {
    if (!dragging || dismissed) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dx) > 6 || dy > 6) {
      const clampedY = Math.max(0, dy);
      toast.style.transform = `translate3d(${dx.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
      toast.style.opacity = String(Math.max(0.25, 1 - (Math.abs(dx) + clampedY) / 140));
    }
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dx) >= 44 || dy >= 44) {
      swipedAway = true;
      dismiss(true);
      return;
    }
    toast.style.removeProperty("transform");
    toast.style.removeProperty("opacity");
    resumeTimer();
  };

  toast.addEventListener("pointerup", endDrag);
  toast.addEventListener("pointercancel", () => {
    dragging = false;
    toast.style.removeProperty("transform");
    toast.style.removeProperty("opacity");
    resumeTimer();
  });

  toast.addEventListener("click", (e) => {
    if (swipedAway) return;
    if (e.target && e.target.closest && e.target.closest(".mb-toast__action")) return;
    dismiss(false);
  });

  region.textContent = "";
  region.appendChild(toast);

  activeToastState = {
    el: toast,
    message: cleanMsg,
    actionLabel: hasAction ? actionLabel : "",
    dismiss,
    resetTimer: (ms) => {
      paused = false;
      startTimer(ms);
    }
  };

  if (!isReducedMotion() && window.gsap) {
    window.gsap.fromTo(
      toast,
      { y: 12, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.22, ease: "power3.out", clearProps: "transform" }
    );
  }
  startTimer(resolvedDuration);
  return () => dismiss(false);
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

let openSheetCount = 0;

export function openSheet({ title = "", contentNode = null, footerNode = null, onClose = null, maxWidth = 560 } = {}) {
  ensureIconSprite();
  const prevFocus = document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "mb-sheet-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("data-lenis-prevent", "");
  if (title) backdrop.setAttribute("aria-label", title);

  const sheet = document.createElement("div");
  sheet.className = "mb-sheet";
  sheet.style.maxInlineSize = `${maxWidth}px`;
  sheet.setAttribute("data-lenis-prevent", "");

  const handle = document.createElement("div");
  handle.className = "mb-sheet__handle";
  sheet.appendChild(handle);

  const head = document.createElement("div");
  head.className = "mb-sheet__head";
  const heading = document.createElement("h2");
  heading.className = "mb-sheet__title";
  heading.textContent = title;
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "mb-sheet__close";
  closeBtn.setAttribute("aria-label", "Close dialog");
  closeBtn.appendChild(createIcon("ico-close", { size: 20 }));
  head.appendChild(heading);
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  const body = document.createElement("div");
  body.className = "mb-sheet__body";
  body.setAttribute("tabindex", "0");
  body.setAttribute("data-lenis-prevent", "");
  if (contentNode) body.appendChild(contentNode);
  sheet.appendChild(body);

  if (footerNode) {
    const foot = document.createElement("div");
    foot.className = "mb-sheet__foot";
    foot.appendChild(footerNode);
    sheet.appendChild(foot);
  }

  backdrop.appendChild(sheet);
  openSheetCount += 1;
  document.documentElement.classList.add("has-mb-sheet-open");
  document.body.appendChild(backdrop);

  const releaseScrollLock = acquireScrollLock({ rootEl: backdrop, scrollEl: body });

  let closed = false;
  let detachDrag = () => {};
  let unregisterOverlay = () => {};

  const close = ({ skipRestoreScroll = false } = {}) => {
    if (closed) return;
    closed = true;
    openSheetCount = Math.max(0, openSheetCount - 1);
    if (openSheetCount === 0) {
      document.documentElement.classList.remove("has-mb-sheet-open");
    }
    unregisterOverlay();
    detachDrag();
    window.removeEventListener("keydown", onKeyDown);
    disposeStageCleanups(backdrop);
    backdrop.remove();
    releaseScrollLock({ restoreScroll: !skipRestoreScroll });
    if (!skipRestoreScroll && prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) {
      try {
        prevFocus.focus();
      } catch {}
    }
    if (typeof onClose === "function") onClose();
  };

  unregisterOverlay = registerOverlay(close);

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Tab") {
      const focusables = getFocusableElements(sheet);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  closeBtn.addEventListener("click", () => close());
  let pointerDownOnBackdrop = false;
  backdrop.addEventListener("pointerdown", (e) => {
    pointerDownOnBackdrop = e.target === backdrop;
  });
  backdrop.addEventListener("pointerup", (e) => {
    const shouldClose = pointerDownOnBackdrop && e.target === backdrop;
    pointerDownOnBackdrop = false;
    if (shouldClose) close();
  });
  backdrop.addEventListener("pointercancel", () => {
    pointerDownOnBackdrop = false;
  });
  window.addEventListener("keydown", onKeyDown);
  detachDrag = animateSheetDrag(sheet, handle, () => close());

  if (!isReducedMotion() && window.gsap) {
    window.gsap.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.22, ease: "power2.out" });
    window.gsap.fromTo(sheet, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.34, ease: "expo.out" });
  }
  closeBtn.focus();

  return { close, body, sheet, backdrop };
}

export function openConfirmSheet({ title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false, onConfirm }) {
  const wrap = document.createElement("div");
  const p = document.createElement("p");
  p.className = "mb-confirm-copy";
  p.textContent = message;
  wrap.appendChild(p);

  const foot = document.createElement("div");
  foot.className = "mb-sheet-actions";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "mb-btn mb-btn--secondary";
  cancelBtn.textContent = cancelLabel;

  const okBtn = document.createElement("button");
  okBtn.type = "button";
  okBtn.className = danger ? "mb-btn mb-btn--danger" : "mb-btn mb-btn--primary";
  okBtn.textContent = confirmLabel;

  foot.appendChild(cancelBtn);
  foot.appendChild(okBtn);

  const sheetApi = openSheet({ title, contentNode: wrap, footerNode: foot, maxWidth: 440 });
  if (danger) {
    cancelBtn.focus();
  }
  cancelBtn.addEventListener("click", () => sheetApi.close());
  okBtn.addEventListener("click", async () => {
    okBtn.disabled = true;
    try {
      if (typeof onConfirm === "function") await onConfirm();
      sheetApi.close();
    } finally {
      okBtn.disabled = false;
    }
  });
  return sheetApi;
}

export function openBranchInfoSheet(branch, onSwitchClick = null) {
  if (!branch) return null;
  const wrap = document.createElement("div");
  wrap.className = "mb-info-stack";

  const rows = [
    { label: "Branch", value: branch.name },
    { label: "Address", value: branch.address },
    ...(branch.phone ? [{ label: "Contact", value: branch.phone }] : []),
    { label: "Order Modes", value: "Delivery (Cash) · Pick-up (Pay at the Counter)" },
    {
      label: "Delivery Fee",
      value: branch.deliveryFeePhp > 0 ? formatPeso(branch.deliveryFeePhp) : `${formatPeso(0)} (No delivery charge)`
    }
  ];

  for (const row of rows) {
    const box = document.createElement("div");
    box.className = "mb-info-row";
    const lbl = document.createElement("div");
    lbl.className = "mb-info-row__label";
    lbl.textContent = row.label;
    const val = document.createElement("div");
    val.className = "mb-info-row__value";
    val.textContent = row.value;
    box.appendChild(lbl);
    box.appendChild(val);
    wrap.appendChild(box);
  }

  let foot = null;
  if (typeof onSwitchClick === "function") {
    foot = document.createElement("div");
    foot.className = "mb-sheet-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mb-btn mb-btn--primary";
    btn.textContent = "Switch branch";
    foot.appendChild(btn);
    const sheet = openSheet({ title: branch.name, contentNode: wrap, footerNode: foot, maxWidth: 480 });
    btn.addEventListener("click", () => {
      sheet.close();
      onSwitchClick();
    });
    return sheet;
  }

  return openSheet({ title: branch.name, contentNode: wrap, maxWidth: 480 });
}

export function openBranchSwitcherSheet({ branches, currentBranchId, cartStore, onSelectBranch }) {
  const wrap = document.createElement("div");
  wrap.className = "mb-switcher-list";

  const intro = document.createElement("p");
  intro.className = "mb-switcher-intro";
  intro.textContent = "Menu availability and inventory are isolated per branch. Choose where your order will be prepared.";
  wrap.appendChild(intro);

  let sheetApi = null;
  for (const branch of branches || []) {
    const isCurrent = branch.id === currentBranchId;
    const card = document.createElement("button");
    card.type = "button";
    card.className = `mb-switcher-card${isCurrent ? " is-current" : ""}`;

    const top = document.createElement("div");
    top.className = "mb-switcher-card__top";
    const name = document.createElement("strong");
    name.className = "mb-switcher-card__name";
    name.textContent = branch.name;
    top.appendChild(name);
    if (isCurrent) {
      const tag = document.createElement("span");
      tag.className = "mb-switcher-card__tag";
      tag.textContent = "Selected";
      top.appendChild(tag);
    }

    const addr = document.createElement("span");
    addr.className = "mb-switcher-card__addr";
    addr.textContent = branch.address;

    card.appendChild(top);
    card.appendChild(addr);

    card.addEventListener("click", () => {
      if (isCurrent) {
        sheetApi?.close();
        return;
      }
      const state = cartStore?.getState();
      if (state && state.totals.itemCount > 0 && state.branchId && state.branchId !== branch.id) {
        sheetApi?.close();
        openConfirmSheet({
          title: `Switch to ${branch.name}?`,
          message: `Switching branches clears your current ${state.totals.itemCount}-item cart because each MenuBurger branch manages its own menu and inventory.`,
          confirmLabel: `Switch to ${branch.shortName}`,
          cancelLabel: "Keep current cart",
          danger: true,
          onConfirm: () => {
            cartStore.switchBranch(branch.id, { clearCart: true });
            if (typeof onSelectBranch === "function") onSelectBranch(branch);
          }
        });
        return;
      }
      cartStore?.switchBranch(branch.id, { clearCart: false });
      sheetApi?.close();
      if (typeof onSelectBranch === "function") onSelectBranch(branch);
    });

    wrap.appendChild(card);
  }

  sheetApi = openSheet({ title: "Select Branch", contentNode: wrap, maxWidth: 480 });
  return sheetApi;
}

export async function syncAccountDataAfterAuth(cartStore, { preferLocal = false, branches = [] } = {}) {
  const auth = getCustomerAuthState();
  if (!auth.authenticated) return;

  const savedTokens = getSavedOrderTokens();
  if (savedTokens.length > 0) {
    try {
      const claimed = await claimGuestOrders(savedTokens);
      if (claimed?.claimed > 0) {
        clearSavedOrderTokens();
        showToast(
          claimed.claimed === 1
            ? "1 previous order was linked to your account."
            : `${claimed.claimed} previous orders were linked to your account.`
        );
      }
    } catch {}
  }

  if (!cartStore) return;
  try {
    const res = await fetchServerCart();
    const result = cartStore.reconcileWithAccountCart(res?.cart || null, { preferLocal });
    if (result?.conflict) {
      const nameFor = (id) => branches.find((b) => b.id === id)?.shortName || id;
      const wrap = document.createElement("div");
      wrap.className = "mb-info-stack";
      const p = document.createElement("p");
      p.className = "mb-confirm-copy";
      p.textContent = `You have ${result.localCount} item${result.localCount === 1 ? "" : "s"} in your current cart (${nameFor(result.localBranchId)}) and ${result.serverCount} saved item${result.serverCount === 1 ? "" : "s"} on your account (${nameFor(result.serverBranchId)}). Which cart would you like to keep?`;
      wrap.appendChild(p);

      const foot = document.createElement("div");
      foot.className = "mb-sheet-actions";
      const useAccountBtn = document.createElement("button");
      useAccountBtn.type = "button";
      useAccountBtn.className = "mb-btn mb-btn--secondary";
      useAccountBtn.textContent = `Use account cart (${result.serverCount})`;
      const keepLocalBtn = document.createElement("button");
      keepLocalBtn.type = "button";
      keepLocalBtn.className = "mb-btn mb-btn--primary";
      keepLocalBtn.textContent = `Keep current cart (${result.localCount})`;
      foot.appendChild(useAccountBtn);
      foot.appendChild(keepLocalBtn);

      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const sheet = openSheet({
          title: "Choose Which Cart to Keep",
          contentNode: wrap,
          footerNode: foot,
          maxWidth: 460,
          onClose: done
        });
        useAccountBtn.addEventListener("click", () => {
          cartStore.applyServerCartSnapshot(result.serverCart);
          sheet.close();
          showToast("Loaded your saved account cart.");
          done();
        });
        keepLocalBtn.addEventListener("click", () => {
          cartStore.pushToServerNow();
          sheet.close();
          showToast("Saved your current cart to your account.");
          done();
        });
      });
    }
  } catch {}
}

const BOTTOM_NAV_ITEMS = [
  { id: "landing", href: "/", label: "Home", icon: "ico-home" },
  { id: "order", href: "/order", label: "Menu", icon: "ico-menu-grid" },
  { id: "cart", href: "/cart", label: "Cart", icon: "ico-tray", showBadge: true },
  { id: "orders", href: "/orders", label: "Orders", icon: "ico-orders" },
  { id: "account", href: "/account", label: "Account", icon: "ico-user" }
];

const BOTTOM_NAV_HIDDEN_NS = new Set(["checkout", "login", "signup"]);

const NAV_SPRING_SPECS = {
  x: { omega: 22, zeta: 0.72 },
  w: { omega: 24, zeta: 0.78 },
  swell: { omega: 20, zeta: 0.68 }
};

let bottomNavState = null;

function clampNav(v, a = 0, b = 1) {
  return Math.max(a, Math.min(b, v));
}

function stepNavSpring(s, target, spec, dt) {
  const omega = spec.omega;
  const zeta = spec.zeta;
  const d = s.x - target;
  if (zeta > 0.9995) {
    const b = s.v + omega * d;
    const e = Math.exp(-omega * dt);
    s.x = target + (d + b * dt) * e;
    s.v = (s.v - omega * b * dt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (s.v + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);
    const x = (d * cos + b * sin) * e;
    s.x = target + x;
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }
  const scale = Math.max(1, Math.abs(target));
  const settled = Math.abs(s.x - target) < 5e-4 * scale && Math.abs(s.v) < 0.005 * scale;
  if (settled) {
    s.x = target;
    s.v = 0;
  }
  return !settled;
}

function ensureNavStateMemory() {
  if (typeof window === "undefined") return { activeIdx: -1, prevIdx: -1 };
  if (!window.__mbNavState) {
    window.__mbNavState = { activeIdx: -1, prevIdx: -1 };
  }
  return window.__mbNavState;
}

function mapNamespaceToTab(namespace) {
  if (namespace === "landing") return "landing";
  if (namespace === "order" || namespace === "branches") return "order";
  if (namespace === "cart") return "cart";
  if (namespace === "orders" || namespace === "order-status") return "orders";
  if (namespace === "account" || namespace === "settings") return "account";
  return "";
}

export function setOrdersNavDot(visible) {
  if (typeof document === "undefined") return;
  const dot = document.getElementById("mb-bottom-orders-dot");
  if (dot) {
    dot.hidden = !visible;
  }
}

export function mountFloatingBottomNav(cartStore) {
  if (typeof document === "undefined") return;
  if (bottomNavState) return;
  ensureIconSprite();

  const nav = document.createElement("nav");
  nav.id = "mb-bottom-nav";
  nav.className = "mb-bottom-nav";
  nav.dataset.glassLensBar = "1";
  nav.dataset.glassMaterial = "smoked";
  nav.setAttribute("aria-label", "Mobile customer navigation");

  const track = document.createElement("div");
  track.className = "mb-bottom-nav__track";
  track.dataset.glassTrack = "1";

  const indicator = document.createElement("div");
  indicator.className = "mb-bottom-nav__indicator";
  indicator.dataset.glassHighlight = "1";
  indicator.setAttribute("aria-hidden", "true");
  track.appendChild(indicator);

  const linkMap = new Map();
  const itemEls = [];
  let cartBadgeEl = null;
  let cartLabelEl = null;

  BOTTOM_NAV_ITEMS.forEach((item, index) => {
    const a = document.createElement("a");
    a.className = "mb-bottom-nav__item";
    a.href = item.href;
    a.dataset.navId = item.id;
    a.dataset.navIdx = String(index);

    const icoWrap = document.createElement("span");
    icoWrap.className = "mb-bottom-nav__icon";
    icoWrap.appendChild(createIcon(item.icon, { size: 21 }));

    if (item.showBadge) {
      cartBadgeEl = document.createElement("span");
      cartBadgeEl.id = "mb-bottom-cart-count";
      cartBadgeEl.className = "mb-bottom-nav__badge";
      cartBadgeEl.textContent = "0";
      cartBadgeEl.hidden = true;
      icoWrap.appendChild(cartBadgeEl);
    }

    if (item.id === "orders") {
      const fbDot = document.createElement("span");
      fbDot.id = "mb-bottom-orders-dot";
      fbDot.className = "mb-bottom-nav__dot";
      fbDot.hidden = true;
      fbDot.setAttribute("aria-hidden", "true");
      icoWrap.appendChild(fbDot);
    }

    const label = document.createElement("span");
    label.className = "mb-bottom-nav__label";
    label.textContent = item.label;
    if (item.showBadge) cartLabelEl = label;

    a.appendChild(icoWrap);
    a.appendChild(label);
    track.appendChild(a);
    linkMap.set(item.id, { el: a, index });
    itemEls.push(a);
  });

  nav.appendChild(track);
  document.body.appendChild(nav);

  const springPill = {
    active: false,
    initialized: false,
    targetIdx: 0,
    x: { x: 0, v: 0 },
    w: { x: 0, v: 0 },
    swell: { x: 0, v: 0 },
    pressed: false,
    dragPending: false,
    dragging: false,
    dragPointerId: -1,
    dragStartX: 0,
    dragMoved: false,
    dragX: 0,
    suppressClickUntil: 0,
    rafId: 0,
    lastTime: 0,
    dirty: false
  };

  const shouldUseCssSpringPill = () => {
    const html = document.documentElement;
    if (!html || html.dataset.theme !== "liquid-glass") return false;
    if (html.classList.contains("mb-glass-webgl") && nav.dataset.glassLensReady === "1") return false;
    return true;
  };

  const getTabMetrics = (idx) => {
    const el = itemEls[idx];
    if (!el) return null;
    const tr = track.getBoundingClientRect();
    const ir = el.getBoundingClientRect();
    if (tr.width < 4 || ir.width < 4) return null;
    return {
      cx: ir.left - tr.left + ir.width * 0.5,
      w: ir.width,
      h: ir.height,
      trackW: tr.width,
      tr
    };
  };

  const clearCssSpringStyles = () => {
    if (springPill.rafId) {
      cancelAnimationFrame(springPill.rafId);
      springPill.rafId = 0;
    }
    springPill.lastTime = 0;
    springPill.active = false;
    delete nav.dataset.cssSpringPill;
    indicator.style.removeProperty("transform");
    indicator.style.removeProperty("inline-size");
    indicator.style.removeProperty("width");
    if (nav.dataset.glassLensReady !== "1") {
      for (const el of itemEls) {
        el.classList.remove("is-lens-under");
        el.style.removeProperty("--lens-hit");
      }
    }
  };

  const updateCssOverlap = (centerX, pillW, tr) => {
    const lensLeft = centerX - pillW * 0.5;
    const lensRight = centerX + pillW * 0.5;
    for (const el of itemEls) {
      const ir = el.getBoundingClientRect();
      const itemLeft = ir.left - tr.left;
      const itemRight = itemLeft + ir.width;
      const overlapPx = Math.max(0, Math.min(lensRight, itemRight) - Math.max(lensLeft, itemLeft));
      const frac = ir.width > 0 ? clampNav(overlapPx / ir.width, 0, 1) : 0;
      el.classList.toggle("is-lens-under", frac >= 0.45);
      el.style.setProperty("--lens-hit", frac.toFixed(3));
    }
  };

  const paintCssSpringFrame = (now) => {
    springPill.rafId = 0;
    if (!shouldUseCssSpringPill()) {
      clearCssSpringStyles();
      return;
    }
    if (nav.offsetWidth < 10 || nav.classList.contains("is-route-hidden") || springPill.targetIdx < 0) {
      springPill.lastTime = 0;
      return;
    }
    const box = getTabMetrics(springPill.targetIdx);
    if (!box) {
      springPill.lastTime = 0;
      return;
    }

    const dt = springPill.lastTime ? Math.min((now - springPill.lastTime) / 1000, 1 / 30) : 1 / 60;
    springPill.lastTime = now;
    const reduced = isReducedMotion();

    if (!springPill.initialized) {
      const mem = ensureNavStateMemory();
      const prevBox =
        !reduced && mem.prevIdx >= 0 && mem.prevIdx !== springPill.targetIdx
          ? getTabMetrics(mem.prevIdx)
          : null;
      springPill.x.x = prevBox ? prevBox.cx : box.cx;
      springPill.x.v = 0;
      springPill.w.x = prevBox ? prevBox.w : box.w;
      springPill.w.v = 0;
      springPill.swell.x = prevBox ? 0.25 : 0;
      springPill.swell.v = 0;
      springPill.initialized = true;
    }

    const targetX = springPill.dragging ? springPill.dragX : box.cx;
    const targetW = box.w;
    const targetSwell = springPill.dragging ? 1 : springPill.pressed ? 0.28 : 0;

    let moving = false;
    if (reduced) {
      springPill.x.x = targetX;
      springPill.x.v = 0;
      springPill.w.x = targetW;
      springPill.w.v = 0;
      springPill.swell.x = 0;
      springPill.swell.v = 0;
    } else {
      const mx = stepNavSpring(springPill.x, targetX, NAV_SPRING_SPECS.x, dt);
      const mw = stepNavSpring(springPill.w, targetW, NAV_SPRING_SPECS.w, dt);
      const ms = stepNavSpring(springPill.swell, targetSwell, NAV_SPRING_SPECS.swell, dt);
      moving = springPill.dragging || springPill.pressed || mx || mw || ms;
    }

    const velStretch = reduced ? 0 : clampNav(Math.abs(springPill.x.v) * 0.00025, 0, 0.14);
    const swellAmt = reduced ? 0 : clampNav(springPill.swell.x, 0, 1);
    const scaleX = 1 + 0.08 * swellAmt + velStretch;
    const scaleY = 1 + 0.1 * swellAmt;
    const visualW = springPill.w.x * scaleX;
    const clampedCx = clampNav(springPill.x.x, visualW * 0.5, Math.max(visualW * 0.5, box.trackW - visualW * 0.5));
    const leftPx = clampedCx - springPill.w.x * 0.5;

    nav.dataset.cssSpringPill = "1";
    springPill.active = true;
    indicator.style.opacity = "1";
    indicator.style.inlineSize = `${springPill.w.x.toFixed(2)}px`;
    indicator.style.transform = `translate3d(${leftPx.toFixed(2)}px, 0, 0) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
    updateCssOverlap(clampedCx, visualW, box.tr);
    springPill.dirty = false;

    if (moving) {
      springPill.rafId = window.requestAnimationFrame(paintCssSpringFrame);
    } else {
      springPill.lastTime = 0;
    }
  };

  const wakeCssSpring = () => {
    if (!shouldUseCssSpringPill()) {
      clearCssSpringStyles();
      return;
    }
    if (!springPill.rafId) {
      springPill.rafId = window.requestAnimationFrame(paintCssSpringFrame);
    }
  };

  const syncCssSpringTarget = (idx, { immediate = false, pulseIfSame = false } = {}) => {
    if (!shouldUseCssSpringPill()) {
      clearCssSpringStyles();
      return;
    }
    if (idx < 0 || !itemEls[idx]) {
      springPill.targetIdx = -1;
      indicator.style.opacity = "0";
      for (const el of itemEls) {
        el.classList.remove("is-lens-under");
        el.style.removeProperty("--lens-hit");
      }
      return;
    }
    if (idx === springPill.targetIdx && springPill.initialized && !immediate) {
      if (pulseIfSame && !isReducedMotion()) {
        springPill.swell.v = Math.max(springPill.swell.v, 4.8);
        springPill.swell.x = Math.max(springPill.swell.x, 0.22);
      }
      springPill.dirty = true;
      wakeCssSpring();
      return;
    }
    springPill.targetIdx = idx;
    springPill.dragging = false;
    springPill.dragPending = false;
    if (immediate || isReducedMotion()) {
      const box = getTabMetrics(idx);
      if (box) {
        springPill.x.x = box.cx;
        springPill.x.v = 0;
        springPill.w.x = box.w;
        springPill.w.v = 0;
        springPill.swell.x = 0;
        springPill.swell.v = 0;
        springPill.initialized = true;
      }
    } else if (springPill.initialized) {
      springPill.swell.x = Math.max(springPill.swell.x, 0.32);
    }
    springPill.dirty = true;
    wakeCssSpring();
  };

  track.addEventListener(
    "click",
    (ev) => {
      if (ev.isTrusted && performance.now() < springPill.suppressClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      const link = ev.target instanceof Element ? ev.target.closest(".mb-bottom-nav__item") : null;
      if (!link || !track.contains(link)) return;
      const idx = Number(link.dataset.navIdx);
      if (!Number.isInteger(idx) || idx < 0) return;

      const href = link.getAttribute("href") || "";
      try {
        const parsed = new URL(href, window.location.origin);
        if (parsed.pathname === window.location.pathname && parsed.search === window.location.search && !parsed.hash) {
          ev.preventDefault();
        }
      } catch {}

      const mem = ensureNavStateMemory();
      if (mem.activeIdx !== idx) {
        mem.prevIdx = mem.activeIdx;
        mem.activeIdx = idx;
      }

      nav.dispatchEvent(new CustomEvent("mb:bottom-nav-tap", { detail: { idx, href } }));
      if (shouldUseCssSpringPill()) {
        syncCssSpringTarget(idx, { immediate: false, pulseIfSame: true });
      }
    },
    true
  );

  track.addEventListener(
    "pointerdown",
    (e) => {
      if (!shouldUseCssSpringPill() || isReducedMotion()) return;
      if (e.button !== undefined && e.button !== 0) return;
      const tr = track.getBoundingClientRect();
      if (tr.width < 10) return;
      springPill.dragPending = true;
      springPill.dragging = false;
      springPill.pressed = true;
      springPill.dragPointerId = e.pointerId;
      springPill.dragStartX = e.clientX;
      springPill.dragMoved = false;
      springPill.dragX = clampNav(e.clientX - tr.left, 24, tr.width - 24);
      wakeCssSpring();
    },
    { passive: true }
  );

  window.addEventListener(
    "pointermove",
    (e) => {
      if (!shouldUseCssSpringPill()) return;
      if ((!springPill.dragPending && !springPill.dragging) || e.pointerId !== springPill.dragPointerId) return;
      if (!springPill.dragging) {
        if (Math.abs(e.clientX - springPill.dragStartX) <= 8) return;
        springPill.dragging = true;
        springPill.dragPending = false;
        springPill.dragMoved = true;
      }
      const tr = track.getBoundingClientRect();
      if (tr.width < 10) return;
      springPill.dragX = clampNav(e.clientX - tr.left, 24, tr.width - 24);
      wakeCssSpring();
    },
    { passive: true }
  );

  const finishCssDrag = (e, cancelled) => {
    if ((!springPill.dragPending && !springPill.dragging) || (e && e.pointerId !== springPill.dragPointerId)) return;
    const wasDragging = springPill.dragging && springPill.dragMoved;
    springPill.pressed = false;
    springPill.dragPending = false;
    springPill.dragging = false;
    springPill.dragPointerId = -1;
    springPill.dragMoved = false;
    if (wasDragging && !cancelled && shouldUseCssSpringPill()) {
      const tr = track.getBoundingClientRect();
      let bestIdx = springPill.targetIdx;
      let bestDist = Infinity;
      itemEls.forEach((el, idx) => {
        const ir = el.getBoundingClientRect();
        const cx = ir.left - tr.left + ir.width * 0.5;
        const dist = Math.abs(cx - springPill.dragX);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      springPill.suppressClickUntil = performance.now() + 350;
      const curActive = itemEls.findIndex((el) => el.classList.contains("is-active"));
      if (itemEls[bestIdx]) {
        springPill.targetIdx = bestIdx;
        const mem = ensureNavStateMemory();
        mem.prevIdx = mem.activeIdx;
        mem.activeIdx = bestIdx;
        if (bestIdx !== curActive) {
          itemEls[bestIdx].click();
        }
      }
    }
    if (shouldUseCssSpringPill()) {
      wakeCssSpring();
    }
  };

  window.addEventListener("pointerup", (e) => finishCssDrag(e, false), { passive: true });
  window.addEventListener("pointercancel", (e) => finishCssDrag(e, true), { passive: true });
  window.addEventListener(
    "resize",
    () => {
      if (shouldUseCssSpringPill()) {
        springPill.initialized = false;
        wakeCssSpring();
      }
    },
    { passive: true }
  );

  if (typeof MutationObserver !== "undefined") {
    const syncSpringMode = () => {
      if (shouldUseCssSpringPill()) {
        const idx = itemEls.findIndex((el) => el.classList.contains("is-active"));
        if (idx >= 0) {
          syncCssSpringTarget(idx, { immediate: !springPill.initialized });
        }
      } else if (springPill.active || nav.dataset.cssSpringPill === "1") {
        clearCssSpringStyles();
      }
    };
    const rootMo = new MutationObserver(syncSpringMode);
    rootMo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-mb-namespace", "class"]
    });
    const navMo = new MutationObserver(syncSpringMode);
    navMo.observe(nav, {
      attributes: true,
      attributeFilter: ["data-glass-lens-ready"]
    });
  }

  let lastCount = null;
  let lastSignedIn = Boolean(getCustomerAuthState().authenticated);
  const syncCount = (state) => {
    if (!cartBadgeEl) return;
    const auth = getCustomerAuthState();
    const isSignedIn = Boolean(auth.authenticated);
    const count = isSignedIn ? state.totals.itemCount : 0;
    const displayTotal = isSignedIn
      ? (state.totals.discountAmount > 0 ? state.totals.total : (state.totals.subtotal || 0))
      : 0;
    cartBadgeEl.hidden = !isSignedIn || count <= 0;
    animateNumberTick(cartBadgeEl, count, lastCount);
    if (cartLabelEl) {
      const showTotal = isSignedIn && count > 0 && displayTotal >= 0 && state.totals.subtotal > 0;
      cartLabelEl.textContent = showTotal ? formatPeso(displayTotal) : "Cart";
      cartLabelEl.classList.toggle("is-subtotal", showTotal);
    }
    const cartLink = linkMap.get("cart")?.el;
    if (cartLink) {
      if (isSignedIn && lastSignedIn && lastCount !== null && count > lastCount && !isReducedMotion()) {
        cartLink.classList.remove("is-pulsing");
        void cartLink.offsetWidth;
        cartLink.classList.add("is-pulsing");
      }
      cartLink.setAttribute(
        "aria-label",
        !isSignedIn
          ? "Cart"
          : count === 0
            ? "Cart, empty"
            : count === 1
              ? `Cart, 1 item, ${formatPeso(displayTotal)}`
              : `Cart, ${count} items, ${formatPeso(displayTotal)}`
      );
    }
    lastCount = count;
    lastSignedIn = isSignedIn;
  };

  if (cartStore) {
    cartStore.subscribe(syncCount);
    syncCount(cartStore.getState());
  }
  subscribeCustomerAuth(() => {
    if (cartStore) syncCount(cartStore.getState());
  });

  let baseHeight = window.innerHeight || 0;
  const syncKeyboard = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    const isInputFocused =
      document.activeElement &&
      ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
    const heightDrop = Math.max(0, (window.innerHeight || baseHeight) - vv.height);
    const keyboardOpen = isInputFocused && heightDrop > 140;
    nav.classList.toggle("is-keyboard-hidden", keyboardOpen);
  };

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncKeyboard);
  }
  window.addEventListener("focusin", syncKeyboard);
  window.addEventListener("focusout", () => {
    setTimeout(syncKeyboard, 80);
  });

  bottomNavState = { nav, indicator, linkMap, syncCssSpringTarget, shouldUseCssSpringPill, clearCssSpringStyles };
}

export function syncFloatingBottomNav(namespace, { immediate = false } = {}) {
  if (!bottomNavState) return;
  const { nav, indicator, linkMap, syncCssSpringTarget, shouldUseCssSpringPill, clearCssSpringStyles } = bottomNavState;
  const hidden = BOTTOM_NAV_HIDDEN_NS.has(namespace);
  nav.classList.toggle("is-route-hidden", hidden);
  document.documentElement.classList.toggle("has-mb-bottom-nav", !hidden);

  const activeId = mapNamespaceToTab(namespace);
  let activeIdx = -1;
  for (const [id, entry] of linkMap.entries()) {
    const isActive = id === activeId;
    entry.el.classList.toggle("is-active", isActive);
    if (isActive) {
      entry.el.setAttribute("aria-current", "page");
      activeIdx = entry.index;
    } else {
      entry.el.removeAttribute("aria-current");
    }
  }

  const mem = ensureNavStateMemory();
  if (activeIdx >= 0 && mem.activeIdx !== activeIdx) {
    mem.prevIdx = mem.activeIdx;
    mem.activeIdx = activeIdx;
  }

  if (activeIdx >= 0) {
    indicator.style.opacity = "1";
    indicator.style.setProperty("--mb-tab-idx", String(activeIdx));
  } else {
    indicator.style.opacity = "0";
  }
  nav.dataset.activeTab = activeId || "";
  if (shouldUseCssSpringPill()) {
    syncCssSpringTarget(activeIdx, { immediate });
  } else if (nav.dataset.cssSpringPill === "1") {
    clearCssSpringStyles();
  }
  nav.dispatchEvent(new CustomEvent("mb:bottom-nav-sync", { detail: { activeId, activeIdx, idx: activeIdx, immediate } }));
}

export function mountCustomerHeader(hostEl, {
  activeRoute = "",
  branch = null,
  branches = [],
  cartStore = null,
  hideCartLink = false,
  onBranchSwitched = null
} = {}) {
  if (!hostEl) return () => {};
  ensureIconSprite();
  hostEl.classList.add("mb-header-host");
  hostEl.textContent = "";

  const header = document.createElement("header");
  header.className = "mb-header";

  const inner = document.createElement("div");
  inner.className = "mb-header__inner";

  const left = document.createElement("div");
  left.className = "mb-header__left";

  const brand = document.createElement("a");
  brand.className = "mb-brand";
  brand.href = "/";
  brand.setAttribute("aria-label", "MenuBurger Home");
  brand.appendChild(createIcon("icon-mb-symbol", { size: 28 }));
  const brandLabel = document.createElement("span");
  brandLabel.className = "mb-brand__label";
  brandLabel.textContent = "MenuBurger";
  brand.appendChild(brandLabel);
  left.appendChild(brand);

  if (branch) {
    const branchBtn = document.createElement("button");
    branchBtn.type = "button";
    branchBtn.className = "mb-branch-pill";
    branchBtn.setAttribute("aria-label", `Ordering from ${branch.name}. Tap to change branch.`);
    branchBtn.appendChild(createIcon("ico-pin", { size: 17, className: "mb-icon mb-branch-pill__icon" }));
    const txt = document.createElement("span");
    txt.className = "mb-branch-pill__text";
    const nm = document.createElement("span");
    nm.className = "mb-branch-pill__name";
    nm.textContent = branch.name;
    const ad = document.createElement("span");
    ad.className = "mb-branch-pill__addr";
    ad.textContent = branch.address;
    txt.appendChild(nm);
    txt.appendChild(ad);
    branchBtn.appendChild(txt);
    branchBtn.appendChild(createIcon("ico-chevron", { size: 15 }));
    branchBtn.addEventListener("click", () => {
      openBranchSwitcherSheet({
        branches,
        currentBranchId: branch.id,
        cartStore,
        onSelectBranch: onBranchSwitched
      });
    });
    left.appendChild(branchBtn);
  }

  const centerRail = document.createElement("nav");
  centerRail.className = "mb-header__rail";
  centerRail.setAttribute("aria-label", "Primary customer navigation");

  const railSpecs = [
    { key: "landing", href: "/", label: "HOME" },
    { key: "order", href: "/order", label: "MENU" },
    { key: "orders", href: "/orders", label: "ORDERS" },
    { key: "account", href: "/account", label: "ACCOUNT", isAccount: true }
  ];

  let accountLink = null;
  let accountLbl = null;
  for (const spec of railSpecs) {
    const isActive =
      activeRoute === spec.key ||
      (spec.key === "order" && activeRoute === "branches") ||
      (spec.key === "orders" && activeRoute === "order-status") ||
      (spec.key === "account" && (activeRoute === "login" || activeRoute === "signup"));
    const a = document.createElement("a");
    a.className = `mb-rail-link${isActive ? " is-active" : ""}`;
    a.href = spec.href;
    if (isActive) a.setAttribute("aria-current", "page");
    const lbl = document.createElement("span");
    lbl.className = "mb-rail-link__label";
    lbl.textContent = spec.label;
    a.appendChild(lbl);
    centerRail.appendChild(a);
    if (spec.isAccount) {
      accountLink = a;
      accountLbl = lbl;
    }
  }

  const right = document.createElement("div");
  right.className = "mb-header__right";

  let cartCountEl = null;
  let cartLinkEl = null;
  if (!hideCartLink) {
    cartLinkEl = document.createElement("a");
    cartLinkEl.id = "mb-header-cart-link";
    cartLinkEl.className = `mb-util-tile mb-util-tile--cart${activeRoute === "cart" ? " is-active" : ""}`;
    cartLinkEl.href = "/cart";
    cartLinkEl.appendChild(createIcon("ico-tray", { size: 18 }));
    const cartLbl = document.createElement("span");
    cartLbl.className = "mb-util-tile__label";
    cartLbl.textContent = "CART";
    cartLinkEl.appendChild(cartLbl);
    cartCountEl = document.createElement("span");
    cartCountEl.className = "mb-nav-cart-count";
    cartCountEl.textContent = "0";
    cartLinkEl.appendChild(cartCountEl);
    right.appendChild(cartLinkEl);
  }

  const settingsLink = document.createElement("a");
  settingsLink.className = `mb-settings-btn${activeRoute === "settings" ? " is-active" : ""}`;
  settingsLink.href = "/settings";
  settingsLink.setAttribute("aria-label", "Settings");
  settingsLink.appendChild(createIcon("ico-settings", { size: 19 }));
  right.appendChild(settingsLink);

  inner.appendChild(left);
  inner.appendChild(centerRail);
  inner.appendChild(right);
  header.appendChild(inner);
  hostEl.appendChild(header);

  const syncAuthLabel = (auth) => {
    if (!accountLbl || !accountLink) return;
    if (auth.authenticated && auth.customer?.fullName) {
      const first = auth.customer.fullName.split(/\s+/)[0].slice(0, 12).toUpperCase();
      accountLbl.textContent = first;
      accountLink.href = "/account";
    } else {
      accountLbl.textContent = "SIGN IN";
      accountLink.href = "/login";
    }
  };
  let lastCount = null;
  const syncCount = (state) => {
    if (!cartCountEl || !cartLinkEl) return;
    const isSignedIn = Boolean(getCustomerAuthState().authenticated);
    const count = isSignedIn ? state.totals.itemCount : 0;
    cartCountEl.hidden = !isSignedIn;
    cartCountEl.style.display = isSignedIn ? "" : "none";
    animateNumberTick(cartCountEl, count, lastCount);
    lastCount = count;
    cartLinkEl.setAttribute(
      "aria-label",
      !isSignedIn ? "View cart" : count === 1 ? "View cart, 1 item" : `View cart, ${count} items`
    );
  };

  syncAuthLabel(getCustomerAuthState());
  const unsubAuth = subscribeCustomerAuth((auth) => {
    syncAuthLabel(auth);
    if (cartStore) syncCount(cartStore.getState());
  });

  let unsubCart = () => {};
  if (cartStore) {
    unsubCart = cartStore.subscribe(syncCount);
    syncCount(cartStore.getState());
  }

  const onScroll = () => {
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    unsubAuth();
    unsubCart();
    window.removeEventListener("scroll", onScroll);
  };
}
