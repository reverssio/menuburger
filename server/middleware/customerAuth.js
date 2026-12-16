import { SESSION_SECRET, isRequestHttps } from "../config/env.js";
import { EMAIL_OTP_TTL_SECONDS } from "../../shared/config.js";
import { authRefresh, rpc } from "../db/supabase.js";
import {
  decryptTokenValue,
  encryptTokenValue,
  generateRandomToken,
  hashSessionToken,
  parseCookies,
  verifyCsrfToken
} from "./auth.js";

export const CUSTOMER_COOKIE_NAME = "mb_customer_sid";
export const HOST_CUSTOMER_COOKIE_NAME = "__Host-mb_customer_sid";
export const RECOVERY_COOKIE_NAME = "mb_recovery_sid";
export const HOST_RECOVERY_COOKIE_NAME = "__Host-mb_recovery_sid";
export const OAUTH_STATE_COOKIE_NAME = "mb_oauth_state";
export const HOST_OAUTH_STATE_COOKIE_NAME = "__Host-mb_oauth_state";
export const MFA_CHALLENGE_COOKIE_NAME = "mb_mfa_challenge";
export const HOST_MFA_CHALLENGE_COOKIE_NAME = "__Host-mb_mfa_challenge";
export const MFA_PENDING_COOKIE_NAME = "mb_mfa_pending";
export const HOST_MFA_PENDING_COOKIE_NAME = "__Host-mb_mfa_pending";
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

export function getCustomerCookieName(req) {
  return isRequestHttps(req) ? HOST_CUSTOMER_COOKIE_NAME : CUSTOMER_COOKIE_NAME;
}

export function buildCustomerSessionCookie(req, tokenValue, maxAgeSec = CUSTOMER_SESSION_MAX_AGE_SECONDS) {
  const isHttps = isRequestHttps(req);
  const parts = [
    `${getCustomerCookieName(req)}=${encodeURIComponent(tokenValue)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function clearCustomerSessionCookie(req) {
  return buildCustomerSessionCookie(req, "", 0);
}

export function buildRecoveryCookie(req, accessToken, maxAgeSec = 600) {
  const isHttps = isRequestHttps(req);
  const name = isHttps ? HOST_RECOVERY_COOKIE_NAME : RECOVERY_COOKIE_NAME;
  const encoded = accessToken ? encryptTokenValue(accessToken) : "";
  const parts = [
    `${name}=${encodeURIComponent(encoded)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function readRecoveryCookie(req) {
  const cookies = parseCookies(req);
  const raw = cookies[HOST_RECOVERY_COOKIE_NAME] || cookies[RECOVERY_COOKIE_NAME];
  if (!raw || !raw.startsWith("enc1:")) return "";
  return decryptTokenValue(raw);
}

export function clearRecoveryCookie(req) {
  return buildRecoveryCookie(req, "", 0);
}

export function buildOAuthStateCookie(req, stateValue, maxAgeSec = 600) {
  const isHttps = isRequestHttps(req);
  const name = isHttps ? HOST_OAUTH_STATE_COOKIE_NAME : OAUTH_STATE_COOKIE_NAME;
  const parts = [
    `${name}=${encodeURIComponent(stateValue)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function readOAuthStateCookie(req) {
  const cookies = parseCookies(req);
  return cookies[HOST_OAUTH_STATE_COOKIE_NAME] || cookies[OAUTH_STATE_COOKIE_NAME] || "";
}

export function clearOAuthStateCookie(req) {
  return buildOAuthStateCookie(req, "", 0);
}

export function buildMfaChallengeCookie(req, rawToken, maxAgeSec = EMAIL_OTP_TTL_SECONDS) {
  const isHttps = isRequestHttps(req);
  const name = isHttps ? HOST_MFA_CHALLENGE_COOKIE_NAME : MFA_CHALLENGE_COOKIE_NAME;
  const parts = [
    `${name}=${encodeURIComponent(rawToken || "")}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function readMfaChallengeCookie(req) {
  const cookies = parseCookies(req);
  return cookies[HOST_MFA_CHALLENGE_COOKIE_NAME] || cookies[MFA_CHALLENGE_COOKIE_NAME] || "";
}

export function clearMfaChallengeCookie(req) {
  return buildMfaChallengeCookie(req, "", 0);
}

export function buildMfaPendingTokensCookie(req, tokens, maxAgeSec = EMAIL_OTP_TTL_SECONDS) {
  const isHttps = isRequestHttps(req);
  const name = isHttps ? HOST_MFA_PENDING_COOKIE_NAME : MFA_PENDING_COOKIE_NAME;
  const encoded =
    tokens && tokens.accessToken && tokens.customerId && tokens.challengeHash
      ? encryptTokenValue(
          JSON.stringify({
            customerId: String(tokens.customerId),
            challengeHash: String(tokens.challengeHash),
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken || "",
            expiresIn: Number(tokens.expiresIn) || 3600
          })
        )
      : "";
  const parts = [
    `${name}=${encodeURIComponent(encoded)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function readMfaPendingTokensCookie(req) {
  const cookies = parseCookies(req);
  const raw = cookies[HOST_MFA_PENDING_COOKIE_NAME] || cookies[MFA_PENDING_COOKIE_NAME];
  if (!raw || !raw.startsWith("enc1:")) return null;
  const decrypted = decryptTokenValue(raw);
  if (!decrypted) return null;
  try {
    const parsed = JSON.parse(decrypted);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.accessToken !== "string" ||
      !parsed.accessToken ||
      typeof parsed.customerId !== "string" ||
      !parsed.customerId ||
      typeof parsed.challengeHash !== "string" ||
      !parsed.challengeHash
    ) {
      return null;
    }
    return {
      customerId: parsed.customerId,
      challengeHash: parsed.challengeHash,
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : "",
      expiresIn: Number(parsed.expiresIn) || 3600
    };
  } catch {
    return null;
  }
}

export function clearMfaPendingTokensCookie(req) {
  return buildMfaPendingTokensCookie(req, null, 0);
}

export async function getActiveCustomerSession(req) {
  const cookies = parseCookies(req);
  const rawSid = cookies[HOST_CUSTOMER_COOKIE_NAME] || cookies[CUSTOMER_COOKIE_NAME];
  if (!rawSid || rawSid.length < 32) return null;

  const tokenHash = hashSessionToken(rawSid);
  const lookup = await rpc("customer_session_get", {
    p_server_secret: SESSION_SECRET,
    p_token_hash: tokenHash
  });
  if (!lookup.ok || !lookup.data?.ok) {
    return null;
  }

  let { session, customer } = lookup.data;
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
        await rpc("customer_session_refresh", {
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
        await rpc("customer_session_revoke", {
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

  const mfaRes = await rpc("customer_mfa_get_status", {
    p_server_secret: SESSION_SECRET,
    p_customer_id: customer.id
  }).catch(() => ({ ok: false }));
  const twoFactorEnabled = Boolean(mfaRes?.ok && mfaRes.data?.ok && mfaRes.data.enabled);
  const recoveryCodesRemaining =
    mfaRes?.ok && mfaRes.data?.ok ? Number(mfaRes.data.recoveryCodesRemaining) || 0 : 0;

  return {
    tokenHash,
    session: { ...session, accessToken, refreshToken },
    customer: {
      ...customer,
      twoFactorEnabled,
      recoveryCodesRemaining
    },
    token: accessToken
  };
}

export async function requireCustomer(req, { requireCsrf = false } = {}) {
  const ctx = await getActiveCustomerSession(req);
  if (!ctx) {
    return { ok: false, status: 401, reason: "auth-required", error: "Sign in to your customer account to continue." };
  }
  if (requireCsrf && !verifyCsrfToken(req, ctx.session.csrfToken)) {
    return { ok: false, status: 403, reason: "invalid-csrf", error: "Invalid or missing CSRF token." };
  }
  return { ok: true, ...ctx };
}

export async function issueCustomerSession(req, { customerId, accessToken, refreshToken, expiresIn, ip, userAgent }) {
  const prevCookies = parseCookies(req);
  const prevSid = prevCookies[HOST_CUSTOMER_COOKIE_NAME] || prevCookies[CUSTOMER_COOKIE_NAME];
  if (prevSid && prevSid.length >= 32) {
    await rpc("customer_session_revoke", {
      p_server_secret: SESSION_SECRET,
      p_token_hash: hashSessionToken(prevSid),
      p_ip: ip || null
    });
  }

  const rawSid = generateRandomToken(32);
  const tokenHash = hashSessionToken(rawSid);
  const csrfToken = generateRandomToken(24);
  const clampedExpires = Math.max(300, Math.min(86400, Number(expiresIn) || 3600));
  const accessExpiresAt = new Date(Date.now() + clampedExpires * 1000).toISOString();
  const sessionExpiresAt = new Date(Date.now() + CUSTOMER_SESSION_MAX_AGE_SECONDS * 1000).toISOString();

  const created = await rpc("customer_session_create", {
    p_server_secret: SESSION_SECRET,
    p_customer_id: customerId,
    p_token_hash: tokenHash,
    p_csrf_token: csrfToken,
    p_access_token: encryptTokenValue(accessToken),
    p_refresh_token: encryptTokenValue(refreshToken || ""),
    p_access_expires_at: accessExpiresAt,
    p_expires_at: sessionExpiresAt,
    p_ip: ip || null,
    p_user_agent: userAgent || ""
  });

  if (!created.ok || !created.data?.ok) {
    return { ok: false, error: "Could not initialize customer session." };
  }

  return {
    ok: true,
    tokenHash,
    csrfToken,
    cookieHeader: buildCustomerSessionCookie(req, rawSid)
  };
}
