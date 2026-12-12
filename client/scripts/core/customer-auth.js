import {
  BRANCH_STORAGE_KEY,
  BROADCAST_CHANNEL_NAME,
  CART_STORAGE_KEY,
  CUSTOMER_CACHE_ORDERS_KEY,
  CUSTOMER_PROFILE_CACHE_KEY,
  CUSTOMER_UI_PREFS_KEY,
  ORDER_TOKENS_STORAGE_KEY,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_PICKUP,
  PREFS_STORAGE_KEY
} from "/shared/config.js";
import { requestJson } from "./api.js";

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

function safeRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

function readJsonStorage(key, fallback) {
  const raw = safeGet(key);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

const state = {
  initialized: false,
  loading: true,
  authenticated: false,
  customer: readJsonStorage(CUSTOMER_PROFILE_CACHE_KEY, null),
  csrfToken: null
};

const listeners = new Set();
let initPromise = null;
let bc = null;

function applyMotionPrefToDom(pref) {
  if (typeof document === "undefined") return;
  const valid = ["system", "reduce", "no-preference"].includes(pref) ? pref : "system";
  document.documentElement.dataset.motionPref = valid;
}

export function getUiPrefs() {
  const saved = readJsonStorage(CUSTOMER_UI_PREFS_KEY, {});
  return {
    motionPref: ["system", "reduce", "no-preference"].includes(saved?.motionPref) ? saved.motionPref : "system",
    defaultServiceMode: saved?.defaultServiceMode === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP
  };
}

export function saveUiPrefs(patchObj) {
  const current = getUiPrefs();
  const next = {
    motionPref: ["system", "reduce", "no-preference"].includes(patchObj?.motionPref)
      ? patchObj.motionPref
      : current.motionPref,
    defaultServiceMode:
      patchObj?.defaultServiceMode === ORDER_TYPE_DELIVERY
        ? ORDER_TYPE_DELIVERY
        : patchObj?.defaultServiceMode === ORDER_TYPE_PICKUP
          ? ORDER_TYPE_PICKUP
          : current.defaultServiceMode
  };
  safeSet(CUSTOMER_UI_PREFS_KEY, JSON.stringify(next));
  applyMotionPrefToDom(next.motionPref);
  return next;
}

if (typeof document !== "undefined") {
  applyMotionPrefToDom(getUiPrefs().motionPref);
}

function notify() {
  const snap = getCustomerAuthState();
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch {}
  }
}

function broadcastAuthChange() {
  if (bc) {
    try {
      bc.postMessage({ type: "customer-auth-changed" });
    } catch {}
  }
}

if (typeof BroadcastChannel !== "undefined") {
  try {
    bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.onmessage = (ev) => {
      if (ev?.data?.type === "customer-auth-changed") {
        refreshCustomerAuth();
      }
    };
  } catch {
    bc = null;
  }
}

function setSessionState({ authenticated, customer, csrfToken }) {
  state.initialized = true;
  state.loading = false;
  state.authenticated = Boolean(authenticated && customer);
  state.customer = state.authenticated ? customer : null;
  state.csrfToken = state.authenticated ? csrfToken || null : null;

  if (state.authenticated && customer) {
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(customer));
    if (customer.reducedMotionPref) {
      saveUiPrefs({
        motionPref: customer.reducedMotionPref,
        defaultServiceMode: customer.preferredServiceMode || ORDER_TYPE_PICKUP
      });
    }
  } else {
    safeRemove(CUSTOMER_PROFILE_CACHE_KEY);
    safeRemove(CUSTOMER_CACHE_ORDERS_KEY);
  }
  notify();
}

export function getCustomerAuthState() {
  return {
    initialized: state.initialized,
    loading: state.loading,
    authenticated: state.authenticated,
    customer: state.customer ? { ...state.customer } : null,
    csrfToken: state.csrfToken
  };
}

export function getCustomerCsrfToken() {
  return state.csrfToken || "";
}

export function subscribeCustomerAuth(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function refreshCustomerAuth() {
  try {
    const res = await requestJson("/api/customer/auth/me");
    setSessionState({
      authenticated: Boolean(res?.authenticated),
      customer: res?.customer || null,
      csrfToken: res?.csrfToken || null
    });
  } catch {
    state.initialized = true;
    state.loading = false;
    notify();
  }
  return getCustomerAuthState();
}

export async function initCustomerAuth() {
  if (state.initialized && !state.loading) return getCustomerAuthState();
  if (!initPromise) {
    initPromise = refreshCustomerAuth().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

async function ensureCsrfToken() {
  if (state.csrfToken) return state.csrfToken;
  await refreshCustomerAuth();
  return state.csrfToken || "";
}

function authHeaders(csrf) {
  return csrf ? { "X-CSRF-Token": csrf } : {};
}

export async function fetchAuthProviders() {
  return requestJson("/api/customer/auth/providers");
}

export async function customerSignUp({ fullName, email, contactNumber = "", password }) {
  const res = await requestJson("/api/customer/auth/signup", {
    method: "POST",
    body: JSON.stringify({ fullName, email, contactNumber, password })
  });
  if (res?.authenticated && res?.customer) {
    setSessionState({
      authenticated: true,
      customer: res.customer,
      csrfToken: res.csrfToken
    });
    broadcastAuthChange();
  }
  return res;
}

export async function customerSignIn({ email, password }) {
  const res = await requestJson("/api/customer/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  if (res?.ok && res?.customer) {
    setSessionState({
      authenticated: true,
      customer: res.customer,
      csrfToken: res.csrfToken
    });
    broadcastAuthChange();
  }
  return res;
}

export async function customerSignOut() {
  const csrf = await ensureCsrfToken();
  try {
    await requestJson("/api/customer/auth/logout", {
      method: "POST",
      headers: authHeaders(csrf)
    });
  } catch {}
  safeRemove(PREFS_STORAGE_KEY);
  safeRemove(ORDER_TOKENS_STORAGE_KEY);
  setSessionState({ authenticated: false, customer: null, csrfToken: null });
  broadcastAuthChange();
  return { ok: true };
}

export async function customerSignOutAll() {
  const csrf = await ensureCsrfToken();
  try {
    await requestJson("/api/customer/auth/logout-all", {
      method: "POST",
      headers: authHeaders(csrf)
    });
  } catch {}
  safeRemove(PREFS_STORAGE_KEY);
  safeRemove(ORDER_TOKENS_STORAGE_KEY);
  setSessionState({ authenticated: false, customer: null, csrfToken: null });
  broadcastAuthChange();
  return { ok: true };
}

export async function customerResendVerification(email) {
  return requestJson("/api/customer/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email })
  });
}

export async function customerForgotPassword(email) {
  return requestJson("/api/customer/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email })
  });
}

export async function customerVerifyCallback(payload) {
  const res = await requestJson("/api/customer/auth/verify-callback", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  if (res?.ok && res?.customer && res?.csrfToken) {
    setSessionState({
      authenticated: true,
      customer: res.customer,
      csrfToken: res.csrfToken
    });
    broadcastAuthChange();
  }
  return res;
}

export async function customerResetPassword(payload) {
  const isRecovery = Boolean(payload?.recovery);
  const headers = isRecovery ? {} : authHeaders(await ensureCsrfToken());
  const body = isRecovery
    ? { newPassword: payload.newPassword }
    : { currentPassword: payload.currentPassword, newPassword: payload.newPassword };
  const res = await requestJson("/api/customer/auth/reset-password", {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  if (res?.csrfToken) {
    state.csrfToken = res.csrfToken;
    notify();
  } else if (res?.reauthRequired) {
    setSessionState({ authenticated: false, customer: null, csrfToken: null });
    broadcastAuthChange();
  }
  return res;
}

export async function fetchCustomerProfile() {
  const res = await requestJson("/api/customer/profile");
  if (res?.ok && res?.customer) {
    state.customer = res.customer;
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(res.customer));
    notify();
  }
  return res;
}

export async function updateCustomerProfile(patchObj) {
  const csrf = await ensureCsrfToken();
  const res = await requestJson("/api/customer/profile", {
    method: "PATCH",
    headers: authHeaders(csrf),
    body: JSON.stringify(patchObj)
  });
  if (res?.ok && res?.customer) {
    state.customer = res.customer;
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(res.customer));
    if (res.customer.reducedMotionPref || res.customer.preferredServiceMode) {
      saveUiPrefs({
        motionPref: res.customer.reducedMotionPref,
        defaultServiceMode: res.customer.preferredServiceMode
      });
    }
    notify();
  }
  return res;
}

export async function fetchServerCart() {
  return requestJson("/api/customer/cart");
}

export async function saveServerCart(payload) {
  if (!state.authenticated) return null;
  const csrf = await ensureCsrfToken();
  if (!csrf) return null;
  return requestJson("/api/customer/cart", {
    method: "PUT",
    headers: authHeaders(csrf),
    body: JSON.stringify(payload)
  });
}

export function getCachedCustomerOrders() {
  const data = readJsonStorage(CUSTOMER_CACHE_ORDERS_KEY, null);
  return Array.isArray(data?.orders) ? data.orders : [];
}

export function setCachedCustomerOrders(orders) {
  const cleaned = Array.isArray(orders)
    ? orders.slice(0, 50).map((o) => {
        if (!o || typeof o !== "object") return o;
        const copy = { ...o };
        delete copy.trackingToken;
        return copy;
      })
    : [];
  safeSet(
    CUSTOMER_CACHE_ORDERS_KEY,
    JSON.stringify({
      updatedAt: new Date().toISOString(),
      orders: cleaned
    })
  );
}

export async function fetchCustomerOrders() {
  const res = await requestJson("/api/customer/orders");
  if (res?.ok && Array.isArray(res.orders)) {
    setCachedCustomerOrders(res.orders);
  }
  return res;
}

export async function fetchCustomerOrder(orderNumber) {
  return requestJson(`/api/customer/orders/${encodeURIComponent(orderNumber)}`);
}

export async function cancelAccountOrder(orderNumber, reason = "Cancelled by customer") {
  const csrf = await ensureCsrfToken();
  const res = await requestJson(`/api/customer/orders/${encodeURIComponent(orderNumber)}/cancel`, {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({ reason })
  });
  if (res?.ok && res.order) {
    const cached = getCachedCustomerOrders();
    if (cached.length > 0) {
      const updated = cached.map((entry) =>
        entry.orderNumber === res.order.orderNumber ? res.order : entry
      );
      setCachedCustomerOrders(updated);
    }
  }
  return res;
}

export async function claimGuestOrders(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return { ok: true, claimed: 0 };
  const csrf = await ensureCsrfToken();
  return requestJson("/api/customer/orders/claim", {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({ tokens })
  });
}

export function clearAllLocalCustomerData() {
  safeRemove(CART_STORAGE_KEY);
  safeRemove(PREFS_STORAGE_KEY);
  safeRemove(ORDER_TOKENS_STORAGE_KEY);
  safeRemove(BRANCH_STORAGE_KEY);
  safeRemove(CUSTOMER_CACHE_ORDERS_KEY);
  safeRemove(CUSTOMER_UI_PREFS_KEY);
  safeRemove(CUSTOMER_PROFILE_CACHE_KEY);
  applyMotionPrefToDom("system");
}
