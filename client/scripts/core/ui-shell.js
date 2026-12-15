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

export function showToast(message, { actionLabel = "", onAction = null, duration = 4200 } = {}) {
  let region = document.getElementById("mb-toast-region");
  if (!region) {
    region = document.createElement("div");
    region.id = "mb-toast-region";
    region.className = "mb-toast-region";
    region.setAttribute("aria-live", "polite");
    document.body.appendChild(region);
  }

  const toast = document.createElement("div");
  toast.className = "mb-toast";
  const text = document.createElement("span");
  text.textContent = message;
  toast.appendChild(text);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    toast.remove();
  };

  if (actionLabel && typeof onAction === "function") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mb-toast__action";
    btn.textContent = actionLabel;
    btn.addEventListener("click", () => {
      onAction();
      dismiss();
    });
    toast.appendChild(btn);
  }

  region.appendChild(toast);
  if (!isReducedMotion() && window.gsap) {
    window.gsap.fromTo(toast, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.26, ease: "power3.out" });
  }
  const timer = setTimeout(dismiss, duration);
  return () => {
    clearTimeout(timer);
    dismiss();
  };
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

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
  document.body.appendChild(backdrop);

  const releaseScrollLock = acquireScrollLock({ rootEl: backdrop, scrollEl: body });

  let closed = false;
  let detachDrag = () => {};
  let unregisterOverlay = () => {};

  const close = ({ skipRestoreScroll = false } = {}) => {
    if (closed) return;
    closed = true;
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

let bottomNavState = null;

function mapNamespaceToTab(namespace) {
  if (namespace === "landing") return "landing";
  if (namespace === "order" || namespace === "branches") return "order";
  if (namespace === "cart") return "cart";
  if (namespace === "orders" || namespace === "order-status") return "orders";
  if (namespace === "account" || namespace === "settings") return "account";
  return "";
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

    const label = document.createElement("span");
    label.className = "mb-bottom-nav__label";
    label.textContent = item.label;
    if (item.showBadge) cartLabelEl = label;

    a.appendChild(icoWrap);
    a.appendChild(label);
    track.appendChild(a);
    linkMap.set(item.id, { el: a, index });
  });

  nav.appendChild(track);
  document.body.appendChild(nav);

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

  bottomNavState = { nav, indicator, linkMap };
}

export function syncFloatingBottomNav(namespace) {
  if (!bottomNavState) return;
  const { nav, indicator, linkMap } = bottomNavState;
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
  if (activeIdx >= 0) {
    indicator.style.opacity = "1";
    indicator.style.setProperty("--mb-tab-idx", String(activeIdx));
  } else {
    indicator.style.opacity = "0";
  }
  nav.dataset.activeTab = activeId || "";
  nav.dispatchEvent(new CustomEvent("mb:bottom-nav-sync", { detail: { activeId, activeIdx } }));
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
