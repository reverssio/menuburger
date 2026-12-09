import {
  BRANCH_STORAGE_KEY,
  BROADCAST_CHANNEL_NAME,
  CART_SCHEMA_VERSION,
  CART_STORAGE_KEY,
  DEFAULT_ORDER_TYPE,
  MAX_ORDER_NOTE_LENGTH,
  MAX_QTY,
  MAX_SAVED_ORDER_TOKENS,
  MAX_SPECIAL_REQUEST_LENGTH,
  MIN_QTY,
  ORDER_TOKENS_STORAGE_KEY,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_PICKUP,
  PAYMENT_METHOD_CASH,
  PAYMENT_METHOD_COUNTER,
  PREFS_STORAGE_KEY,
  UNDO_WINDOW_MS
} from "/shared/config.js";
import { computeOrderPricing, normalizePromoCode } from "/shared/discounts.js";

function safeStorageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeStorageRemove(key) {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getSelectedBranchId() {
  const raw = safeStorageGet(BRANCH_STORAGE_KEY);
  return typeof raw === "string" && /^[a-z0-9_-]+$/.test(raw.trim()) ? raw.trim() : null;
}

export function setSelectedBranchId(branchId) {
  if (!branchId) return safeStorageRemove(BRANCH_STORAGE_KEY);
  return safeStorageSet(BRANCH_STORAGE_KEY, String(branchId).trim());
}

export function getSavedOrderTokens() {
  const raw = safeStorageGet(ORDER_TOKENS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry.orderNumber === "string" && typeof entry.trackingToken === "string")
      .slice(0, MAX_SAVED_ORDER_TOKENS);
  } catch {
    return [];
  }
}

export function saveOrderToken(orderNumber, trackingToken) {
  if (!orderNumber || !trackingToken) return;
  const current = getSavedOrderTokens().filter((e) => e.orderNumber !== orderNumber);
  current.unshift({
    orderNumber: String(orderNumber),
    trackingToken: String(trackingToken),
    savedAt: new Date().toISOString()
  });
  safeStorageSet(ORDER_TOKENS_STORAGE_KEY, JSON.stringify(current.slice(0, MAX_SAVED_ORDER_TOKENS)));
}

export function getSavedCustomerPrefs() {
  const raw = safeStorageGet(PREFS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCustomerPrefs(prefs) {
  const next = {
    customerName: typeof prefs.customerName === "string" ? prefs.customerName.trim().slice(0, 40) : "",
    mobile: typeof prefs.mobile === "string" ? prefs.mobile.trim().slice(0, 20) : "",
    deliveryAddress: typeof prefs.deliveryAddress === "string" ? prefs.deliveryAddress.trim().slice(0, 240) : "",
    deliveryLandmark: typeof prefs.deliveryLandmark === "string" ? prefs.deliveryLandmark.trim().slice(0, 120) : ""
  };
  safeStorageSet(PREFS_STORAGE_KEY, JSON.stringify(next));
}

export function clearSavedCustomerPrefs() {
  safeStorageRemove(PREFS_STORAGE_KEY);
}

export function buildLineKey({ productId, variantId = "", excludedOptions = [], specialRequest = "" }) {
  const normEx = Array.isArray(excludedOptions)
    ? [...new Set(excludedOptions.map((s) => String(s).trim()).filter(Boolean))].sort()
    : [];
  const normReq = typeof specialRequest === "string" ? specialRequest.trim().toLowerCase() : "";
  return [
    String(productId || ""),
    String(variantId || ""),
    normEx.join(","),
    normReq
  ].join("|");
}

function defaultRawCart() {
  return {
    version: CART_SCHEMA_VERSION,
    branchId: getSelectedBranchId(),
    items: [],
    promoCode: "",
    seniorPwdType: "",
    orderNote: "",
    orderType: DEFAULT_ORDER_TYPE,
    paymentMethod: PAYMENT_METHOD_CASH
  };
}

function sanitizeRawCart(input) {
  const base = defaultRawCart();
  if (!input || typeof input !== "object") return base;
  const branchId = typeof input.branchId === "string" && /^[a-z0-9_-]+$/.test(input.branchId) ? input.branchId : base.branchId;
  const orderType = input.orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP;
  let paymentMethod = input.paymentMethod === PAYMENT_METHOD_COUNTER ? PAYMENT_METHOD_COUNTER : PAYMENT_METHOD_CASH;
  if (orderType === ORDER_TYPE_DELIVERY) paymentMethod = PAYMENT_METHOD_CASH;

  const seen = new Map();
  if (Array.isArray(input.items)) {
    for (const raw of input.items) {
      if (!raw || typeof raw !== "object" || typeof raw.productId !== "string" || !raw.productId.trim()) continue;
      const productId = raw.productId.trim();
      const variantId = typeof raw.variantId === "string" ? raw.variantId.trim() : "";
      const excludedOptions = Array.isArray(raw.excludedOptions)
        ? [...new Set(raw.excludedOptions.map((s) => String(s).trim()).filter(Boolean))].sort()
        : [];
      const specialRequest = typeof raw.specialRequest === "string"
        ? raw.specialRequest.trim().slice(0, MAX_SPECIAL_REQUEST_LENGTH)
        : "";
      const qtyNum = Math.trunc(Number(raw.qty) || 0);
      if (qtyNum < MIN_QTY) continue;
      const lineKey = buildLineKey({ productId, variantId, excludedOptions, specialRequest });
      const prev = seen.get(lineKey);
      if (prev) {
        prev.qty = Math.min(MAX_QTY, prev.qty + qtyNum);
      } else {
        seen.set(lineKey, {
          lineKey,
          productId,
          variantId,
          excludedOptions,
          specialRequest,
          qty: Math.min(MAX_QTY, qtyNum)
        });
      }
    }
  }

  return {
    version: CART_SCHEMA_VERSION,
    branchId,
    items: Array.from(seen.values()),
    promoCode: normalizePromoCode(input.promoCode || ""),
    seniorPwdType: input.seniorPwdType === "senior" || input.seniorPwdType === "pwd" ? input.seniorPwdType : "",
    orderNote: typeof input.orderNote === "string" ? input.orderNote.trim().slice(0, MAX_ORDER_NOTE_LENGTH) : "",
    orderType,
    paymentMethod
  };
}

let singletonStore = null;

export function getCartStore() {
  if (singletonStore) return singletonStore;

  let raw = loadFromStorage();
  let storageBlocked = false;
  let catalogBranch = null;
  let catalogItems = new Map();
  let validatedPromoRule = null;
  let droppedNotice = null;
  let undoRecord = null;
  let undoTimer = null;
  const listeners = new Set();

  let bc = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      bc.onmessage = (ev) => {
        if (ev?.data?.type === "cart-updated") {
          raw = loadFromStorage();
          notify();
        }
      };
    } catch {
      bc = null;
    }
  }

  if (typeof window !== "undefined") {
    window.addEventListener("storage", (ev) => {
      if (ev.key === CART_STORAGE_KEY || ev.key === BRANCH_STORAGE_KEY) {
        raw = loadFromStorage();
        notify();
      }
    });
  }

  function loadFromStorage() {
    const str = safeStorageGet(CART_STORAGE_KEY);
    if (!str) return defaultRawCart();
    try {
      return sanitizeRawCart(JSON.parse(str));
    } catch {
      return defaultRawCart();
    }
  }

  function persist() {
    const ok = safeStorageSet(CART_STORAGE_KEY, JSON.stringify(raw));
    storageBlocked = !ok;
    if (bc) {
      try {
        bc.postMessage({ type: "cart-updated" });
      } catch {}
    }
  }

  function hydrate() {
    const hasCatalog = catalogItems.size > 0;
    const lines = [];
    let itemCount = 0;
    let subtotal = 0;

    for (const entry of raw.items) {
      itemCount += entry.qty;
      const product = catalogItems.get(entry.productId) || null;
      if (!product) {
        lines.push({
          ...entry,
          product: null,
          name: entry.productId,
          unitPrice: 0,
          lineTotal: 0,
          variantLabel: entry.variantId || "",
          excludedLabels: entry.excludedOptions,
          unavailable: hasCatalog
        });
        continue;
      }

      let unitPrice = Number(product.price) || 0;
      let variantLabel = "";
      if (Array.isArray(product.variants) && product.variants.length > 0) {
        const matched =
          product.variants.find((v) => v.id === entry.variantId) ||
          product.variants.find((v) => v.isDefault) ||
          product.variants[0];
        if (matched) {
          unitPrice = Number(matched.price) || 0;
          variantLabel = matched.label;
        }
      }

      const optionMap = new Map((product.options || []).map((o) => [o.id, o.label]));
      const excludedLabels = entry.excludedOptions.map((k) => optionMap.get(k) || k);
      const lineTotal = unitPrice * entry.qty;
      subtotal += lineTotal;

      lines.push({
        ...entry,
        product,
        name: product.name,
        unitPrice,
        lineTotal,
        variantLabel,
        excludedLabels,
        unavailable: !product.available || Boolean(product.soldOut)
      });
    }

    const deliveryFeePhp =
      raw.orderType === ORDER_TYPE_DELIVERY ? Number(catalogBranch?.deliveryFeePhp || 0) : 0;

    const pricing = computeOrderPricing({
      subtotal,
      deliveryFeePhp,
      promo: validatedPromoRule,
      promoCode: raw.promoCode,
      seniorPwdType: raw.seniorPwdType,
      branchId: raw.branchId
    });

    return {
      branchId: raw.branchId,
      branch: catalogBranch,
      items: lines,
      orderType: raw.orderType,
      paymentMethod: raw.orderType === ORDER_TYPE_DELIVERY ? PAYMENT_METHOD_CASH : raw.paymentMethod,
      promoCode: raw.promoCode,
      seniorPwdType: raw.seniorPwdType,
      orderNote: raw.orderNote,
      storageBlocked,
      droppedNotice,
      undoRecord: undoRecord ? { ...undoRecord } : null,
      totals: {
        itemCount,
        lineCount: lines.length,
        ...pricing
      }
    };
  }

  function notify() {
    const snap = hydrate();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {}
    }
  }

  function setCatalog(branch, itemsList) {
    catalogBranch = branch || null;
    catalogItems = new Map((itemsList || []).map((item) => [item.id, item]));

    if (branch && raw.branchId && raw.branchId !== branch.id && raw.items.length === 0) {
      raw.branchId = branch.id;
      persist();
    } else if (branch && !raw.branchId) {
      raw.branchId = branch.id;
      persist();
    }

    if (catalogItems.size > 0 && raw.items.length > 0 && (!branch || raw.branchId === branch.id)) {
      const kept = [];
      let droppedCount = 0;
      for (const entry of raw.items) {
        const prod = catalogItems.get(entry.productId);
        if (!prod || !prod.available || prod.soldOut) {
          droppedCount += 1;
        } else {
          kept.push(entry);
        }
      }
      if (droppedCount > 0) {
        raw.items = kept;
        droppedNotice =
          droppedCount === 1
            ? "1 unavailable item was removed from your cart."
            : `${droppedCount} unavailable items were removed from your cart.`;
        persist();
      }
    }
    notify();
  }

  function addItem({ productId, variantId = "", excludedOptions = [], specialRequest = "", qty = 1, branchId = null }) {
    const activeBranch = branchId || raw.branchId || getSelectedBranchId();
    if (activeBranch && !raw.branchId) {
      raw.branchId = activeBranch;
    }
    const cleanQty = Math.max(MIN_QTY, Math.min(MAX_QTY, Math.trunc(Number(qty) || 1)));
    const cleanEx = Array.isArray(excludedOptions)
      ? [...new Set(excludedOptions.map((s) => String(s).trim()).filter(Boolean))].sort()
      : [];
    const cleanReq = typeof specialRequest === "string" ? specialRequest.trim().slice(0, MAX_SPECIAL_REQUEST_LENGTH) : "";
    const lineKey = buildLineKey({ productId, variantId, excludedOptions: cleanEx, specialRequest: cleanReq });

    const existing = raw.items.find((i) => i.lineKey === lineKey);
    let capped = false;
    if (existing) {
      const nextQty = existing.qty + cleanQty;
      if (nextQty > MAX_QTY) {
        existing.qty = MAX_QTY;
        capped = true;
      } else {
        existing.qty = nextQty;
      }
    } else {
      raw.items.push({
        lineKey,
        productId,
        variantId,
        excludedOptions: cleanEx,
        specialRequest: cleanReq,
        qty: cleanQty
      });
    }
    persist();
    notify();
    return { lineKey, capped };
  }

  function updateQuantity(lineKey, nextQty) {
    const idx = raw.items.findIndex((i) => i.lineKey === lineKey);
    if (idx < 0) return { capped: false };
    const clean = Math.trunc(Number(nextQty) || 0);
    if (clean < MIN_QTY) {
      removeItem(lineKey);
      return { capped: false, removed: true };
    }
    const capped = clean > MAX_QTY;
    raw.items[idx].qty = Math.min(MAX_QTY, clean);
    persist();
    notify();
    return { capped };
  }

  function replaceItem(oldLineKey, nextSpec) {
    const idx = raw.items.findIndex((i) => i.lineKey === oldLineKey);
    if (idx < 0) return addItem(nextSpec);
    const oldItem = raw.items[idx];
    const cleanEx = Array.isArray(nextSpec.excludedOptions)
      ? [...new Set(nextSpec.excludedOptions.map((s) => String(s).trim()).filter(Boolean))].sort()
      : [];
    const cleanReq = typeof nextSpec.specialRequest === "string"
      ? nextSpec.specialRequest.trim().slice(0, MAX_SPECIAL_REQUEST_LENGTH)
      : "";
    const variantId = typeof nextSpec.variantId === "string" ? nextSpec.variantId : "";
    const qty = Math.max(MIN_QTY, Math.min(MAX_QTY, Math.trunc(Number(nextSpec.qty || oldItem.qty) || 1)));
    const newKey = buildLineKey({
      productId: oldItem.productId,
      variantId,
      excludedOptions: cleanEx,
      specialRequest: cleanReq
    });

    raw.items.splice(idx, 1);
    const mergeTarget = raw.items.find((i) => i.lineKey === newKey);
    if (mergeTarget) {
      mergeTarget.qty = Math.min(MAX_QTY, mergeTarget.qty + qty);
    } else {
      raw.items.splice(idx, 0, {
        lineKey: newKey,
        productId: oldItem.productId,
        variantId,
        excludedOptions: cleanEx,
        specialRequest: cleanReq,
        qty
      });
    }
    persist();
    notify();
    return { lineKey: newKey };
  }

  function removeItem(lineKey) {
    const idx = raw.items.findIndex((i) => i.lineKey === lineKey);
    if (idx < 0) return null;
    const [removed] = raw.items.splice(idx, 1);
    const prod = catalogItems.get(removed.productId);
    undoRecord = {
      item: { ...removed },
      index: idx,
      name: prod?.name || "Item",
      expiresAt: Date.now() + UNDO_WINDOW_MS
    };
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoRecord = null;
      notify();
    }, UNDO_WINDOW_MS);
    persist();
    notify();
    return undoRecord;
  }

  function undoRemove() {
    if (!undoRecord) return false;
    const { item, index } = undoRecord;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = null;
    undoRecord = null;
    const exists = raw.items.find((i) => i.lineKey === item.lineKey);
    if (exists) {
      exists.qty = Math.min(MAX_QTY, exists.qty + item.qty);
    } else {
      raw.items.splice(Math.min(index, raw.items.length), 0, item);
    }
    persist();
    notify();
    return true;
  }

  function switchBranch(nextBranchId, { clearCart = false } = {}) {
    setSelectedBranchId(nextBranchId);
    if (clearCart || raw.branchId !== nextBranchId) {
      raw.items = [];
      raw.promoCode = "";
      validatedPromoRule = null;
    }
    raw.branchId = nextBranchId;
    persist();
    notify();
  }

  function setOrderType(orderType) {
    raw.orderType = orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP;
    if (raw.orderType === ORDER_TYPE_DELIVERY) {
      raw.paymentMethod = PAYMENT_METHOD_CASH;
    }
    persist();
    notify();
  }

  function setPaymentMethod(paymentMethod) {
    if (raw.orderType === ORDER_TYPE_DELIVERY) {
      raw.paymentMethod = PAYMENT_METHOD_CASH;
    } else {
      raw.paymentMethod = paymentMethod === PAYMENT_METHOD_COUNTER ? PAYMENT_METHOD_COUNTER : PAYMENT_METHOD_CASH;
    }
    persist();
    notify();
  }

  function setOrderNote(note) {
    raw.orderNote = typeof note === "string" ? note.trim().slice(0, MAX_ORDER_NOTE_LENGTH) : "";
    persist();
    notify();
  }

  function applyValidatedPromo(code, promoObj) {
    raw.promoCode = normalizePromoCode(code || "");
    validatedPromoRule = promoObj || null;
    if (raw.promoCode) raw.seniorPwdType = "";
    persist();
    notify();
  }

  function clearPromo() {
    raw.promoCode = "";
    validatedPromoRule = null;
    persist();
    notify();
  }

  function setSeniorPwdType(type) {
    raw.seniorPwdType = type === "senior" || type === "pwd" ? type : "";
    if (raw.seniorPwdType) {
      raw.promoCode = "";
      validatedPromoRule = null;
    }
    persist();
    notify();
  }

  function clearDroppedNotice() {
    droppedNotice = null;
    notify();
  }

  function clearCart({ keepBranch = true } = {}) {
    raw = {
      ...defaultRawCart(),
      branchId: keepBranch ? raw.branchId : null
    };
    validatedPromoRule = null;
    undoRecord = null;
    persist();
    notify();
  }

  function syncFromStorage() {
    raw = loadFromStorage();
    notify();
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  singletonStore = {
    getState: hydrate,
    subscribe,
    setCatalog,
    addItem,
    updateQuantity,
    replaceItem,
    removeItem,
    undoRemove,
    switchBranch,
    setOrderType,
    setPaymentMethod,
    setOrderNote,
    applyValidatedPromo,
    clearPromo,
    setSeniorPwdType,
    clearDroppedNotice,
    clearCart,
    syncFromStorage
  };
  return singletonStore;
}
