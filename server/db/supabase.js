import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../config/env.js";

const FETCH_TIMEOUT_MS = 8000;
const MAIL_FETCH_TIMEOUT_MS = 15000;

function buildHeaders(accessToken, extra = {}) {
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    ...extra
  };
  if (accessToken) {
    headers.authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

async function timedFetch(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs)
  });
}

async function safeMailFetch(url, options = {}) {
  try {
    const res = await timedFetch(url, options, MAIL_FETCH_TIMEOUT_MS);
    return await parseResponse(res);
  } catch (err) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return {
      ok: false,
      status: 0,
      data: {
        error_code: isTimeout ? "upstream_timeout" : "network_error",
        msg: "Email delivery service could not be reached."
      }
    };
  }
}

async function parseResponse(res) {
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: res.ok, status: res.status, data };
}

export async function rpc(fnName, args = {}, accessToken = null) {
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: "POST",
    headers: buildHeaders(accessToken, { "content-type": "application/json" }),
    body: JSON.stringify(args)
  });
  return parseResponse(res);
}

export async function select(table, queryString = "select=*", accessToken = null) {
  const qs = queryString ? `?${queryString}` : "";
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}${qs}`, {
    method: "GET",
    headers: buildHeaders(accessToken)
  });
  return parseResponse(res);
}

export async function insert(table, body, accessToken = null, prefer = "return=representation") {
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}`, {
    method: "POST",
    headers: buildHeaders(accessToken, {
      "content-type": "application/json",
      prefer
    }),
    body: JSON.stringify(body)
  });
  return parseResponse(res);
}

export async function patch(table, queryString, body, accessToken = null, prefer = "return=representation") {
  const qs = queryString ? `?${queryString}` : "";
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}${qs}`, {
    method: "PATCH",
    headers: buildHeaders(accessToken, {
      "content-type": "application/json",
      prefer
    }),
    body: JSON.stringify(body)
  });
  return parseResponse(res);
}

export async function remove(table, queryString, accessToken = null) {
  const qs = queryString ? `?${queryString}` : "";
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/${encodeURIComponent(table)}${qs}`, {
    method: "DELETE",
    headers: buildHeaders(accessToken, { prefer: "return=representation" })
  });
  return parseResponse(res);
}

export async function authSignIn(email, password) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ email, password })
  });
  return parseResponse(res);
}

export async function authRefresh(refreshToken) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ refresh_token: refreshToken })
  });
  return parseResponse(res);
}

export async function authSignOut(accessToken) {
  if (!accessToken) return { ok: true, status: 204, data: null };
  try {
    const res = await timedFetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: buildHeaders(accessToken)
    });
    return await parseResponse(res);
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export async function authSignUp({ email, password, emailRedirectTo = "", data = {} }) {
  const qs = emailRedirectTo ? `?redirect_to=${encodeURIComponent(emailRedirectTo)}` : "";
  return safeMailFetch(`${SUPABASE_URL}/auth/v1/signup${qs}`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ email, password, data })
  });
}

export async function authResendVerification({ email, emailRedirectTo = "" }) {
  const qs = emailRedirectTo ? `?redirect_to=${encodeURIComponent(emailRedirectTo)}` : "";
  return safeMailFetch(`${SUPABASE_URL}/auth/v1/resend${qs}`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({
      type: "signup",
      email
    })
  });
}

export async function authRecoverPassword({ email, redirectTo = "" }) {
  const qs = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : "";
  return safeMailFetch(`${SUPABASE_URL}/auth/v1/recover${qs}`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ email })
  });
}

export async function authVerifyOtp({ tokenHash, type }) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ token_hash: tokenHash, type })
  });
  return parseResponse(res);
}

export async function authSendEmailOtp(email) {
  return safeMailFetch(`${SUPABASE_URL}/auth/v1/otp`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ email, create_user: false })
  });
}

export async function authVerifyEmailOtp({ email, token }) {
  return safeMailFetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: "POST",
    headers: buildHeaders(null, { "content-type": "application/json" }),
    body: JSON.stringify({ email, token, type: "email" })
  });
}

export async function authGetUser(accessToken) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: "GET",
    headers: buildHeaders(accessToken)
  });
  return parseResponse(res);
}

export async function authUpdateUser(accessToken, payload) {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: "PUT",
    headers: buildHeaders(accessToken, { "content-type": "application/json" }),
    body: JSON.stringify(payload)
  });
  return parseResponse(res);
}

let cachedAuthSettings = null;
let cachedAuthSettingsAt = 0;

export async function authGetSettings({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedAuthSettings && now - cachedAuthSettingsAt < 60_000) {
    return { ok: true, status: 200, data: cachedAuthSettings };
  }
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/settings`, {
    method: "GET",
    headers: buildHeaders(null)
  });
  const parsed = await parseResponse(res);
  if (parsed.ok && parsed.data) {
    cachedAuthSettings = parsed.data;
    cachedAuthSettingsAt = now;
  }
  return parsed;
}
