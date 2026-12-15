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
const UI_PREFS_COOKIE_KEY = "mb_ui_prefs";
let storagePersistRequested = false;

function requestPersistentStorageOnce() {
  if (storagePersistRequested || typeof navigator === "undefined") return;
  storagePersistRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }
  } catch {}
}

function toPrefTs(val) {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
  if (typeof val === "string" && val.trim()) {
    const asNum = Number(val);
    if (Number.isFinite(asNum) && asNum > 0) return Math.floor(asNum);
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return 0;
}

function readUiPrefsCookie() {
  if (typeof document === "undefined") return null;
  try {
    const rawCookie = document.cookie || "";
    if (!rawCookie) return null;
    for (const part of rawCookie.split(";")) {
      const seg = part.trim();
      if (seg.startsWith(`${UI_PREFS_COOKIE_KEY}=`)) {
        const parsed = JSON.parse(decodeURIComponent(seg.slice(UI_PREFS_COOKIE_KEY.length + 1)));
        if (parsed && typeof parsed === "object") return parsed;
      }
    }
  } catch {}
  return null;
}

function writeUiPrefsCookie(prefs) {
  if (typeof document === "undefined") return;
  try {
    const payload = encodeURIComponent(
      JSON.stringify({
        t: normalizeThemePref(prefs.themePref),
        m: normalizeMotionPref(prefs.motionPref),
        s: prefs.defaultServiceMode === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : ORDER_TYPE_PICKUP,
        tu: toPrefTs(prefs.themeUpdatedAt),
        mu: toPrefTs(prefs.motionUpdatedAt),
        su: toPrefTs(prefs.modeUpdatedAt)
      })
    );
    const secure = typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${UI_PREFS_COOKIE_KEY}=${payload}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch {}
}

function clearUiPrefsCookie() {
  if (typeof document === "undefined") return;
  try {
    const secure = typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${UI_PREFS_COOKIE_KEY}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } catch {}
}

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
  const shouldDisable = theme !== "liquid-glass" || isGlassSuppressedByMedia() || isLanding;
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
      glassEngineMod.initLiquidGlassEngine(target);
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
    if (curLanding) return;
    try {
      mod.initLiquidGlassEngine(target);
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
  const loc = readJsonStorage(CUSTOMER_UI_PREFS_KEY, null);
  const ck = readUiPrefsCookie();

  const lTheme = VALID_THEME_PREFS.includes(loc?.themePref) ? loc.themePref : null;
  const cThemeRaw = ck?.t ?? ck?.themePref;
  const cTheme = VALID_THEME_PREFS.includes(cThemeRaw) ? cThemeRaw : null;
  const lTu = toPrefTs(loc?.themeUpdatedAt || (lTheme && lTheme !== "default" ? 1 : 0));
  const cTu = toPrefTs(ck?.tu ?? ck?.themeUpdatedAt ?? (cTheme && cTheme !== "default" ? 1 : 0));

  const lMotion = VALID_MOTION_PREFS.includes(loc?.motionPref) ? loc.motionPref : null;
  const cMotionRaw = ck?.m ?? ck?.motionPref;
  const cMotion = VALID_MOTION_PREFS.includes(cMotionRaw) ? cMotionRaw : null;
  const lMu = toPrefTs(loc?.motionUpdatedAt || (lMotion && lMotion !== "system" ? 1 : 0));
  const cMu = toPrefTs(ck?.mu ?? ck?.motionUpdatedAt ?? (cMotion && cMotion !== "system" ? 1 : 0));

  const lMode = loc?.defaultServiceMode === ORDER_TYPE_DELIVERY
    ? ORDER_TYPE_DELIVERY
    : loc?.defaultServiceMode === ORDER_TYPE_PICKUP
      ? ORDER_TYPE_PICKUP
      : null;
  const cModeRaw = ck?.s ?? ck?.defaultServiceMode;
  const cMode = cModeRaw === ORDER_TYPE_DELIVERY
    ? ORDER_TYPE_DELIVERY
    : cModeRaw === ORDER_TYPE_PICKUP
      ? ORDER_TYPE_PICKUP
      : null;
  const lSu = toPrefTs(loc?.modeUpdatedAt || (lMode && lMode !== ORDER_TYPE_PICKUP ? 1 : 0));
  const cSu = toPrefTs(ck?.su ?? ck?.modeUpdatedAt ?? (cMode && cMode !== ORDER_TYPE_PICKUP ? 1 : 0));

  const themePref = lTheme && (!cTheme || lTu >= cTu) ? lTheme : (cTheme || "default");
  const themeUpdatedAt = lTheme && (!cTheme || lTu >= cTu) ? lTu : (cTheme ? cTu : 0);

  const motionPref = lMotion && (!cMotion || lMu >= cMu) ? lMotion : (cMotion || "system");
  const motionUpdatedAt = lMotion && (!cMotion || lMu >= cMu) ? lMu : (cMotion ? cMu : 0);

  const defaultServiceMode = lMode && (!cMode || lSu >= cSu) ? lMode : (cMode || ORDER_TYPE_PICKUP);
  const modeUpdatedAt = lMode && (!cMode || lSu >= cSu) ? lSu : (cMode ? cSu : 0);

  return {
    themePref,
    motionPref,
    defaultServiceMode,
    themeUpdatedAt,
    motionUpdatedAt,
    modeUpdatedAt
  };
}

export function saveUiPrefs(patchObj, { broadcast = true, animate = false, originEl = null, explicit = true, timestamps = null } = {}) {
  const current = getUiPrefs();
  const prevTheme = current.themePref;
  const nowMs = Date.now();
  const hasThemePatch = VALID_THEME_PREFS.includes(patchObj?.themePref);
  const hasMotionPatch = VALID_MOTION_PREFS.includes(patchObj?.motionPref);
  const hasModePatch = patchObj?.defaultServiceMode === ORDER_TYPE_DELIVERY || patchObj?.defaultServiceMode === ORDER_TYPE_PICKUP;

  const next = {
    themePref: hasThemePatch ? patchObj.themePref : current.themePref,
    motionPref: hasMotionPatch ? patchObj.motionPref : current.motionPref,
    defaultServiceMode: hasModePatch ? patchObj.defaultServiceMode : current.defaultServiceMode,
    themeUpdatedAt: hasThemePatch
      ? (toPrefTs(timestamps?.themeUpdatedAt) || (explicit ? nowMs : current.themeUpdatedAt))
      : current.themeUpdatedAt,
    motionUpdatedAt: hasMotionPatch
      ? (toPrefTs(timestamps?.motionUpdatedAt) || (explicit ? nowMs : current.motionUpdatedAt))
      : current.motionUpdatedAt,
    modeUpdatedAt: hasModePatch
      ? (toPrefTs(timestamps?.modeUpdatedAt) || (explicit ? nowMs : current.modeUpdatedAt))
      : current.modeUpdatedAt
  };

  safeSet(CUSTOMER_UI_PREFS_KEY, JSON.stringify(next));
  writeUiPrefsCookie(next);
  if (explicit) {
    requestPersistentStorageOnce();
  }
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
    const local = getUiPrefs();
    const serverTs = toPrefTs(customer.uiPrefsUpdatedAt);
    const localThemeTs = toPrefTs(local.themeUpdatedAt);
    const localMotionTs = toPrefTs(local.motionUpdatedAt);
    const localModeTs = toPrefTs(local.modeUpdatedAt);

    const pullPatch = {};
    const pullTimestamps = {};
    const pushPatch = {};

    const serverTheme = VALID_THEME_PREFS.includes(customer.themePref) ? customer.themePref : null;
    if (serverTheme && serverTs > localThemeTs) {
      pullPatch.themePref = serverTheme;
      pullTimestamps.themeUpdatedAt = serverTs;
    } else if (localThemeTs > serverTs && local.themePref !== serverTheme) {
      pushPatch.themePref = local.themePref;
    }

    const serverMotion = VALID_MOTION_PREFS.includes(customer.reducedMotionPref) ? customer.reducedMotionPref : null;
    if (serverMotion && serverTs > localMotionTs) {
      pullPatch.motionPref = serverMotion;
      pullTimestamps.motionUpdatedAt = serverTs;
    } else if (localMotionTs > serverTs && local.motionPref !== serverMotion) {
      pushPatch.reducedMotionPref = local.motionPref;
    }

    const serverMode = customer.preferredServiceMode === ORDER_TYPE_DELIVERY
      ? ORDER_TYPE_DELIVERY
      : customer.preferredServiceMode === ORDER_TYPE_PICKUP
        ? ORDER_TYPE_PICKUP
        : null;
    if (serverMode && serverTs > localModeTs) {
      pullPatch.defaultServiceMode = serverMode;
      pullTimestamps.modeUpdatedAt = serverTs;
    } else if (localModeTs > serverTs && local.defaultServiceMode !== serverMode) {
      pushPatch.preferredServiceMode = local.defaultServiceMode;
    }

    if (Object.keys(pullPatch).length > 0) {
      saveUiPrefs(pullPatch, { broadcast: false, explicit: false, timestamps: pullTimestamps });
    }
    if (Object.keys(pushPatch).length > 0 && state.csrfToken) {
      requestJson("/api/customer/profile", {
        method: "PATCH",
        headers: authHeaders(state.csrfToken),
        body: JSON.stringify(pushPatch)
      })
        .then((res) => {
          if (res?.ok && res.customer && state.authenticated && state.customer?.id === res.customer.id) {
            state.customer = res.customer;
            safeSet(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(res.customer));
          }
        })
        .catch(() => {});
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

export async function fetchCustomerFeedbackStatus() {
  return requestJson("/api/customer/feedback/status");
}

export async function fetchOrderFeedback(orderNumber) {
  return requestJson(`/api/customer/orders/${encodeURIComponent(orderNumber)}/feedback`);
}

export async function submitOrderFeedback(orderNumber, payload) {
  const csrf = await ensureCsrfToken();
  return requestJson(`/api/customer/orders/${encodeURIComponent(orderNumber)}/feedback`, {
    method: "POST",
    headers: authHeaders(csrf),
    body: JSON.stringify(payload)
  });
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
  clearUiPrefsCookie();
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
