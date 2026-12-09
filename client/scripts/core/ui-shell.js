import { formatPeso } from "/shared/config.js";
import { createIcon, createNewStickerSvg, ensureIconSprite } from "./icons.js";
import { animateNewSticker, animateNumberTick, animateSheetDrag, isReducedMotion } from "./motion.js";

export function createProductStage(product, opts = {}) {
  const {
    host = "canvas",
    size = "card",
    showNewSticker = false,
    lazy = true
  } = opts;

  const stage = document.createElement("div");
  const kind = product?.stageKind || (product?.category === "drinks" ? "drink" : product?.category === "combos" ? "combo" : "burger");
  stage.className = [
    "flame-stage",
    `flame-stage--${size}`,
    `flame-stage--${kind}`,
    host === "sheet" ? "flame-stage--on-sheet" : "",
    product?.soldOut ? "is-soldout" : ""
  ]
    .filter(Boolean)
    .join(" ");

  const band = document.createElement("div");
  band.className = "flame-stage__band";
  band.setAttribute("aria-hidden", "true");

  const topTier = document.createElement("div");
  topTier.className = "flame-stage__tier flame-stage__tier--top";
  const bottomTier = document.createElement("div");
  bottomTier.className = "flame-stage__tier flame-stage__tier--bottom";
  for (let i = 0; i < 6; i += 1) {
    topTier.appendChild(document.createElement("span"));
    bottomTier.appendChild(document.createElement("span"));
  }
  band.appendChild(topTier);
  band.appendChild(bottomTier);
  stage.appendChild(band);

  if (product?.code) {
    const code = document.createElement("span");
    code.className = "flame-stage__code";
    code.textContent = product.code;
    stage.appendChild(code);
  }

  const shadow = document.createElement("div");
  shadow.className = "flame-stage__shadow";
  shadow.setAttribute("aria-hidden", "true");
  const meta = product?.image || {};
  if (meta.shadowWidth) shadow.style.setProperty("--shadow-w", `${meta.shadowWidth}%`);
  stage.appendChild(shadow);

  const img = document.createElement("img");
  img.className = "flame-stage__img";
  const useLarge = size === "featured" || size === "detail";
  const srcSm = meta.sm || "";
  const srcLg = meta.lg || srcSm;
  img.src = useLarge ? srcLg : srcSm;
  if (srcSm && srcLg && srcSm !== srcLg) {
    const wSm = meta.smWidth || 280;
    const wLg = meta.lgWidth || 520;
    img.srcset = `${srcSm} ${wSm}w, ${srcLg} ${wLg}w`;
    img.sizes = useLarge ? "(max-width: 720px) 84vw, 460px" : "(max-width: 720px) 44vw, 280px";
  }
  img.width = useLarge ? (meta.lgWidth || 520) : (meta.smWidth || 280);
  img.height = useLarge ? (meta.lgHeight || 500) : (meta.smHeight || 270);
  img.alt = meta.alt || product?.name || "MenuBurger item";
  img.decoding = "async";
  if (lazy && !useLarge) img.loading = "lazy";
  if (meta.scale && meta.scale !== 1) img.style.setProperty("--img-scale", String(meta.scale));
  if (meta.offsetX) img.style.setProperty("--img-offset-x", `${meta.offsetX}%`);
  if (meta.offsetY) img.style.setProperty("--img-offset-y", `${meta.offsetY}px`);
  stage.appendChild(img);

  if (showNewSticker || product?.isNew) {
    const stickerWrap = document.createElement("div");
    stickerWrap.className = "flame-stage__sticker";
    stickerWrap.appendChild(createNewStickerSvg("mb-new-sticker"));
    stage.appendChild(stickerWrap);
    animateNewSticker(stickerWrap);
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

export function openSheet({ title = "", contentNode = null, footerNode = null, onClose = null, maxWidth = 560 } = {}) {
  ensureIconSprite();
  const prevFocus = document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "mb-sheet-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  if (title) backdrop.setAttribute("aria-label", title);

  const sheet = document.createElement("div");
  sheet.className = "mb-sheet";
  sheet.style.maxInlineSize = `${maxWidth}px`;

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

  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";

  let closed = false;
  let detachDrag = () => {};

  const close = () => {
    if (closed) return;
    closed = true;
    detachDrag();
    window.removeEventListener("keydown", onKeyDown);
    document.body.style.overflow = prevOverflow;
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === "function") {
      try {
        prevFocus.focus();
      } catch {}
    }
    if (typeof onClose === "function") onClose();
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener("keydown", onKeyDown);
  detachDrag = animateSheetDrag(sheet, handle, close);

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
  p.style.lineHeight = "1.55";
  p.style.fontWeight = "600";
  p.style.color = "var(--cart-ink-muted)";
  p.textContent = message;
  wrap.appendChild(p);

  const foot = document.createElement("div");
  foot.style.display = "flex";
  foot.style.justifyContent = "flex-end";
  foot.style.gap = "10px";
  foot.style.inlineSize = "100%";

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
  cancelBtn.addEventListener("click", sheetApi.close);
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
  wrap.style.display = "grid";
  wrap.style.gap = "14px";

  const rows = [
    { label: "Branch", value: branch.name },
    { label: "Address", value: branch.address },
    ...(branch.phone ? [{ label: "Contact", value: branch.phone }] : []),
    { label: "Order Modes", value: "Delivery (Cash) · Pick-up (Cash or Pay at the Counter)" },
    {
      label: "Delivery Fee",
      value: branch.deliveryFeePhp > 0 ? formatPeso(branch.deliveryFeePhp) : `${formatPeso(0)} (No delivery charge)`
    }
  ];

  for (const row of rows) {
    const box = document.createElement("div");
    box.style.padding = "12px 14px";
    box.style.borderRadius = "14px";
    box.style.backgroundColor = "var(--cart-well)";
    const lbl = document.createElement("div");
    lbl.style.fontFamily = "var(--font-mono)";
    lbl.style.fontSize = "0.72rem";
    lbl.style.textTransform = "uppercase";
    lbl.style.letterSpacing = "0.08em";
    lbl.style.color = "var(--cart-ink-muted)";
    lbl.style.marginBlockEnd = "4px";
    lbl.textContent = row.label;
    const val = document.createElement("div");
    val.style.fontWeight = "700";
    val.style.lineHeight = "1.4";
    val.textContent = row.value;
    box.appendChild(lbl);
    box.appendChild(val);
    wrap.appendChild(box);
  }

  let foot = null;
  if (typeof onSwitchClick === "function") {
    foot = document.createElement("div");
    foot.style.display = "flex";
    foot.style.justifyContent = "flex-end";
    foot.style.inlineSize = "100%";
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
  wrap.style.display = "grid";
  wrap.style.gap = "12px";

  const intro = document.createElement("p");
  intro.style.color = "var(--cart-ink-muted)";
  intro.style.fontWeight = "600";
  intro.style.fontSize = "0.92rem";
  intro.textContent = "Menu availability and inventory are isolated per branch. Choose where your order will be prepared.";
  wrap.appendChild(intro);

  let sheetApi = null;
  for (const branch of branches || []) {
    const isCurrent = branch.id === currentBranchId;
    const card = document.createElement("button");
    card.type = "button";
    card.style.textAlign = "start";
    card.style.padding = "16px";
    card.style.borderRadius = "18px";
    card.style.backgroundColor = isCurrent ? "var(--brand-primary)" : "var(--cart-well)";
    card.style.border = isCurrent ? "2px solid var(--cart-ink)" : "1.5px solid var(--cart-hairline-strong)";
    card.style.display = "grid";
    card.style.gap = "6px";

    const top = document.createElement("div");
    top.style.display = "flex";
    top.style.justifyContent = "space-between";
    top.style.alignItems = "center";
    const name = document.createElement("strong");
    name.style.fontFamily = "var(--font-display)";
    name.style.fontSize = "1.1rem";
    name.textContent = branch.name;
    top.appendChild(name);
    if (isCurrent) {
      const tag = document.createElement("span");
      tag.style.fontFamily = "var(--font-mono)";
      tag.style.fontSize = "0.72rem";
      tag.style.fontWeight = "700";
      tag.style.textTransform = "uppercase";
      tag.textContent = "Selected";
      top.appendChild(tag);
    }

    const addr = document.createElement("span");
    addr.style.fontSize = "0.88rem";
    addr.style.fontWeight = "600";
    addr.style.color = "var(--cart-ink-muted)";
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
    branchBtn.appendChild(createIcon("ico-pin", { size: 18, className: "mb-icon mb-branch-pill__icon" }));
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
    branchBtn.appendChild(createIcon("ico-chevron", { size: 16 }));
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

  const right = document.createElement("nav");
  right.className = "mb-header__right";
  right.setAttribute("aria-label", "Customer navigation");

  const menuLink = document.createElement("a");
  menuLink.className = `mb-nav-link${activeRoute === "order" ? " is-active" : ""}`;
  menuLink.href = "/order";
  menuLink.appendChild(createIcon("ico-flame", { size: 18 }));
  const menuLbl = document.createElement("span");
  menuLbl.className = "mb-nav-link__label";
  menuLbl.textContent = "Menu";
  menuLink.appendChild(menuLbl);
  right.appendChild(menuLink);

  const ordersLink = document.createElement("a");
  ordersLink.className = `mb-nav-link${activeRoute === "orders" ? " is-active" : ""}`;
  ordersLink.href = "/orders";
  ordersLink.appendChild(createIcon("ico-orders", { size: 18 }));
  const ordersLbl = document.createElement("span");
  ordersLbl.className = "mb-nav-link__label";
  ordersLbl.textContent = "My Orders";
  ordersLink.appendChild(ordersLbl);
  right.appendChild(ordersLink);

  let cartCountEl = null;
  let cartLinkEl = null;
  if (!hideCartLink) {
    cartLinkEl = document.createElement("a");
    cartLinkEl.id = "mb-header-cart-link";
    cartLinkEl.className = `mb-nav-link${activeRoute === "cart" ? " is-active" : ""}`;
    cartLinkEl.href = "/cart";
    cartLinkEl.appendChild(createIcon("ico-tray", { size: 19 }));
    const cartLbl = document.createElement("span");
    cartLbl.className = "mb-nav-link__label";
    cartLbl.textContent = "Cart";
    cartLinkEl.appendChild(cartLbl);
    cartCountEl = document.createElement("span");
    cartCountEl.className = "mb-nav-cart-count";
    cartCountEl.textContent = "0";
    cartLinkEl.appendChild(cartCountEl);
    right.appendChild(cartLinkEl);
  }

  inner.appendChild(left);
  inner.appendChild(right);
  header.appendChild(inner);
  hostEl.appendChild(header);

  let lastCount = null;
  const syncCount = (state) => {
    if (!cartCountEl || !cartLinkEl) return;
    const count = state.totals.itemCount;
    animateNumberTick(cartCountEl, count, lastCount);
    lastCount = count;
    cartLinkEl.setAttribute("aria-label", count === 1 ? "View cart, 1 item" : `View cart, ${count} items`);
  };

  let unsub = () => {};
  if (cartStore) {
    unsub = cartStore.subscribe(syncCount);
    syncCount(cartStore.getState());
  }

  const onScroll = () => {
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    unsub();
    window.removeEventListener("scroll", onScroll);
  };
}
