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
import { isThemeTransitionActive, runThemeTransition, triggerCrossTabThemeFade } from "./theme-transition.js";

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
const uiPrefsListeners = new Set();
let initPromise = null;
let bc = null;
let glassEngineMod = null;
let glassLoadPromise = null;
let glassGen = 0;

const VALID_THEME_PREFS = ["default", "liquid-glass", "dark"];
const VALID_MOTION_PREFS = ["system", "reduce", "no-preference"];

function normalizeThemePref(pref) {
  return VALID_THEME_PREFS.includes(pref) ? pref : "default";
}

function normalizeMotionPref(pref) {
  return VALID_MOTION_PREFS.includes(pref) ? pref : "system";
}

function upsertHeadMeta(name, content) {
  if (typeof document === "undefined" || !document.head) return;
  let el = document.querySelector(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", name);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function applyThemeMeta(theme) {
  if (typeof document === "undefined") return;
  const isDark = theme === "dark";
  let path = "";
  try {
    path = window.location.pathname || "";
  } catch {}
  const isLanding = path === "/" || path === "/index.html";
  upsertHeadMeta("color-scheme", isDark ? "dark" : "light");
  upsertHeadMeta("theme-color", isDark ? "#170c06" : (isLanding ? "#e8971c" : "#f6e6c8"));
}

let glassMediaWatchAttached = false;

function isMobileBottomNavViewport() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return Boolean(window.matchMedia("(max-width: 767px) and (min-height: 501px)").matches);
  } catch {
    return false;
  }
}

function isGlassSuppressedByMedia() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return Boolean(
      window.matchMedia("(forced-colors: active)").matches ||
      window.matchMedia("(prefers-reduced-transparency: reduce)").matches
    );
  } catch {
    return false;
  }
}

function ensureGlassMediaWatch() {
  if (glassMediaWatchAttached || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  glassMediaWatchAttached = true;
  const queries = [
    "(forced-colors: active)",
    "(prefers-reduced-transparency: reduce)",
    "(max-width: 767px) and (min-height: 501px)"
  ];
  for (const q of queries) {
    try {
      const mql = window.matchMedia(q);
      const onChange = () => {
        syncLiquidGlassForContainer();
      };
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", onChange);
      } else if (typeof mql.addListener === "function") {
        mql.addListener(onChange);
      }
    } catch {}
  }
}

function ensureLiquidGlassState(theme, container = null) {
  if (typeof document === "undefined") return;
  ensureGlassMediaWatch();
  let path = "";
  try {
    path = window.location.pathname || "";
  } catch {}
  const isLanding = path === "/" || path === "/index.html" || document.documentElement?.dataset?.mbNamespace === "landing";
  const shouldDisable = theme !== "liquid-glass" || isGlassSuppressedByMedia() || (isLanding && !isMobileBottomNavViewport());
  if (shouldDisable) {
    glassGen += 1;
    if (glassEngineMod) {
      try {
        glassEngineMod.destroyLiquidGlassEngine();
      } catch {}
    }
    return;
  }

  const gen = ++glassGen;
  const target = container || document;
  if (glassEngineMod) {
    try {
      glassEngineMod.initLiquidGlassEngine(target, { bottomNavOnly: isLanding });
    } catch {}
    return;
  }

  if (!glassLoadPromise) {
    glassLoadPromise = import("/scripts/core/liquid-glass-engine.js")
      .then((mod) => {
        glassEngineMod = mod;
        return mod;
      })
      .catch(() => null)
      .finally(() => {
        glassLoadPromise = null;
      });
  }

  glassLoadPromise.then((mod) => {
    if (!mod || gen !== glassGen) return;
    if (document.documentElement?.dataset?.theme !== "liquid-glass") return;
    if (isGlassSuppressedByMedia()) return;
    let curPath = "";
    try {
      curPath = window.location.pathname || "";
    } catch {}
    const curLanding =
      curPath === "/" || curPath === "/index.html" || document.documentElement?.dataset?.mbNamespace === "landing";
    if (curLanding && !isMobileBottomNavViewport()) return;
    try {
      mod.initLiquidGlassEngine(target, { bottomNavOnly: curLanding });
    } catch {}
  });
}

function applyMotionPrefToDom(pref) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.motionPref = normalizeMotionPref(pref);
}

function applyThemePrefToDom(pref, container = null, { deferGlass = false } = {}) {
  if (typeof document === "undefined") return;
  const valid = normalizeThemePref(pref);
  document.documentElement.dataset.theme = valid;
  applyThemeMeta(valid);
  if (!deferGlass) {
    ensureLiquidGlassState(valid, container);
  }
}

function notifyUiPrefs(prefs) {
  for (const fn of uiPrefsListeners) {
    try {
      fn({ ...prefs });
    } catch {}
  }
}

export function subscribeUiPrefs(fn) {
  uiPrefsListeners.add(fn);
  return () => uiPrefsListeners.delete(fn);
}

export function syncLiquidGlassForContainer(container = null) {
  if (typeof document === "undefined") return;
  const theme = normalizeThemePref(document.documentElement?.dataset?.theme || getUiPrefs().themePref);
  applyThemeMeta(theme);
  if (theme === "liquid-glass" && !isGlassSuppressedByMedia() && isThemeTransitionActive()) {
    return;
  }
  ensureLiquidGlassState(theme, container || document);
}

export function getUiPrefs() {
  const saved = readJsonStorage(CUSTOMER_UI_PREFS_KEY, {});
  return {
    themePref: normalizeThemePref(saved?.themePref),
    motionPref: normalizeMotionPref(saved?.motionPref),
    defaultServiceMode: saved?.defaultServiceMode === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP
  };
}

export function saveUiPrefs(patchObj, { broadcast = true, animate = false, originEl = null } = {}) {
  const current = getUiPrefs();
  const prevTheme = current.themePref;
  const next = {
    themePref: VALID_THEME_PREFS.includes(patchObj?.themePref)
      ? patchObj.themePref
      : current.themePref,
    motionPref: VALID_MOTION_PREFS.includes(patchObj?.motionPref)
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
  const applyVisualsNow = (deferGlass = false) => {
    applyMotionPrefToDom(next.motionPref);
    applyThemePrefToDom(next.themePref, null, { deferGlass });
    notifyUiPrefs(next);
  };
  if (animate && prevTheme !== next.themePref) {
    if (prevTheme === "liquid-glass" && next.themePref !== "liquid-glass") {
      ensureLiquidGlassState(next.themePref, document);
    }
    runThemeTransition({
      fromTheme: prevTheme,
      toTheme: next.themePref,
      originEl,
      applyDom: () => {
        applyVisualsNow(next.themePref === "liquid-glass");
      },
      onSettled: () => {
        ensureLiquidGlassState(getUiPrefs().themePref, document);
      }
    });
  } else {
    applyVisualsNow(false);
  }
  if (broadcast && bc) {
    try {
      bc.postMessage({ type: "ui-prefs-changed", prefs: next });
    } catch {}
  }
  return next;
}

if (typeof document !== "undefined") {
  const initialPrefs = getUiPrefs();
  applyMotionPrefToDom(initialPrefs.motionPref);
  applyThemePrefToDom(initialPrefs.themePref);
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
      } else if (ev?.data?.type === "ui-prefs-changed") {
        const incoming = ev?.data?.prefs || getUiPrefs();
        const normalized = {
          themePref: normalizeThemePref(incoming.themePref),
          motionPref: normalizeMotionPref(incoming.motionPref),
          defaultServiceMode:
            incoming.defaultServiceMode === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP
        };
        const curTheme = document.documentElement?.dataset?.theme || "default";
        if (curTheme !== normalized.themePref) {
          triggerCrossTabThemeFade();
        }
        applyMotionPrefToDom(normalized.motionPref);
        applyThemePrefToDom(normalized.themePref);
        notifyUiPrefs(normalized);
      }
    };
  } catch {
    bc = null;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key === CUSTOMER_UI_PREFS_KEY || ev.key === null) {
      const next = getUiPrefs();
      const curTheme = document.documentElement?.dataset?.theme || "default";
      if (curTheme !== next.themePref) {
        triggerCrossTabThemeFade();
      }
      applyMotionPrefToDom(next.motionPref);
      applyThemePrefToDom(next.themePref);
      notifyUiPrefs(next);
    }
  });
}

function setSessionState({ authenticated, customer, csrfToken }) {
  state.initialized = true;
  state.loading = false;
  state.authenticated = Boolean(authenticated && customer);
  state.customer = state.authenticated ? customer : null;
  state.csrfToken = state.authenticated ? csrfToken || null : null;

  if (state.authenticated && customer) {
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(customer));
    if (customer.reducedMotionPref || customer.preferredServiceMode || customer.themePref) {
      saveUiPrefs({
        motionPref: customer.reducedMotionPref,
        defaultServiceMode: customer.preferredServiceMode,
        themePref: customer.themePref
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
  if (res?.ok && !res?.requiresTwoFactor && res?.customer) {
    setSessionState({
      authenticated: true,
      customer: res.customer,
      csrfToken: res.csrfToken
    });
    broadcastAuthChange();
  }
  return res;
}

export async function customerVerifyTwoFactor({ code = "", useRecoveryCode = false, recoveryCode = "" } = {}) {
  const payload = useRecoveryCode ? { useRecoveryCode: true, recoveryCode } : { code };
  const res = await requestJson("/api/customer/auth/2fa/verify", {
    method: "POST",
    body: JSON.stringify(payload)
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

export async function customerResendTwoFactor() {
  return requestJson("/api/customer/auth/2fa/resend", {
    method: "POST",
    body: JSON.stringify({})
  });
}

export async function getCustomerTwoFactorStatus() {
  const res = await requestJson("/api/customer/2fa/status");
  if (res?.ok && state.customer) {
    const nextEnabled = Boolean(res.enabled);
    const nextRemaining = Number(res.recoveryCodesRemaining) || 0;
    if (
      state.customer.twoFactorEnabled !== nextEnabled ||
      state.customer.recoveryCodesRemaining !== nextRemaining
    ) {
      state.customer = {
        ...state.customer,
        twoFactorEnabled: nextEnabled,
        recoveryCodesRemaining: nextRemaining
      };
      safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(state.customer));
      notify();
    }
  }
  return res;
}

export async function startEnableTwoFactor() {
  const csrf = await ensureCsrfToken();
  return requestJson("/api/customer/2fa/enable/start", {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({})
  });
}

export async function confirmEnableTwoFactor({ code }) {
  const csrf = await ensureCsrfToken();
  const res = await requestJson("/api/customer/2fa/enable/confirm", {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({ code })
  });
  if (res?.ok && state.customer) {
    state.customer = {
      ...state.customer,
      twoFactorEnabled: true,
      recoveryCodesRemaining: Number(res.recoveryCodesRemaining) || 8
    };
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(state.customer));
    notify();
    broadcastAuthChange();
  }
  return res;
}

export async function startDisableTwoFactor() {
  const csrf = await ensureCsrfToken();
  return requestJson("/api/customer/2fa/disable/start", {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({})
  });
}

export async function confirmDisableTwoFactor({
  currentPassword = "",
  code = "",
  useRecoveryCode = false,
  recoveryCode = ""
} = {}) {
  const csrf = await ensureCsrfToken();
  const res = await requestJson("/api/customer/2fa/disable/confirm", {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify({ currentPassword, code, useRecoveryCode, recoveryCode })
  });
  if (res?.ok && state.customer) {
    state.customer = {
      ...state.customer,
      twoFactorEnabled: false,
      recoveryCodesRemaining: 0
    };
    safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(state.customer));
    notify();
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
    if (res.customer.reducedMotionPref || res.customer.preferredServiceMode || res.customer.themePref) {
      saveUiPrefs({
        motionPref: res.customer.reducedMotionPref,
        defaultServiceMode: res.customer.preferredServiceMode,
        themePref: res.customer.themePref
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
  applyThemePrefToDom("default");
  const resetPrefs = getUiPrefs();
  notifyUiPrefs(resetPrefs);
  if (bc) {
    try {
      bc.postMessage({ type: "ui-prefs-changed", prefs: resetPrefs });
    } catch {}
  }
}
