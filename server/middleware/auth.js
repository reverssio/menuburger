import crypto from "node:crypto";
import { ALLOWED_ORIGINS, SESSION_SECRET, getTokenCipherKey, isRequestHttps } from "../config/env.js";
import { authRefresh, rpc } from "../db/supabase.js";

export const SESSION_COOKIE_NAME = "mb_staff_sid";
export const HOST_SESSION_COOKIE_NAME = "__Host-mb_staff_sid";
const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;
const ENC_PREFIX = "enc1:";

export function hashSessionToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken || "")).digest("hex");
}

export function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

export function encryptTokenValue(plaintext) {
  const value = String(plaintext || "");
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getTokenCipherKey(), iv);
  const enc = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptTokenValue(stored) {
  const raw = String(stored || "");
  if (!raw) return "";
  if (!raw.startsWith(ENC_PREFIX)) return raw;
  const parts = raw.slice(ENC_PREFIX.length).split(".");
  if (parts.length !== 3) return "";
  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const data = Buffer.from(parts[2], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getTokenCipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const result = {};
  if (typeof header !== "string" || !header) return result;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || Object.prototype.hasOwnProperty.call(result, name)) continue;
    const val = part.slice(eq + 1).trim();
    try {
      result[name] = decodeURIComponent(val);
    } catch {
      result[name] = val;
    }
  }
  return result;
}

export function getStaffCookieName(req) {
  return isRequestHttps(req) ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}

export function buildSessionCookie(req, tokenValue, maxAgeSec = SESSION_MAX_AGE_SECONDS) {
  const isHttps = isRequestHttps(req);
  const cookieName = getStaffCookieName(req);
  const parts = [
    `${cookieName}=${encodeURIComponent(tokenValue)}`,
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
  const normalized = String(origin).trim().replace(/\/+$/, "");
  if (ALLOWED_ORIGINS.includes(normalized)) return true;
  const host = String(req.headers.host || "").split(",")[0].trim();
  if (!host) return false;
  try {
    const parsed = new URL(normalized);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function verifyCsrfToken(req, expectedToken) {
  if (!verifySameOrigin(req)) return false;
  const supplied = req.headers["x-csrf-token"];
  if (typeof supplied !== "string" || typeof expectedToken !== "string") return false;
  if (!supplied) return false;
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function getActiveStaffSession(req) {
  const cookies = parseCookies(req);
  const rawSid = cookies[HOST_SESSION_COOKIE_NAME] || cookies[SESSION_COOKIE_NAME];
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
  let accessToken = decryptTokenValue(session.accessToken);
  let refreshToken = decryptTokenValue(session.refreshToken);
  if (!accessToken) {
    return null;
  }

  const expiresAtMs = new Date(session.accessExpiresAt).getTime();
  const isExpired = Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now() + 5_000;
  if (Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() < 90_000) {
    if (refreshToken) {
      const refreshed = await authRefresh(refreshToken);
      if (refreshed.ok && refreshed.data?.access_token) {
        const nextExpiresIso = new Date(
          Date.now() + (Number(refreshed.data.expires_in) || 3600) * 1000
        ).toISOString();
        accessToken = refreshed.data.access_token;
        refreshToken = refreshed.data.refresh_token || refreshToken;
        await rpc("staff_session_refresh", {
          p_server_secret: SESSION_SECRET,
          p_token_hash: tokenHash,
          p_access_token: encryptTokenValue(accessToken),
          p_refresh_token: encryptTokenValue(refreshToken),
          p_access_expires_at: nextExpiresIso
        });
        session = {
          ...session,
          accessExpiresAt: nextExpiresIso
        };
      } else if (isExpired) {
        await rpc("staff_session_revoke", {
          p_server_secret: SESSION_SECRET,
          p_token_hash: tokenHash,
          p_ip: null
        });
        return null;
      }
    } else if (isExpired) {
      return null;
    }
  }

  return {
    tokenHash,
    session: { ...session, accessToken, refreshToken },
    user,
    token: accessToken
  };
}

export async function requireStaff(req, { roles = null, requireCsrf = false, allowPendingPasswordChange = false } = {}) {
  const ctx = await getActiveStaffSession(req);
  if (!ctx) {
    return { ok: false, status: 401, error: "Authentication required." };
  }
  if (!allowPendingPasswordChange && ctx.user.mustChangePassword) {
    return {
      ok: false,
      status: 403,
      reason: "password-change-required",
      error: "Change your temporary password before using this workspace."
    };
  }
  if (Array.isArray(roles) && roles.length > 0 && !roles.includes(ctx.user.roleCode)) {
    return { ok: false, status: 403, error: "Your role does not have permission for this action." };
  }
  if (requireCsrf && !verifyCsrfToken(req, ctx.session.csrfToken)) {
    return { ok: false, status: 403, error: "Invalid or missing CSRF token." };
  }
  return { ok: true, ...ctx };
}
