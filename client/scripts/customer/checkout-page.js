import {
  MAX_DELIVERY_ADDRESS_LENGTH,
  MAX_DELIVERY_LANDMARK_LENGTH,
  MAX_ORDER_NOTE_LENGTH,
  ORDER_NOTE_COUNTER_SHOW_AT,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_LABELS,
  ORDER_TYPE_PICKUP,
  PAYMENT_METHOD_CASH,
  PAYMENT_METHOD_LABELS,
  formatPeso,
  getFixedPaymentMethod
} from "/shared/config.js";
import { formatPromoLine } from "/shared/discounts.js";
import {
  attachAutoCapitalizeNameInput,
  formatCustomerName,
  validateCashChangeFor,
  validateCheckoutDetails,
  validateCustomerName,
  validateDeliveryAddress,
  validateDeliveryLandmark,
  validateOrderNote,
  validatePhilippineMobile
} from "/shared/validation.js";
import {
  fetchBranchMenu,
  fetchBranches,
  submitCustomerOrder,
  validatePromoOnServer
} from "/scripts/core/api.js";
import {
  getCartStore,
  getSavedCustomerPrefs,
  getSelectedBranchId,
  saveCustomerPrefs
} from "/scripts/core/cart-store.js";
import {
  getCustomerCsrfToken,
  initCustomerAuth
} from "/scripts/core/customer-auth.js";
import {
  announceFormMessage,
  bindAccessibleFieldValidation,
  clearFieldError as clearFieldFeedback,
  clearFormErrorSummary,
  ensureLiveAnnouncer,
  setFieldError as setFieldFeedback,
  showFormErrorSummary
} from "/scripts/core/form-feedback.js";
import {
  createIcon,
  createSpotIllustration,
  ensureIconSprite
} from "/scripts/core/icons.js";
import {
  animateHeightCollapse,
  animateNumberTick,
  createSubpageLenis,
  isReducedMotion,
  revealTextWithSplitType
} from "/scripts/core/motion.js";
import {
  initCustomerRouter,
  navigateTo,
  registerPageController
} from "/scripts/core/router-barba.js";
import {
  mountCustomerHeader,
  mountOfflineBanner,
  showToast
} from "/scripts/core/ui-shell.js";

const IDEM_KEY_STORAGE = "mb_checkout_idem";
const IDEM_FP_STORAGE = "mb_checkout_idem_fp";

function generateUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `mb-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
}

function buildCartFingerprint(state) {
  const lines = (state.items || []).map((i) => `${i.lineKey}:${i.qty}`).join(";");
  return `${state.branchId || ""}|${state.promoCode || ""}|${lines}`;
}

function readOrCreateIdempotencyKey(fingerprint) {
  try {
    const prevFp = window.sessionStorage.getItem(IDEM_FP_STORAGE);
    const prevKey = window.sessionStorage.getItem(IDEM_KEY_STORAGE);
    if (prevKey && prevFp === fingerprint) {
      return prevKey;
    }
    const nextKey = generateUuid();
    window.sessionStorage.setItem(IDEM_KEY_STORAGE, nextKey);
    window.sessionStorage.setItem(IDEM_FP_STORAGE, fingerprint);
    return nextKey;
  } catch {
    return generateUuid();
  }
}

function clearIdempotencyKey() {
  try {
    window.sessionStorage.removeItem(IDEM_KEY_STORAGE);
    window.sessionStorage.removeItem(IDEM_FP_STORAGE);
  } catch {}
}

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

function buildJourneyRail() {
  const nav = document.createElement("nav");
  nav.className = "co-journey";
  nav.setAttribute("aria-label", "Order steps");

  const steps = [
    { num: "1", label: "Menu", href: "/order", state: "done" },
    { num: "2", label: "Review Cart", href: "/cart", state: "done" },
    { num: "3", label: "Checkout", href: null, state: "active" },
    { num: "4", label: "Track", href: null, state: "upcoming" }
  ];

  steps.forEach((step, idx) => {
    const node = document.createElement(step.href ? "a" : "span");
    node.className = `co-journey__step${step.state === "active" ? " is-active" : step.state === "done" ? " is-done" : ""}`;
    if (step.href) node.href = step.href;
    if (step.state === "active") node.setAttribute("aria-current", "step");

    const num = document.createElement("span");
    num.className = "co-journey__num";
    num.textContent = step.num;
    const lbl = document.createElement("span");
    lbl.textContent = step.label;
    node.appendChild(num);
    node.appendChild(lbl);
    nav.appendChild(node);

    if (idx < steps.length - 1) {
      const sep = document.createElement("span");
      sep.className = "co-journey__sep";
      sep.setAttribute("aria-hidden", "true");
      nav.appendChild(sep);
    }
  });

  return nav;
}

async function mountCheckoutPage(container) {
  ensureIconSprite();
  ensureLiveAnnouncer();
  let disposed = false;

  const headerSlot = container.querySelector("#checkout-header-slot");
  const mainEl = container.querySelector("#checkout-main");
  const cartStore = getCartStore();
  const lenisCtrl = createSubpageLenis();
  const detachOffline = mountOfflineBanner();

  let detachHeader = () => {};
  let detachSplit = () => {};
  let detachNameAutoCap = () => {};
  let detachFieldBindings = [];
  let unsubStore = () => {};
  let mobileBarEl = null;

  const clearFieldBindings = () => {
    for (const fn of detachFieldBindings) {
      try {
        fn();
      } catch {}
    }
    detachFieldBindings = [];
  };

  const removeMobileBar = () => {
    if (mobileBarEl) {
      mobileBarEl.remove();
      mobileBarEl = null;
    }
  };

  const cleanup = () => {
    disposed = true;
    unsubStore();
    detachHeader();
    detachSplit();
    detachNameAutoCap();
    clearFieldBindings();
    detachOffline();
    lenisCtrl.destroy();
    removeMobileBar();
  };

  const authState = await initCustomerAuth();
  if (disposed) return cleanup;
  if (!authState.authenticated) {
    navigateTo("/login?next=/checkout");
    return cleanup;
  }

  const initialBranchId = getSelectedBranchId() || cartStore.getState().branchId || authState.customer?.preferredBranchId;
  if (!initialBranchId) {
    navigateTo("/branches?next=/checkout");
    return cleanup;
  }

  let branches = [];
  let activeBranch = null;
  let isSubmitting = false;
  let idempotencyKey = "";
  let lastCartFingerprint = "";
  let lastTotalValue = null;
  let formBuilt = false;

  const prefs = getSavedCustomerPrefs();
  const acct = authState.customer || {};
  const initialCartState = cartStore.getState();

  const initialOrderType = initialCartState.orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP;
  const formValues = {
    orderType: initialOrderType,
    paymentMethod: getFixedPaymentMethod(initialOrderType),
    deliveryAddress: acct.defaultDeliveryAddress || prefs.deliveryAddress || "",
    deliveryLandmark: acct.defaultDeliveryLandmark || prefs.deliveryLandmark || "",
    customerName: formatCustomerName(acct.fullName || prefs.customerName || ""),
    mobile: acct.contactNumber || prefs.mobile || "",
    cashChangeFor: "",
    orderNote: initialCartState.orderNote || ""
  };

  const fieldRefs = {};
  const errorRefs = {};
  let refs = {};

  const renderLoading = () => {
    removeMobileBar();
    formBuilt = false;
    mainEl.textContent = "";
    const skel = document.createElement("div");
    skel.className = "co-skeleton";
    for (let i = 0; i < 3; i += 1) {
      const bar = document.createElement("div");
      bar.className = "co-skeleton__bar";
      skel.appendChild(bar);
    }
    mainEl.appendChild(skel);
  };

  const renderErrorState = (message) => {
    removeMobileBar();
    mainEl.textContent = "";
    const card = document.createElement("section");
    card.className = "mb-empty-card";
    card.appendChild(createSpotIllustration("offline-error"));

    const title = document.createElement("h1");
    title.className = "mb-empty-card__title";
    title.textContent = "Could not load checkout";

    const copy = document.createElement("p");
    copy.className = "mb-empty-card__copy";
    copy.textContent = message || "Check your internet connection and try again.";

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mb-btn mb-btn--primary";
    retryBtn.appendChild(createIcon("ico-refresh", { size: 18 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Try again";
    retryBtn.appendChild(lbl);
    retryBtn.addEventListener("click", () => {
      loadBranchAndBuild(getSelectedBranchId() || initialBranchId);
    });

    card.appendChild(title);
    card.appendChild(copy);
    card.appendChild(retryBtn);
    mainEl.appendChild(card);
  };

  const renderEmptyState = () => {
    removeMobileBar();
    formBuilt = false;
    mainEl.textContent = "";

    const topBar = document.createElement("div");
    topBar.className = "co-top-bar";
    topBar.appendChild(buildJourneyRail());
    mainEl.appendChild(topBar);

    const card = document.createElement("section");
    card.className = "mb-empty-card";
    card.appendChild(createSpotIllustration("empty-tray"));

    const title = document.createElement("h1");
    title.className = "mb-empty-card__title";
    title.textContent = "Your tray is empty";

    const copy = document.createElement("p");
    copy.className = "mb-empty-card__copy";
    copy.textContent = "Add at least one item to your tray before checking out.";

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.flexWrap = "wrap";
    actions.style.justifyContent = "center";
    actions.style.gap = "10px";

    const menuBtn = document.createElement("a");
    menuBtn.className = "mb-btn mb-btn--primary";
    menuBtn.href = "/order";
    menuBtn.appendChild(createIcon("ico-flame", { size: 18 }));
    const mLbl = document.createElement("span");
    mLbl.textContent = "Return to Menu";
    menuBtn.appendChild(mLbl);

    const cartBtn = document.createElement("a");
    cartBtn.className = "mb-btn mb-btn--secondary";
    cartBtn.href = "/cart";
    cartBtn.textContent = "Go to Cart";

    actions.appendChild(menuBtn);
    actions.appendChild(cartBtn);
    card.appendChild(title);
    card.appendChild(copy);
    card.appendChild(actions);
    mainEl.appendChild(card);
  };

  const CHECKOUT_FIELD_LABELS = {
    orderType: "Order mode",
    deliveryAddress: "Delivery address",
    deliveryLandmark: "Landmark",
    customerName: "Full name",
    mobile: "Mobile number",
    paymentMethod: "Payment method",
    cashChangeFor: "Cash change",
    orderNote: "Order note"
  };

  const setFieldError = (fieldKey, message, opts = { shake: true }) => {
    const input = fieldRefs[fieldKey];
    const errHost = errorRefs[fieldKey];
    if (!errHost) return;
    if (message) {
      setFieldFeedback(input, errHost, message, opts);
    } else {
      clearFieldFeedback(input, errHost);
    }
  };

  const clearAllFieldErrors = () => {
    for (const key of Object.keys(errorRefs)) {
      setFieldError(key, "");
    }
    if (refs.errorSummaryHost) {
      clearFormErrorSummary(refs.errorSummaryHost);
    }
  };

  const setSubmitError = (message, { showCartLink = false } = {}) => {
    if (!refs.submitErrorHost) return;
    refs.submitErrorHost.textContent = "";
    if (!message) {
      refs.submitErrorHost.hidden = true;
      return;
    }
    refs.submitErrorHost.hidden = false;

    const banner = document.createElement("div");
    banner.className = "co-error-banner";
    banner.setAttribute("role", "alert");

    const msgRow = document.createElement("div");
    msgRow.className = "co-error-banner__msg";
    msgRow.appendChild(createIcon("ico-alert", { size: 20 }));
    const msgText = document.createElement("span");
    msgText.textContent = message;
    msgRow.appendChild(msgText);
    banner.appendChild(msgRow);

    const actions = document.createElement("div");
    actions.className = "co-error-banner__actions";

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mb-btn mb-btn--danger";
    retryBtn.textContent = "Retry order";
    retryBtn.addEventListener("click", () => {
      handleSubmit();
    });
    actions.appendChild(retryBtn);

    if (showCartLink) {
      const cartLink = document.createElement("a");
      cartLink.className = "mb-btn mb-btn--secondary";
      cartLink.href = "/cart";
      cartLink.textContent = "Review & edit cart";
      actions.appendChild(cartLink);
    }

    banner.appendChild(actions);
    refs.submitErrorHost.appendChild(banner);
    banner.scrollIntoView({ behavior: isReducedMotion() ? "auto" : "smooth", block: "nearest" });
    announceFormMessage(message);
  };

  const syncCtaButtons = (state) => {
    const totalFormatted = formatPeso(state.totals.total);
    const label = isSubmitting ? "Placing your order..." : `Place Order · ${totalFormatted}`;

    if (refs.desktopSubmitBtn) {
      refs.desktopSubmitBtn.disabled = isSubmitting;
      refs.desktopSubmitBtn.textContent = label;
    }
    if (refs.mobileSubmitBtn) {
      refs.mobileSubmitBtn.disabled = isSubmitting;
      refs.mobileSubmitBtn.textContent = label;
    }
    if (refs.mobileTotalEl) {
      animateNumberTick(refs.mobileTotalEl, state.totals.total, lastTotalValue, formatPeso);
    }
    if (refs.mobileCountLabel) {
      const cnt = state.totals.itemCount;
      refs.mobileCountLabel.textContent = cnt === 1 ? "1 item · Final total" : `${cnt} items · Final total`;
    }
  };

  const renderChangeChips = (total) => {
    if (!refs.changeChipsHost) return;
    refs.changeChipsHost.textContent = "";

    const candidates = [
      { value: "", label: "Exact cash" },
      ...[200, 500, 1000, 2000].filter((amt) => amt >= total).slice(0, 3).map((amt) => ({
        value: String(amt),
        label: formatPeso(amt)
      }))
    ];

    for (const chip of candidates) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = String(formValues.cashChangeFor || "").trim() === chip.value;
      btn.className = `co-change-chip${isSelected ? " is-active" : ""}`;
      btn.textContent = chip.label;
      btn.addEventListener("click", () => {
        formValues.cashChangeFor = chip.value;
        if (fieldRefs.cashChangeFor) fieldRefs.cashChangeFor.value = chip.value;
        setFieldError("cashChangeFor", "");
        renderChangeChips(cartStore.getState().totals.total);
      });
      refs.changeChipsHost.appendChild(btn);
    }
  };

  const syncModeAndPaymentUI = (state, animateSwitch = false) => {
    const isDelivery = state.orderType === ORDER_TYPE_DELIVERY;
    const fixedPay = getFixedPaymentMethod(state.orderType);
    formValues.orderType = state.orderType;
    formValues.paymentMethod = fixedPay;

    if (refs.deliveryModeBtn && refs.pickupModeBtn) {
      refs.deliveryModeBtn.classList.toggle("is-active", isDelivery);
      refs.deliveryModeBtn.setAttribute("aria-checked", String(isDelivery));
      refs.pickupModeBtn.classList.toggle("is-active", !isDelivery);
      refs.pickupModeBtn.setAttribute("aria-checked", String(!isDelivery));
    }

    if (refs.deliveryPanel && refs.pickupPanel) {
      if (animateSwitch) {
        animateHeightCollapse(refs.deliveryPanel, isDelivery);
        animateHeightCollapse(refs.pickupPanel, !isDelivery);
      } else {
        refs.deliveryPanel.hidden = !isDelivery;
        refs.pickupPanel.hidden = isDelivery;
      }
    }

    if (refs.paymentFixedIcon && refs.paymentFixedTitle && refs.paymentFixedBadge && refs.paymentFixedDesc) {
      refs.paymentFixedIcon.textContent = "";
      refs.paymentFixedIcon.appendChild(createIcon(isDelivery ? "ico-cash" : "ico-counter", { size: 22 }));
      refs.paymentFixedTitle.textContent = isDelivery ? "Cash" : "Pay at the Counter";
      refs.paymentFixedBadge.textContent = isDelivery ? "Delivery" : "Pick-up";
      refs.paymentFixedDesc.textContent = isDelivery
        ? "Delivery orders are settled in Cash upon hand-off."
        : "Pick-up orders are settled directly at the branch counter.";
    }

    if (refs.changeBoxEl) {
      if (animateSwitch) {
        animateHeightCollapse(refs.changeBoxEl, isDelivery);
      } else {
        refs.changeBoxEl.hidden = !isDelivery;
      }
      if (isDelivery) {
        renderChangeChips(state.totals.total);
      } else {
        setFieldError("cashChangeFor", "");
      }
    }

    if (!isDelivery) {
      setFieldError("deliveryAddress", "");
      setFieldError("deliveryLandmark", "");
    }
  };

  const updateSummaryUI = (state) => {
    if (!refs.summaryItemsHost || !refs.summaryLedgerHost) return;
    const totals = state.totals;
    const branch = activeBranch || state.branch;

    if (refs.summaryModePills) {
      refs.summaryModePills.textContent = "";
      const modePill = document.createElement("span");
      modePill.className = "co-summary__pill";
      modePill.textContent = ORDER_TYPE_LABELS[state.orderType] || "Pick-up";
      const payPill = document.createElement("span");
      payPill.className = "co-summary__pill";
      payPill.textContent = PAYMENT_METHOD_LABELS[state.paymentMethod] || "Cash";
      refs.summaryModePills.appendChild(modePill);
      refs.summaryModePills.appendChild(payPill);
    }

    if (refs.summaryCompactTotal) {
      refs.summaryCompactTotal.textContent = formatPeso(totals.total);
    }

    refs.summaryItemsHost.textContent = "";
    for (const line of state.items) {
      const row = document.createElement("div");
      row.className = "co-summary__item";

      const left = document.createElement("div");
      left.className = "co-summary__item-left";

      const qty = document.createElement("span");
      qty.className = "co-summary__qty";
      qty.textContent = `${line.qty}×`;

      const copy = document.createElement("div");
      const name = document.createElement("div");
      name.className = "co-summary__item-name";
      name.textContent = line.name;
      copy.appendChild(name);

      const details = [];
      if (line.variantLabel) details.push(line.variantLabel);
      if (line.optionSummaries && line.optionSummaries.length) {
        details.push(...line.optionSummaries);
      }
      if (line.specialRequest) details.push(line.specialRequest);

      if (details.length) {
        const sub = document.createElement("div");
        sub.className = "co-summary__item-sub";
        sub.textContent = details.join(" · ");
        copy.appendChild(sub);
      }

      left.appendChild(qty);
      left.appendChild(copy);

      const price = document.createElement("span");
      price.className = "co-summary__item-price";
      price.textContent = formatPeso(line.lineTotal);

      row.appendChild(left);
      row.appendChild(price);
      refs.summaryItemsHost.appendChild(row);
    }

    refs.summaryLedgerHost.textContent = "";
    const addRow = (label, value, modifier = "") => {
      const row = document.createElement("div");
      row.className = `co-ledger__row${modifier ? ` ${modifier}` : ""}`;
      const lbl = document.createElement("span");
      lbl.textContent = label;
      const val = document.createElement("span");
      val.className = "co-ledger__val";
      val.textContent = value;
      row.appendChild(lbl);
      row.appendChild(val);
      refs.summaryLedgerHost.appendChild(row);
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
      row.className = "co-ledger__row co-ledger__row--discount";
      const wrap = document.createElement("div");
      wrap.className = "co-ledger__promo-wrap";
      const head = document.createElement("div");
      head.className = "co-ledger__promo-head";
      const prefix = document.createElement("span");
      prefix.textContent = "Promo";
      head.appendChild(prefix);
      if (promoInfo.code) {
        const badge = document.createElement("span");
        badge.className = "co-ledger__promo-code";
        badge.textContent = promoInfo.code;
        head.appendChild(badge);
      }
      wrap.appendChild(head);
      if (promoInfo.description) {
        const desc = document.createElement("span");
        desc.className = "co-ledger__promo-desc";
        desc.textContent = promoInfo.description;
        wrap.appendChild(desc);
      }
      const val = document.createElement("span");
      val.className = "co-ledger__val";
      val.textContent = `-${formatPeso(totals.discountAmount)}`;
      row.appendChild(wrap);
      row.appendChild(val);
      refs.summaryLedgerHost.appendChild(row);
    } else if (totals.promoWarning) {
      const warn = document.createElement("div");
      warn.className = "co-summary__promo-warn";
      warn.setAttribute("role", "status");
      warn.appendChild(createIcon("ico-alert", { size: 16 }));
      const wTxt = document.createElement("span");
      wTxt.textContent = totals.promoWarning;
      warn.appendChild(wTxt);
      refs.summaryLedgerHost.appendChild(warn);
    }

    if (state.orderType === ORDER_TYPE_DELIVERY) {
      const fee = Number(branch?.deliveryFeePhp || 0);
      addRow("Delivery fee", formatPeso(fee));
    }

    addRow(`${totals.vatRatePercent}% VAT (included)`, formatPeso(totals.vatIncluded), "co-ledger__row--sub");

    const divider = document.createElement("div");
    divider.className = "co-ledger__divider";
    refs.summaryLedgerHost.appendChild(divider);

    const totalRow = document.createElement("div");
    totalRow.className = "co-ledger__total";
    const totalLbl = document.createElement("span");
    totalLbl.className = "co-ledger__total-label";
    totalLbl.textContent = "Final Total";
    const totalVal = document.createElement("span");
    totalVal.className = "co-ledger__total-val";
    animateNumberTick(totalVal, totals.total, lastTotalValue, formatPeso);
    totalRow.appendChild(totalLbl);
    totalRow.appendChild(totalVal);
    refs.summaryLedgerHost.appendChild(totalRow);

    syncCtaButtons(state);
    lastTotalValue = totals.total;
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    const state = cartStore.getState();
    if (!state.items.length) {
      renderEmptyState();
      return;
    }

    clearAllFieldErrors();
    setSubmitError("");

    const isDelivery = state.orderType === ORDER_TYPE_DELIVERY;
    const fixedPayment = getFixedPaymentMethod(state.orderType);

    const validation = validateCheckoutDetails(
      {
        orderType: state.orderType,
        paymentMethod: fixedPayment,
        customerName: formValues.customerName,
        mobile: formValues.mobile,
        deliveryAddress: isDelivery ? formValues.deliveryAddress : "",
        deliveryLandmark: isDelivery ? formValues.deliveryLandmark : "",
        cashChangeFor: isDelivery ? formValues.cashChangeFor : null,
        orderNote: formValues.orderNote
      },
      state.totals.total
    );

    if (!validation.valid) {
      const summaryEntries = [];
      for (const [key, msg] of Object.entries(validation.errors)) {
        setFieldError(key, msg, { shake: true });
        summaryEntries.push({
          inputEl: fieldRefs[key] || null,
          label: CHECKOUT_FIELD_LABELS[key] || "",
          message: msg
        });
      }
      const firstKey = validation.firstErrorField;
      showFormErrorSummary(refs.errorSummaryHost, summaryEntries, {
        firstInputEl: firstKey ? fieldRefs[firstKey] : null,
        title: "Check your checkout details"
      });
      announceFormMessage(summaryEntries.map((item) => (item.label ? `${item.label}: ${item.message}` : item.message)).join(" "));
      return;
    }

    isSubmitting = true;
    syncCtaButtons(state);

    const itemsPayload = state.items.map((line) => {
      const parts = [];
      if (line.variantLabel) parts.push(line.variantLabel);
      if (line.optionSummaries && line.optionSummaries.length) {
        parts.push(...line.optionSummaries);
      }
      return {
        productId: line.productId,
        variantId: line.variantId || "",
        qty: line.qty,
        excluded: line.excludedOptions || [],
        addins: [],
        summary: parts.join(" · "),
        note: line.specialRequest || ""
      };
    });

    const payload = {
      idempotencyKey,
      branchId: state.branchId || activeBranch?.id,
      orderType: validation.normalized.orderType,
      paymentMethod: validation.normalized.paymentMethod,
      customerName: validation.normalized.customerName,
      customerMobile: validation.normalized.mobile,
      orderNote: validation.normalized.orderNote,
      promoCode: state.promoCode || "",
      items: itemsPayload
    };

    if (validation.normalized.orderType === ORDER_TYPE_DELIVERY) {
      payload.deliveryAddress = validation.normalized.deliveryAddress;
      payload.deliveryLandmark = validation.normalized.deliveryLandmark;
      payload.cashChangeFor = validation.normalized.cashChangeFor;
    }

    try {
      const res = await submitCustomerOrder(payload, getCustomerCsrfToken());
      if (disposed) return;

      saveCustomerPrefs({
        customerName: validation.normalized.customerName,
        mobile: validation.normalized.mobile,
        deliveryAddress: validation.normalized.orderType === ORDER_TYPE_DELIVERY
          ? validation.normalized.deliveryAddress
          : formValues.deliveryAddress || prefs.deliveryAddress || "",
        deliveryLandmark: validation.normalized.orderType === ORDER_TYPE_DELIVERY
          ? validation.normalized.deliveryLandmark
          : formValues.deliveryLandmark || prefs.deliveryLandmark || ""
      });

      clearIdempotencyKey();
      cartStore.clearCart({ keepBranch: true });

      const dest = `/order-status?order=${encodeURIComponent(res.orderNumber)}`;
      navigateTo(dest);
    } catch (err) {
      if (disposed) return;
      isSubmitting = false;
      syncCtaButtons(cartStore.getState());

      if (err?.status === 401 || err?.payload?.reason === "auth-required") {
        navigateTo("/login?next=/checkout");
        return;
      }

      const reason = err?.payload?.reason || "";
      if (reason === "validation-error" && err?.payload?.errors) {
        const summaryEntries = [];
        for (const [key, msg] of Object.entries(err.payload.errors)) {
          setFieldError(key, msg, { shake: true });
          summaryEntries.push({
            inputEl: fieldRefs[key] || null,
            label: CHECKOUT_FIELD_LABELS[key] || "",
            message: msg
          });
        }
        const firstKey = err.payload.firstErrorField;
        showFormErrorSummary(refs.errorSummaryHost, summaryEntries, {
          firstInputEl: firstKey ? fieldRefs[firstKey] : null,
          title: "Check your checkout details"
        });
        announceFormMessage(summaryEntries.map((item) => (item.label ? `${item.label}: ${item.message}` : item.message)).join(" "));
        return;
      }

      const needsCartEdit =
        reason === "insufficient-stock" ||
        reason === "sold-out-item" ||
        reason === "unavailable-item" ||
        reason === "invalid-promo";

      setSubmitError(
        err?.message || "We could not submit your order right now. Your details are saved — please try again.",
        { showCartLink: needsCartEdit }
      );
    }
  };

  const buildCheckoutForm = (state) => {
    removeMobileBar();
    detachNameAutoCap();
    detachNameAutoCap = () => {};
    clearFieldBindings();
    mainEl.textContent = "";
    formBuilt = true;
    refs = {};

    const topBar = document.createElement("div");
    topBar.className = "co-top-bar";
    topBar.appendChild(buildJourneyRail());

    const backLink = document.createElement("a");
    backLink.className = "co-back-link";
    backLink.href = "/cart";
    backLink.appendChild(createIcon("ico-arrow-back", { size: 17 }));
    const backLbl = document.createElement("span");
    backLbl.textContent = "Back to Cart";
    backLink.appendChild(backLbl);
    topBar.appendChild(backLink);
    mainEl.appendChild(topBar);

    const hero = document.createElement("div");
    hero.className = "co-hero";
    const title = document.createElement("h1");
    title.className = "co-hero__title";
    title.textContent = "Checkout";
    const sub = document.createElement("p");
    sub.className = "co-hero__sub";
    sub.textContent = `Confirm your fulfillment mode and contact details for ${activeBranch.name}.`;
    hero.appendChild(title);
    hero.appendChild(sub);
    mainEl.appendChild(hero);
    detachSplit = revealTextWithSplitType(title, { y: 20, duration: 0.52 });

    const layout = document.createElement("div");
    layout.className = "co-layout";

    const form = document.createElement("form");
    form.className = "co-form-col";
    form.noValidate = true;
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target?.tagName !== "TEXTAREA" && (e.isComposing || e.keyCode === 229)) {
        e.preventDefault();
      }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      handleSubmit();
    });

    const errorSummaryHost = document.createElement("div");
    errorSummaryHost.hidden = true;
    refs.errorSummaryHost = errorSummaryHost;
    form.appendChild(errorSummaryHost);

    const submitErrorHost = document.createElement("div");
    submitErrorHost.hidden = true;
    refs.submitErrorHost = submitErrorHost;
    form.appendChild(submitErrorHost);

    const modeCard = document.createElement("section");
    modeCard.className = "co-card";
    modeCard.setAttribute("aria-label", "Order mode");

    const modeHead = document.createElement("div");
    modeHead.className = "co-card__head";
    const modeTitleWrap = document.createElement("div");
    modeTitleWrap.className = "co-card__title-wrap";
    const modeTag = document.createElement("span");
    modeTag.className = "co-card__step-tag";
    modeTag.textContent = "01";
    const modeTitle = document.createElement("h2");
    modeTitle.className = "co-card__title";
    modeTitle.textContent = "How would you like your order?";
    modeTitleWrap.appendChild(modeTag);
    modeTitleWrap.appendChild(modeTitle);
    modeHead.appendChild(modeTitleWrap);
    modeCard.appendChild(modeHead);

    const modeSwitcher = document.createElement("div");
    modeSwitcher.className = "co-mode-switcher";
    modeSwitcher.setAttribute("role", "radiogroup");
    modeSwitcher.setAttribute("aria-label", "Order mode");

    const makeModeBtn = (type, iconId, label, desc) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "co-mode-btn";
      btn.setAttribute("role", "radio");

      const iconWrap = document.createElement("span");
      iconWrap.className = "co-mode-btn__icon";
      iconWrap.appendChild(createIcon(iconId, { size: 22 }));

      const copy = document.createElement("span");
      copy.className = "co-mode-btn__copy";
      const lbl = document.createElement("span");
      lbl.className = "co-mode-btn__label";
      lbl.textContent = label;
      const d = document.createElement("span");
      d.className = "co-mode-btn__desc";
      d.textContent = desc;
      copy.appendChild(lbl);
      copy.appendChild(d);

      btn.appendChild(iconWrap);
      btn.appendChild(copy);

      btn.addEventListener("click", () => {
        if (cartStore.getState().orderType === type) return;
        setFieldError("orderType", "");
        setFieldError("paymentMethod", "");
        cartStore.setOrderType(type);
        syncModeAndPaymentUI(cartStore.getState(), true);
      });
      return btn;
    };

    refs.deliveryModeBtn = makeModeBtn(ORDER_TYPE_DELIVERY, "ico-delivery", "Delivery", "Cash on hand-off");
    refs.pickupModeBtn = makeModeBtn(ORDER_TYPE_PICKUP, "ico-counter", "Pick-up", "Pay at the Counter");
    modeSwitcher.appendChild(refs.deliveryModeBtn);
    modeSwitcher.appendChild(refs.pickupModeBtn);
    modeCard.appendChild(modeSwitcher);

    const orderTypeErr = document.createElement("div");
    errorRefs.orderType = orderTypeErr;
    fieldRefs.orderType = refs.deliveryModeBtn;
    modeCard.appendChild(orderTypeErr);

    const deliveryPanel = document.createElement("div");
    deliveryPanel.className = "co-mode-panel";
    refs.deliveryPanel = deliveryPanel;

    const addrField = document.createElement("div");
    addrField.className = "co-field";
    const addrHead = document.createElement("div");
    addrHead.className = "co-field__head";
    const addrLabel = document.createElement("label");
    addrLabel.className = "co-label";
    addrLabel.htmlFor = "co-delivery-address";
    addrLabel.textContent = "Delivery address";
    const addrReq = document.createElement("span");
    addrReq.className = "co-label__req";
    addrReq.textContent = "*";
    addrLabel.appendChild(addrReq);
    const addrCounter = document.createElement("span");
    addrCounter.className = "co-counter";
    addrHead.appendChild(addrLabel);
    addrHead.appendChild(addrCounter);

    const addrInput = document.createElement("textarea");
    addrInput.id = "co-delivery-address";
    addrInput.className = "co-textarea";
    addrInput.maxLength = MAX_DELIVERY_ADDRESS_LENGTH;
    addrInput.placeholder = "House or unit number, street, barangay, and city";
    addrInput.autocomplete = "street-address";
    addrInput.value = formValues.deliveryAddress;
    const syncAddrCounter = () => {
      const len = addrInput.value.length;
      addrCounter.textContent = len >= 180 ? `${len}/${MAX_DELIVERY_ADDRESS_LENGTH}` : "";
    };
    syncAddrCounter();
    addrInput.addEventListener("input", () => {
      formValues.deliveryAddress = addrInput.value;
      syncAddrCounter();
      setFieldError("deliveryAddress", "");
    });
    fieldRefs.deliveryAddress = addrInput;

    const addrErr = document.createElement("div");
    errorRefs.deliveryAddress = addrErr;
    addrField.appendChild(addrHead);
    addrField.appendChild(addrInput);
    addrField.appendChild(addrErr);
    deliveryPanel.appendChild(addrField);

    const lmField = document.createElement("div");
    lmField.className = "co-field";
    const lmLabel = document.createElement("label");
    lmLabel.className = "co-label";
    lmLabel.htmlFor = "co-delivery-landmark";
    lmLabel.textContent = "Landmark or delivery instructions";
    const lmOpt = document.createElement("span");
    lmOpt.className = "co-label__opt";
    lmOpt.textContent = "(optional)";
    lmLabel.appendChild(lmOpt);

    const lmInput = document.createElement("input");
    lmInput.id = "co-delivery-landmark";
    lmInput.type = "text";
    lmInput.className = "co-input";
    lmInput.maxLength = MAX_DELIVERY_LANDMARK_LENGTH;
    lmInput.placeholder = "Gate color, building lobby, or nearby landmark";
    lmInput.value = formValues.deliveryLandmark;
    lmInput.addEventListener("input", () => {
      formValues.deliveryLandmark = lmInput.value;
      setFieldError("deliveryLandmark", "");
    });
    fieldRefs.deliveryLandmark = lmInput;

    const lmErr = document.createElement("div");
    errorRefs.deliveryLandmark = lmErr;
    lmField.appendChild(lmLabel);
    lmField.appendChild(lmInput);
    lmField.appendChild(lmErr);
    deliveryPanel.appendChild(lmField);

    const dispatchNote = document.createElement("div");
    dispatchNote.className = "co-dispatch-note";
    const dispLeft = document.createElement("span");
    dispLeft.textContent = `Dispatched from ${activeBranch.name}`;
    const dispFee = document.createElement("span");
    dispFee.className = "co-dispatch-note__fee";
    dispFee.textContent = `Delivery fee: ${formatPeso(activeBranch.deliveryFeePhp)}`;
    dispatchNote.appendChild(dispLeft);
    dispatchNote.appendChild(dispFee);
    deliveryPanel.appendChild(dispatchNote);

    const pickupPanel = document.createElement("div");
    pickupPanel.className = "co-mode-panel";
    refs.pickupPanel = pickupPanel;

    const pickupCard = document.createElement("div");
    pickupCard.className = "co-pickup-card";

    const pickupTop = document.createElement("div");
    pickupTop.className = "co-pickup-card__top";

    const pinBox = document.createElement("div");
    pinBox.className = "co-pickup-card__pin";
    pinBox.appendChild(createIcon("ico-pin", { size: 22 }));

    const pickupCopy = document.createElement("div");
    const pkEyebrow = document.createElement("div");
    pkEyebrow.className = "co-pickup-card__eyebrow";
    pkEyebrow.textContent = "Pick up at branch counter";
    const pkName = document.createElement("div");
    pkName.className = "co-pickup-card__name";
    pkName.textContent = activeBranch.name;
    const pkAddr = document.createElement("div");
    pkAddr.className = "co-pickup-card__addr";
    pkAddr.textContent = activeBranch.address;
    pickupCopy.appendChild(pkEyebrow);
    pickupCopy.appendChild(pkName);
    pickupCopy.appendChild(pkAddr);
    if (activeBranch.phone) {
      const pkPhone = document.createElement("div");
      pkPhone.className = "co-pickup-card__phone";
      pkPhone.textContent = activeBranch.phone;
      pickupCopy.appendChild(pkPhone);
    }

    pickupTop.appendChild(pinBox);
    pickupTop.appendChild(pickupCopy);
    pickupCard.appendChild(pickupTop);
    pickupPanel.appendChild(pickupCard);

    modeCard.appendChild(deliveryPanel);
    modeCard.appendChild(pickupPanel);
    form.appendChild(modeCard);

    const contactCard = document.createElement("section");
    contactCard.className = "co-card";
    contactCard.setAttribute("aria-label", "Contact and order note");

    const contactHead = document.createElement("div");
    contactHead.className = "co-card__head";
    const contactTitleWrap = document.createElement("div");
    contactTitleWrap.className = "co-card__title-wrap";
    const contactTag = document.createElement("span");
    contactTag.className = "co-card__step-tag";
    contactTag.textContent = "02";
    const contactTitle = document.createElement("h2");
    contactTitle.className = "co-card__title";
    contactTitle.textContent = "Contact & Notes";
    contactTitleWrap.appendChild(contactTag);
    contactTitleWrap.appendChild(contactTitle);
    contactHead.appendChild(contactTitleWrap);
    contactCard.appendChild(contactHead);

    const contactGrid = document.createElement("div");
    contactGrid.className = "co-field-grid co-field-grid--two";

    const nameField = document.createElement("div");
    nameField.className = "co-field";
    const nameLabel = document.createElement("label");
    nameLabel.className = "co-label";
    nameLabel.htmlFor = "co-customer-name";
    nameLabel.textContent = "Full name";
    const nameReq = document.createElement("span");
    nameReq.className = "co-label__req";
    nameReq.textContent = "*";
    nameLabel.appendChild(nameReq);

    const nameInput = document.createElement("input");
    nameInput.id = "co-customer-name";
    nameInput.name = "customerName";
    nameInput.type = "text";
    nameInput.className = "co-input";
    nameInput.maxLength = 40;
    nameInput.autocomplete = "name";
    nameInput.placeholder = "JAMES BOND";
    nameInput.value = formValues.customerName;
    detachNameAutoCap = attachAutoCapitalizeNameInput(nameInput);
    nameInput.addEventListener("input", () => {
      formValues.customerName = nameInput.value;
      setFieldError("customerName", "");
    });
    nameInput.addEventListener("blur", () => {
      formValues.customerName = nameInput.value;
    });
    fieldRefs.customerName = nameInput;

    const nameErr = document.createElement("div");
    errorRefs.customerName = nameErr;
    nameField.appendChild(nameLabel);
    nameField.appendChild(nameInput);
    nameField.appendChild(nameErr);

    const mobileField = document.createElement("div");
    mobileField.className = "co-field";
    const mobileLabel = document.createElement("label");
    mobileLabel.className = "co-label";
    mobileLabel.htmlFor = "co-customer-mobile";
    mobileLabel.textContent = "Philippine mobile number";
    const mobileReq = document.createElement("span");
    mobileReq.className = "co-label__req";
    mobileReq.textContent = "*";
    mobileLabel.appendChild(mobileReq);

    const mobileInput = document.createElement("input");
    mobileInput.id = "co-customer-mobile";
    mobileInput.type = "tel";
    mobileInput.inputMode = "tel";
    mobileInput.className = "co-input";
    mobileInput.autocomplete = "tel";
    mobileInput.placeholder = "09171234567 or +639171234567";
    mobileInput.value = formValues.mobile;
    mobileInput.addEventListener("input", () => {
      formValues.mobile = mobileInput.value;
      setFieldError("mobile", "");
    });
    fieldRefs.mobile = mobileInput;

    const mobileErr = document.createElement("div");
    errorRefs.mobile = mobileErr;
    mobileField.appendChild(mobileLabel);
    mobileField.appendChild(mobileInput);
    mobileField.appendChild(mobileErr);

    contactGrid.appendChild(nameField);
    contactGrid.appendChild(mobileField);
    contactCard.appendChild(contactGrid);

    const noteField = document.createElement("div");
    noteField.className = "co-field";
    const noteHead = document.createElement("div");
    noteHead.className = "co-field__head";
    const noteLabel = document.createElement("label");
    noteLabel.className = "co-label";
    noteLabel.htmlFor = "co-order-note";
    noteLabel.textContent = "Order note";
    const noteOpt = document.createElement("span");
    noteOpt.className = "co-label__opt";
    noteOpt.textContent = "(optional)";
    noteLabel.appendChild(noteOpt);
    const noteCounter = document.createElement("span");
    noteCounter.className = "co-counter";
    noteHead.appendChild(noteLabel);
    noteHead.appendChild(noteCounter);

    const noteInput = document.createElement("textarea");
    noteInput.id = "co-order-note";
    noteInput.className = "co-textarea";
    noteInput.maxLength = MAX_ORDER_NOTE_LENGTH;
    noteInput.placeholder = "Extra ketchup packets, utensils request, or hand-off note";
    noteInput.value = formValues.orderNote;
    const syncNoteCounter = () => {
      const len = noteInput.value.length;
      if (len >= ORDER_NOTE_COUNTER_SHOW_AT) {
        noteCounter.textContent = `${len}/${MAX_ORDER_NOTE_LENGTH}`;
        noteCounter.hidden = false;
      } else {
        noteCounter.textContent = "";
        noteCounter.hidden = true;
      }
    };
    syncNoteCounter();
    noteInput.addEventListener("input", () => {
      formValues.orderNote = noteInput.value;
      syncNoteCounter();
      setFieldError("orderNote", "");
      cartStore.setOrderNote(noteInput.value);
    });
    fieldRefs.orderNote = noteInput;

    const noteErr = document.createElement("div");
    errorRefs.orderNote = noteErr;
    noteField.appendChild(noteHead);
    noteField.appendChild(noteInput);
    noteField.appendChild(noteErr);
    contactCard.appendChild(noteField);
    form.appendChild(contactCard);

    const payCard = document.createElement("section");
    payCard.className = "co-card";
    payCard.setAttribute("aria-label", "Payment method");

    const payHead = document.createElement("div");
    payHead.className = "co-card__head";
    const payTitleWrap = document.createElement("div");
    payTitleWrap.className = "co-card__title-wrap";
    const payTag = document.createElement("span");
    payTag.className = "co-card__step-tag";
    payTag.textContent = "03";
    const payTitle = document.createElement("h2");
    payTitle.className = "co-card__title";
    payTitle.textContent = "Payment Method";
    payTitleWrap.appendChild(payTag);
    payTitleWrap.appendChild(payTitle);
    payHead.appendChild(payTitleWrap);
    payCard.appendChild(payHead);

    const lockedBox = document.createElement("div");
    lockedBox.className = "co-payment-locked";
    lockedBox.setAttribute("role", "status");
    lockedBox.setAttribute("aria-live", "polite");
    refs.paymentLockedEl = lockedBox;

    const lockedIcon = document.createElement("div");
    lockedIcon.className = "co-payment-locked__icon";
    refs.paymentFixedIcon = lockedIcon;

    const lockedBody = document.createElement("div");
    lockedBody.className = "co-payment-locked__body";
    const lockedHead = document.createElement("div");
    lockedHead.className = "co-payment-locked__head";
    const lockedTitle = document.createElement("span");
    lockedTitle.className = "co-payment-locked__title";
    refs.paymentFixedTitle = lockedTitle;
    const lockedBadge = document.createElement("span");
    lockedBadge.className = "co-payment-locked__badge";
    refs.paymentFixedBadge = lockedBadge;
    lockedHead.appendChild(lockedTitle);
    lockedHead.appendChild(lockedBadge);

    const lockedDesc = document.createElement("p");
    lockedDesc.className = "co-payment-locked__desc";
    refs.paymentFixedDesc = lockedDesc;
    lockedBody.appendChild(lockedHead);
    lockedBody.appendChild(lockedDesc);
    lockedBox.appendChild(lockedIcon);
    lockedBox.appendChild(lockedBody);
    payCard.appendChild(lockedBox);

    const payErr = document.createElement("div");
    errorRefs.paymentMethod = payErr;
    fieldRefs.paymentMethod = lockedBox;
    payCard.appendChild(payErr);

    const changeBox = document.createElement("div");
    changeBox.className = "co-change-box";
    refs.changeBoxEl = changeBox;

    const changeField = document.createElement("div");
    changeField.className = "co-field";
    const changeLabel = document.createElement("label");
    changeLabel.className = "co-label";
    changeLabel.htmlFor = "co-cash-change";
    changeLabel.textContent = "Prepare change for (₱)";
    const changeOpt = document.createElement("span");
    changeOpt.className = "co-label__opt";
    changeOpt.textContent = "(optional)";
    changeLabel.appendChild(changeOpt);

    const changeInput = document.createElement("input");
    changeInput.id = "co-cash-change";
    changeInput.type = "text";
    changeInput.inputMode = "numeric";
    changeInput.className = "co-input";
    changeInput.placeholder = "Leave blank for exact cash, or enter e.g. 500 or 1000";
    changeInput.value = formValues.cashChangeFor;
    changeInput.addEventListener("input", () => {
      formValues.cashChangeFor = changeInput.value;
      setFieldError("cashChangeFor", "");
      renderChangeChips(cartStore.getState().totals.total);
    });
    fieldRefs.cashChangeFor = changeInput;

    const changeChips = document.createElement("div");
    changeChips.className = "co-change-chips";
    refs.changeChipsHost = changeChips;

    const changeErr = document.createElement("div");
    errorRefs.cashChangeFor = changeErr;

    changeField.appendChild(changeLabel);
    changeField.appendChild(changeInput);
    changeField.appendChild(changeChips);
    changeField.appendChild(changeErr);
    changeBox.appendChild(changeField);
    payCard.appendChild(changeBox);

    form.appendChild(payCard);

    detachFieldBindings.push(
      bindAccessibleFieldValidation(fieldRefs.deliveryAddress, errorRefs.deliveryAddress, (val) =>
        validateDeliveryAddress(val, cartStore.getState().orderType)
      ),
      bindAccessibleFieldValidation(fieldRefs.deliveryLandmark, errorRefs.deliveryLandmark, (val) =>
        validateDeliveryLandmark(val, cartStore.getState().orderType)
      ),
      bindAccessibleFieldValidation(fieldRefs.customerName, errorRefs.customerName, (val) =>
        validateCustomerName(val)
      ),
      bindAccessibleFieldValidation(fieldRefs.mobile, errorRefs.mobile, (val) =>
        validatePhilippineMobile(val)
      ),
      bindAccessibleFieldValidation(fieldRefs.orderNote, errorRefs.orderNote, (val) =>
        validateOrderNote(val)
      ),
      bindAccessibleFieldValidation(fieldRefs.cashChangeFor, errorRefs.cashChangeFor, (val) =>
        validateCashChangeFor(
          val,
          getFixedPaymentMethod(cartStore.getState().orderType),
          cartStore.getState().totals.total
        )
      )
    );

    const summaryCol = document.createElement("aside");
    summaryCol.className = "co-summary-col";
    summaryCol.setAttribute("aria-label", "Final order summary");

    const summaryCard = document.createElement("div");
    summaryCard.className = "co-summary";
    if (window.matchMedia("(max-width: 919.98px)").matches) {
      summaryCard.classList.add("is-collapsed");
    }

    const summaryToggle = document.createElement("button");
    summaryToggle.type = "button";
    summaryToggle.className = "co-summary__toggle";
    summaryToggle.setAttribute("aria-expanded", String(!summaryCard.classList.contains("is-collapsed")));

    const stLeft = document.createElement("span");
    stLeft.className = "co-summary__title-wrap";
    stLeft.appendChild(createIcon("ico-receipt", { size: 20 }));
    const stTitle = document.createElement("span");
    stTitle.className = "co-summary__title";
    stTitle.textContent = "Final Order Summary";
    stLeft.appendChild(stTitle);

    const stRight = document.createElement("span");
    stRight.className = "co-summary__right";
    const stCompact = document.createElement("span");
    stCompact.className = "co-ledger__val";
    refs.summaryCompactTotal = stCompact;
    const chev = createIcon("ico-chevron", { size: 18, className: "mb-icon co-summary__chev" });
    stRight.appendChild(stCompact);
    stRight.appendChild(chev);

    summaryToggle.appendChild(stLeft);
    summaryToggle.appendChild(stRight);
    summaryToggle.addEventListener("click", () => {
      if (window.matchMedia("(min-width: 920px)").matches) return;
      const collapsed = summaryCard.classList.toggle("is-collapsed");
      summaryToggle.setAttribute("aria-expanded", String(!collapsed));
    });
    summaryCard.appendChild(summaryToggle);

    const summaryBody = document.createElement("div");
    summaryBody.className = "co-summary__body";

    const branchBox = document.createElement("div");
    branchBox.className = "co-summary__branch";
    const brName = document.createElement("div");
    brName.className = "co-summary__branch-name";
    brName.textContent = activeBranch.name;
    const brAddr = document.createElement("div");
    brAddr.className = "co-summary__branch-addr";
    brAddr.textContent = activeBranch.address;
    const modePills = document.createElement("div");
    modePills.className = "co-summary__mode-row";
    refs.summaryModePills = modePills;
    branchBox.appendChild(brName);
    branchBox.appendChild(brAddr);
    branchBox.appendChild(modePills);
    summaryBody.appendChild(branchBox);

    const itemsHead = document.createElement("div");
    itemsHead.className = "co-summary__items-head";
    const itemsTitle = document.createElement("span");
    itemsTitle.className = "co-summary__items-title";
    itemsTitle.textContent = "Items";
    const editLink = document.createElement("a");
    editLink.className = "co-summary__edit-cart";
    editLink.href = "/cart";
    editLink.textContent = "Edit cart";
    itemsHead.appendChild(itemsTitle);
    itemsHead.appendChild(editLink);
    summaryBody.appendChild(itemsHead);

    const itemsHost = document.createElement("div");
    itemsHost.className = "co-summary__items";
    refs.summaryItemsHost = itemsHost;
    summaryBody.appendChild(itemsHost);

    const ledgerHost = document.createElement("div");
    ledgerHost.className = "co-ledger";
    refs.summaryLedgerHost = ledgerHost;
    summaryBody.appendChild(ledgerHost);

    summaryCard.appendChild(summaryBody);

    const desktopCta = document.createElement("div");
    desktopCta.className = "co-desktop-cta";
    const desktopSubmitBtn = document.createElement("button");
    desktopSubmitBtn.type = "button";
    desktopSubmitBtn.className = "mb-btn mb-btn--primary";
    desktopSubmitBtn.addEventListener("click", handleSubmit);
    refs.desktopSubmitBtn = desktopSubmitBtn;
    desktopCta.appendChild(desktopSubmitBtn);
    summaryCard.appendChild(desktopCta);

    summaryCol.appendChild(summaryCard);

    layout.appendChild(form);
    layout.appendChild(summaryCol);
    mainEl.appendChild(layout);

    mobileBarEl = document.createElement("div");
    mobileBarEl.className = "co-mobile-bar";
    mobileBarEl.setAttribute("role", "region");
    mobileBarEl.setAttribute("aria-label", "Place order");

    const mobMeta = document.createElement("div");
    mobMeta.className = "co-mobile-bar__meta";
    const mobLbl = document.createElement("span");
    mobLbl.className = "co-mobile-bar__label";
    refs.mobileCountLabel = mobLbl;
    const mobTotal = document.createElement("span");
    mobTotal.className = "co-mobile-bar__total";
    refs.mobileTotalEl = mobTotal;
    mobMeta.appendChild(mobLbl);
    mobMeta.appendChild(mobTotal);

    const mobSubmitBtn = document.createElement("button");
    mobSubmitBtn.type = "button";
    mobSubmitBtn.className = "mb-btn mb-btn--primary co-mobile-bar__cta";
    mobSubmitBtn.addEventListener("click", handleSubmit);
    refs.mobileSubmitBtn = mobSubmitBtn;

    mobileBarEl.appendChild(mobMeta);
    mobileBarEl.appendChild(mobSubmitBtn);
    container.appendChild(mobileBarEl);

    syncModeAndPaymentUI(state, false);
    updateSummaryUI(state);
  };

  const buildHeader = () => {
    detachHeader();
    detachHeader = mountCustomerHeader(headerSlot, {
      activeRoute: "checkout",
      branch: activeBranch,
      branches,
      cartStore,
      onBranchSwitched: (nextBranch) => {
        clearIdempotencyKey();
        showToast(`Switched to ${nextBranch.name}`);
        loadBranchAndBuild(nextBranch.id);
      }
    });
  };

  const hydratePersistedPromo = async () => {
    const st = cartStore.getState();
    if (!st.promoCode || st.totals.subtotal <= 0) {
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
      } else if (res && res.valid === false) {
        cartStore.clearPromo();
        if (res.message) showToast(res.message);
      }
    } catch {}
  };

  const loadBranchAndBuild = async (targetBranchId) => {
    renderLoading();
    try {
      const [branchList, menuData] = await Promise.all([
        fetchBranches(),
        fetchBranchMenu(targetBranchId)
      ]);
      if (disposed) return;

      branches = branchList;
      activeBranch = menuData.branch;
      buildHeader();
      cartStore.setCatalog(activeBranch, menuData.items || []);
      await hydratePersistedPromo();
      if (disposed) return;

      const state = cartStore.getState();
      lastCartFingerprint = buildCartFingerprint(state);
      idempotencyKey = readOrCreateIdempotencyKey(lastCartFingerprint);

      if (!state.items.length) {
        renderEmptyState();
        return;
      }

      buildCheckoutForm(state);
    } catch (err) {
      if (disposed) return;
      buildHeader();
      renderErrorState(err?.message);
    }
  };

  unsubStore = cartStore.subscribe((snap) => {
    if (disposed) return;
    const nextFp = buildCartFingerprint(snap);
    if (lastCartFingerprint && nextFp !== lastCartFingerprint) {
      lastCartFingerprint = nextFp;
      clearIdempotencyKey();
      idempotencyKey = readOrCreateIdempotencyKey(nextFp);
    }

    if (!activeBranch) return;
    if (!snap.items.length) {
      if (formBuilt) renderEmptyState();
      return;
    }

    if (!formBuilt) {
      buildCheckoutForm(snap);
      return;
    }

    syncModeAndPaymentUI(snap, false);
    updateSummaryUI(snap);
  });

  await loadBranchAndBuild(initialBranchId);

  return cleanup;
}

registerPageController("checkout", { mount: mountCheckoutPage });
initCustomerRouter();
