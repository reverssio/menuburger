import {
  formatPeso,
  MAX_QTY,
  MAX_SPECIAL_REQUEST_LENGTH,
  SPECIAL_REQUEST_COUNTER_SHOW_AT
} from "/shared/config.js";
import { fetchBranches, fetchBranchMenu } from "../core/api.js";
import { getCartStore, getSelectedBranchId, setSelectedBranchId } from "../core/cart-store.js";
import { getCustomerAuthState, initCustomerAuth, subscribeCustomerAuth } from "../core/customer-auth.js";
import { createIcon, createSpotIllustration, ensureIconSprite } from "../core/icons.js";
import {
  animateNumberTick,
  animateSharedElementOpen,
  attachCardDepthTilt,
  attachScrollDepthScrub,
  attachStageParallax,
  createSubpageLenis,
  flyElementToTarget,
  isReducedMotion,
  recordSharedCartArrival,
  revealTextWithSplitType,
  staggerCardsOnScroll
} from "../core/motion.js";
import { initCustomerRouter, navigateTo, registerPageController } from "../core/router-barba.js";
import {
  createProductStage,
  disposeStageCleanups,
  mountCustomerHeader,
  mountOfflineBanner,
  openBranchInfoSheet,
  openBranchSwitcherSheet,
  openSheet,
  showToast
} from "../core/ui-shell.js";

let activeDestroy = null;

function formatOptionLabel(option) {
  if (!option) return "";
  if (option.summaryText) return option.summaryText;
  const raw = String(option.label || option.id || "").trim();
  if (!raw) return "";
  if (/^(no|without|with)\s/i.test(raw)) return raw;
  const lowered = `${raw.charAt(0).toLowerCase()}${raw.slice(1)}`;
  if (option.group === "addin") return `With ${lowered}`;
  return `No ${lowered}`;
}

function getVariantPriceRange(product) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (variants.length <= 1) {
    const p = Number(product?.price || 0);
    return { min: p, max: p, hasRange: false };
  }
  const prices = variants.map((v) => Number(v.price) || 0);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return { min, max, hasRange: min !== max };
}

function formatProductPrice(product) {
  const { min, max, hasRange } = getVariantPriceRange(product);
  if (hasRange) return `${formatPeso(min)} – ${formatPeso(max)}`;
  return formatPeso(min);
}

function getSizeSummary(product) {
  if (Array.isArray(product?.variants) && product.variants.length > 1) {
    return product.variants.map((v) => v.label).join(" · ");
  }
  return product?.sizeLabel ? String(product.sizeLabel) : "";
}

function matchesSearch(item, query) {
  if (!query) return true;
  const haystack = [
    item.name,
    item.tagline,
    item.code,
    item.sizeLabel,
    ...(Array.isArray(item.ingredients) ? item.ingredients : []),
    ...(Array.isArray(item.includes) ? item.includes : []),
    ...(Array.isArray(item.variants) ? item.variants.map((v) => v.label) : [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function buildSkeletonHero() {
  const wrap = document.createElement("div");
  wrap.className = "order-skeleton-hero";
  const a = document.createElement("div");
  a.className = "order-skeleton-block";
  const b = document.createElement("div");
  b.className = "order-skeleton-block";
  wrap.appendChild(a);
  wrap.appendChild(b);
  return wrap;
}

function buildSkeletonCatalog() {
  const grid = document.createElement("div");
  grid.className = "order-skeleton-grid";
  for (let i = 0; i < 6; i += 1) {
    const card = document.createElement("div");
    card.className = "order-skeleton-card";
    const stage = document.createElement("div");
    stage.className = "order-skeleton-card__stage";
    const l1 = document.createElement("div");
    l1.className = "order-skeleton-card__line";
    const l2 = document.createElement("div");
    l2.className = "order-skeleton-card__line order-skeleton-card__line--short";
    card.appendChild(stage);
    card.appendChild(l1);
    card.appendChild(l2);
    grid.appendChild(card);
  }
  return grid;
}

function createOrderSession(container) {
  const cartStore = getCartStore();
  const headerHost = container.querySelector("#order-header-host");
  const heroHost = container.querySelector("#order-hero");
  const toolbarHost = container.querySelector("#order-toolbar");
  const catalogHost = container.querySelector("#order-catalog");
  const liveRegion = container.querySelector("#order-live-region");

  let destroyed = false;
  let loadSeq = 0;
  let currentBranchId = getSelectedBranchId();
  let currentBranch = null;
  let branchesList = [];
  let categoriesList = [];
  let itemsList = [];
  let searchQuery = "";
  let searchExpanded = false;
  let activeCategoryId = "";
  let manualScrollUntil = 0;
  let consumedDeepLink = false;
  let activeSheet = null;

  let lenisHandle = { lenis: null, destroy: () => {} };
  let unmountHeader = () => {};
  let unmountOffline = () => {};
  let unsubscribeCart = () => {};
  let unsubAuth = () => {};
  let detachParallax = () => {};
  let cleanupDepthTilt = () => {};
  let cleanupHeroScrub = () => {};
  let revertSplit = () => {};
  let cleanupStagger = () => {};
  let sectionObserver = null;
  let railResizeObserver = null;

  let authState = getCustomerAuthState();
  let isAuthenticated = Boolean(authState.authenticated);
  let wasAuthenticated = Boolean(authState.initialized && authState.authenticated);
  let sessionExpired = false;

  let catButtonsMap = new Map();
  let catIndicatorEl = null;
  let searchInputEl = null;
  let searchClearEl = null;
  let actionSlots = new Map();
  let heroAuthPromptEl = null;
  let heroFeaturedSoldOut = false;
  let syncActiveSheetAuth = null;

  const authGateHost = document.createElement("div");
  authGateHost.className = "order-auth-gate-host";
  authGateHost.hidden = true;
  if (toolbarHost && toolbarHost.parentNode) {
    toolbarHost.parentNode.insertBefore(authGateHost, toolbarHost);
  }

  function promptSignInForMenu(product = null) {
    const nextTarget = product?.id ? `/order?item=${encodeURIComponent(product.id)}` : "/order";
    const loginUrl = `/login?next=${nextTarget}`;
    showToast("Sign in to add items to your tray.", {
      actionLabel: "Sign in",
      duration: 5000,
      onAction: () => navigateTo(loginUrl)
    });
  }

  function syncHeroAuthState() {
    if (!heroAuthPromptEl) return;
    heroAuthPromptEl.hidden = isAuthenticated || heroFeaturedSoldOut;
  }

  function renderAuthGate() {
    if (!authGateHost) return;
    if (isAuthenticated || !currentBranch) {
      authGateHost.hidden = true;
      authGateHost.textContent = "";
      return;
    }
    authGateHost.hidden = false;
    authGateHost.textContent = "";

    const gate = document.createElement("section");
    gate.className = `order-auth-gate${sessionExpired ? " is-expired" : ""}`;
    gate.setAttribute("aria-label", sessionExpired ? "Session ended" : "Sign in to order");

    const lead = document.createElement("div");
    lead.className = "order-auth-gate__lead";

    const badge = document.createElement("span");
    badge.className = "order-auth-gate__icon";
    badge.setAttribute("aria-hidden", "true");
    badge.appendChild(createIcon("ico-lock", { size: 20 }));

    const copy = document.createElement("div");
    copy.className = "order-auth-gate__copy";

    const kicker = document.createElement("span");
    kicker.className = "order-auth-gate__kicker";
    kicker.textContent = sessionExpired ? "SESSION ENDED" : "READ-ONLY MENU";

    const heading = document.createElement("h2");
    heading.className = "order-auth-gate__title";
    heading.textContent = sessionExpired ? "Your session ended" : "Browse freely, sign in to order";

    const desc = document.createElement("p");
    desc.className = "order-auth-gate__desc";
    desc.textContent = sessionExpired
      ? "Your session ended. Sign back in to keep ordering. Anything already in your local tray stays saved."
      : "You can search the menu, switch branches, and open any item for prices and ingredients. Sign in or create an account to add items to your tray.";

    copy.appendChild(kicker);
    copy.appendChild(heading);
    copy.appendChild(desc);

    lead.appendChild(badge);
    lead.appendChild(copy);

    const actions = document.createElement("div");
    actions.className = "order-auth-gate__actions";

    const signInLink = document.createElement("a");
    signInLink.className = "mb-btn mb-btn--primary";
    signInLink.href = "/login?next=/order";
    signInLink.textContent = "Sign in";

    const signUpLink = document.createElement("a");
    signUpLink.className = "mb-btn mb-btn--secondary";
    signUpLink.href = "/signup?next=/order";
    signUpLink.textContent = "Create account";

    actions.appendChild(signInLink);
    actions.appendChild(signUpLink);

    gate.appendChild(lead);
    gate.appendChild(actions);
    authGateHost.appendChild(gate);
  }

  function handleAuthUpdate(nextAuth, { announceExpiry = true } = {}) {
    if (destroyed) return;
    const nextAuthed = Boolean(nextAuth?.authenticated);
    const prevAuthed = isAuthenticated;
    if (wasAuthenticated && !nextAuthed && announceExpiry) {
      sessionExpired = true;
      showToast("Your session ended. Sign back in to keep ordering.", {
        actionLabel: "Sign in",
        duration: 6000,
        onAction: () => navigateTo("/login?next=/order")
      });
    }
    if (nextAuthed) {
      sessionExpired = false;
      wasAuthenticated = true;
    }
    authState = nextAuth || getCustomerAuthState();
    isAuthenticated = nextAuthed;
    if (prevAuthed !== nextAuthed || authState.initialized) {
      renderAuthGate();
      syncHeroAuthState();
      syncAllActionSlots(cartStore.getState());
      if (typeof syncActiveSheetAuth === "function") {
        syncActiveSheetAuth();
      }
    }
  }

  function announce(message) {
    if (!liveRegion) return;
    liveRegion.textContent = "";
    window.requestAnimationFrame(() => {
      if (!destroyed && liveRegion) liveRegion.textContent = message;
    });
  }

  function getActiveCartTarget() {
    const isMobile = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px) and (min-height: 501px)").matches;
    if (isMobile) {
      return document.querySelector('#mb-bottom-nav [data-nav-id="cart"]') || document.getElementById("mb-bottom-nav");
    }
    return container.querySelector("#mb-header-cart-link") || document.querySelector('#mb-bottom-nav [data-nav-id="cart"]');
  }

  function syncToolbarSticky() {
    if (!toolbarHost) return;
    const headerH = headerHost?.querySelector(".mb-header")?.offsetHeight || 64;
    const rect = toolbarHost.getBoundingClientRect();
    toolbarHost.classList.toggle("is-stuck", rect.top <= headerH + 2);
  }

  function positionCatIndicator() {
    if (!catIndicatorEl) return;
    const activeBtn = catButtonsMap.get(activeCategoryId);
    if (!activeBtn) {
      catIndicatorEl.style.inlineSize = "0px";
      return;
    }
    catIndicatorEl.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
    catIndicatorEl.style.inlineSize = `${activeBtn.offsetWidth}px`;
  }

  function setActiveCategory(catId, { scrollTabIntoView = true } = {}) {
    if (!catId) {
      positionCatIndicator();
      return;
    }
    const changed = activeCategoryId !== catId;
    activeCategoryId = catId;
    for (const [id, btn] of catButtonsMap.entries()) {
      const isActive = id === catId;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      if (changed && isActive && scrollTabIntoView && typeof btn.scrollIntoView === "function") {
        btn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: isReducedMotion() ? "auto" : "smooth" });
      }
    }
    positionCatIndicator();
  }

  function scrollToCategory(catId) {
    const section = catalogHost?.querySelector(`#cat-${CSS.escape(catId)}`);
    if (!section) return;
    manualScrollUntil = Date.now() + 720;
    setActiveCategory(catId);
    const headerH = headerHost?.querySelector(".mb-header")?.offsetHeight || 64;
    const toolbarH = toolbarHost?.offsetHeight || 68;
    const offset = headerH + toolbarH + 14;
    if (lenisHandle.lenis) {
      lenisHandle.lenis.scrollTo(section, { offset: -offset });
    } else {
      const top = Math.max(0, section.getBoundingClientRect().top + window.scrollY - offset);
      window.scrollTo({ top, behavior: isReducedMotion() ? "auto" : "smooth" });
    }
  }

  function openSwitcher() {
    openBranchSwitcherSheet({
      branches: branchesList,
      currentBranchId: currentBranch?.id || currentBranchId,
      cartStore,
      onSelectBranch: (nextBranch) => {
        if (!nextBranch) return;
        currentBranchId = nextBranch.id;
        searchQuery = "";
        consumedDeepLink = true;
        loadBranchMenu(nextBranch.id, { force: true });
      }
    });
  }

  function registerActionSlot(product, slotEl, stageImgEl, { isFeatured = false } = {}) {
    const list = actionSlots.get(product.id) || [];
    list.push({ product, slotEl, stageImgEl, isFeatured, mode: "", lineKey: "", lastQty: null });
    actionSlots.set(product.id, list);
    slotEl.addEventListener("click", (ev) => {
      if (isAuthenticated || product.soldOut) return;
      ev.preventDefault();
      ev.stopPropagation();
      promptSignInForMenu(product);
    });
  }

  function renderSingleActionSlot(entry, cartState) {
    const { product, slotEl, stageImgEl, isFeatured } = entry;
    const cardEl = slotEl.closest(".order-card");
    const incartNoteEl = cardEl?.querySelector(".order-card__incart-note") || null;

    if (product.soldOut) {
      slotEl.classList.remove("is-auth-locked");
      if (entry.mode !== "soldout") {
        slotEl.textContent = "";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "order-add-btn order-add-btn--soldout";
        btn.disabled = true;
        btn.textContent = "Sold out";
        slotEl.appendChild(btn);
        entry.mode = "soldout";
        entry.lineKey = "";
        entry.lastQty = null;
      }
      if (incartNoteEl) incartNoteEl.textContent = "";
      return;
    }

    if (!isAuthenticated) {
      if (incartNoteEl) incartNoteEl.textContent = "";
      slotEl.classList.add("is-auth-locked");
      if (entry.mode !== "auth-locked") {
        slotEl.textContent = "";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.disabled = true;
        btn.setAttribute("aria-disabled", "true");
        btn.className = isFeatured
          ? "order-add-btn order-add-btn--accent is-auth-locked"
          : "order-add-btn is-auth-locked";
        btn.appendChild(createIcon("ico-lock", { size: 15 }));
        const lbl = document.createElement("span");
        lbl.textContent = isFeatured ? "Sign in to order" : "Add";
        btn.appendChild(lbl);
        btn.setAttribute("aria-label", `${product.name}: sign in to order`);
        slotEl.appendChild(btn);
        entry.mode = "auth-locked";
        entry.lineKey = "";
        entry.lastQty = null;
      }
      return;
    }

    slotEl.classList.remove("is-auth-locked");

    const matchingLines = (cartState?.items || []).filter((l) => l.productId === product.id);
    const totalProductQty = matchingLines.reduce((sum, l) => sum + l.qty, 0);
    const hasVariants = Array.isArray(product.variants) && product.variants.length > 1;

    if (hasVariants) {
      if (incartNoteEl) {
        incartNoteEl.textContent = totalProductQty > 0 ? `${totalProductQty} in cart` : "";
      }
      if (entry.mode !== "variants") {
        slotEl.textContent = "";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = isFeatured ? "order-add-btn order-add-btn--accent" : "order-add-btn";
        btn.appendChild(createIcon("ico-plus", { size: 16 }));
        const lbl = document.createElement("span");
        lbl.textContent = "Select size";
        btn.appendChild(lbl);
        btn.setAttribute("aria-label", `Select size for ${product.name}`);
        btn.addEventListener("click", () => openProductDetail(product, stageImgEl));
        slotEl.appendChild(btn);
        entry.mode = "variants";
        entry.lineKey = "";
        entry.lastQty = null;
      }
      return;
    }

    const defaultLine = matchingLines.find(
      (l) => !l.variantId && (!l.excludedOptions || l.excludedOptions.length === 0) && !l.specialRequest
    );
    const customizedCount = matchingLines.length - (defaultLine ? 1 : 0);

    if (defaultLine && customizedCount === 0) {
      if (incartNoteEl) incartNoteEl.textContent = "";
      if (entry.mode === "stepper" && entry.lineKey === defaultLine.lineKey) {
        const qtyEl = slotEl.querySelector(".order-stepper__qty");
        const decBtn = slotEl.querySelector("[data-action='dec']");
        if (qtyEl) animateNumberTick(qtyEl, defaultLine.qty, entry.lastQty);
        if (decBtn) {
          const wantIcon = defaultLine.qty === 1 ? "ico-bin" : "ico-minus";
          if (decBtn.dataset.icon !== wantIcon) {
            decBtn.textContent = "";
            decBtn.appendChild(createIcon(wantIcon, { size: 16 }));
            decBtn.dataset.icon = wantIcon;
          }
          decBtn.setAttribute(
            "aria-label",
            defaultLine.qty === 1 ? `Remove ${product.name} from cart` : `Decrease quantity of ${product.name}`
          );
        }
        entry.lastQty = defaultLine.qty;
        return;
      }

      slotEl.textContent = "";
      const stepper = document.createElement("div");
      stepper.className = "order-stepper";
      stepper.setAttribute("role", "group");
      stepper.setAttribute("aria-label", `${product.name} quantity`);

      const decBtn = document.createElement("button");
      decBtn.type = "button";
      decBtn.className = "order-stepper__btn";
      decBtn.dataset.action = "dec";
      const decIcon = defaultLine.qty === 1 ? "ico-bin" : "ico-minus";
      decBtn.dataset.icon = decIcon;
      decBtn.appendChild(createIcon(decIcon, { size: 16 }));
      decBtn.setAttribute(
        "aria-label",
        defaultLine.qty === 1 ? `Remove ${product.name} from cart` : `Decrease quantity of ${product.name}`
      );
      decBtn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        const snap = cartStore.getState();
        const cur = snap.items.find((l) => l.lineKey === defaultLine.lineKey);
        if (!cur) return;
        const res = cartStore.updateQuantity(cur.lineKey, cur.qty - 1);
        if (res.removed) {
          showToast(`Removed ${product.name}`, {
            actionLabel: "Undo",
            onAction: () => cartStore.undoRemove()
          });
        }
      });

      const qtySpan = document.createElement("span");
      qtySpan.className = "order-stepper__qty";
      qtySpan.textContent = String(defaultLine.qty);

      const incBtn = document.createElement("button");
      incBtn.type = "button";
      incBtn.className = "order-stepper__btn";
      incBtn.dataset.action = "inc";
      incBtn.appendChild(createIcon("ico-plus", { size: 16 }));
      incBtn.setAttribute("aria-label", `Add one more ${product.name}`);
      incBtn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        const snap = cartStore.getState();
        const cur = snap.items.find((l) => l.lineKey === defaultLine.lineKey);
        if (!cur) return;
        if (cur.qty >= MAX_QTY) {
          showToast(`Maximum ${MAX_QTY} per item reached.`);
          return;
        }
        cartStore.updateQuantity(cur.lineKey, cur.qty + 1);
        flyElementToTarget(stageImgEl, getActiveCartTarget());
      });

      stepper.appendChild(decBtn);
      stepper.appendChild(qtySpan);
      stepper.appendChild(incBtn);
      slotEl.appendChild(stepper);

      entry.mode = "stepper";
      entry.lineKey = defaultLine.lineKey;
      entry.lastQty = defaultLine.qty;
      return;
    }

    if (incartNoteEl) {
      incartNoteEl.textContent = totalProductQty > 0 ? `${totalProductQty} in cart` : "";
    }

    if (entry.mode !== "add") {
      slotEl.textContent = "";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = isFeatured ? "order-add-btn order-add-btn--accent" : "order-add-btn";
      btn.appendChild(createIcon("ico-plus", { size: 16 }));
      const lbl = document.createElement("span");
      lbl.textContent = "Add";
      btn.appendChild(lbl);
      btn.setAttribute("aria-label", `Add ${product.name} to cart`);
      btn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        const res = cartStore.addItem({
          productId: product.id,
          qty: 1,
          branchId: currentBranch?.id || currentBranchId
        });
        if (res.capped) {
          showToast(`Maximum ${MAX_QTY} per item reached.`);
        } else {
          recordSharedCartArrival(product.id);
          flyElementToTarget(stageImgEl, getActiveCartTarget());
        }
      });
      slotEl.appendChild(btn);
      entry.mode = "add";
      entry.lineKey = "";
      entry.lastQty = null;
    }
  }

  function syncAllActionSlots(cartState) {
    for (const entries of actionSlots.values()) {
      for (const entry of entries) {
        renderSingleActionSlot(entry, cartState);
      }
    }
  }

  function openProductDetail(product, triggerImgEl = null) {
    if (!product) return;
    if (activeSheet) {
      activeSheet.close();
      activeSheet = null;
    }

    const variants = Array.isArray(product.variants) ? product.variants : [];
    const options = Array.isArray(product.options) ? product.options : [];
    const defaultVariant = variants.find((v) => v.isDefault) || variants[0] || null;

    let selectedVariant = defaultVariant;
    const excludedSet = new Set();
    let specialRequest = "";
    let qty = 1;
    let lastQty = 1;
    let lastTotal = (selectedVariant ? Number(selectedVariant.price) : Number(product.price || 0)) * qty;

    const getUnitPrice = () => (selectedVariant ? Number(selectedVariant.price) || 0 : Number(product.price) || 0);

    const wrap = document.createElement("div");
    wrap.className = "order-detail order-detail--split";

    const visualCol = document.createElement("div");
    visualCol.className = "order-detail__visual";

    const stage = createProductStage(product, {
      host: "sheet",
      size: "detail",
      showNewSticker: Boolean(product.isNew),
      lazy: false
    });
    const detailImgEl = stage.querySelector(".flame-stage__img");
    visualCol.appendChild(stage);

    const summary = document.createElement("div");
    summary.className = "order-detail__summary";

    const metaRow = document.createElement("div");
    metaRow.className = "order-detail__meta-row";
    const catLabel = categoriesList.find((c) => c.id === product.category)?.label || "";
    const metaParts = [product.code, catLabel, getSizeSummary(product)].filter(Boolean);
    metaRow.textContent = metaParts.join(" · ");
    summary.appendChild(metaRow);

    const priceHeadline = document.createElement("div");
    priceHeadline.className = "order-detail__price-headline";
    priceHeadline.textContent = formatPeso(getUnitPrice());
    summary.appendChild(priceHeadline);

    if (product.tagline) {
      const tag = document.createElement("p");
      tag.className = "order-detail__tagline";
      tag.textContent = product.tagline;
      summary.appendChild(tag);
    }
    visualCol.appendChild(summary);
    wrap.appendChild(visualCol);

    const controlsCol = document.createElement("div");
    controlsCol.className = "order-detail__controls";
    wrap.appendChild(controlsCol);

    if (Array.isArray(product.includes) && product.includes.length > 0) {
      const incSec = document.createElement("div");
      incSec.className = "order-detail__section";
      const h = document.createElement("h3");
      h.className = "order-detail__heading";
      h.textContent = "Includes";
      incSec.appendChild(h);

      const ul = document.createElement("ul");
      ul.className = "order-detail__list order-detail__list--includes";
      for (const line of product.includes) {
        const li = document.createElement("li");
        li.className = "order-detail__include-item";
        const dot = document.createElement("span");
        dot.className = "order-detail__include-dot";
        dot.setAttribute("aria-hidden", "true");
        const txt = document.createElement("span");
        txt.textContent = line;
        li.appendChild(dot);
        li.appendChild(txt);
        ul.appendChild(li);
      }
      incSec.appendChild(ul);
      controlsCol.appendChild(incSec);
    }

    if (Array.isArray(product.ingredients) && product.ingredients.length > 0) {
      const ingSec = document.createElement("div");
      ingSec.className = "order-detail__section";
      const h = document.createElement("h3");
      h.className = "order-detail__heading";
      h.textContent = "Ingredients";
      ingSec.appendChild(h);

      const ul = document.createElement("ul");
      ul.className = "order-detail__list";
      for (const ing of product.ingredients) {
        const li = document.createElement("li");
        li.className = "order-detail__ingredient";
        li.textContent = ing;
        ul.appendChild(li);
      }
      ingSec.appendChild(ul);
      controlsCol.appendChild(ingSec);
    }

    let ctaTotalEl = null;
    let qtyValEl = null;
    let decBtnEl = null;

    const syncFooterPrice = () => {
      const nextTotal = getUnitPrice() * qty;
      priceHeadline.textContent = formatPeso(getUnitPrice());
      if (ctaTotalEl) {
        animateNumberTick(ctaTotalEl, nextTotal, lastTotal, formatPeso);
      }
      lastTotal = nextTotal;
    };

    if (variants.length > 0) {
      const varFieldset = document.createElement("fieldset");
      varFieldset.className = "order-detail__section";
      const legend = document.createElement("legend");
      legend.className = "order-detail__heading";
      legend.textContent = "Choose size";
      varFieldset.appendChild(legend);

      const varGrid = document.createElement("div");
      varGrid.className = "order-detail__variants";
      const radioName = `variant-${product.id}`;
      const radioLabels = [];

      for (const variant of variants) {
        const label = document.createElement("label");
        label.className = `order-variant-opt${selectedVariant?.id === variant.id ? " is-selected" : ""}`;

        const input = document.createElement("input");
        input.type = "radio";
        input.name = radioName;
        input.value = variant.id;
        input.checked = selectedVariant?.id === variant.id;
        input.className = "order-variant-opt__input";

        const txt = document.createElement("span");
        txt.className = "order-variant-opt__label";
        txt.textContent = variant.label;

        const pr = document.createElement("span");
        pr.className = "order-variant-opt__price";
        pr.textContent = formatPeso(variant.price);

        input.addEventListener("change", () => {
          selectedVariant = variant;
          for (const item of radioLabels) {
            item.el.classList.toggle("is-selected", item.id === variant.id);
          }
          syncFooterPrice();
        });

        label.appendChild(input);
        label.appendChild(txt);
        label.appendChild(pr);
        varGrid.appendChild(label);
        radioLabels.push({ id: variant.id, el: label });
      }
      varFieldset.appendChild(varGrid);
      controlsCol.appendChild(varFieldset);
    }

    if (options.length > 0) {
      const optFieldset = document.createElement("fieldset");
      optFieldset.className = "order-detail__section";
      const legend = document.createElement("legend");
      legend.className = "order-detail__heading";
      legend.textContent = "Customize";
      optFieldset.appendChild(legend);

      const optList = document.createElement("div");
      optList.className = "order-detail__options";

      for (const option of options) {
        const row = document.createElement("label");
        row.className = "order-check-row";

        const box = document.createElement("input");
        box.type = "checkbox";
        box.value = option.id;
        box.className = "order-check-row__input";

        const lbl = document.createElement("span");
        lbl.className = "order-check-row__label";
        lbl.textContent = formatOptionLabel(option);

        box.addEventListener("change", () => {
          if (box.checked) excludedSet.add(option.id);
          else excludedSet.delete(option.id);
          row.classList.toggle("is-checked", box.checked);
        });

        row.appendChild(box);
        row.appendChild(lbl);
        optList.appendChild(row);
      }
      optFieldset.appendChild(optList);
      controlsCol.appendChild(optFieldset);
    }

    const reqWrap = document.createElement("div");
    reqWrap.className = "order-detail__request-wrap";

    const reqHead = document.createElement("div");
    reqHead.className = "order-detail__request-head";

    const reqId = `mb-special-req-${product.id}`;
    const reqLabel = document.createElement("label");
    reqLabel.className = "order-detail__heading";
    reqLabel.htmlFor = reqId;
    reqLabel.textContent = "Special request";

    const reqCounter = document.createElement("span");
    reqCounter.className = "order-detail__counter";
    reqCounter.hidden = true;
    reqCounter.textContent = `0 / ${MAX_SPECIAL_REQUEST_LENGTH}`;

    reqHead.appendChild(reqLabel);
    reqHead.appendChild(reqCounter);

    const textarea = document.createElement("textarea");
    textarea.id = reqId;
    textarea.className = "order-detail__textarea";
    textarea.maxLength = MAX_SPECIAL_REQUEST_LENGTH;
    textarea.rows = 2;
    textarea.placeholder = "Optional kitchen note (e.g. cut in half, sauce on the side)";
    textarea.addEventListener("input", () => {
      specialRequest = textarea.value.slice(0, MAX_SPECIAL_REQUEST_LENGTH);
      if (textarea.value.length > MAX_SPECIAL_REQUEST_LENGTH) {
        textarea.value = specialRequest;
      }
      const len = specialRequest.length;
      reqCounter.hidden = len < SPECIAL_REQUEST_COUNTER_SHOW_AT;
      reqCounter.textContent = `${len} / ${MAX_SPECIAL_REQUEST_LENGTH}`;
      reqCounter.classList.toggle("is-near-max", len >= MAX_SPECIAL_REQUEST_LENGTH - 8);
    });

    reqWrap.appendChild(reqHead);
    reqWrap.appendChild(textarea);
    controlsCol.appendChild(reqWrap);

    const foot = document.createElement("div");
    foot.className = "order-detail__foot";

    const stepper = document.createElement("div");
    stepper.className = "order-stepper order-stepper--sheet";
    stepper.setAttribute("role", "group");
    stepper.setAttribute("aria-label", "Quantity");

    decBtnEl = document.createElement("button");
    decBtnEl.type = "button";
    decBtnEl.className = "order-stepper__btn";
    decBtnEl.disabled = true;
    decBtnEl.setAttribute("aria-label", "Decrease quantity");
    decBtnEl.appendChild(createIcon("ico-minus", { size: 17 }));

    qtyValEl = document.createElement("span");
    qtyValEl.className = "order-stepper__qty";
    qtyValEl.textContent = "1";

    const incBtnEl = document.createElement("button");
    incBtnEl.type = "button";
    incBtnEl.className = "order-stepper__btn";
    incBtnEl.setAttribute("aria-label", "Increase quantity");
    incBtnEl.appendChild(createIcon("ico-plus", { size: 17 }));

    decBtnEl.addEventListener("click", () => {
      if (!isAuthenticated || qty <= 1) return;
      lastQty = qty;
      qty -= 1;
      decBtnEl.disabled = qty <= 1;
      animateNumberTick(qtyValEl, qty, lastQty);
      syncFooterPrice();
    });

    incBtnEl.addEventListener("click", () => {
      if (!isAuthenticated) return;
      if (qty >= MAX_QTY) {
        showToast(`Maximum ${MAX_QTY} per item reached.`);
        return;
      }
      lastQty = qty;
      qty += 1;
      decBtnEl.disabled = false;
      animateNumberTick(qtyValEl, qty, lastQty);
      syncFooterPrice();
    });

    stepper.appendChild(decBtnEl);
    stepper.appendChild(qtyValEl);
    stepper.appendChild(incBtnEl);

    const ctaBtn = document.createElement("button");
    ctaBtn.type = "button";
    ctaBtn.className = "mb-btn mb-btn--primary order-detail__cta";
    ctaBtn.addEventListener("click", () => {
      if (!isAuthenticated || product.soldOut) return;
      const res = cartStore.addItem({
        productId: product.id,
        variantId: selectedVariant ? selectedVariant.id : "",
        excludedOptions: Array.from(excludedSet),
        specialRequest: specialRequest.trim(),
        qty,
        branchId: currentBranch?.id || currentBranchId
      });
      const flightOrigin = triggerImgEl || detailImgEl;
      recordSharedCartArrival(product.id);
      flyElementToTarget(flightOrigin, getActiveCartTarget());
      activeSheet?.close();
      if (res.capped) {
        showToast(`Quantity capped at ${MAX_QTY} for ${product.name}.`);
      }
    });

    const authCtaEl = document.createElement("a");
    authCtaEl.className = "mb-btn mb-btn--accent order-detail__auth-cta";
    authCtaEl.href = `/login?next=/order?item=${encodeURIComponent(product.id)}`;
    authCtaEl.appendChild(createIcon("ico-lock", { size: 17 }));
    const authCtaLbl = document.createElement("span");
    authCtaLbl.textContent = "Sign in to add this item";
    authCtaEl.appendChild(authCtaLbl);

    const syncSheetAuth = () => {
      const locked = !isAuthenticated;
      stepper.classList.toggle("is-auth-locked", locked);
      stepper.setAttribute("aria-disabled", String(locked));
      decBtnEl.disabled = locked || qty <= 1;
      decBtnEl.setAttribute("aria-disabled", String(locked || qty <= 1));
      incBtnEl.disabled = locked;
      incBtnEl.setAttribute("aria-disabled", String(locked));
      textarea.disabled = locked;
      textarea.placeholder = locked
        ? "Sign in to add a kitchen note"
        : "Optional kitchen note (e.g. cut in half, sauce on the side)";

      if (product.soldOut) {
        ctaBtn.disabled = true;
        ctaBtn.setAttribute("aria-disabled", "true");
        ctaBtn.classList.remove("is-auth-locked");
        ctaBtn.textContent = "Sold out";
        ctaTotalEl = null;
        authCtaEl.hidden = true;
        foot.classList.remove("is-auth-locked");
        return;
      }

      ctaBtn.disabled = locked;
      ctaBtn.setAttribute("aria-disabled", String(locked));
      ctaBtn.classList.toggle("is-auth-locked", locked);
      ctaBtn.textContent = "";
      if (locked) {
        ctaBtn.appendChild(createIcon("ico-lock", { size: 16 }));
      }
      const ctaPrefix = document.createElement("span");
      ctaPrefix.textContent = "Add to tray · ";
      ctaTotalEl = document.createElement("span");
      ctaTotalEl.className = "order-detail__cta-total";
      ctaTotalEl.textContent = formatPeso(getUnitPrice() * qty);
      ctaBtn.appendChild(ctaPrefix);
      ctaBtn.appendChild(ctaTotalEl);
      authCtaEl.hidden = !locked;
      foot.classList.toggle("is-auth-locked", locked);
    };

    syncSheetAuth();
    syncActiveSheetAuth = syncSheetAuth;

    foot.appendChild(stepper);
    foot.appendChild(ctaBtn);
    foot.appendChild(authCtaEl);

    activeSheet = openSheet({
      title: product.name,
      contentNode: wrap,
      footerNode: foot,
      maxWidth: 780,
      onClose: () => {
        activeSheet = null;
        syncActiveSheetAuth = null;
      }
    });

    if (triggerImgEl && detailImgEl) {
      window.requestAnimationFrame(() => {
        animateSharedElementOpen(triggerImgEl, detailImgEl);
      });
    }
  }

  function renderHero() {
    if (!heroHost || !currentBranch) return;
    revertSplit();
    heroHost.textContent = "";

    const band = document.createElement("div");
    band.className = "order-hero__band";
    band.setAttribute("data-enter", "");

    const wordmarkBg = document.createElement("div");
    wordmarkBg.className = "order-hero__ghost";
    wordmarkBg.setAttribute("aria-hidden", "true");
    wordmarkBg.textContent = "THE GRILL";
    band.appendChild(wordmarkBg);

    const grid = document.createElement("div");
    grid.className = "order-hero__grid";

    const copy = document.createElement("div");
    copy.className = "order-hero__copy";

    const ribbon = document.createElement("span");
    ribbon.className = "mb-ribbon";
    ribbon.textContent = `${currentBranch.shortName || currentBranch.name} · LIVE GRILL`;
    copy.appendChild(ribbon);

    const headline = document.createElement("h1");
    headline.className = "order-hero__headline";
    headline.textContent = "THE GRILL";
    copy.appendChild(headline);

    const scriptLine = document.createElement("p");
    scriptLine.className = "order-hero__script";
    scriptLine.textContent = "Seared hot on cast iron, stacked fresh to order.";
    copy.appendChild(scriptLine);

    const branchCard = document.createElement("div");
    branchCard.className = "order-branch-card";

    const branchTop = document.createElement("div");
    branchTop.className = "order-branch-card__top";

    const pinBox = document.createElement("span");
    pinBox.className = "order-branch-card__pin";
    pinBox.setAttribute("aria-hidden", "true");
    pinBox.appendChild(createIcon("ico-pin", { size: 20 }));

    const branchMeta = document.createElement("div");
    branchMeta.className = "order-branch-card__meta";

    const kicker = document.createElement("span");
    kicker.className = "order-branch-card__kicker";
    kicker.textContent = "PREPARING FROM";

    const branchHeading = document.createElement("h2");
    branchHeading.className = "order-branch-card__name";
    branchHeading.textContent = currentBranch.name;

    const addr = document.createElement("p");
    addr.className = "order-branch-card__address";
    addr.textContent = currentBranch.address;

    branchMeta.appendChild(kicker);
    branchMeta.appendChild(branchHeading);
    branchMeta.appendChild(addr);

    branchTop.appendChild(pinBox);
    branchTop.appendChild(branchMeta);
    branchCard.appendChild(branchTop);

    const branchActions = document.createElement("div");
    branchActions.className = "order-branch-card__actions";

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "order-branch-card__btn";
    infoBtn.appendChild(createIcon("ico-info", { size: 16 }));
    const infoLbl = document.createElement("span");
    infoLbl.textContent = "Branch info";
    infoBtn.appendChild(infoLbl);
    infoBtn.addEventListener("click", () => {
      openBranchInfoSheet(currentBranch, openSwitcher);
    });

    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "order-branch-card__btn order-branch-card__btn--switch";
    switchBtn.appendChild(createIcon("ico-refresh", { size: 15 }));
    const switchLbl = document.createElement("span");
    switchLbl.textContent = "Switch";
    switchBtn.appendChild(switchLbl);
    switchBtn.addEventListener("click", openSwitcher);

    branchActions.appendChild(infoBtn);
    branchActions.appendChild(switchBtn);
    branchCard.appendChild(branchActions);

    copy.appendChild(branchCard);
    grid.appendChild(copy);

    const featured =
      itemsList.find((i) => i.isFeatured && !i.soldOut) ||
      itemsList.find((i) => i.isFeatured) ||
      itemsList.find((i) => !i.soldOut) ||
      itemsList[0] ||
      null;

    if (featured) {
      heroFeaturedSoldOut = Boolean(featured.soldOut);
      const spot = document.createElement("article");
      spot.className = "order-featured";

      const stageBtn = document.createElement("button");
      stageBtn.type = "button";
      stageBtn.className = "order-featured__stage-btn";
      stageBtn.setAttribute("aria-label", `Inspect and customize ${featured.name}`);

      const stage = createProductStage(featured, {
        host: "canvas",
        size: "featured",
        showNewSticker: true,
        lazy: false
      });
      const stageImg = stage.querySelector(".flame-stage__img");
      stageBtn.appendChild(stage);
      stageBtn.addEventListener("click", () => openProductDetail(featured, stageImg));
      spot.appendChild(stageBtn);

      const body = document.createElement("div");
      body.className = "order-featured__body";

      const head = document.createElement("div");
      head.className = "order-featured__head";

      const titleCol = document.createElement("div");
      const featLbl = document.createElement("span");
      featLbl.className = "order-featured__label";
      featLbl.textContent = "• HOUSE SIGNATURE •";
      const featTitle = document.createElement("h2");
      featTitle.className = "order-featured__title";
      featTitle.textContent = featured.name;
      titleCol.appendChild(featLbl);
      titleCol.appendChild(featTitle);

      const featPrice = document.createElement("span");
      featPrice.className = "order-featured__price";
      featPrice.textContent = formatProductPrice(featured);

      head.appendChild(titleCol);
      head.appendChild(featPrice);
      body.appendChild(head);

      const controls = document.createElement("div");
      controls.className = "order-featured__controls";

      const inspectBtn = document.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "mb-btn mb-btn--secondary order-featured__inspect";
      inspectBtn.textContent = "Customize";
      inspectBtn.addEventListener("click", () => openProductDetail(featured, stageImg));

      const quickSlot = document.createElement("div");
      quickSlot.className = "order-featured__quick";
      registerActionSlot(featured, quickSlot, stageImg, { isFeatured: true });

      controls.appendChild(inspectBtn);
      controls.appendChild(quickSlot);
      body.appendChild(controls);

      heroAuthPromptEl = document.createElement("div");
      heroAuthPromptEl.className = "order-featured__auth-prompt";
      heroAuthPromptEl.appendChild(createIcon("ico-lock", { size: 14 }));
      const promptCopy = document.createElement("span");
      promptCopy.textContent = "Menu preview only. ";
      const promptLink = document.createElement("a");
      promptLink.href = "/login?next=/order";
      promptLink.textContent = "Sign in to order";
      heroAuthPromptEl.appendChild(promptCopy);
      heroAuthPromptEl.appendChild(promptLink);
      syncHeroAuthState();
      body.appendChild(heroAuthPromptEl);

      spot.appendChild(body);
      grid.appendChild(spot);
    } else {
      heroAuthPromptEl = null;
      heroFeaturedSoldOut = false;
    }

    band.appendChild(grid);

    const ticker = document.createElement("div");
    ticker.className = "order-ticker";
    ticker.setAttribute("aria-hidden", "true");
    const tickerTrack = document.createElement("div");
    tickerTrack.className = "order-ticker__track";
    const tickerPhrases = [
      `${(currentBranch.shortName || currentBranch.name).toUpperCase()} LIVE GRILL`,
      "SEARED FRESH ON CAST IRON",
      "SIX LAYERS STACKED TO ORDER",
      "NO SHORTCUTS",
      "PICK-UP AT COUNTER · DELIVERY IN CASH"
    ];
    for (let copyIdx = 0; copyIdx < 2; copyIdx += 1) {
      for (const phrase of tickerPhrases) {
        const span = document.createElement("span");
        span.className = "order-ticker__item";
        span.textContent = phrase;
        tickerTrack.appendChild(span);
      }
    }
    ticker.appendChild(tickerTrack);
    band.appendChild(ticker);

    heroHost.appendChild(band);
    cleanupHeroScrub();
    const heroScrubs = [
      { el: wordmarkBg, trigger: band, from: { x: -24 }, to: { x: 28 }, start: "top bottom", end: "bottom top", scrub: 0.55 }
    ];
    const featImg = band.querySelector(".order-featured .flame-stage__img");
    if (featImg) {
      heroScrubs.push({
        el: featImg,
        trigger: band,
        from: { y: 10 },
        to: { y: -14 },
        start: "top bottom",
        end: "bottom top",
        scrub: 0.65
      });
    }
    cleanupHeroScrub = attachScrollDepthScrub(heroScrubs);
    revertSplit = revealTextWithSplitType(headline, { stagger: 0.032, y: 24, duration: 0.6 });
  }

  function renderToolbar() {
    if (!toolbarHost) return;
    if (railResizeObserver) {
      railResizeObserver.disconnect();
      railResizeObserver = null;
    }
    toolbarHost.textContent = "";
    catButtonsMap = new Map();

    const inner = document.createElement("div");
    inner.className = "order-toolbar__inner";

    const rail = document.createElement("div");
    rail.className = "order-cat-rail";

    const track = document.createElement("div");
    track.className = "order-cat-rail__track";
    track.setAttribute("role", "tablist");
    track.setAttribute("aria-label", "Menu categories");

    catIndicatorEl = document.createElement("span");
    catIndicatorEl.className = "order-cat-rail__indicator";
    catIndicatorEl.setAttribute("aria-hidden", "true");
    track.appendChild(catIndicatorEl);

    categoriesList.forEach((cat, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isInitialActive = cat.id === activeCategoryId || (!activeCategoryId && idx === 0);
      btn.className = isInitialActive ? "order-cat-btn is-active" : "order-cat-btn";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", isInitialActive ? "true" : "false");
      btn.dataset.categoryId = cat.id;

      const num = document.createElement("span");
      num.className = "order-cat-btn__num";
      num.textContent = String(idx + 1).padStart(2, "0");

      const lbl = document.createElement("span");
      lbl.textContent = cat.label;

      const cnt = document.createElement("span");
      cnt.className = "order-cat-btn__count";
      cnt.dataset.countFor = cat.id;

      btn.appendChild(num);
      btn.appendChild(lbl);
      btn.appendChild(cnt);

      btn.addEventListener("click", () => {
        const hasVisibleSection = Boolean(catalogHost?.querySelector(`#cat-${CSS.escape(cat.id)}`));
        if (!hasVisibleSection && searchQuery) {
          searchQuery = "";
          if (searchInputEl) searchInputEl.value = "";
          if (searchClearEl) searchClearEl.hidden = true;
          renderCatalog();
        }
        scrollToCategory(cat.id);
      });

      track.appendChild(btn);
      catButtonsMap.set(cat.id, btn);
    });

    rail.appendChild(track);
    inner.appendChild(rail);

    const searchToggleBtn = document.createElement("button");
    searchToggleBtn.type = "button";
    searchToggleBtn.className = `order-search-toggle${searchExpanded || searchQuery ? " is-open" : ""}`;
    searchToggleBtn.setAttribute("aria-label", "Toggle menu search");
    searchToggleBtn.setAttribute("aria-expanded", String(Boolean(searchExpanded || searchQuery)));
    searchToggleBtn.appendChild(createIcon("ico-search", { size: 18 }));

    const searchWrap = document.createElement("div");
    searchWrap.className = `order-search${searchExpanded || searchQuery ? " is-open" : ""}`;

    searchWrap.appendChild(createIcon("ico-search", { size: 17, className: "mb-icon order-search__icon" }));

    searchInputEl = document.createElement("input");
    searchInputEl.type = "search";
    searchInputEl.className = "order-search__input";
    searchInputEl.placeholder = "Search menu...";
    searchInputEl.setAttribute("aria-label", "Search menu items");
    searchInputEl.autocomplete = "off";
    searchInputEl.value = searchQuery;

    searchClearEl = document.createElement("button");
    searchClearEl.type = "button";
    searchClearEl.className = "order-search__clear";
    searchClearEl.setAttribute("aria-label", "Clear search");
    searchClearEl.hidden = !searchQuery;
    searchClearEl.appendChild(createIcon("ico-close", { size: 16 }));

    searchToggleBtn.addEventListener("click", () => {
      searchExpanded = !searchExpanded;
      const open = searchExpanded || Boolean(searchQuery);
      searchWrap.classList.toggle("is-open", open);
      searchToggleBtn.classList.toggle("is-open", open);
      searchToggleBtn.setAttribute("aria-expanded", String(open));
      if (open) searchInputEl.focus();
    });

    searchInputEl.addEventListener("input", () => {
      searchQuery = searchInputEl.value.trim().toLowerCase();
      searchClearEl.hidden = !searchQuery;
      renderCatalog();
    });

    searchClearEl.addEventListener("click", () => {
      searchQuery = "";
      searchInputEl.value = "";
      searchClearEl.hidden = true;
      renderCatalog();
      searchInputEl.focus();
    });

    searchWrap.appendChild(searchInputEl);
    searchWrap.appendChild(searchClearEl);
    inner.appendChild(searchToggleBtn);
    inner.appendChild(searchWrap);

    toolbarHost.appendChild(inner);

    if (typeof ResizeObserver !== "undefined") {
      railResizeObserver = new ResizeObserver(() => positionCatIndicator());
      railResizeObserver.observe(track);
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!destroyed) positionCatIndicator();
      });
    }
  }

  function setupScrollSpy() {
    if (sectionObserver) {
      sectionObserver.disconnect();
      sectionObserver = null;
    }
    const sections = Array.from(catalogHost?.querySelectorAll(".order-cat-section") || []);
    if (!sections.length) return;

    if (!activeCategoryId || !sections.some((s) => s.dataset.category === activeCategoryId)) {
      setActiveCategory(sections[0].dataset.category, { scrollTabIntoView: false });
    } else {
      positionCatIndicator();
    }

    if (typeof IntersectionObserver === "undefined") return;

    const visibleRatios = new Map();
    sectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.dataset.category;
          if (entry.isIntersecting) visibleRatios.set(id, entry.intersectionRatio);
          else visibleRatios.delete(id);
        }
        if (Date.now() < manualScrollUntil) return;
        for (const section of sections) {
          const id = section.dataset.category;
          if (visibleRatios.has(id)) {
            setActiveCategory(id);
            break;
          }
        }
      },
      {
        rootMargin: "-22% 0px -56% 0px",
        threshold: [0, 0.15, 0.4]
      }
    );

    for (const section of sections) {
      sectionObserver.observe(section);
    }
  }

  function renderProductCard(item) {
    const card = document.createElement("article");
    card.className = `order-card${item.soldOut ? " is-soldout" : ""}`;

    const stageBtn = document.createElement("button");
    stageBtn.type = "button";
    stageBtn.className = "order-card__stage-btn";
    stageBtn.setAttribute("aria-label", `Inspect ${item.name}`);

    const stage = createProductStage(item, {
      host: "sheet",
      size: "card",
      showNewSticker: Boolean(item.isNew)
    });
    const stageImg = stage.querySelector(".flame-stage__img");
    stageBtn.appendChild(stage);
    stageBtn.addEventListener("click", () => openProductDetail(item, stageImg));
    card.appendChild(stageBtn);

    const body = document.createElement("div");
    body.className = "order-card__body";

    const titleRow = document.createElement("div");
    titleRow.className = "order-card__title-row";

    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "order-card__title-btn";
    titleBtn.textContent = item.name;
    titleBtn.addEventListener("click", () => openProductDetail(item, stageImg));
    titleRow.appendChild(titleBtn);

    const sizeText = getSizeSummary(item);
    if (sizeText) {
      const sizeEl = document.createElement("span");
      sizeEl.className = "order-card__size";
      sizeEl.textContent = sizeText;
      titleRow.appendChild(sizeEl);
    }
    body.appendChild(titleRow);

    if (item.tagline) {
      const tag = document.createElement("p");
      tag.className = "order-card__tagline";
      tag.textContent = item.tagline;
      body.appendChild(tag);
    }

    if (Array.isArray(item.includes) && item.includes.length > 0) {
      const inc = document.createElement("p");
      inc.className = "order-card__includes";
      inc.textContent = item.includes.join(" · ");
      body.appendChild(inc);
    }

    const foot = document.createElement("div");
    foot.className = "order-card__foot";

    const priceCol = document.createElement("div");
    priceCol.className = "order-card__price-col";

    const priceEl = document.createElement("span");
    priceEl.className = "order-card__price";
    priceEl.textContent = formatProductPrice(item);

    const inCartNote = document.createElement("span");
    inCartNote.className = "order-card__incart-note";

    priceCol.appendChild(priceEl);
    priceCol.appendChild(inCartNote);

    const actionSlot = document.createElement("div");
    actionSlot.className = "order-card__action";
    registerActionSlot(item, actionSlot, stageImg, { isFeatured: false });

    foot.appendChild(priceCol);
    foot.appendChild(actionSlot);
    body.appendChild(foot);

    card.appendChild(body);
    return card;
  }

  function renderCatalog() {
    if (!catalogHost) return;
    detachParallax();
    cleanupStagger();
    disposeStageCleanups(catalogHost);
    catalogHost.textContent = "";

    const preservedFeatured = new Map();
    for (const [prodId, entries] of actionSlots.entries()) {
      const featOnly = entries.filter((e) => e.isFeatured);
      if (featOnly.length) preservedFeatured.set(prodId, featOnly);
    }
    actionSlots = preservedFeatured;

    const filtered = itemsList.filter((item) => matchesSearch(item, searchQuery));

    let totalMatches = 0;
    const allCards = [];

    categoriesList.forEach((cat, idx) => {
      const catItems = filtered.filter((item) => item.category === cat.id);
      const countBadge = toolbarHost?.querySelector(`[data-count-for="${CSS.escape(cat.id)}"]`);
      if (countBadge) countBadge.textContent = String(catItems.length);
      const tabBtn = catButtonsMap.get(cat.id);
      if (tabBtn) tabBtn.classList.toggle("is-empty", catItems.length === 0);

      if (catItems.length === 0) return;
      totalMatches += catItems.length;

      const section = document.createElement("section");
      section.id = `cat-${cat.id}`;
      section.className = "order-cat-section";
      section.dataset.category = cat.id;
      section.setAttribute("aria-labelledby", `cat-heading-${cat.id}`);

      const head = document.createElement("div");
      head.className = "order-cat-head";

      const num = document.createElement("span");
      num.className = "order-cat-head__num";
      num.textContent = String(idx + 1).padStart(2, "0");

      const title = document.createElement("h2");
      title.id = `cat-heading-${cat.id}`;
      title.className = "order-cat-head__title";
      title.textContent = cat.label;

      const count = document.createElement("span");
      count.className = "order-cat-head__count";
      count.textContent = catItems.length === 1 ? "1 item" : `${catItems.length} items`;

      head.appendChild(num);
      head.appendChild(title);
      head.appendChild(count);
      section.appendChild(head);

      const grid = document.createElement("div");
      grid.className = "order-grid";

      for (const item of catItems) {
        const card = renderProductCard(item);
        allCards.push(card);
        grid.appendChild(card);
      }

      section.appendChild(grid);
      catalogHost.appendChild(section);
    });

    if (totalMatches === 0) {
      const empty = document.createElement("div");
      empty.className = "mb-empty-card";
      empty.appendChild(createSpotIllustration("empty-tray"));

      const title = document.createElement("h2");
      title.className = "mb-empty-card__title";
      title.textContent = searchQuery ? `No menu items match "${searchInputEl?.value.trim() || searchQuery}"` : "No items available at this branch";

      const copy = document.createElement("p");
      copy.className = "mb-empty-card__copy";
      copy.textContent = searchQuery
        ? "Try another burger, combo, ingredient, or drink name."
        : "Try switching to another MenuBurger branch.";

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "mb-btn mb-btn--primary";
      clearBtn.textContent = searchQuery ? "Clear search" : "Switch branch";
      clearBtn.addEventListener("click", () => {
        if (searchQuery) {
          searchQuery = "";
          if (searchInputEl) {
            searchInputEl.value = "";
            searchInputEl.focus();
          }
          if (searchClearEl) searchClearEl.hidden = true;
          renderCatalog();
        } else {
          openSwitcher();
        }
      });

      empty.appendChild(title);
      empty.appendChild(copy);
      empty.appendChild(clearBtn);
      catalogHost.appendChild(empty);
      announce("No matching menu items found.");
    } else if (searchQuery) {
      announce(totalMatches === 1 ? "Showing 1 matching item." : `Showing ${totalMatches} matching items.`);
    }

    syncAllActionSlots(cartStore.getState());
    setupScrollSpy();
    detachParallax = attachStageParallax(container);
    cleanupDepthTilt();
    const featCard = heroHost?.querySelector(".order-featured");
    cleanupDepthTilt = attachCardDepthTilt(featCard ? [featCard, ...allCards] : allCards, { maxTilt: 4.5, liftPx: 7 });
    if (!searchQuery && allCards.length > 0) {
      cleanupStagger = staggerCardsOnScroll(allCards, { y: 24, duration: 0.48 });
    }
    if (window.ScrollTrigger) {
      window.ScrollTrigger.refresh();
    }
  }

  function renderErrorState(err) {
    if (!catalogHost) return;
    if (heroHost) heroHost.textContent = "";
    if (authGateHost) {
      authGateHost.hidden = true;
      authGateHost.textContent = "";
    }
    if (toolbarHost) toolbarHost.textContent = "";
    catalogHost.textContent = "";

    const card = document.createElement("div");
    card.className = "mb-empty-card";
    card.appendChild(createSpotIllustration("offline-error"));

    const title = document.createElement("h2");
    title.className = "mb-empty-card__title";
    title.textContent = "Could not load branch menu";

    const copy = document.createElement("p");
    copy.className = "mb-empty-card__copy";
    copy.textContent = err?.message || "Please check your connection and try again.";

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.flexWrap = "wrap";
    actions.style.justifyContent = "center";
    actions.style.gap = "10px";

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mb-btn mb-btn--primary";
    retryBtn.textContent = "Try again";
    retryBtn.addEventListener("click", () => loadBranchMenu(currentBranchId, { force: true }));

    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "mb-btn mb-btn--secondary";
    switchBtn.textContent = "Choose branch";
    switchBtn.addEventListener("click", () => navigateTo("/branches"));

    actions.appendChild(retryBtn);
    actions.appendChild(switchBtn);

    card.appendChild(title);
    card.appendChild(copy);
    card.appendChild(actions);
    catalogHost.appendChild(card);
  }

  async function loadBranchMenu(branchId, { force = false } = {}) {
    const seq = ++loadSeq;
    if (heroHost) {
      heroHost.textContent = "";
      heroHost.appendChild(buildSkeletonHero());
    }
    if (catalogHost) {
      catalogHost.textContent = "";
      catalogHost.appendChild(buildSkeletonCatalog());
    }

    try {
      const [authSnap, branches, menuData] = await Promise.all([
        initCustomerAuth(),
        fetchBranches({ force }),
        fetchBranchMenu(branchId, { force })
      ]);
      if (destroyed || seq !== loadSeq) return;

      handleAuthUpdate(authSnap, { announceExpiry: false });

      branchesList = Array.isArray(branches) ? branches : [];
      currentBranch = menuData.branch || null;
      categoriesList = Array.isArray(menuData.categories) ? menuData.categories : [];
      itemsList = Array.isArray(menuData.items) ? menuData.items : [];

      if (!currentBranch) {
        setSelectedBranchId(null);
        navigateTo(`/branches?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }

      document.title = `${currentBranch.name} Menu — MenuBurger`;

      unmountHeader();
      unmountHeader = mountCustomerHeader(headerHost, {
        activeRoute: "order",
        branch: currentBranch,
        branches: branchesList,
        cartStore,
        hideCartLink: false,
        onBranchSwitched: (nextBranch) => {
          if (!nextBranch) return;
          currentBranchId = nextBranch.id;
          searchQuery = "";
          consumedDeepLink = true;
          loadBranchMenu(nextBranch.id, { force: true });
        }
      });

      cartStore.setCatalog(currentBranch, itemsList);
      const latestCart = cartStore.getState();
      if (latestCart.droppedNotice) {
        showToast(latestCart.droppedNotice);
        cartStore.clearDroppedNotice();
      }

      actionSlots = new Map();
      activeCategoryId = categoriesList[0]?.id || "";
      renderHero();
      renderAuthGate();
      renderToolbar();
      renderCatalog();
      syncToolbarSticky();

      if (!consumedDeepLink) {
        consumedDeepLink = true;
        const params = new URLSearchParams(window.location.search);
        const itemId = params.get("item");
        if (itemId) {
          const target = itemsList.find((i) => i.id === itemId);
          if (target) {
            window.requestAnimationFrame(() => {
              if (!destroyed) openProductDetail(target, null);
            });
          }
        }
      }
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      if (err?.status === 404) {
        setSelectedBranchId(null);
        navigateTo(`/branches?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      renderErrorState(err);
    }
  }

  const onWindowScroll = () => {
    syncToolbarSticky();
    if (Date.now() < manualScrollUntil) return;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
    if (atBottom && categoriesList.length > 0) {
      const sections = catalogHost?.querySelectorAll(".order-cat-section");
      const last = sections && sections.length ? sections[sections.length - 1] : null;
      if (last?.dataset?.category) setActiveCategory(last.dataset.category);
    }
  };

  const onWindowResize = () => {
    positionCatIndicator();
  };

  ensureIconSprite();
  unmountOffline = mountOfflineBanner();
  lenisHandle = createSubpageLenis();

  unmountHeader = mountCustomerHeader(headerHost, {
    activeRoute: "order",
    branch: null,
    branches: [],
    cartStore,
    hideCartLink: false
  });

  unsubAuth = subscribeCustomerAuth((nextAuth) => {
    handleAuthUpdate(nextAuth, { announceExpiry: true });
  });

  unsubscribeCart = cartStore.subscribe((state) => {
    if (destroyed) return;
    syncAllActionSlots(state);
  });

  window.addEventListener("scroll", onWindowScroll, { passive: true });
  window.addEventListener("resize", onWindowResize, { passive: true });

  loadBranchMenu(currentBranchId);

  return () => {
    if (destroyed) return;
    destroyed = true;
    loadSeq += 1;
    window.removeEventListener("scroll", onWindowScroll);
    window.removeEventListener("resize", onWindowResize);
    if (activeSheet) {
      activeSheet.close();
      activeSheet = null;
    }
    if (sectionObserver) {
      sectionObserver.disconnect();
      sectionObserver = null;
    }
    if (railResizeObserver) {
      railResizeObserver.disconnect();
      railResizeObserver = null;
    }
    detachParallax();
    cleanupDepthTilt();
    cleanupHeroScrub();
    disposeStageCleanups(container);
    revertSplit();
    cleanupStagger();
    unsubAuth();
    unsubscribeCart();
    authGateHost.remove();
    unmountHeader();
    unmountOffline();
    lenisHandle.destroy();
    actionSlots.clear();
    catButtonsMap.clear();
    container.classList.remove("has-mobile-cart-bar");
    document.body.classList.remove("mb-order-mobile-cart-open");
  };
}

function mount(container) {
  if (!container) return () => {};
  const branchId = getSelectedBranchId();
  if (!branchId) {
    const intended = `${window.location.pathname}${window.location.search}`;
    navigateTo(`/branches?next=${encodeURIComponent(intended)}`);
    return () => {};
  }
  const destroy = createOrderSession(container);
  activeDestroy = destroy;
  return destroy;
}

function unmount() {
  if (typeof activeDestroy === "function") {
    const fn = activeDestroy;
    activeDestroy = null;
    fn();
  }
}

registerPageController("order", { mount, unmount });
initCustomerRouter();
