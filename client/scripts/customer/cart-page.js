import {
  MAX_QTY,
  MAX_SPECIAL_REQUEST_LENGTH,
  MIN_QTY,
  SPECIAL_REQUEST_COUNTER_SHOW_AT,
  formatPeso
} from "/shared/config.js";
import { formatPromoLine } from "/shared/discounts.js";
import {
  fetchBranchMenu,
  fetchBranches,
  validatePromoOnServer
} from "/scripts/core/api.js";
import {
  getCartStore,
  getSelectedBranchId
} from "/scripts/core/cart-store.js";
import {
  createIcon,
  createSpotIllustration,
  ensureIconSprite
} from "/scripts/core/icons.js";
import {
  animateNumberTick,
  attachCardDepthTilt,
  attachScrollDepthScrub,
  attachSwipeToRemove,
  consumeSharedCartArrival,
  createSubpageLenis,
  flipReflow,
  flyElementToTarget,
  revealTextWithSplitType
} from "/scripts/core/motion.js";
import {
  initCustomerRouter,
  navigateTo,
  registerPageController
} from "/scripts/core/router-barba.js";
import {
  createProductStage,
  disposeStageCleanups,
  mountCustomerHeader,
  mountOfflineBanner,
  openBranchInfoSheet,
  openSheet,
  showToast
} from "/scripts/core/ui-shell.js";
import { getCustomerAuthState, initCustomerAuth, subscribeCustomerAuth } from "/scripts/core/customer-auth.js";

function mapServerPromoRule(res, fallbackCode) {
  const code = res?.code || fallbackCode || "";
  const type = res?.discountType || res?.discount_type || res?.type || "";
  const value = res?.discountValue ?? res?.discount_value ?? res?.value ?? 0;
  const minSpend = res?.minSpendPhp ?? res?.min_spend_php ?? res?.minSpend ?? 0;
  const branchId = res?.branchId ?? res?.branch_id ?? null;
  return {
    code,
    label: res?.label || res?.message || `Promo (${code})`,
    type,
    discount_type: type,
    value,
    discount_value: value,
    minSpend,
    min_spend_php: minSpend,
    branchId,
    branch_id: branchId,
    is_active: true
  };
}

function buildJourneyRail(hasItems, isAuthenticated = false) {
  const nav = document.createElement("nav");
  nav.className = "cart-journey";
  nav.setAttribute("aria-label", "Order steps");

  const steps = [
    { num: "1", label: "Menu", href: "/order", state: "done" },
    { num: "2", label: "Review Cart", href: null, state: "active" },
    { num: "3", label: "Checkout", href: hasItems && isAuthenticated ? "/checkout" : null, state: "upcoming" },
    { num: "4", label: "Track", href: null, state: "upcoming" }
  ];

  steps.forEach((step, idx) => {
    const node = document.createElement(step.href ? "a" : "span");
    node.className = `cart-journey__step${step.state === "active" ? " is-active" : step.state === "done" ? " is-done" : ""}`;
    if (step.href) node.href = step.href;
    if (step.state === "active") node.setAttribute("aria-current", "step");

    const num = document.createElement("span");
    num.className = "cart-journey__num";
    num.textContent = step.num;
    const lbl = document.createElement("span");
    lbl.textContent = step.label;
    node.appendChild(num);
    node.appendChild(lbl);
    nav.appendChild(node);

    if (idx < steps.length - 1) {
      const sep = document.createElement("span");
      sep.className = "cart-journey__sep";
      sep.setAttribute("aria-hidden", "true");
      nav.appendChild(sep);
    }
  });

  return nav;
}

function buildBranchBar(branch, onSwitchClick) {
  const bar = document.createElement("section");
  bar.className = "cart-branch-bar";
  bar.setAttribute("aria-label", "Selected branch");

  const main = document.createElement("div");
  main.className = "cart-branch-bar__main";

  const pin = document.createElement("div");
  pin.className = "cart-branch-bar__pin";
  pin.appendChild(createIcon("ico-pin", { size: 20 }));

  const copy = document.createElement("div");
  copy.className = "cart-branch-bar__copy";

  const eyebrow = document.createElement("div");
  eyebrow.className = "cart-branch-bar__eyebrow";
  eyebrow.textContent = "Preparing from";

  const name = document.createElement("div");
  name.className = "cart-branch-bar__name";
  name.textContent = branch.name;

  const addr = document.createElement("div");
  addr.className = "cart-branch-bar__addr";
  addr.textContent = branch.address;

  copy.appendChild(eyebrow);
  copy.appendChild(name);
  copy.appendChild(addr);
  main.appendChild(pin);
  main.appendChild(copy);

  const infoBtn = document.createElement("button");
  infoBtn.type = "button";
  infoBtn.className = "cart-branch-bar__btn";
  infoBtn.appendChild(createIcon("ico-info", { size: 17 }));
  const btnLbl = document.createElement("span");
  btnLbl.textContent = "Branch info";
  infoBtn.appendChild(btnLbl);
  infoBtn.addEventListener("click", () => {
    openBranchInfoSheet(branch, onSwitchClick);
  });

  bar.appendChild(main);
  bar.appendChild(infoBtn);
  return bar;
}

function openEditItemSheet(line, cartStore) {
  const product = line.product;
  if (!product) return;

  const variants = Array.isArray(product.variants) ? product.variants : [];
  const options = Array.isArray(product.options) ? product.options : [];

  let selectedVariantId = line.variantId || (variants.find((v) => v.isDefault)?.id || variants[0]?.id || "");
  const excludedSet = new Set(line.excludedOptions || []);
  let specialRequest = line.specialRequest || "";
  let qty = line.qty;

  const computeUnitPrice = () => {
    if (variants.length) {
      const matched = variants.find((v) => v.id === selectedVariantId) || variants[0];
      return Number(matched?.price || 0);
    }
    return Number(product.price || 0);
  };

  const wrap = document.createElement("div");
  wrap.className = "cart-edit-sheet";

  const top = document.createElement("div");
  top.className = "cart-edit-sheet__top";
  top.appendChild(createProductStage(product, { host: "sheet", size: "row" }));

  const topText = document.createElement("div");
  const nameEl = document.createElement("div");
  nameEl.className = "cart-edit-sheet__name";
  nameEl.textContent = product.name;
  topText.appendChild(nameEl);
  if (product.tagline) {
    const tagEl = document.createElement("p");
    tagEl.className = "cart-edit-sheet__tagline";
    tagEl.textContent = product.tagline;
    topText.appendChild(tagEl);
  }
  top.appendChild(topText);
  wrap.appendChild(top);

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "mb-btn mb-btn--primary cart-edit-foot__save";

  const syncSaveLabel = () => {
    saveBtn.textContent = `Update item · ${formatPeso(computeUnitPrice() * qty)}`;
  };

  if (variants.length > 0) {
    const group = document.createElement("div");
    group.className = "cart-edit-group";
    const heading = document.createElement("div");
    heading.className = "cart-edit-group__title";
    heading.textContent = "Choose size";
    group.appendChild(heading);

    const grid = document.createElement("div");
    grid.className = "cart-edit-variants";
    grid.setAttribute("role", "radiogroup");
    grid.setAttribute("aria-label", "Choose size");

    const buttons = [];
    for (const variant of variants) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cart-edit-variant${variant.id === selectedVariantId ? " is-selected" : ""}`;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(variant.id === selectedVariantId));

      const lbl = document.createElement("span");
      lbl.textContent = variant.label;
      const pr = document.createElement("span");
      pr.className = "cart-edit-variant__price";
      pr.textContent = formatPeso(variant.price);
      btn.appendChild(lbl);
      btn.appendChild(pr);

      btn.addEventListener("click", () => {
        selectedVariantId = variant.id;
        for (const item of buttons) {
          const active = item.id === selectedVariantId;
          item.el.classList.toggle("is-selected", active);
          item.el.setAttribute("aria-checked", String(active));
        }
        syncSaveLabel();
      });

      buttons.push({ id: variant.id, el: btn });
      grid.appendChild(btn);
    }

    group.appendChild(grid);
    wrap.appendChild(group);
  }

  if (options.length > 0) {
    const group = document.createElement("div");
    group.className = "cart-edit-group";
    const hasAddins = options.some((o) => o.group === "addin");
    const heading = document.createElement("div");
    heading.className = "cart-edit-group__title";
    heading.textContent = hasAddins ? "Customize drink" : "Customize ingredients";
    group.appendChild(heading);

    const list = document.createElement("div");
    list.className = "cart-edit-options";

    for (const opt of options) {
      const label = document.createElement("label");
      label.className = "cart-edit-option";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = excludedSet.has(opt.id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) excludedSet.add(opt.id);
        else excludedSet.delete(opt.id);
      });

      const txt = document.createElement("span");
      const rawLbl = String(opt.label || opt.id || "").trim();
      txt.textContent = opt.summaryText
        ? opt.summaryText
        : opt.group === "addin"
          ? `With ${rawLbl.toLowerCase()}`
          : `No ${rawLbl.toLowerCase()}`;

      label.appendChild(checkbox);
      label.appendChild(txt);
      list.appendChild(label);
    }

    group.appendChild(list);
    wrap.appendChild(group);
  }

  const noteGroup = document.createElement("div");
  noteGroup.className = "cart-edit-group";
  const noteLabel = document.createElement("label");
  noteLabel.className = "cart-edit-group__title";
  noteLabel.htmlFor = "cart-edit-special-req";
  noteLabel.textContent = "Special request (optional)";

  const textarea = document.createElement("textarea");
  textarea.id = "cart-edit-special-req";
  textarea.className = "cart-edit-textarea";
  textarea.maxLength = MAX_SPECIAL_REQUEST_LENGTH;
  textarea.placeholder = "Any preparation note for the kitchen";
  textarea.value = specialRequest;

  const counter = document.createElement("div");
  counter.className = "cart-edit-counter";

  const syncCounter = () => {
    const len = textarea.value.length;
    if (len >= SPECIAL_REQUEST_COUNTER_SHOW_AT) {
      counter.textContent = `${len}/${MAX_SPECIAL_REQUEST_LENGTH}`;
      counter.hidden = false;
    } else {
      counter.textContent = "";
      counter.hidden = true;
    }
  };
  syncCounter();
  textarea.addEventListener("input", () => {
    specialRequest = textarea.value;
    syncCounter();
  });

  noteGroup.appendChild(noteLabel);
  noteGroup.appendChild(textarea);
  noteGroup.appendChild(counter);
  wrap.appendChild(noteGroup);

  const foot = document.createElement("div");
  foot.className = "cart-edit-foot";

  const stepper = document.createElement("div");
  stepper.className = "cart-stepper";

  const decBtn = document.createElement("button");
  decBtn.type = "button";
  decBtn.className = "cart-stepper__btn";
  decBtn.setAttribute("aria-label", "Decrease quantity");
  decBtn.appendChild(createIcon("ico-minus", { size: 16 }));

  const qtyEl = document.createElement("span");
  qtyEl.className = "cart-stepper__qty";
  qtyEl.textContent = String(qty);

  const incBtn = document.createElement("button");
  incBtn.type = "button";
  incBtn.className = "cart-stepper__btn";
  incBtn.setAttribute("aria-label", "Increase quantity");
  incBtn.appendChild(createIcon("ico-plus", { size: 16 }));

  const syncStepper = () => {
    qtyEl.textContent = String(qty);
    decBtn.disabled = qty <= MIN_QTY;
    incBtn.disabled = qty >= MAX_QTY;
    syncSaveLabel();
  };

  decBtn.addEventListener("click", () => {
    if (qty > MIN_QTY) {
      qty -= 1;
      syncStepper();
    }
  });
  incBtn.addEventListener("click", () => {
    if (qty < MAX_QTY) {
      qty += 1;
      syncStepper();
    }
  });

  stepper.appendChild(decBtn);
  stepper.appendChild(qtyEl);
  stepper.appendChild(incBtn);
  syncStepper();

  foot.appendChild(stepper);
  foot.appendChild(saveBtn);

  const sheetApi = openSheet({
    title: "Edit item options",
    contentNode: wrap,
    footerNode: foot,
    maxWidth: 520
  });

  saveBtn.addEventListener("click", () => {
    if (!getCustomerAuthState().authenticated) return;
    cartStore.replaceItem(line.lineKey, {
      productId: line.productId,
      variantId: selectedVariantId,
      excludedOptions: Array.from(excludedSet),
      specialRequest,
      qty
    });
    sheetApi.close();
    showToast(`Updated ${product.name}`);
  });

  return sheetApi;
}

async function mountCartPage(container) {
  ensureIconSprite();
  let disposed = false;

  const headerSlot = container.querySelector("#cart-header-slot");
  const mainEl = container.querySelector("#cart-main");
  const cartStore = getCartStore();
  const lenisCtrl = createSubpageLenis();
  const detachOffline = mountOfflineBanner();

  let detachHeader = () => {};
  let detachSplit = () => {};
  let cleanupUpsellTilt = () => {};
  let cleanupHeroScrub = () => {};
  let unsubStore = () => {};
  let unsubAuth = () => {};

  let authState = getCustomerAuthState();
  let isAuthenticated = Boolean(authState.authenticated);
  let wasAuthenticated = Boolean(authState.initialized && authState.authenticated);
  let sessionExpired = false;
  let hasLoadedOnce = false;
  let activeEditSheet = null;

  let branches = [];
  let activeBranch = null;
  let catalogItems = [];
  let promoDraft = cartStore.getState().promoCode || "";
  let promoStatus = null;
  let promoBusy = false;
  let lastRenderedTotal = null;
  let lastDesktopTotalEl = null;
  let hasAnimatedTitle = false;

  let shellMode = "none";
  let noticeHost = null;
  let itemsCountBadge = null;
  let itemsListEl = null;
  let upsellSlot = null;
  let summarySlot = null;
  const lineNodes = new Map();

  const resetShell = () => {
    for (const rec of lineNodes.values()) {
      if (typeof rec.cleanup === "function") rec.cleanup();
    }
    cleanupUpsellTilt();
    cleanupUpsellTilt = () => {};
    cleanupHeroScrub();
    cleanupHeroScrub = () => {};
    shellMode = "none";
    noticeHost = null;
    itemsCountBadge = null;
    itemsListEl = null;
    upsellSlot = null;
    summarySlot = null;
    lineNodes.clear();
  };

  const renderLoading = () => {
    resetShell();
    mainEl.textContent = "";
    const skel = document.createElement("div");
    skel.className = "cart-skeleton";
    for (let i = 0; i < 3; i += 1) {
      const bar = document.createElement("div");
      bar.className = "cart-skeleton__bar";
      skel.appendChild(bar);
    }
    mainEl.appendChild(skel);
  };

  const renderLoadError = (message) => {
    resetShell();
    mainEl.textContent = "";
    const card = document.createElement("section");
    card.className = "mb-empty-card";
    card.appendChild(createSpotIllustration("offline-error"));

    const title = document.createElement("h1");
    title.className = "mb-empty-card__title";
    title.textContent = "Could not load your branch menu";

    const copy = document.createElement("p");
    copy.className = "mb-empty-card__copy";
    copy.textContent = message || "Check your connection and try again.";

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mb-btn mb-btn--primary";
    retryBtn.appendChild(createIcon("ico-refresh", { size: 18 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Try again";
    retryBtn.appendChild(lbl);
    retryBtn.addEventListener("click", () => {
      loadBranchData(getSelectedBranchId() || cartStore.getState().branchId);
    });

    card.appendChild(title);
    card.appendChild(copy);
    card.appendChild(retryBtn);
    mainEl.appendChild(card);
  };

  const buildHeader = () => {
    detachHeader();
    detachHeader = mountCustomerHeader(headerSlot, {
      activeRoute: "cart",
      branch: activeBranch,
      branches,
      cartStore,
      onBranchSwitched: (nextBranch) => {
        promoDraft = "";
        promoStatus = null;
        loadBranchData(nextBranch.id);
      }
    });
  };

  const hydratePersistedPromo = async () => {
    const st = cartStore.getState();
    if (!st.promoCode || st.totals.subtotal <= 0 || st.totals.discountType === "promo") {
      return;
    }
    try {
      const res = await validatePromoOnServer({
        code: st.promoCode,
        branchId: st.branchId || activeBranch?.id || null,
        subtotal: st.totals.subtotal
      });
      if (disposed) return;
      if (res && res.valid) {
        cartStore.applyValidatedPromo(res.code || st.promoCode, mapServerPromoRule(res, st.promoCode));
        promoDraft = res.code || st.promoCode;
        promoStatus = {
          ok: true,
          message: res.message || `Promo ${res.code || st.promoCode} applied.`
        };
      } else {
        promoStatus = {
          ok: false,
          message: res?.message || "Promo code is no longer valid for this tray."
        };
        render(cartStore.getState());
      }
    } catch {}
  };

  const applyPromoCode = async () => {
    if (!isAuthenticated) return;
    const code = promoDraft.trim().toUpperCase();
    if (!code) {
      promoStatus = { ok: false, message: "Enter a promo code first." };
      render(cartStore.getState());
      return;
    }
    const st = cartStore.getState();
    promoBusy = true;
    render(st);
    try {
      const res = await validatePromoOnServer({
        code,
        branchId: st.branchId || activeBranch?.id || null,
        subtotal: st.totals.subtotal
      });
      if (disposed) return;
      promoBusy = false;
      if (res && res.valid) {
        promoDraft = res.code || code;
        promoStatus = {
          ok: true,
          message: res.message || `Promo ${promoDraft} applied.`
        };
        cartStore.applyValidatedPromo(promoDraft, mapServerPromoRule(res, promoDraft));
      } else {
        promoStatus = {
          ok: false,
          message: res?.message || "Promo code is not recognized."
        };
        render(cartStore.getState());
      }
    } catch (err) {
      if (disposed) return;
      promoBusy = false;
      promoStatus = {
        ok: false,
        message: err?.message || "Could not validate promo code right now."
      };
      render(cartStore.getState());
    }
  };

  const createLineCardRecord = (line) => {
    const card = document.createElement("article");
    card.className = "cart-line";
    card.dataset.lineKey = line.lineKey;
    card.dataset.productId = line.productId || "";

    const swipeBg = document.createElement("div");
    swipeBg.className = "cart-line__swipe-bg";
    swipeBg.setAttribute("aria-hidden", "true");
    swipeBg.appendChild(createIcon("ico-bin", { size: 18 }));
    const swipeLbl = document.createElement("span");
    swipeLbl.textContent = "Remove";
    swipeBg.appendChild(swipeLbl);
    card.appendChild(swipeBg);

    const surface = document.createElement("div");
    surface.className = "cart-line__surface";

    if (line.product) {
      surface.appendChild(createProductStage(line.product, { host: "sheet", size: "row" }));
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "flame-stage flame-stage--row flame-stage--on-sheet";
      surface.appendChild(placeholder);
    }

    const body = document.createElement("div");
    body.className = "cart-line__body";

    const top = document.createElement("div");
    top.className = "cart-line__top";

    const title = document.createElement("h3");
    title.className = "cart-line__title";
    title.textContent = line.name;

    const linePrice = document.createElement("span");
    linePrice.className = "cart-line__price";
    linePrice.textContent = formatPeso(line.lineTotal);

    top.appendChild(title);
    top.appendChild(linePrice);
    body.appendChild(top);

    const meta = document.createElement("div");
    meta.className = "cart-line__meta";

    const unit = document.createElement("span");
    unit.className = "cart-line__unit";
    unit.textContent = `${formatPeso(line.unitPrice)} each`;
    meta.appendChild(unit);

    if (line.variantLabel) {
      const varTag = document.createElement("span");
      varTag.className = "cart-line__tag";
      varTag.textContent = line.variantLabel;
      meta.appendChild(varTag);
    }

    for (const summaryLabel of line.optionSummaries || []) {
      const exTag = document.createElement("span");
      exTag.className = "cart-line__tag";
      exTag.textContent = summaryLabel;
      meta.appendChild(exTag);
    }
    body.appendChild(meta);

    if (line.specialRequest) {
      const note = document.createElement("div");
      note.className = "cart-line__note";
      note.textContent = `Note: ${line.specialRequest}`;
      body.appendChild(note);
    }

    const controls = document.createElement("div");
    controls.className = "cart-line__controls";

    let currentLine = line;
    let editBtn = null;

    if (line.product) {
      editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "cart-line__edit";
      editBtn.textContent = "Edit options";
      editBtn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        activeEditSheet = openEditItemSheet(currentLine, cartStore);
      });
      controls.appendChild(editBtn);
    } else {
      controls.appendChild(document.createElement("span"));
    }

    const stepperWrap = document.createElement("div");
    stepperWrap.className = "cart-stepper-wrap";

    const stepper = document.createElement("div");
    stepper.className = "cart-stepper";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "cart-stepper__btn";
    minusBtn.addEventListener("click", () => {
      if (!isAuthenticated) return;
      if (currentLine.qty <= MIN_QTY) {
        const rec = cartStore.removeItem(currentLine.lineKey);
        if (rec) {
          showToast(`Removed ${rec.name}`, {
            actionLabel: "Undo",
            duration: 5000,
            onAction: () => {
              if (!isAuthenticated) return;
              cartStore.undoRemove();
            }
          });
        }
      } else {
        cartStore.updateQuantity(currentLine.lineKey, currentLine.qty - 1);
      }
    });

    const qtyText = document.createElement("span");
    qtyText.className = "cart-stepper__qty";

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "cart-stepper__btn";
    plusBtn.appendChild(createIcon("ico-plus", { size: 17 }));
    plusBtn.addEventListener("click", () => {
      if (!isAuthenticated || currentLine.qty >= MAX_QTY) return;
      cartStore.updateQuantity(currentLine.lineKey, currentLine.qty + 1);
    });

    stepper.appendChild(minusBtn);
    stepper.appendChild(qtyText);
    stepper.appendChild(plusBtn);
    stepperWrap.appendChild(stepper);

    const capEl = document.createElement("span");
    capEl.className = "cart-stepper__cap";
    capEl.textContent = `Maximum ${MAX_QTY} per item`;
    stepperWrap.appendChild(capEl);

    controls.appendChild(stepperWrap);
    body.appendChild(controls);
    surface.appendChild(body);
    card.appendChild(surface);

    let prevLineTotal = null;
    let prevQty = null;

    const cleanupSwipe = attachSwipeToRemove(card, {
      trackEl: surface,
      canSwipe: () => isAuthenticated,
      onRemove: () => {
        if (!isAuthenticated) return;
        const rec = cartStore.removeItem(currentLine.lineKey);
        if (rec) {
          showToast(`Removed ${rec.name}`, {
            actionLabel: "Undo",
            duration: 5000,
            onAction: () => {
              if (!isAuthenticated) return;
              cartStore.undoRemove();
            }
          });
        }
      }
    });

    const update = (nextLine) => {
      currentLine = nextLine;
      const locked = !isAuthenticated;
      card.classList.toggle("is-auth-locked", locked);
      stepper.classList.toggle("is-auth-locked", locked);

      if (editBtn) {
        editBtn.disabled = locked;
        editBtn.setAttribute("aria-disabled", String(locked));
        editBtn.classList.toggle("is-auth-locked", locked);
        editBtn.textContent = "";
        if (locked) {
          editBtn.appendChild(createIcon("ico-lock", { size: 14 }));
        }
        const editLbl = document.createElement("span");
        editLbl.textContent = "Edit options";
        editBtn.appendChild(editLbl);
      }

      animateNumberTick(linePrice, nextLine.lineTotal, prevLineTotal, formatPeso);
      prevLineTotal = nextLine.lineTotal;

      animateNumberTick(qtyText, nextLine.qty, prevQty, (v) => String(v));
      qtyText.setAttribute("aria-label", `Quantity ${nextLine.qty}`);
      prevQty = nextLine.qty;

      const atMin = nextLine.qty <= MIN_QTY;
      minusBtn.disabled = locked;
      minusBtn.setAttribute("aria-disabled", String(locked));
      minusBtn.classList.toggle("is-auth-locked", locked);
      minusBtn.classList.toggle("cart-stepper__btn--danger", !locked && atMin);
      minusBtn.setAttribute(
        "aria-label",
        locked
          ? `Sign in to change ${nextLine.name}`
          : atMin
            ? `Remove ${nextLine.name} from cart`
            : `Decrease quantity of ${nextLine.name}`
      );
      minusBtn.textContent = "";
      minusBtn.appendChild(createIcon(atMin ? "ico-bin" : "ico-minus", { size: 17 }));

      const atMax = nextLine.qty >= MAX_QTY;
      plusBtn.disabled = locked || atMax;
      plusBtn.setAttribute("aria-disabled", String(locked || atMax));
      plusBtn.classList.toggle("is-auth-locked", locked);
      plusBtn.setAttribute("aria-label", locked ? `Sign in to change ${nextLine.name}` : `Increase quantity of ${nextLine.name}`);
      capEl.hidden = locked || !atMax;
    };

    update(line);
    return { el: card, update, cleanup: cleanupSwipe };
  };

  const renderNoticesInto = (host, state) => {
    host.textContent = "";
    if (!state.storageBlocked && !state.droppedNotice) {
      host.hidden = true;
      return;
    }
    host.hidden = false;

    if (state.storageBlocked) {
      const notice = document.createElement("div");
      notice.className = "cart-notice";
      notice.setAttribute("role", "status");
      const body = document.createElement("div");
      body.className = "cart-notice__body";
      body.appendChild(createIcon("ico-info", { size: 18 }));
      const span = document.createElement("span");
      span.textContent = "Browser storage is restricted. Your tray stays active for this tab session.";
      body.appendChild(span);
      notice.appendChild(body);
      host.appendChild(notice);
    }

    if (state.droppedNotice) {
      const notice = document.createElement("div");
      notice.className = "cart-notice cart-notice--warn";
      notice.setAttribute("role", "status");
      const body = document.createElement("div");
      body.className = "cart-notice__body";
      body.appendChild(createIcon("ico-alert", { size: 18 }));
      const span = document.createElement("span");
      span.textContent = state.droppedNotice;
      body.appendChild(span);

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.className = "cart-notice__dismiss";
      dismiss.setAttribute("aria-label", "Dismiss notice");
      dismiss.appendChild(createIcon("ico-close", { size: 16 }));
      dismiss.addEventListener("click", () => {
        cartStore.clearDroppedNotice();
      });

      notice.appendChild(body);
      notice.appendChild(dismiss);
      host.appendChild(notice);
    }
  };

  const buildUpsellSection = (state) => {
    const inCartIds = new Set(state.items.map((item) => item.productId));
    const drinks = catalogItems
      .filter((item) => item.category === "drinks" && item.available && !item.soldOut && !inCartIds.has(item.id))
      .slice(0, 8);

    if (!drinks.length) return null;

    const section = document.createElement("section");
    section.className = "cart-upsell";
    section.setAttribute("aria-label", "Complete your meal");

    const head = document.createElement("div");
    head.className = "cart-upsell__head";

    const title = document.createElement("h2");
    title.className = "cart-section-title";
    title.textContent = "Complete your meal";

    const hint = document.createElement("span");
    hint.className = "cart-upsell__hint";
    hint.textContent = "Chilled & brewed drinks";

    head.appendChild(title);
    head.appendChild(hint);
    section.appendChild(head);

    const rail = document.createElement("div");
    rail.className = "cart-upsell__rail";

    for (const drink of drinks) {
      const locked = !isAuthenticated;
      const card = document.createElement("article");
      card.className = `cart-upsell-card${locked ? " is-auth-locked" : ""}`;

      const stage = createProductStage(drink, { host: "sheet", size: "upsell" });
      card.appendChild(stage);

      const defaultVar = Array.isArray(drink.variants) && drink.variants.length
        ? drink.variants.find((v) => v.isDefault) || drink.variants[0]
        : null;
      const displayPrice = defaultVar ? defaultVar.price : drink.price;
      const subText = defaultVar ? defaultVar.label : (drink.sizeLabel || "Fresh pour");

      const info = document.createElement("div");
      info.className = "cart-upsell-card__info";

      const name = document.createElement("h3");
      name.className = "cart-upsell-card__name";
      name.textContent = drink.name;

      const sub = document.createElement("span");
      sub.className = "cart-upsell-card__sub";
      sub.textContent = subText;

      info.appendChild(name);
      info.appendChild(sub);
      card.appendChild(info);

      const foot = document.createElement("div");
      foot.className = "cart-upsell-card__foot";

      const price = document.createElement("span");
      price.className = "cart-upsell-card__price";
      price.textContent = formatPeso(displayPrice);

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = `cart-upsell-card__add${locked ? " is-auth-locked" : ""}`;
      addBtn.disabled = locked;
      addBtn.setAttribute("aria-disabled", String(locked));
      addBtn.setAttribute("aria-label", locked ? `Sign in to add ${drink.name} to cart` : `Add ${drink.name} to cart`);
      addBtn.appendChild(createIcon(locked ? "ico-lock" : "ico-plus", { size: 15 }));
      const addLbl = document.createElement("span");
      addLbl.textContent = "Add";
      addBtn.appendChild(addLbl);

      addBtn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        const sourceImg = stage.querySelector(".flame-stage__img");
        const targetEl =
          document.getElementById("mb-header-cart-link") ||
          document.querySelector('#mb-bottom-nav [data-nav-id="cart"]') ||
          lastDesktopTotalEl;
        flyElementToTarget(sourceImg, targetEl);
        cartStore.addItem({
          productId: drink.id,
          variantId: defaultVar ? defaultVar.id : "",
          qty: 1,
          branchId: activeBranch?.id || state.branchId
        });
        showToast(`Added ${drink.name}`);
      });

      foot.appendChild(price);
      foot.appendChild(addBtn);
      card.appendChild(foot);
      rail.appendChild(card);
    }

    section.appendChild(rail);
    return section;
  };

  const buildSummaryCard = (state) => {
    const totals = state.totals;
    const locked = !isAuthenticated;
    const card = document.createElement("div");
    card.className = `cart-summary${locked ? " is-auth-locked" : ""}`;

    const head = document.createElement("div");
    head.className = "mb-rivet-head cart-summary__head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "mb-rivet-head__label";
    const dot = document.createElement("span");
    dot.className = "mb-rivet-head__dot";
    dot.setAttribute("aria-hidden", "true");
    const heading = document.createElement("h2");
    heading.className = "cart-summary__title";
    heading.textContent = "ORDER SUMMARY";
    titleWrap.appendChild(dot);
    titleWrap.appendChild(heading);

    const countSpan = document.createElement("span");
    countSpan.className = "cart-count-pill cart-count-pill--gold";
    countSpan.textContent = totals.itemCount === 1 ? "1 ITEM" : `${totals.itemCount} ITEMS`;

    head.appendChild(titleWrap);
    head.appendChild(countSpan);
    card.appendChild(head);

    const discounts = document.createElement("div");
    discounts.className = "cart-discounts";

    const promoBlock = document.createElement("div");
    const promoLbl = document.createElement("label");
    promoLbl.className = "cart-discount-label";
    promoLbl.htmlFor = "cart-promo-input";
    promoLbl.textContent = "Promo code";
    promoBlock.appendChild(promoLbl);

    const promoRow = document.createElement("div");
    promoRow.className = "cart-promo-row";

    const promoInput = document.createElement("input");
    promoInput.id = "cart-promo-input";
    promoInput.type = "text";
    promoInput.className = `cart-promo-input${locked ? " is-auth-locked" : ""}`;
    promoInput.placeholder = locked ? "Sign in to enter promo code" : "Enter promo code";
    promoInput.autocomplete = "off";
    promoInput.spellcheck = false;
    promoInput.disabled = locked;
    promoInput.setAttribute("aria-disabled", String(locked));
    promoInput.value = state.promoCode || promoDraft;
    promoInput.addEventListener("input", () => {
      if (!isAuthenticated) return;
      promoDraft = promoInput.value;
    });
    promoInput.addEventListener("keydown", (e) => {
      if (!isAuthenticated) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        applyPromoCode();
      }
    });

    promoRow.appendChild(promoInput);

    if (state.promoCode && totals.discountType === "promo") {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = `cart-promo-btn cart-promo-btn--remove${locked ? " is-auth-locked" : ""}`;
      removeBtn.disabled = locked;
      removeBtn.setAttribute("aria-disabled", String(locked));
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => {
        if (!isAuthenticated) return;
        promoDraft = "";
        promoStatus = null;
        cartStore.clearPromo();
      });
      promoRow.appendChild(removeBtn);
    } else {
      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = `cart-promo-btn${locked ? " is-auth-locked" : ""}`;
      applyBtn.disabled = locked || promoBusy;
      applyBtn.setAttribute("aria-disabled", String(locked || promoBusy));
      if (locked) {
        applyBtn.appendChild(createIcon("ico-lock", { size: 14 }));
        const applyTxt = document.createElement("span");
        applyTxt.textContent = "Apply";
        applyBtn.appendChild(applyTxt);
      } else {
        applyBtn.textContent = promoBusy ? "Checking..." : "Apply";
      }
      applyBtn.addEventListener("click", applyPromoCode);
      promoRow.appendChild(applyBtn);
    }

    promoBlock.appendChild(promoRow);

    if (totals.discountType === "promo" && totals.discountAmount > 0) {
      const promoInfo = formatPromoLine({
        code: totals.discountCode,
        label: totals.discountLabel,
        ruleType: totals.discountRuleType,
        ruleValue: totals.discountRuleValue
      });
      const okBox = document.createElement("div");
      okBox.className = "cart-promo-feedback cart-promo-feedback--ok";
      okBox.appendChild(createIcon("ico-check", { size: 16 }));
      const txt = document.createElement("span");
      const summaryName = promoInfo.code
        ? (promoInfo.description ? `${promoInfo.code} (${promoInfo.description})` : promoInfo.code)
        : (promoInfo.description || totals.discountLabel);
      txt.textContent = `${summaryName} applied — saving ${formatPeso(totals.discountAmount)}.`;
      okBox.appendChild(txt);
      promoBlock.appendChild(okBox);
    } else if (totals.promoWarning) {
      const errBox = document.createElement("div");
      errBox.className = "cart-promo-feedback cart-promo-feedback--err";
      errBox.appendChild(createIcon("ico-alert", { size: 16 }));
      const txt = document.createElement("span");
      txt.textContent = totals.promoWarning;
      errBox.appendChild(txt);
      promoBlock.appendChild(errBox);
    } else if (promoStatus && !promoStatus.ok) {
      const errBox = document.createElement("div");
      errBox.className = "cart-promo-feedback cart-promo-feedback--err";
      errBox.appendChild(createIcon("ico-alert", { size: 16 }));
      const txt = document.createElement("span");
      txt.textContent = promoStatus.message;
      errBox.appendChild(txt);
      promoBlock.appendChild(errBox);
    }

    discounts.appendChild(promoBlock);
    card.appendChild(discounts);

    const ledger = document.createElement("div");
    ledger.className = "cart-ledger";

    const addRow = (label, value, modifier = "") => {
      const row = document.createElement("div");
      row.className = `cart-ledger__row${modifier ? ` ${modifier}` : ""}`;
      const lbl = document.createElement("span");
      lbl.textContent = label;
      const val = document.createElement("span");
      val.className = "cart-ledger__val";
      val.textContent = value;
      row.appendChild(lbl);
      row.appendChild(val);
      ledger.appendChild(row);
    };

    addRow("Subtotal", formatPeso(totals.subtotal));

    if (totals.discountAmount > 0) {
      const promoInfo = formatPromoLine({
        code: totals.discountCode,
        label: totals.discountLabel,
        ruleType: totals.discountRuleType,
        ruleValue: totals.discountRuleValue
      });
      const row = document.createElement("div");
      row.className = "cart-ledger__row cart-ledger__row--discount";
      const wrap = document.createElement("div");
      wrap.className = "cart-ledger__promo-wrap";
      const head = document.createElement("div");
      head.className = "cart-ledger__promo-head";
      const prefix = document.createElement("span");
      prefix.textContent = "Promo";
      head.appendChild(prefix);
      if (promoInfo.code) {
        const badge = document.createElement("span");
        badge.className = "cart-ledger__promo-code";
        badge.textContent = promoInfo.code;
        head.appendChild(badge);
      }
      wrap.appendChild(head);
      if (promoInfo.description) {
        const desc = document.createElement("span");
        desc.className = "cart-ledger__promo-desc";
        desc.textContent = promoInfo.description;
        wrap.appendChild(desc);
      }
      const val = document.createElement("span");
      val.className = "cart-ledger__val";
      val.textContent = `-${formatPeso(totals.discountAmount)}`;
      row.appendChild(wrap);
      row.appendChild(val);
      ledger.appendChild(row);
    }

    addRow(`${totals.vatRatePercent}% VAT (included)`, formatPeso(totals.vatIncluded), "cart-ledger__row--sub");

    if (totals.deliveryFeePhp > 0) {
      addRow("Delivery fee", formatPeso(totals.deliveryFeePhp));
    } else {
      addRow("Fulfillment", "Delivery or Pick-up next", "cart-ledger__row--sub");
    }

    const divider = document.createElement("div");
    divider.className = "cart-ledger__divider";
    ledger.appendChild(divider);

    const totalRow = document.createElement("div");
    totalRow.className = "cart-ledger__total";

    const totalLbl = document.createElement("span");
    totalLbl.className = "cart-ledger__total-label";
    totalLbl.textContent = "Estimated Total";

    const totalVal = document.createElement("span");
    totalVal.className = "cart-ledger__total-val";
    lastDesktopTotalEl = totalVal;
    animateNumberTick(totalVal, totals.total, lastRenderedTotal, formatPeso);

    totalRow.appendChild(totalLbl);
    totalRow.appendChild(totalVal);
    ledger.appendChild(totalRow);
    card.appendChild(ledger);

    const desktopCta = document.createElement("div");
    desktopCta.className = "cart-desktop-cta";

    if (locked) {
      const lockedBtn = document.createElement("button");
      lockedBtn.type = "button";
      lockedBtn.disabled = true;
      lockedBtn.setAttribute("aria-disabled", "true");
      lockedBtn.className = "mb-btn mb-btn--accent cart-checkout-btn is-auth-locked";
      lockedBtn.appendChild(createIcon("ico-lock", { size: 18 }));
      const btnText = document.createElement("span");
      btnText.textContent = `Proceed to Checkout · ${formatPeso(totals.total)}`;
      lockedBtn.appendChild(btnText);

      const signInBtn = document.createElement("a");
      signInBtn.href = "/login?next=/cart";
      signInBtn.className = "mb-btn mb-btn--primary cart-checkout-signin";
      signInBtn.textContent = "Sign in to check out";

      const reassure = document.createElement("div");
      reassure.className = "cart-cta-reassure";
      reassure.textContent = sessionExpired
        ? "Your session ended. Sign back in to check out."
        : "Sign in to edit items or check out.";

      desktopCta.appendChild(lockedBtn);
      desktopCta.appendChild(signInBtn);
      desktopCta.appendChild(reassure);
    } else {
      const proceedBtn = document.createElement("a");
      proceedBtn.href = "/checkout";
      proceedBtn.className = "mb-btn mb-btn--accent cart-checkout-btn";
      const btnText = document.createElement("span");
      btnText.textContent = `Proceed to Checkout · ${formatPeso(totals.total)}`;
      proceedBtn.appendChild(btnText);
      proceedBtn.appendChild(createIcon("ico-arrow-right", { size: 19 }));

      const reassure = document.createElement("div");
      reassure.className = "cart-cta-reassure";
      reassure.textContent = "Choose Delivery (Cash) or Pick-up (Pay at the Counter) next";

      desktopCta.appendChild(proceedBtn);
      desktopCta.appendChild(reassure);
    }
    card.appendChild(desktopCta);

    return card;
  };

  const reconcileItemsList = (state) => {
    if (!itemsListEl) return;
    const nextKeys = new Set(state.items.map((l) => l.lineKey));

    flipReflow(itemsListEl, () => {
      for (const [key, rec] of lineNodes.entries()) {
        if (!nextKeys.has(key)) {
          if (typeof rec.cleanup === "function") rec.cleanup();
          rec.el.remove();
          lineNodes.delete(key);
        }
      }

      state.items.forEach((line, idx) => {
        let rec = lineNodes.get(line.lineKey);
        if (!rec) {
          rec = createLineCardRecord(line);
          lineNodes.set(line.lineKey, rec);
        } else {
          rec.update(line);
        }
        const currentAtIdx = itemsListEl.children[idx];
        if (currentAtIdx !== rec.el) {
          itemsListEl.insertBefore(rec.el, currentAtIdx || null);
        }
      });
    });
  };

  const buildCartAuthGate = (hasItems) => {
    const gate = document.createElement("section");
    gate.className = `cart-auth-gate${sessionExpired ? " is-expired" : ""}`;
    gate.setAttribute("aria-label", sessionExpired ? "Session ended" : "Sign in to edit cart");

    const lead = document.createElement("div");
    lead.className = "cart-auth-gate__lead";

    const iconWrap = document.createElement("span");
    iconWrap.className = "cart-auth-gate__icon";
    iconWrap.setAttribute("aria-hidden", "true");
    iconWrap.appendChild(createIcon("ico-lock", { size: 20 }));

    const copy = document.createElement("div");
    copy.className = "cart-auth-gate__copy";

    const kicker = document.createElement("span");
    kicker.className = "cart-auth-gate__kicker";
    kicker.textContent = sessionExpired ? "SESSION ENDED" : hasItems ? "READ-ONLY TRAY" : "READ-ONLY VIEW";

    const title = document.createElement("h2");
    title.className = "cart-auth-gate__title";
    title.textContent = sessionExpired
      ? "Your session ended"
      : hasItems
        ? "Your saved tray is waiting"
        : "Sign in to build your tray";

    const desc = document.createElement("p");
    desc.className = "cart-auth-gate__desc";
    desc.textContent = sessionExpired
      ? hasItems
        ? "Your session ended. Sign back in to keep ordering. Your saved tray stays intact until you return."
        : "Your session ended. Sign back in to start ordering."
      : hasItems
        ? "Your saved tray is waiting. Sign in to edit items or check out."
        : "Browsing is open. Sign in or create an account to add items, use promo codes, and check out.";

    copy.appendChild(kicker);
    copy.appendChild(title);
    copy.appendChild(desc);

    lead.appendChild(iconWrap);
    lead.appendChild(copy);

    const actions = document.createElement("div");
    actions.className = "cart-auth-gate__actions";

    const signInLink = document.createElement("a");
    signInLink.className = "mb-btn mb-btn--primary";
    signInLink.href = "/login?next=/cart";
    signInLink.textContent = "Sign in";

    const signUpLink = document.createElement("a");
    signUpLink.className = "mb-btn mb-btn--secondary";
    signUpLink.href = "/signup?next=/cart";
    signUpLink.textContent = "Create account";

    actions.appendChild(signInLink);
    actions.appendChild(signUpLink);

    gate.appendChild(lead);
    gate.appendChild(actions);
    return gate;
  };

  const mountActiveShell = (state) => {
    resetShell();
    shellMode = "items";
    mainEl.textContent = "";

    mainEl.appendChild(buildJourneyRail(true, isAuthenticated));

    noticeHost = document.createElement("div");
    noticeHost.className = "cart-notice-stack";
    mainEl.appendChild(noticeHost);

    const hero = document.createElement("div");
    hero.className = "cart-hero";
    hero.setAttribute("data-enter", "");
    const heroCopy = document.createElement("div");
    heroCopy.className = "cart-hero__copy";

    const ribbon = document.createElement("span");
    ribbon.className = "mb-ribbon";
    ribbon.textContent = activeBranch ? `${activeBranch.shortName || activeBranch.name} · STEP 02` : "STEP 02 · REVIEW";

    const title = document.createElement("h1");
    title.className = "cart-hero__title";
    title.textContent = "YOUR TRAY";

    const sub = document.createElement("p");
    sub.className = "cart-hero__sub";
    sub.textContent = isAuthenticated
      ? "Fine-tune your stack, pair a cold drink, or apply a promo code before checkout."
      : "Read-only tray preview. Sign in when you are ready to update items or check out.";

    heroCopy.appendChild(ribbon);
    heroCopy.appendChild(title);
    heroCopy.appendChild(sub);
    hero.appendChild(heroCopy);

    const heroStats = document.createElement("div");
    heroStats.className = "cart-hero__stats";
    const hRows = [
      { k: "Branch", v: activeBranch ? activeBranch.shortName || activeBranch.name : "Not selected" },
      { k: "Items", v: `${state.totals.itemCount} in tray` },
      { k: "Payment", v: state.orderType === "delivery" ? "Delivery · Cash" : "Pick-up · Counter" }
    ];
    for (const r of hRows) {
      const row = document.createElement("div");
      row.className = "cart-hero__stat-row";
      const k = document.createElement("span");
      k.className = "cart-hero__stat-k";
      k.textContent = r.k;
      const v = document.createElement("span");
      v.className = "cart-hero__stat-v";
      v.textContent = r.v;
      row.appendChild(k);
      row.appendChild(v);
      heroStats.appendChild(row);
    }
    hero.appendChild(heroStats);
    mainEl.appendChild(hero);
    cleanupHeroScrub();
    cleanupHeroScrub = attachScrollDepthScrub([
      { el: heroStats, trigger: hero, from: { y: 0 }, to: { y: -12 }, start: "top top", end: "bottom top", scrub: 0.55 }
    ]);

    if (!hasAnimatedTitle) {
      hasAnimatedTitle = true;
      detachSplit = revealTextWithSplitType(title, { y: 20, duration: 0.54 });
    }

    if (activeBranch) {
      mainEl.appendChild(
        buildBranchBar(activeBranch, () => {
          const pill = headerSlot.querySelector(".mb-branch-pill");
          if (pill) pill.click();
          else navigateTo("/branches?next=/cart");
        })
      );
    }

    if (!isAuthenticated) {
      mainEl.appendChild(buildCartAuthGate(true));
    }

    const layout = document.createElement("div");
    layout.className = "cart-layout";

    const mainCol = document.createElement("div");
    mainCol.className = "cart-main-col";

    const itemsSection = document.createElement("section");
    itemsSection.setAttribute("aria-label", "Cart items");

    const secHead = document.createElement("div");
    secHead.className = "cart-section-head";

    const secLeft = document.createElement("div");
    secLeft.className = "cart-section-head__left";
    const secTitle = document.createElement("h2");
    secTitle.className = "cart-section-title";
    secTitle.textContent = "Items in your tray";
    itemsCountBadge = document.createElement("span");
    itemsCountBadge.className = "cart-count-pill";
    secLeft.appendChild(secTitle);
    secLeft.appendChild(itemsCountBadge);

    const addMoreLink = document.createElement("a");
    addMoreLink.className = "cart-add-more";
    addMoreLink.href = "/order";
    addMoreLink.appendChild(createIcon(isAuthenticated ? "ico-plus" : "ico-menu-grid", { size: 16 }));
    const addMoreLbl = document.createElement("span");
    addMoreLbl.textContent = isAuthenticated ? "Add more" : "Browse menu";
    addMoreLink.appendChild(addMoreLbl);

    secHead.appendChild(secLeft);
    secHead.appendChild(addMoreLink);
    itemsSection.appendChild(secHead);

    itemsListEl = document.createElement("div");
    itemsListEl.className = "cart-items-list";
    itemsSection.appendChild(itemsListEl);
    mainCol.appendChild(itemsSection);

    upsellSlot = document.createElement("div");
    mainCol.appendChild(upsellSlot);

    summarySlot = document.createElement("aside");
    summarySlot.className = "cart-summary-col";
    summarySlot.setAttribute("aria-label", "Order summary");

    layout.appendChild(mainCol);
    layout.appendChild(summarySlot);
    mainEl.appendChild(layout);
  };

  const render = (state) => {
    if (disposed) return;

    if (!state.items.length) {
      resetShell();
      shellMode = "empty";
      mainEl.textContent = "";

      mainEl.appendChild(buildJourneyRail(false, isAuthenticated));

      const notices = document.createElement("div");
      notices.className = "cart-notice-stack";
      renderNoticesInto(notices, state);
      if (!notices.hidden) mainEl.appendChild(notices);

      const hero = document.createElement("div");
      hero.className = "cart-hero";
      const heroCopy = document.createElement("div");
      heroCopy.className = "cart-hero__copy";
      const ribbon = document.createElement("span");
      ribbon.className = "mb-ribbon";
      ribbon.textContent = activeBranch ? `${activeBranch.shortName || activeBranch.name} · STEP 02` : "STEP 02 · REVIEW";
      const title = document.createElement("h1");
      title.className = "cart-hero__title";
      title.textContent = "YOUR TRAY";
      const sub = document.createElement("p");
      sub.className = "cart-hero__sub";
      sub.textContent = "Freshly seared burgers, combos, and drinks built to order.";
      heroCopy.appendChild(ribbon);
      heroCopy.appendChild(title);
      heroCopy.appendChild(sub);
      hero.appendChild(heroCopy);

      const heroStats = document.createElement("div");
      heroStats.className = "cart-hero__stats";
      const eRows = [
        { k: "Branch", v: activeBranch ? activeBranch.shortName || activeBranch.name : "Pick a branch" },
        { k: "Items", v: "0 in tray" },
        { k: "Modes", v: "Delivery · Pick-up" }
      ];
      for (const r of eRows) {
        const row = document.createElement("div");
        row.className = "cart-hero__stat-row";
        const k = document.createElement("span");
        k.className = "cart-hero__stat-k";
        k.textContent = r.k;
        const v = document.createElement("span");
        v.className = "cart-hero__stat-v";
        v.textContent = r.v;
        row.appendChild(k);
        row.appendChild(v);
        heroStats.appendChild(row);
      }
      hero.appendChild(heroStats);
      mainEl.appendChild(hero);

      if (!hasAnimatedTitle) {
        hasAnimatedTitle = true;
        detachSplit = revealTextWithSplitType(title, { y: 20, duration: 0.54 });
      }

      if (activeBranch) {
        mainEl.appendChild(
          buildBranchBar(activeBranch, () => {
            const pill = headerSlot.querySelector(".mb-branch-pill");
            if (pill) pill.click();
            else navigateTo("/branches?next=/cart");
          })
        );
      }

      if (!isAuthenticated) {
        mainEl.appendChild(buildCartAuthGate(false));
      }

      const empty = document.createElement("section");
      empty.className = "mb-empty-card";
      empty.appendChild(createSpotIllustration("empty-tray"));

      const emptyTitle = document.createElement("h2");
      emptyTitle.className = "mb-empty-card__title";
      emptyTitle.textContent = "Your tray is empty";

      const emptyCopy = document.createElement("p");
      emptyCopy.className = "mb-empty-card__copy";
      emptyCopy.textContent = "Add burgers, buddy combos, or drinks from the MenuBurger menu.";

      const browseBtn = document.createElement("a");
      browseBtn.className = "mb-btn mb-btn--primary";
      browseBtn.href = "/order";
      browseBtn.appendChild(createIcon("ico-flame", { size: 18 }));
      const browseLbl = document.createElement("span");
      browseLbl.textContent = "Browse the Menu";
      browseBtn.appendChild(browseLbl);

      empty.appendChild(emptyTitle);
      empty.appendChild(emptyCopy);
      empty.appendChild(browseBtn);
      mainEl.appendChild(empty);
      lastRenderedTotal = 0;
      return;
    }

    const focusedId = document.activeElement?.id || "";
    const selStart = document.activeElement?.selectionStart;
    const selEnd = document.activeElement?.selectionEnd;

    if (shellMode !== "items") {
      mountActiveShell(state);
    }

    renderNoticesInto(noticeHost, state);
    itemsCountBadge.textContent = String(state.totals.itemCount);
    reconcileItemsList(state);
    consumeSharedCartArrival(mainEl);

    cleanupUpsellTilt();
    upsellSlot.textContent = "";
    const upsell = buildUpsellSection(state);
    if (upsell) {
      upsellSlot.appendChild(upsell);
      cleanupUpsellTilt = attachCardDepthTilt(upsell.querySelectorAll(".cart-upsell-card"), { maxTilt: 4, liftPx: 6 });
    } else {
      cleanupUpsellTilt = () => {};
    }

    summarySlot.textContent = "";
    summarySlot.appendChild(buildSummaryCard(state));

    lastRenderedTotal = state.totals.total;

    if (focusedId === "cart-promo-input") {
      const nextInput = document.getElementById("cart-promo-input");
      if (nextInput) {
        nextInput.focus();
        if (typeof selStart === "number" && typeof selEnd === "number") {
          try {
            nextInput.setSelectionRange(selStart, selEnd);
          } catch {}
        }
      }
    }
  };

  const handleAuthUpdate = (nextAuth, { announceExpiry = true } = {}) => {
    if (disposed) return;
    const nextAuthed = Boolean(nextAuth?.authenticated);
    const prevAuthed = isAuthenticated;
    if (wasAuthenticated && !nextAuthed && announceExpiry) {
      sessionExpired = true;
      if (activeEditSheet) {
        activeEditSheet.close();
        activeEditSheet = null;
      }
      showToast("Your session ended. Sign back in to keep ordering.", {
        actionLabel: "Sign in",
        duration: 6000,
        onAction: () => navigateTo("/login?next=/cart")
      });
    }
    if (nextAuthed) {
      sessionExpired = false;
      wasAuthenticated = true;
    }
    authState = nextAuth || getCustomerAuthState();
    isAuthenticated = nextAuthed;
    if (hasLoadedOnce && prevAuthed !== nextAuthed) {
      resetShell();
      buildHeader();
      render(cartStore.getState());
    }
  };

  const loadBranchData = async (targetBranchId) => {
    renderLoading();
    try {
      const [authSnap, branchList] = await Promise.all([
        initCustomerAuth(),
        fetchBranches()
      ]);
      if (disposed) return;
      branches = branchList;
      handleAuthUpdate(authSnap, { announceExpiry: false });

      const resolvedBranchId = targetBranchId || getSelectedBranchId() || cartStore.getState().branchId;
      if (!resolvedBranchId) {
        activeBranch = null;
        catalogItems = [];
        hasLoadedOnce = true;
        buildHeader();
        render(cartStore.getState());
        return;
      }

      const menuData = await fetchBranchMenu(resolvedBranchId);
      if (disposed) return;

      activeBranch = menuData.branch;
      catalogItems = menuData.items || [];
      hasLoadedOnce = true;
      buildHeader();
      cartStore.setCatalog(activeBranch, catalogItems);
      await hydratePersistedPromo();
    } catch (err) {
      if (disposed) return;
      hasLoadedOnce = true;
      buildHeader();
      renderLoadError(err?.message);
    }
  };

  unsubAuth = subscribeCustomerAuth((snap) => {
    handleAuthUpdate(snap, { announceExpiry: true });
  });

  unsubStore = cartStore.subscribe((snap) => {
    if (!hasLoadedOnce) return;
    render(snap);
  });

  await loadBranchData(getSelectedBranchId() || cartStore.getState().branchId);

  return () => {
    disposed = true;
    if (activeEditSheet) {
      activeEditSheet.close();
      activeEditSheet = null;
    }
    unsubAuth();
    unsubStore();
    resetShell();
    disposeStageCleanups(mainEl);
    detachHeader();
    detachSplit();
    detachOffline();
    lenisCtrl.destroy();
  };
}

registerPageController("cart", { mount: mountCartPage });
initCustomerRouter();
