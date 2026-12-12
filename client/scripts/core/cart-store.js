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
  PREFS_STORAGE_KEY,
  UNDO_WINDOW_MS,
  getFixedPaymentMethod
} from "/shared/config.js";
import { computeOrderPricing, normalizePromoCode } from "/shared/discounts.js";
import { getCustomerAuthState, saveServerCart } from "./customer-auth.js";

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

export function clearSavedOrderTokens() {
  safeStorageRemove(ORDER_TOKENS_STORAGE_KEY);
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
    orderNote: "",
    orderType: DEFAULT_ORDER_TYPE,
    paymentMethod: getFixedPaymentMethod(DEFAULT_ORDER_TYPE),
    syncedCustomerId: null,
    dirtyGuest: false
  };
}

function itemsSignature(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  return items
    .map((item) => `${item.lineKey}=${item.qty}`)
    .sort()
    .join(";");
}

function sanitizeItemsArray(inputItems) {
  const seen = new Map();
  if (!Array.isArray(inputItems)) return [];
  for (const raw of inputItems) {
    if (!raw || typeof raw !== "object" || typeof raw.productId !== "string" || !raw.productId.trim()) continue;
    const productId = raw.productId.trim();
    const variantId = typeof raw.variantId === "string" ? raw.variantId.trim() : "";
    const excludedSource = Array.isArray(raw.excludedOptions)
      ? raw.excludedOptions
      : Array.isArray(raw.excluded)
        ? raw.excluded
        : [];
    const excludedOptions = [...new Set(excludedSource.map((s) => String(s).trim()).filter(Boolean))].sort();
    const rawNote = typeof raw.specialRequest === "string"
      ? raw.specialRequest
      : typeof raw.note === "string"
        ? raw.note
        : "";
    const specialRequest = rawNote.trim().slice(0, MAX_SPECIAL_REQUEST_LENGTH);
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
  return Array.from(seen.values());
}

function sanitizeRawCart(input) {
  const base = defaultRawCart();
  if (!input || typeof input !== "object") return base;
  const branchId = typeof input.branchId === "string" && /^[a-z0-9_-]+$/.test(input.branchId) ? input.branchId : base.branchId;
  const orderType = input.orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP;
  const paymentMethod = getFixedPaymentMethod(orderType);

  const syncedCustomerId = typeof input.syncedCustomerId === "string" && input.syncedCustomerId.trim()
    ? input.syncedCustomerId.trim().slice(0, 80)
    : null;
  const dirtyGuest = Boolean(input.dirtyGuest);

  return {
    version: CART_SCHEMA_VERSION,
    branchId,
    items: sanitizeItemsArray(input.items),
    promoCode: normalizePromoCode(input.promoCode || ""),
    orderNote: typeof input.orderNote === "string" ? input.orderNote.trim().slice(0, MAX_ORDER_NOTE_LENGTH) : "",
    orderType,
    paymentMethod,
    syncedCustomerId,
    dirtyGuest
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
  let serverSyncTimer = null;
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

  function scheduleServerSync() {
    const auth = getCustomerAuthState();
    if (!auth.authenticated) return;
    if (serverSyncTimer) clearTimeout(serverSyncTimer);
    serverSyncTimer = setTimeout(() => {
      serverSyncTimer = null;
      pushToServerNow();
    }, 450);
  }

  async function pushToServerNow() {
    const auth = getCustomerAuthState();
    if (!auth.authenticated) return;
    try {
      await saveServerCart({
        branchId: raw.branchId || null,
        items: raw.items.map((item) => ({
          lineId: item.lineKey,
          productId: item.productId,
          variantId: item.variantId || null,
          excluded: item.excludedOptions || [],
          note: item.specialRequest || "",
          qty: item.qty
        })),
        promoCode: raw.promoCode || "",
        orderNote: raw.orderNote || "",
        orderType: raw.orderType || ORDER_TYPE_PICKUP
      });
      if (auth.customer?.id) {
        raw.syncedCustomerId = auth.customer.id;
        raw.dirtyGuest = false;
        safeStorageSet(CART_STORAGE_KEY, JSON.stringify(raw));
      }
    } catch {}
  }

  function persist({ syncServer = true } = {}) {
    raw.paymentMethod = getFixedPaymentMethod(raw.orderType);
    if (syncServer) {
      const auth = getCustomerAuthState();
      if (auth.authenticated && auth.customer?.id) {
        raw.syncedCustomerId = auth.customer.id;
        raw.dirtyGuest = false;
      } else {
        raw.dirtyGuest = true;
      }
    }
    const ok = safeStorageSet(CART_STORAGE_KEY, JSON.stringify(raw));
    storageBlocked = !ok;
    if (bc) {
      try {
        bc.postMessage({ type: "cart-updated" });
      } catch {}
    }
    if (syncServer) scheduleServerSync();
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
          optionSummaries: entry.excludedOptions.map((k) => `No ${k}`),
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

      const optionMap = new Map((product.options || []).map((o) => [o.id, o]));
      const excludedLabels = [];
      const optionSummaries = [];
      for (const key of entry.excludedOptions) {
        const opt = optionMap.get(key);
        if (opt) {
          excludedLabels.push(opt.label);
          if (opt.summaryText) {
            optionSummaries.push(opt.summaryText);
          } else if (opt.group === "addin") {
            optionSummaries.push(`With ${opt.label.toLowerCase()}`);
          } else {
            optionSummaries.push(`No ${opt.label.toLowerCase()}`);
          }
        } else {
          excludedLabels.push(key);
          optionSummaries.push(`No ${key}`);
        }
      }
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
        optionSummaries,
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
      branchId: raw.branchId
    });

    return {
      branchId: raw.branchId,
      branch: catalogBranch,
      items: lines,
      orderType: raw.orderType,
      paymentMethod: getFixedPaymentMethod(raw.orderType),
      promoCode: raw.promoCode,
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
      persist({ syncServer: false });
    } else if (branch && !raw.branchId) {
      raw.branchId = branch.id;
      persist({ syncServer: false });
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

  function switchBranch(nextBranchId, { clearCart: shouldClear = false } = {}) {
    setSelectedBranchId(nextBranchId);
    if (shouldClear) {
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
    raw.paymentMethod = getFixedPaymentMethod(raw.orderType);
    persist();
    notify();
  }

  function setPaymentMethod() {
    raw.paymentMethod = getFixedPaymentMethod(raw.orderType);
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
    persist();
    notify();
  }

  function clearPromo() {
    raw.promoCode = "";
    validatedPromoRule = null;
    persist();
    notify();
  }

  function clearDroppedNotice() {
    droppedNotice = null;
    notify();
  }

  function clearCart({ keepBranch = true, syncServer = true } = {}) {
    raw = {
      ...defaultRawCart(),
      branchId: keepBranch ? raw.branchId : null
    };
    validatedPromoRule = null;
    undoRecord = null;
    persist({ syncServer });
    notify();
  }

  function applyServerCartSnapshot(serverCart) {
    if (!serverCart || typeof serverCart !== "object") return;
    const nextBranch = serverCart.branchId || raw.branchId || getSelectedBranchId();
    if (nextBranch) setSelectedBranchId(nextBranch);
    const auth = getCustomerAuthState();
    raw = sanitizeRawCart({
      branchId: nextBranch,
      items: serverCart.items || [],
      promoCode: serverCart.promoCode || "",
      orderNote: serverCart.orderNote || "",
      orderType: serverCart.orderType || ORDER_TYPE_PICKUP,
      syncedCustomerId: auth.customer?.id || null,
      dirtyGuest: false
    });
    validatedPromoRule = null;
    persist({ syncServer: false });
    notify();
  }

  function reconcileWithAccountCart(serverCart, { preferLocal = false } = {}) {
    const serverItems = sanitizeItemsArray(serverCart?.items || []);
    const localItems = raw.items || [];
    const auth = getCustomerAuthState();
    const currentCustomerId = auth.customer?.id || null;

    if (serverItems.length === 0 && localItems.length > 0) {
      raw.syncedCustomerId = currentCustomerId;
      raw.dirtyGuest = false;
      persist({ syncServer: false });
      pushToServerNow();
      return { action: "pushed-local", conflict: false };
    }
    if (localItems.length === 0 && serverItems.length > 0) {
      applyServerCartSnapshot(serverCart);
      return { action: "hydrated-server", conflict: false };
    }
    if (localItems.length === 0 && serverItems.length === 0) {
      if (serverCart?.branchId && !raw.branchId) {
        setSelectedBranchId(serverCart.branchId);
        raw.branchId = serverCart.branchId;
      }
      raw.syncedCustomerId = currentCustomerId;
      raw.dirtyGuest = false;
      persist({ syncServer: false });
      notify();
      return { action: "empty", conflict: false };
    }

    const localBranch = raw.branchId || getSelectedBranchId();
    const serverBranch = serverCart?.branchId || null;
    const sameAccount = Boolean(currentCustomerId && raw.syncedCustomerId && raw.syncedCustomerId === currentCustomerId);

    if (sameAccount && !raw.dirtyGuest) {
      applyServerCartSnapshot(serverCart);
      return { action: "hydrated-same-account", conflict: false };
    }

    if (
      (!localBranch || !serverBranch || localBranch === serverBranch) &&
      itemsSignature(serverItems) === itemsSignature(localItems)
    ) {
      applyServerCartSnapshot({
        ...serverCart,
        branchId: localBranch || serverBranch,
        promoCode: raw.promoCode || serverCart?.promoCode || "",
        orderNote: raw.orderNote || serverCart?.orderNote || ""
      });
      return { action: "matched-existing", conflict: false };
    }

    if (!localBranch || !serverBranch || localBranch === serverBranch) {
      const mergedMap = new Map();
      if (sameAccount) {
        for (const item of serverItems) {
          mergedMap.set(item.lineKey, { ...item });
        }
        for (const item of localItems) {
          mergedMap.set(item.lineKey, { ...item });
        }
      } else {
        for (const item of [...serverItems, ...localItems]) {
          const prev = mergedMap.get(item.lineKey);
          if (prev) {
            prev.qty = Math.min(MAX_QTY, prev.qty + item.qty);
          } else {
            mergedMap.set(item.lineKey, { ...item });
          }
        }
      }
      raw.branchId = localBranch || serverBranch;
      if (raw.branchId) setSelectedBranchId(raw.branchId);
      raw.items = Array.from(mergedMap.values());
      if (!raw.promoCode && serverCart?.promoCode) {
        raw.promoCode = normalizePromoCode(serverCart.promoCode);
      }
      if (!raw.orderNote && serverCart?.orderNote) {
        raw.orderNote = String(serverCart.orderNote).trim().slice(0, MAX_ORDER_NOTE_LENGTH);
      }
      raw.syncedCustomerId = currentCustomerId;
      raw.dirtyGuest = false;
      persist({ syncServer: false });
      pushToServerNow();
      notify();
      return { action: "merged", conflict: false };
    }

    if (preferLocal) {
      raw.syncedCustomerId = currentCustomerId;
      raw.dirtyGuest = false;
      persist({ syncServer: false });
      pushToServerNow();
      return { action: "kept-local", conflict: false };
    }

    return {
      action: "conflict",
      conflict: true,
      localBranchId: localBranch,
      localCount: localItems.reduce((s, i) => s + i.qty, 0),
      serverBranchId: serverBranch,
      serverCount: serverItems.reduce((s, i) => s + i.qty, 0),
      serverCart
    };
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
    clearDroppedNotice,
    clearCart,
    syncFromStorage,
    applyServerCartSnapshot,
    reconcileWithAccountCart,
    pushToServerNow
  };
  return singletonStore;
}
