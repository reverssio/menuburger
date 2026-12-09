import crypto from "node:crypto";
import { IS_PROD, SESSION_SECRET } from "../config/env.js";
import { authRefresh, rpc } from "../db/supabase.js";

export const SESSION_COOKIE_NAME = "mb_staff_sid";
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export function hashSessionToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken || "")).digest("hex");
}

export function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const result = {};
  if (typeof header !== "string" || !header) return result;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      result[name] = decodeURIComponent(val);
    } catch {
      result[name] = val;
    }
  }
  return result;
}

export function buildSessionCookie(req, tokenValue, maxAgeSec = SESSION_MAX_AGE_SECONDS) {
  const isHttps = IS_PROD || req.headers["x-forwarded-proto"] === "https";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(tokenValue)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(req) {
  return buildSessionCookie(req, "", 0);
}

export function verifySameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function verifyCsrfToken(req, expectedToken) {
  if (!verifySameOrigin(req)) return false;
  const supplied = req.headers["x-csrf-token"];
  if (typeof supplied !== "string" || typeof expectedToken !== "string") return false;
  if (!supplied || supplied.length !== expectedToken.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(supplied, "utf8"), Buffer.from(expectedToken, "utf8"));
  } catch {
    return false;
  }
}

export async function getActiveStaffSession(req) {
  const cookies = parseCookies(req);
  const rawSid = cookies[SESSION_COOKIE_NAME];
  if (!rawSid || rawSid.length < 32) return null;

  const tokenHash = hashSessionToken(rawSid);
  const lookup = await rpc("staff_session_get", {
    p_server_secret: SESSION_SECRET,
    p_token_hash: tokenHash
  });
  if (!lookup.ok || !lookup.data?.ok) {
    return null;
  }

  let { session, user } = lookup.data;
  const expiresAtMs = new Date(session.accessExpiresAt).getTime();
  if (Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() < 90_000 && session.refreshToken) {
    const refreshed = await authRefresh(session.refreshToken);
    if (refreshed.ok && refreshed.data?.access_token) {
      const nextExpiresIso = new Date(
        Date.now() + (Number(refreshed.data.expires_in) || 3600) * 1000
      ).toISOString();
      await rpc("staff_session_refresh", {
        p_server_secret: SESSION_SECRET,
        p_token_hash: tokenHash,
        p_access_token: refreshed.data.access_token,
        p_refresh_token: refreshed.data.refresh_token || session.refreshToken,
        p_access_expires_at: nextExpiresIso
      });
      session = {
        ...session,
        accessToken: refreshed.data.access_token,
        refreshToken: refreshed.data.refresh_token || session.refreshToken,
        accessExpiresAt: nextExpiresIso
      };
    }
  }

  return {
    tokenHash,
    session,
    user,
    token: session.accessToken
  };
}

export async function requireStaff(req, { roles = null, requireCsrf = false } = {}) {
  const ctx = await getActiveStaffSession(req);
  if (!ctx) {
    return { ok: false, status: 401, error: "Authentication required." };
  }
  if (Array.isArray(roles) && roles.length > 0 && !roles.includes(ctx.user.roleCode)) {
    return { ok: false, status: 403, error: "Your role does not have permission for this action." };
  }
  if (requireCsrf && !verifyCsrfToken(req, ctx.session.csrfToken)) {
    return { ok: false, status: 403, error: "Invalid or missing CSRF token." };
  }
  return { ok: true, ...ctx };
}
