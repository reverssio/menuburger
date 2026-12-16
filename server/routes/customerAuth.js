import crypto from "node:crypto";
import { SESSION_SECRET, SUPABASE_URL, getTrustedOrigin, isRequestHttps } from "../config/env.js";
import {
  authGetSettings,
  authGetUser,
  authRecoverPassword,
  authResendVerification,
  authSendEmailOtp,
  authSignIn,
  authSignOut,
  authSignUp,
  authVerifyEmailOtp,
  authVerifyOtp,
  insert,
  patch,
  rpc,
  select
} from "../db/supabase.js";
import { generateRandomToken, hashSessionToken } from "../middleware/auth.js";
import {
  buildMfaChallengeCookie,
  buildMfaPendingTokensCookie,
  buildOAuthStateCookie,
  buildRecoveryCookie,
  clearCustomerSessionCookie,
  clearMfaChallengeCookie,
  clearMfaPendingTokensCookie,
  clearOAuthStateCookie,
  clearRecoveryCookie,
  getActiveCustomerSession,
  issueCustomerSession,
  readMfaChallengeCookie,
  readMfaPendingTokensCookie,
  readOAuthStateCookie,
  readRecoveryCookie,
  requireCustomer
} from "../middleware/customerAuth.js";
import { applySecurityHeaders } from "../middleware/securityHeaders.js";
import { consumeRateLimit, getClientIp } from "../middleware/rateLimit.js";
import { enforceMinDelay, logServerEvent, readJsonBody, sendJson } from "../utils/http.js";
import { normalizeCustomerOrder, handlePlaceCustomerOrder } from "./public.js";
import {
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_RESEND_COOLDOWN_SEC,
  EMAIL_OTP_TTL_SECONDS,
  MFA_RECOVERY_CODE_LENGTH,
  ORDER_TYPES,
  ORDER_TYPE_PICKUP
} from "../../shared/config.js";
import {
  formatCustomerName,
  normalizeRecoveryCodeInput,
  validateEmailOtp,
  validateRecoveryCode,
  validateCustomerName,
  validateCustomerProfile,
  validateEmail,
  validatePasswordPolicy,
  validatePhilippineMobile
} from "../../shared/validation.js";

function mapCustomerRow(row, emailVerified = true, extra = {}) {
  if (!row || typeof row !== "object") return null;
  const mapped = {
    id: row.id,
    fullName: formatCustomerName(row.full_name || ""),
    email: row.email || "",
    contactNumber: row.contact_number || "",
    defaultDeliveryAddress: row.default_delivery_address || null,
    defaultDeliveryLandmark: row.default_delivery_landmark || null,
    preferredBranchId: row.preferred_branch_id || null,
    preferredServiceMode: row.preferred_service_mode || ORDER_TYPE_PICKUP,
    reducedMotionPref: row.reduced_motion_pref || "system",
    themePref: row.theme_pref || "default",
    uiPrefsUpdatedAt: row.ui_prefs_updated_at || null,
    emailVerified: Boolean(emailVerified),
    twoFactorEnabled: Boolean(extra.twoFactorEnabled),
    createdAt: row.created_at || null
  };
  if (typeof extra.recoveryCodesRemaining === "number") {
    mapped.recoveryCodesRemaining = extra.recoveryCodesRemaining;
  }
  return mapped;
}

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MFA_CHALLENGE_TTL_SEC = EMAIL_OTP_TTL_SECONDS;
const MFA_RESEND_COOLDOWN_SEC = EMAIL_OTP_RESEND_COOLDOWN_SEC;

function normalizeRecoveryCode(rawCode) {
  return normalizeRecoveryCodeInput(rawCode);
}

function hashRecoveryCode(customerId, rawCode) {
  const normalized = normalizeRecoveryCode(rawCode);
  return crypto.createHmac("sha256", SESSION_SECRET).update(`recovery:${customerId}:${normalized}`).digest("hex");
}

function generateRecoveryCodes(count = 8) {
  const codes = [];
  const seen = new Set();
  while (codes.length < count) {
    const buf = crypto.randomBytes(MFA_RECOVERY_CODE_LENGTH);
    let raw = "";
    for (let i = 0; i < MFA_RECOVERY_CODE_LENGTH; i += 1) {
      raw += RECOVERY_ALPHABET[buf[i] % RECOVERY_ALPHABET.length];
    }
    const splitAt = Math.floor(MFA_RECOVERY_CODE_LENGTH / 2);
    const formatted = `${raw.slice(0, splitAt)}-${raw.slice(splitAt, MFA_RECOVERY_CODE_LENGTH)}`;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      codes.push(formatted);
    }
  }
  return codes;
}

function maskEmail(email) {
  const raw = String(email || "").trim();
  const at = raw.indexOf("@");
  if (at <= 0) return "***";
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const prefix = local.length <= 1 ? local : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

async function fetchHydratedCustomer({
  customerId,
  accessToken,
  fallbackEmail = "",
  fallbackFullName = "",
  fallbackContactNumber = "",
  emailVerified = true,
  twoFactorEnabled = false,
  recoveryCodesRemaining = undefined
}) {
  const profileRes = await select("customers", "select=*&limit=1", accessToken);
  if (profileRes.ok && Array.isArray(profileRes.data) && profileRes.data[0]) {
    return mapCustomerRow(profileRes.data[0], emailVerified, {
      twoFactorEnabled,
      recoveryCodesRemaining
    });
  }
  const fallback = {
    id: customerId,
    fullName: formatCustomerName(fallbackFullName || "Customer"),
    email: fallbackEmail,
    contactNumber: fallbackContactNumber || "",
    defaultDeliveryAddress: null,
    defaultDeliveryLandmark: null,
    preferredBranchId: null,
    preferredServiceMode: ORDER_TYPE_PICKUP,
    reducedMotionPref: "system",
    themePref: "default",
    uiPrefsUpdatedAt: null,
    emailVerified: Boolean(emailVerified),
    twoFactorEnabled: Boolean(twoFactorEnabled)
  };
  if (typeof recoveryCodesRemaining === "number") {
    fallback.recoveryCodesRemaining = recoveryCodesRemaining;
  }
  return fallback;
}

export function sanitizeUpstreamMessage(raw) {
  return String(raw || "")
    .slice(0, 1024)
    .replace(/[^\s@<>()"',]+@[^\s@<>()"',]+\.[^\s@<>()"',]{2,}/gi, "[email]")
    .replace(/(Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, "$1 [redacted]")
    .replace(/(apikey|api_key|token|password|secret)["']?\s*([:=])\s*["']?[^&\s"',}]+["']?/gi, "$1$2[redacted]")
    .replace(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[jwt]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function classifyGoTrueEmailError(res) {
  const status = Number(res?.status || 0);
  const rawCode = String(res?.data?.error_code || res?.data?.code || "").trim().toLowerCase().slice(0, 64);
  const errorCode = rawCode || null;
  const rawMsg = String(
    res?.data?.msg ||
    res?.data?.error_description ||
    res?.data?.message ||
    (typeof res?.data === "string" ? res.data : "")
  );
  const detail = sanitizeUpstreamMessage(rawMsg);
  const waitMatch = rawMsg.match(/after\s+(\d+)\s*second/i);
  const retryAfterSec = waitMatch ? Math.max(1, Math.min(3600, Number.parseInt(waitMatch[1], 10))) : 0;
  const isRateLimited =
    status === 429 ||
    errorCode === "over_email_send_rate_limit" ||
    Boolean(errorCode && errorCode.includes("rate_limit")) ||
    /rate\s*limit|too many|only request this after \d+ second|security purposes/i.test(rawMsg);
  const isAlreadyExists =
    errorCode === "user_already_exists" ||
    errorCode === "email_exists" ||
    /already\s*(registered|exists)/i.test(rawMsg);
  const isEmailInvalid =
    ((status === 400 || status === 422) && errorCode === "email_address_invalid") ||
    ((status === 400 || status === 422) && errorCode === "validation_failed" && /email/i.test(rawMsg)) ||
    ((status === 400 || status === 422) && /unable to validate email|invalid.*email/i.test(rawMsg));
  const isWeakPassword =
    status === 422 &&
    (errorCode === "weak_password" || /password/i.test(rawMsg));
  const isClientError = isAlreadyExists || isRateLimited || isEmailInvalid || isWeakPassword;
  const isEmailDeliveryFailure =
    !isClientError &&
    (status === 0 ||
      status >= 500 ||
      errorCode === "unexpected_failure" ||
      errorCode === "upstream_timeout" ||
      errorCode === "network_error" ||
      errorCode === "email_address_not_authorized" ||
      /error sending|smtp|535\b|badcredentials|confirmation email|recovery email|magic link/i.test(rawMsg));
  return {
    status,
    errorCode,
    detail,
    retryAfterSec,
    isRateLimited,
    isAlreadyExists,
    isEmailInvalid,
    isWeakPassword,
    isEmailDeliveryFailure
  };
}

async function sendOtpEmailOrError(email, req) {
  const otpRes = await authSendEmailOtp(email);
  if (otpRes.ok) {
    return { ok: true };
  }
  const info = classifyGoTrueEmailError(otpRes);
  logServerEvent(
    "warn",
    "mfa_otp_send_failed",
    {
      status: info.status,
      errorCode: info.errorCode,
      detail: info.detail,
      rateLimited: info.isRateLimited,
      deliveryFailed: info.isEmailDeliveryFailure
    },
    req
  );
  if (info.isRateLimited) {
    const retryAfterSec = info.retryAfterSec || MFA_RESEND_COOLDOWN_SEC;
    const waitUnit = info.retryAfterSec === 1 ? "second" : "seconds";
    return {
      ok: false,
      status: 429,
      reason: info.retryAfterSec > 0 ? "cooldown" : "rate-limited",
      retryAfterSec,
      error:
        info.retryAfterSec > 0
          ? `Wait ${info.retryAfterSec} ${waitUnit} before requesting another verification code.`
          : "Verification email limit reached. Wait a minute and try again."
    };
  }
  return {
    ok: false,
    status: 503,
    reason: "email-delivery-failed",
    error: "We couldn't send the verification code email right now. Try again in a moment."
  };
}

function mapChallengeInvalidReason(reason) {
  if (reason === "expired") {
    return { reason: "expired", error: "This verification code has expired. Request a new code." };
  }
  if (reason === "max-attempts") {
    return { reason: "max-attempts", error: "Too many incorrect attempts. Start verification again." };
  }
  return { reason: "invalid", error: "Verification session is no longer valid. Start again." };
}

function mapOtpFailureResponse(failRes, defaultMessage) {
  const locked = Boolean(failRes?.data?.locked);
  const remainingAttempts = Number(failRes?.data?.remaining ?? 0);
  if (locked) {
    return {
      locked: true,
      remainingAttempts: 0,
      reason: "max-attempts",
      error: "Too many incorrect attempts. Start verification again."
    };
  }
  return {
    locked: false,
    remainingAttempts,
    reason: "invalid-code",
    error:
      remainingAttempts > 0
        ? `${defaultMessage} ${remainingAttempts} ${remainingAttempts === 1 ? "attempt" : "attempts"} left.`
        : defaultMessage
  };
}

function clearMfaCookies(req, includePending = true) {
  const cookies = [clearMfaChallengeCookie(req)];
  if (includePending) cookies.push(clearMfaPendingTokensCookie(req));
  return cookies;
}

function sendRateLimitRejection(res, limit, busyMsg, limitMsg) {
  return sendJson(
    res,
    limit.status,
    {
      ok: false,
      reason: "rate-limited",
      retryAfterSec: limit.retryAfterSec,
      error: limit.status === 503 ? busyMsg : limitMsg
    },
    { "Retry-After": String(limit.retryAfterSec) }
  );
}

async function startMfaEmailChallenge({ req, res, customerId, email, purpose, ip }) {
  const otpSend = await sendOtpEmailOrError(email, req);
  if (!otpSend.ok) {
    const payload = {
      ok: false,
      reason: otpSend.reason,
      error: otpSend.error
    };
    const headers = {};
    if (otpSend.retryAfterSec > 0) {
      payload.retryAfterSec = otpSend.retryAfterSec;
      headers["Retry-After"] = String(otpSend.retryAfterSec);
    }
    sendJson(res, otpSend.status, payload, headers);
    return null;
  }

  const rawChallenge = generateRandomToken(32);
  const tokenHash = hashSessionToken(rawChallenge);
  const chRes = await rpc("customer_mfa_challenge_create", {
    p_server_secret: SESSION_SECRET,
    p_customer_id: customerId,
    p_token_hash: tokenHash,
    p_purpose: purpose,
    p_ttl_seconds: MFA_CHALLENGE_TTL_SEC,
    p_ip: ip
  });
  if (!chRes.ok || !chRes.data?.ok) {
    sendJson(res, 502, { ok: false, error: "Could not start two-factor verification." });
    return null;
  }
  return rawChallenge;
}

async function verifyEmailOtpChallenge({
  req,
  res,
  purpose,
  code,
  expectedCustomerId = null,
  eventType,
  clearPendingOnFail = false,
  missingChallengeMsg,
  fieldName = null
}) {
  const rawChallenge = readMfaChallengeCookie(req);
  if (!rawChallenge || rawChallenge.length < 32) {
    sendJson(res, 401, { ok: false, reason: "mfa-required", error: missingChallengeMsg });
    return null;
  }

  const otpCheck = validateEmailOtp(code);
  if (!otpCheck.valid) {
    const errPayload = {
      ok: false,
      reason: "validation-error",
      error: otpCheck.error
    };
    if (fieldName) errPayload.field = fieldName;
    sendJson(res, 400, errPayload);
    return null;
  }

  const tokenHash = hashSessionToken(rawChallenge);
  const chRes = await rpc("customer_mfa_challenge_get", {
    p_server_secret: SESSION_SECRET,
    p_token_hash: tokenHash,
    p_purpose: purpose
  });
  if (!chRes.ok) {
    sendJson(res, 502, { ok: false, error: "Verification service unavailable." });
    return null;
  }
  if (!chRes.data?.ok || (expectedCustomerId && chRes.data.customerId !== expectedCustomerId)) {
    const mapped = mapChallengeInvalidReason(chRes.data?.reason);
    sendJson(
      res,
      401,
      { ok: false, reason: mapped.reason, error: mapped.error },
      { "Set-Cookie": clearMfaCookies(req, clearPendingOnFail) }
    );
    return null;
  }

  const ch = chRes.data;
  const ip = getClientIp(req);
  const verifyRes = await authVerifyEmailOtp({ email: ch.email, token: otpCheck.value });
  if (!verifyRes.ok || !verifyRes.data?.access_token) {
    if (verifyRes.status === 0 || verifyRes.status >= 500) {
      sendJson(res, 503, { ok: false, error: "Verification service unavailable. Try again shortly." });
      return null;
    }
    const failRes = await rpc("customer_mfa_challenge_record_failure", {
      p_server_secret: SESSION_SECRET,
      p_token_hash: tokenHash,
      p_ip: ip
    });
    const failure = mapOtpFailureResponse(failRes, "Incorrect or expired code.");
    const headers = failure.locked ? { "Set-Cookie": clearMfaCookies(req, clearPendingOnFail) } : {};
    const payload = fieldName ? { ok: false, field: fieldName, ...failure } : { ok: false, ...failure };
    sendJson(res, 401, payload, headers);
    return null;
  }

  if (verifyRes.data.user?.id && verifyRes.data.user.id !== ch.customerId) {
    sendJson(
      res,
      401,
      { ok: false, reason: "invalid", error: "Verification failed. Sign in again." },
      { "Set-Cookie": clearMfaCookies(req, clearPendingOnFail) }
    );
    return null;
  }

  if (!otpCheck.lengthMatchesExpected) {
    logServerEvent(
      "warn",
      "mfa_otp_length_drift",
      {
        purpose,
        expectedLength: EMAIL_OTP_LENGTH,
        observedLength: otpCheck.value.length
      },
      req
    );
  }

  const consumeRes = await rpc("customer_mfa_challenge_consume", {
    p_server_secret: SESSION_SECRET,
    p_token_hash: tokenHash,
    p_ip: ip,
    p_event_type: eventType
  });
  if (!consumeRes.ok || !consumeRes.data?.ok) {
    sendJson(
      res,
      401,
      { ok: false, reason: "invalid", error: "Verification session is no longer valid. Start again." },
      { "Set-Cookie": clearMfaCookies(req, clearPendingOnFail) }
    );
    return null;
  }

  return { challenge: ch, authData: verifyRes.data, ip };
}

function buildEmailExistsConflict(preData) {
  const isOAuthOnly =
    Boolean(preData?.found) &&
    preData?.hasPassword === false &&
    Array.isArray(preData?.providers) &&
    preData.providers.some((p) => p !== "email");
  return {
    ok: false,
    reason: "email-exists",
    canResetPassword: true,
    error: isOAuthOnly
      ? "An account with this email already exists. Sign in with your provider, or reset your password."
      : "An account with this email already exists. Sign in, or reset your password if you forgot it."
  };
}

function sanitizeImageMeta(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  if (Number.isFinite(Number(raw.width))) out.width = Math.max(0, Math.min(4000, Math.trunc(Number(raw.width))));
  if (Number.isFinite(Number(raw.height))) out.height = Math.max(0, Math.min(4000, Math.trunc(Number(raw.height))));
  if (Number.isFinite(Number(raw.scale))) out.scale = Math.max(0.2, Math.min(3, Number(raw.scale)));
  if (typeof raw.fit === "string") out.fit = raw.fit.slice(0, 20);
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeCartItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const out = [];
  for (const item of rawItems.slice(0, 30)) {
    if (!item || typeof item !== "object") continue;
    const productId = typeof item.productId === "string" ? item.productId.trim().slice(0, 64) : "";
    if (!productId || !/^[a-z0-9_-]{1,64}$/i.test(productId)) continue;
    const qty = Math.max(1, Math.min(20, Math.trunc(Number(item.qty) || 1)));
    out.push({
      lineId: typeof item.lineId === "string" ? item.lineId.slice(0, 140) : "",
      productId,
      variantId: typeof item.variantId === "string" ? item.variantId.trim().slice(0, 40) : null,
      excluded: Array.isArray(item.excluded) ? item.excluded.map((x) => String(x).slice(0, 40)).slice(0, 12) : [],
      addins: Array.isArray(item.addins) ? item.addins.map((x) => String(x).slice(0, 40)).slice(0, 12) : [],
      note: typeof item.note === "string" ? item.note.trim().slice(0, 100) : "",
      qty,
      name: typeof item.name === "string" ? item.name.slice(0, 120) : "",
      variantLabel: typeof item.variantLabel === "string" ? item.variantLabel.slice(0, 40) : "",
      unitPrice: Math.max(0, Math.min(100000, Math.trunc(Number(item.unitPrice) || 0))),
      imageSm: typeof item.imageSm === "string" && item.imageSm.startsWith("/") ? item.imageSm.slice(0, 200) : "",
      stageKind: typeof item.stageKind === "string" ? item.stageKind.slice(0, 40) : "burger",
      imageMeta: sanitizeImageMeta(item.imageMeta)
    });
  }
  return out;
}

export async function handleCustomerAuthRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/customer/auth/providers") {
    const settingsRes = await authGetSettings();
    const external = settingsRes.ok && settingsRes.data?.external ? settingsRes.data.external : {};
    return sendJson(res, 200, {
      ok: true,
      providers: {
        email: true,
        google: external.google === true,
        facebook: external.facebook === true
      }
    });
  }

  if (method === "GET" && pathname === "/api/customer/auth/me") {
    const ctx = await getActiveCustomerSession(req);
    if (!ctx) {
      return sendJson(res, 200, { authenticated: false, customer: null, csrfToken: null });
    }
    return sendJson(res, 200, {
      authenticated: true,
      customer: {
        ...ctx.customer,
        fullName: formatCustomerName(ctx.customer.fullName || ""),
        themePref: ctx.customer.themePref || "default",
        uiPrefsUpdatedAt: ctx.customer.uiPrefsUpdatedAt || null
      },
      csrfToken: ctx.session.csrfToken
    });
  }

  if (method === "POST" && pathname === "/api/customer/auth/signup") {
    const startedAt = Date.now();
    const body = await readJsonBody(req);
    const nameRes = validateCustomerName(body.fullName);
    const emailRes = validateEmail(body.email);
    const password = typeof body.password === "string" ? body.password : "";
    const passwordRes = validatePasswordPolicy(password);
    const rawContact = typeof body.contactNumber === "string" ? body.contactNumber.trim() : "";
    const contactRes = rawContact ? validatePhilippineMobile(rawContact) : { valid: true, value: "", error: "" };

    const limit = await consumeRateLimit(req, "signup", { accountKey: emailRes.value });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        {
          ok: false,
          reason: "rate-limited",
          retryAfterSec: limit.retryAfterSec,
          error:
            limit.status === 503
              ? "Sign-up service temporarily busy. Try again shortly."
              : "Too many sign-up attempts. Wait a few minutes before retrying."
        },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    const errors = {};
    if (!nameRes.valid) errors.fullName = nameRes.error;
    if (!emailRes.valid) errors.email = emailRes.error;
    if (!contactRes.valid) errors.contactNumber = contactRes.error;
    if (!passwordRes.valid) errors.password = passwordRes.error;

    if (Object.keys(errors).length > 0) {
      const firstKey = Object.keys(errors)[0];
      return sendJson(res, 400, {
        ok: false,
        reason: "validation-error",
        errors,
        firstErrorField: firstKey,
        error: errors[firstKey]
      });
    }

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: emailRes.value
    });
    if (!pre.ok) {
      return sendJson(res, 502, { ok: false, error: "Authentication service unavailable." });
    }
    if (pre.data?.found && pre.data?.emailConfirmed === false) {
      await enforceMinDelay(startedAt);
      return sendJson(res, 409, {
        ok: false,
        reason: "email-exists-unverified",
        canResendVerification: true,
        canResetPassword: true,
        email: emailRes.value,
        error: "An account with this email already exists, but the email isn't verified yet. Resend the verification email or reset your password."
      });
    }
    if (pre.data?.blocked === "staff" || pre.data?.found) {
      await enforceMinDelay(startedAt);
      return sendJson(res, 409, buildEmailExistsConflict(pre.data));
    }

    const normalizedName = formatCustomerName(nameRes.value);
    const origin = getTrustedOrigin(req);
    const signUpRes = await authSignUp({
      email: emailRes.value,
      password,
      emailRedirectTo: `${origin}/login?verified=1`,
      data: {
        full_name: normalizedName,
        contact_number: contactRes.value,
        account_type: "customer"
      }
    });

    if (!signUpRes.ok) {
      await enforceMinDelay(startedAt);
      const info = classifyGoTrueEmailError(signUpRes);
      logServerEvent(
        "warn",
        "customer_signup_failed",
        {
          status: info.status,
          errorCode: info.errorCode,
          detail: info.detail,
          rateLimited: info.isRateLimited,
          deliveryFailed: info.isEmailDeliveryFailure
        },
        req
      );
      if (info.isAlreadyExists) {
        return sendJson(res, 409, buildEmailExistsConflict(pre.data));
      }
      if (info.isRateLimited) {
        const retryAfterSec = info.retryAfterSec || 60;
        const waitUnit = info.retryAfterSec === 1 ? "second" : "seconds";
        return sendJson(
          res,
          429,
          {
            ok: false,
            reason: "rate-limited",
            retryAfterSec,
            error:
              info.retryAfterSec > 0
                ? `Wait ${info.retryAfterSec} ${waitUnit} before trying again.`
                : "Too many sign-up attempts. Wait a few minutes before trying again."
          },
          { "Retry-After": String(retryAfterSec) }
        );
      }
      if (info.isEmailInvalid) {
        return sendJson(res, 400, {
          ok: false,
          reason: "validation-error",
          errors: { email: "Enter a valid email address." },
          firstErrorField: "email",
          error: "Enter a valid email address."
        });
      }
      if (info.isWeakPassword) {
        return sendJson(res, 400, {
          ok: false,
          reason: "validation-error",
          errors: { password: "Choose a stronger password that meets all requirements." },
          firstErrorField: "password",
          error: "Choose a stronger password that meets all requirements."
        });
      }
      if (info.isEmailDeliveryFailure) {
        return sendJson(res, 503, {
          ok: false,
          reason: "email-delivery-failed",
          error: "We couldn't send your verification email right now. Your details are valid, so please try again in a few minutes."
        });
      }
      return sendJson(res, 400, {
        ok: false,
        reason: "signup-failed",
        error: "Could not create your account. Check your details and try again."
      });
    }

    const userObj = signUpRes.data?.user || signUpRes.data;
    const userId = userObj?.id;
    const identities = Array.isArray(userObj?.identities) ? userObj.identities : null;
    if (!userId || (identities && identities.length === 0)) {
      await enforceMinDelay(startedAt);
      return sendJson(res, 409, buildEmailExistsConflict(pre.data));
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);
    const reg = await rpc("customer_register_profile", {
      p_server_secret: SESSION_SECRET,
      p_user_id: userId,
      p_email: emailRes.value,
      p_full_name: normalizedName,
      p_contact_number: contactRes.value,
      p_ip: ip,
      p_user_agent: userAgent
    });
    if (!reg.ok || !reg.data?.ok) {
      const regCode = String(reg.data?.code || "");
      const regMsg = String(reg.data?.message || reg.data?.error || "");
      const regReason = String(reg.data?.reason || "");
      if (
        reg.status === 409 ||
        regCode === "23505" ||
        regReason === "email-reserved" ||
        /duplicate key|unique/i.test(regMsg)
      ) {
        await enforceMinDelay(startedAt);
        return sendJson(res, 409, buildEmailExistsConflict(pre.data));
      }
      return sendJson(res, 502, { ok: false, error: "Could not finalize customer profile." });
    }

    const accessToken = signUpRes.data?.access_token || "";
    if (accessToken) {
      const issued = await issueCustomerSession(req, {
        customerId: userId,
        accessToken,
        refreshToken: signUpRes.data?.refresh_token || "",
        expiresIn: signUpRes.data?.expires_in,
        ip,
        userAgent
      });
      if (!issued.ok) {
        return sendJson(res, 502, { ok: false, error: issued.error });
      }
      const profileRes = await select("customers", "select=*&limit=1", accessToken);
      const customer = profileRes.ok && Array.isArray(profileRes.data) && profileRes.data[0]
        ? mapCustomerRow(profileRes.data[0], true)
        : {
            id: userId,
            fullName: normalizedName,
            email: emailRes.value,
            contactNumber: contactRes.value,
            defaultDeliveryAddress: null,
            defaultDeliveryLandmark: null,
            preferredBranchId: null,
            preferredServiceMode: ORDER_TYPE_PICKUP,
            reducedMotionPref: "system",
            themePref: "default",
            emailVerified: true
          };
      return sendJson(
        res,
        201,
        {
          ok: true,
          authenticated: true,
          needsVerification: false,
          csrfToken: issued.csrfToken,
          customer
        },
        { "Set-Cookie": issued.cookieHeader }
      );
    }

    await enforceMinDelay(startedAt);
    return sendJson(res, 200, {
      ok: true,
      authenticated: false,
      needsVerification: true,
      message: "Account created. Check your email inbox and open the verification link to activate your account."
    });
  }

  if (method === "POST" && pathname === "/api/customer/auth/login") {
    const startedAt = Date.now();
    const body = await readJsonBody(req);
    const emailRes = validateEmail(body.email);
    const password = typeof body.password === "string" ? body.password : "";

    const limit = await consumeRateLimit(req, "login", { accountKey: emailRes.value });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        {
          ok: false,
          reason: "rate-limited",
          error:
            limit.status === 503
              ? "Authentication service temporarily busy. Try again shortly."
              : "Too many sign-in attempts. Wait a few minutes before retrying."
        },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!emailRes.valid || !password || password.length > 128) {
      return sendJson(res, 400, { ok: false, error: "Enter your email address and password." });
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: emailRes.value
    });
    if (!pre.ok) {
      return sendJson(res, 502, { ok: false, error: "Authentication service unavailable." });
    }
    if (pre.data?.blocked === "staff" || pre.data?.reason === "deactivated") {
      await enforceMinDelay(startedAt);
      return sendJson(res, 401, { ok: false, error: "Invalid email or password." });
    }
    if (pre.data?.reason === "locked") {
      await enforceMinDelay(startedAt);
      return sendJson(res, 423, {
        ok: false,
        reason: "locked",
        error: "Too many failed attempts. Your account is temporarily locked for 15 minutes."
      });
    }
    if (!pre.data?.found || !pre.data?.allowed) {
      await rpc("customer_auth_record_attempt", {
        p_server_secret: SESSION_SECRET,
        p_email: emailRes.value,
        p_success: false,
        p_ip: ip,
        p_user_agent: userAgent
      });
      await enforceMinDelay(startedAt);
      return sendJson(res, 401, { ok: false, error: "Invalid email or password." });
    }

    const signIn = await authSignIn(pre.data.email, password);
    if (!signIn.ok || !signIn.data?.access_token) {
      const errCode = String(signIn.data?.error_code || "").toLowerCase();
      const errMsg = String(signIn.data?.msg || signIn.data?.error_description || "");
      if (errCode === "email_not_confirmed" || /email not confirmed/i.test(errMsg)) {
        await enforceMinDelay(startedAt);
        return sendJson(res, 403, {
          ok: false,
          reason: "email-not-verified",
          email: pre.data.email,
          error: "Verify your email address first. Open the link we sent to your inbox or request a fresh one below."
        });
      }
      const rec = await rpc("customer_auth_record_attempt", {
        p_server_secret: SESSION_SECRET,
        p_email: pre.data.email,
        p_success: false,
        p_ip: ip,
        p_user_agent: userAgent
      });
      await enforceMinDelay(startedAt);
      if (rec.data?.locked) {
        return sendJson(res, 423, {
          ok: false,
          reason: "locked",
          error: "Too many failed attempts. Account locked for 15 minutes."
        });
      }
      return sendJson(res, 401, { ok: false, error: "Invalid email or password." });
    }

    await rpc("customer_auth_record_attempt", {
      p_server_secret: SESSION_SECRET,
      p_email: pre.data.email,
      p_success: true,
      p_ip: ip,
      p_user_agent: userAgent
    });

    if (pre.data.twoFactorEnabled === true) {
      const mfaLimit = await consumeRateLimit(req, "mfaSend", { accountKey: pre.data.customerId });
      if (!mfaLimit.allowed) {
        return sendRateLimitRejection(
          res,
          mfaLimit,
          "Verification service temporarily busy. Try again shortly.",
          "Too many verification code requests. Wait a few minutes before retrying."
        );
      }

      const rawChallenge = await startMfaEmailChallenge({
        req,
        res,
        customerId: pre.data.customerId,
        email: pre.data.email,
        purpose: "login",
        ip
      });
      if (!rawChallenge) return true;

      const challengeHash = hashSessionToken(rawChallenge);
      return sendJson(
        res,
        200,
        {
          ok: true,
          requiresTwoFactor: true,
          maskedEmail: maskEmail(pre.data.email),
          codeLength: EMAIL_OTP_LENGTH,
          expiresInSec: MFA_CHALLENGE_TTL_SEC,
          resendCooldownSec: MFA_RESEND_COOLDOWN_SEC
        },
        {
          "Set-Cookie": [
            buildMfaChallengeCookie(req, rawChallenge, MFA_CHALLENGE_TTL_SEC),
            buildMfaPendingTokensCookie(
              req,
              {
                customerId: pre.data.customerId,
                challengeHash,
                accessToken: signIn.data.access_token,
                refreshToken: signIn.data.refresh_token || "",
                expiresIn: signIn.data.expires_in
              },
              MFA_CHALLENGE_TTL_SEC
            )
          ]
        }
      );
    }

    const issued = await issueCustomerSession(req, {
      customerId: pre.data.customerId,
      accessToken: signIn.data.access_token,
      refreshToken: signIn.data.refresh_token || "",
      expiresIn: signIn.data.expires_in,
      ip,
      userAgent
    });
    if (!issued.ok) {
      return sendJson(res, 502, { ok: false, error: issued.error });
    }

    const customer = await fetchHydratedCustomer({
      customerId: pre.data.customerId,
      accessToken: signIn.data.access_token,
      fallbackEmail: pre.data.email,
      fallbackFullName: pre.data.fullName,
      fallbackContactNumber: pre.data.contactNumber,
      emailVerified: true,
      twoFactorEnabled: false
    });

    return sendJson(
      res,
      200,
      {
        ok: true,
        csrfToken: issued.csrfToken,
        customer
      },
      { "Set-Cookie": [issued.cookieHeader, ...clearMfaCookies(req, true)] }
    );
  }

  if (method === "POST" && pathname === "/api/customer/auth/2fa/verify") {
    const rawChallenge = readMfaChallengeCookie(req);
    if (!rawChallenge || rawChallenge.length < 32) {
      return sendJson(res, 401, {
        ok: false,
        reason: "mfa-required",
        error: "Sign in with your email and password first."
      });
    }

    const tokenHash = hashSessionToken(rawChallenge);
    const limit = await consumeRateLimit(req, "mfaVerify", { accountKey: tokenHash });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many verification attempts. Wait a few minutes before retrying."
      );
    }

    const body = await readJsonBody(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);

    if (body.useRecoveryCode === true) {
      const chRes = await rpc("customer_mfa_challenge_get", {
        p_server_secret: SESSION_SECRET,
        p_token_hash: tokenHash,
        p_purpose: "login"
      });
      if (!chRes.ok) {
        return sendJson(res, 502, { ok: false, error: "Verification service unavailable." });
      }
      if (!chRes.data?.ok) {
        const mapped = mapChallengeInvalidReason(chRes.data?.reason);
        return sendJson(
          res,
          401,
          { ok: false, reason: mapped.reason, error: mapped.error },
          { "Set-Cookie": clearMfaCookies(req, true) }
        );
      }

      const ch = chRes.data;
      const acctLimit = await consumeRateLimit(req, "mfaVerify", { accountKey: ch.customerId });
      if (!acctLimit.allowed) {
        return sendRateLimitRejection(
          res,
          acctLimit,
          "Verification service temporarily busy. Try again shortly.",
          "Too many verification attempts. Wait a few minutes before retrying."
        );
      }

      const ip = getClientIp(req);
      const recCheck = validateRecoveryCode(body.recoveryCode);
      if (!recCheck.valid) {
        return sendJson(res, 400, {
          ok: false,
          reason: "validation-error",
          error: recCheck.error
        });
      }
      const normalizedRec = recCheck.value;

      const pending = readMfaPendingTokensCookie(req);
      if (
        !pending ||
        !pending.accessToken ||
        pending.customerId !== ch.customerId ||
        pending.challengeHash !== tokenHash
      ) {
        return sendJson(
          res,
          401,
          { ok: false, reason: "expired", error: "Verification session expired. Sign in again." },
          { "Set-Cookie": clearMfaCookies(req, true) }
        );
      }

      const pendingUser = await authGetUser(pending.accessToken);
      if (!pendingUser.ok || pendingUser.data?.id !== ch.customerId) {
        return sendJson(
          res,
          401,
          { ok: false, reason: "expired", error: "Verification session expired. Sign in again." },
          { "Set-Cookie": clearMfaCookies(req, true) }
        );
      }

      const codeHash = hashRecoveryCode(ch.customerId, normalizedRec);
      const recRes = await rpc("customer_mfa_consume_recovery_code", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: ch.customerId,
        p_code_hash: codeHash,
        p_ip: ip
      });
      if (!recRes.ok) {
        return sendJson(res, 502, { ok: false, error: "Could not verify recovery code." });
      }
      if (!recRes.data?.ok) {
        const failRes = await rpc("customer_mfa_challenge_record_failure", {
          p_server_secret: SESSION_SECRET,
          p_token_hash: tokenHash,
          p_ip: ip
        });
        const failure = mapOtpFailureResponse(failRes, "Invalid recovery code.");
        const headers = failure.locked ? { "Set-Cookie": clearMfaCookies(req, true) } : {};
        return sendJson(res, 401, { ok: false, ...failure }, headers);
      }

      const consumeRes = await rpc("customer_mfa_challenge_consume", {
        p_server_secret: SESSION_SECRET,
        p_token_hash: tokenHash,
        p_ip: ip,
        p_event_type: "mfa_recovery_verified"
      });
      if (!consumeRes.ok || !consumeRes.data?.ok) {
        return sendJson(
          res,
          401,
          { ok: false, reason: "invalid", error: "Verification session is no longer valid. Sign in again." },
          { "Set-Cookie": clearMfaCookies(req, true) }
        );
      }

      const issued = await issueCustomerSession(req, {
        customerId: ch.customerId,
        accessToken: pending.accessToken,
        refreshToken: pending.refreshToken,
        expiresIn: pending.expiresIn,
        ip,
        userAgent
      });
      if (!issued.ok) {
        return sendJson(res, 502, { ok: false, error: issued.error });
      }

      const remaining = Number(recRes.data.remaining) || 0;
      const customer = await fetchHydratedCustomer({
        customerId: ch.customerId,
        accessToken: pending.accessToken,
        fallbackEmail: ch.email,
        fallbackFullName: ch.fullName,
        emailVerified: true,
        twoFactorEnabled: true,
        recoveryCodesRemaining: remaining
      });

      return sendJson(
        res,
        200,
        {
          ok: true,
          csrfToken: issued.csrfToken,
          customer,
          recoveryCodesRemaining: remaining
        },
        { "Set-Cookie": [issued.cookieHeader, ...clearMfaCookies(req, true)] }
      );
    }

    const code = typeof body.code === "string" ? body.code.trim() : "";
    const verified = await verifyEmailOtpChallenge({
      req,
      res,
      purpose: "login",
      code,
      eventType: "mfa_login_verified",
      clearPendingOnFail: true,
      missingChallengeMsg: "Sign in with your email and password first."
    });
    if (!verified) return true;

    const { challenge: ch, authData, ip } = verified;
    const issued = await issueCustomerSession(req, {
      customerId: ch.customerId,
      accessToken: authData.access_token,
      refreshToken: authData.refresh_token || "",
      expiresIn: authData.expires_in,
      ip,
      userAgent
    });
    if (!issued.ok) {
      return sendJson(res, 502, { ok: false, error: issued.error });
    }

    const customer = await fetchHydratedCustomer({
      customerId: ch.customerId,
      accessToken: authData.access_token,
      fallbackEmail: ch.email,
      fallbackFullName: ch.fullName,
      emailVerified: true,
      twoFactorEnabled: true
    });

    return sendJson(
      res,
      200,
      {
        ok: true,
        csrfToken: issued.csrfToken,
        customer
      },
      { "Set-Cookie": [issued.cookieHeader, ...clearMfaCookies(req, true)] }
    );
  }

  if (method === "POST" && pathname === "/api/customer/auth/2fa/resend") {
    const rawChallenge = readMfaChallengeCookie(req);
    if (!rawChallenge || rawChallenge.length < 32) {
      return sendJson(res, 401, {
        ok: false,
        reason: "mfa-required",
        error: "Sign in with your email and password first."
      });
    }

    const tokenHash = hashSessionToken(rawChallenge);
    const limit = await consumeRateLimit(req, "mfaSend", { accountKey: tokenHash });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many code requests. Wait a few minutes before retrying."
      );
    }

    const chRes = await rpc("customer_mfa_challenge_get", {
      p_server_secret: SESSION_SECRET,
      p_token_hash: tokenHash,
      p_purpose: "login"
    });
    if (!chRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Verification service unavailable." });
    }
    if (!chRes.data?.ok) {
      const mapped = mapChallengeInvalidReason(chRes.data?.reason);
      return sendJson(
        res,
        401,
        { ok: false, reason: mapped.reason, error: mapped.error },
        { "Set-Cookie": clearMfaCookies(req, true) }
      );
    }

    const touchRes = await rpc("customer_mfa_challenge_touch_resend", {
      p_server_secret: SESSION_SECRET,
      p_token_hash: tokenHash,
      p_cooldown_seconds: MFA_RESEND_COOLDOWN_SEC
    });
    if (!touchRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not resend verification code." });
    }
    if (!touchRes.data?.ok) {
      if (touchRes.data?.reason === "cooldown") {
        const retryAfterSec = Number(touchRes.data.retryAfterSec) || MFA_RESEND_COOLDOWN_SEC;
        return sendJson(
          res,
          429,
          {
            ok: false,
            reason: "cooldown",
            retryAfterSec,
            error: `Wait ${retryAfterSec}s before requesting another code.`
          },
          { "Retry-After": String(retryAfterSec) }
        );
      }
      if (touchRes.data?.reason === "max-resends") {
        return sendJson(
          res,
          429,
          {
            ok: false,
            reason: "max-resends",
            error: "Maximum code resends reached. Sign in again for a fresh code."
          },
          { "Set-Cookie": clearMfaCookies(req, true) }
        );
      }
      return sendJson(
        res,
        401,
        { ok: false, reason: "invalid", error: "Verification session expired. Sign in again." },
        { "Set-Cookie": clearMfaCookies(req, true) }
      );
    }

    const otpSend = await sendOtpEmailOrError(chRes.data.email, req);
    if (!otpSend.ok) {
      const payload = {
        ok: false,
        reason: otpSend.reason,
        error: otpSend.error
      };
      const headers = {};
      if (otpSend.retryAfterSec > 0) {
        payload.retryAfterSec = otpSend.retryAfterSec;
        headers["Retry-After"] = String(otpSend.retryAfterSec);
      }
      return sendJson(res, otpSend.status, payload, headers);
    }

    return sendJson(res, 200, {
      ok: true,
      codeLength: EMAIL_OTP_LENGTH,
      resendCooldownSec: MFA_RESEND_COOLDOWN_SEC
    });
  }

  if (method === "POST" && pathname === "/api/customer/auth/logout") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    await Promise.allSettled([
      rpc("customer_session_revoke", {
        p_server_secret: SESSION_SECRET,
        p_token_hash: auth.tokenHash,
        p_ip: getClientIp(req)
      }),
      authSignOut(auth.token)
    ]);
    return sendJson(
      res,
      200,
      { ok: true },
      {
        "Set-Cookie": [
          clearCustomerSessionCookie(req),
          clearMfaChallengeCookie(req),
          clearMfaPendingTokensCookie(req)
        ]
      }
    );
  }

  if (method === "POST" && pathname === "/api/customer/auth/logout-all") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    await Promise.allSettled([
      rpc("customer_sessions_revoke_all", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: auth.customer.id,
        p_ip: getClientIp(req)
      }),
      authSignOut(auth.token)
    ]);
    return sendJson(
      res,
      200,
      { ok: true },
      {
        "Set-Cookie": [
          clearCustomerSessionCookie(req),
          clearMfaChallengeCookie(req),
          clearMfaPendingTokensCookie(req)
        ]
      }
    );
  }

  if (method === "POST" && pathname === "/api/customer/auth/resend-verification") {
    const startedAt = Date.now();
    const body = await readJsonBody(req);
    const emailRes = validateEmail(body.email);
    const limit = await consumeRateLimit(req, "passwordReset", { accountKey: emailRes.value });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        {
          ok: false,
          reason: "rate-limited",
          retryAfterSec: limit.retryAfterSec,
          error: "Please wait before requesting another verification email."
        },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!emailRes.valid) {
      return sendJson(res, 400, { ok: false, error: emailRes.error });
    }

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: emailRes.value
    });
    if (pre.ok && pre.data?.found && pre.data?.blocked !== "staff" && pre.data?.emailConfirmed === false) {
      const resendRes = await authResendVerification({
        email: emailRes.value,
        emailRedirectTo: `${getTrustedOrigin(req)}/login?verified=1`
      });
      if (!resendRes.ok) {
        const info = classifyGoTrueEmailError(resendRes);
        logServerEvent(
          "warn",
          "customer_resend_verification_failed",
          {
            status: info.status,
            errorCode: info.errorCode,
            detail: info.detail,
            rateLimited: info.isRateLimited,
            deliveryFailed: info.isEmailDeliveryFailure
          },
          req
        );
      }
    }

    await enforceMinDelay(startedAt);
    return sendJson(res, 200, {
      ok: true,
      message: "If an unverified customer account exists for that email, a fresh verification link has been sent."
    });
  }

  if (method === "POST" && pathname === "/api/customer/auth/forgot-password") {
    const startedAt = Date.now();
    const body = await readJsonBody(req);
    const emailRes = validateEmail(body.email);
    const limit = await consumeRateLimit(req, "passwordReset", { accountKey: emailRes.value });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, reason: "rate-limited", retryAfterSec: limit.retryAfterSec, error: "Please wait before requesting another reset email." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!emailRes.valid) {
      return sendJson(res, 400, { ok: false, error: emailRes.error });
    }

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: emailRes.value
    });
    if (pre.ok && pre.data?.found && pre.data?.blocked !== "staff") {
      const recRes = await authRecoverPassword({
        email: emailRes.value,
        redirectTo: `${getTrustedOrigin(req)}/login?mode=reset`
      });
      if (!recRes.ok) {
        const info = classifyGoTrueEmailError(recRes);
        logServerEvent(
          "warn",
          "customer_password_reset_email_failed",
          {
            status: info.status,
            errorCode: info.errorCode,
            detail: info.detail,
            rateLimited: info.isRateLimited,
            deliveryFailed: info.isEmailDeliveryFailure
          },
          req
        );
      } else if (pre.data.customerId && !pre.data.authOnly) {
        await rpc("customer_record_audit", {
          p_server_secret: SESSION_SECRET,
          p_customer_id: pre.data.customerId,
          p_event_type: "password_reset_requested",
          p_details: {},
          p_ip: getClientIp(req)
        });
      }
    }

    await enforceMinDelay(startedAt);
    return sendJson(res, 200, {
      ok: true,
      message: "If a customer account exists for that email, a password reset link has been sent."
    });
  }

  if (method === "POST" && pathname === "/api/customer/auth/verify-callback") {
    const limit = await consumeRateLimit(req, "verifyCallback");
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, reason: "rate-limited", error: "Too many verification attempts. Try again later." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    const body = await readJsonBody(req);
    let accessToken = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
    let refreshToken = typeof body.refreshToken === "string" ? body.refreshToken.trim() : "";
    let expiresIn = Number(body.expiresIn) || 3600;
    const tokenHash = typeof body.tokenHash === "string" ? body.tokenHash.trim() : "";
    const type = typeof body.type === "string" ? body.type.trim().toLowerCase() : "signup";
    const suppliedOAuthState = typeof body.oauthState === "string" ? body.oauthState.trim() : "";
    const cookieOAuthState = readOAuthStateCookie(req);
    const hasValidOAuthState = () => {
      if (cookieOAuthState.length < 16 || suppliedOAuthState.length < 16) return false;
      const a = Buffer.from(cookieOAuthState, "utf8");
      const b = Buffer.from(suppliedOAuthState, "utf8");
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    };
    const clearOAuthHeaders = () => (cookieOAuthState ? { "Set-Cookie": clearOAuthStateCookie(req) } : {});

    if (type === "oauth" && !hasValidOAuthState()) {
      return sendJson(
        res,
        403,
        { ok: false, error: "Your sign-in session expired. Start sign-in again." },
        { "Set-Cookie": clearOAuthStateCookie(req) }
      );
    }

    if (!accessToken && tokenHash) {
      const verified = await authVerifyOtp({ tokenHash, type });
      if (!verified.ok || !verified.data?.access_token) {
        return sendJson(res, 400, { ok: false, error: "This verification link is invalid or has expired." }, clearOAuthHeaders());
      }
      accessToken = verified.data.access_token;
      refreshToken = verified.data.refresh_token || "";
      expiresIn = Number(verified.data.expires_in) || 3600;
    }

    if (!accessToken) {
      return sendJson(res, 400, { ok: false, error: "Missing verification token." }, clearOAuthHeaders());
    }

    const userRes = await authGetUser(accessToken);
    if (!userRes.ok || !userRes.data?.id || !userRes.data?.email) {
      return sendJson(res, 401, { ok: false, error: "This verification link is invalid or has expired." }, clearOAuthHeaders());
    }

    const user = userRes.data;
    const authProvider = String(user.app_metadata?.provider || "email").toLowerCase();
    const isOAuthFlow = type === "oauth" || (authProvider !== "email" && type !== "recovery");
    if (isOAuthFlow && !hasValidOAuthState()) {
      return sendJson(
        res,
        403,
        { ok: false, error: "Your sign-in session expired. Start sign-in again." },
        { "Set-Cookie": clearOAuthStateCookie(req) }
      );
    }

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: user.email
    });
    if (!pre.ok || pre.data?.blocked === "staff" || pre.data?.reason === "deactivated" || pre.data?.reason === "locked") {
      return sendJson(res, 403, { ok: false, error: "This account cannot be used for customer sign-in." }, clearOAuthHeaders());
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);

    if (!pre.data?.found || pre.data?.authOnly) {
      const metaName =
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        String(user.email).split("@")[0].replace(/[^a-zA-Z0-9 .'-]/g, " ").trim() ||
        "MenuBurger Customer";
      const formattedMeta = formatCustomerName(metaName);
      const safeMetaName = (formattedMeta.length >= 2 ? formattedMeta : "MenuBurger Customer").slice(0, 40);
      const reg = await rpc("customer_register_profile", {
        p_server_secret: SESSION_SECRET,
        p_user_id: user.id,
        p_email: user.email,
        p_full_name: safeMetaName,
        p_contact_number: user.user_metadata?.contact_number || "",
        p_ip: ip,
        p_user_agent: userAgent
      });
      if (!reg.ok || !reg.data?.ok) {
        return sendJson(res, 502, { ok: false, error: "Could not initialize customer profile." }, clearOAuthHeaders());
      }
    }

    if (type === "recovery") {
      return sendJson(
        res,
        200,
        {
          ok: true,
          mode: "recovery",
          email: user.email
        },
        { "Set-Cookie": buildRecoveryCookie(req, accessToken) }
      );
    }

    if (pre.data?.twoFactorEnabled === true) {
      return sendJson(
        res,
        403,
        {
          ok: false,
          reason: "mfa-required",
          error: "Two-factor verification must be completed through the sign-in form."
        },
        clearOAuthHeaders()
      );
    }

    await rpc("customer_record_audit", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: user.id,
      p_event_type: "email_verified",
      p_details: { type: isOAuthFlow ? "oauth" : type },
      p_ip: ip
    });

    const issued = await issueCustomerSession(req, {
      customerId: user.id,
      accessToken,
      refreshToken,
      expiresIn,
      ip,
      userAgent
    });
    if (!issued.ok) {
      return sendJson(res, 502, { ok: false, error: issued.error }, clearOAuthHeaders());
    }

    const customer = await fetchHydratedCustomer({
      customerId: user.id,
      accessToken,
      fallbackEmail: user.email,
      fallbackFullName: user.user_metadata?.full_name || "Customer",
      emailVerified: true,
      twoFactorEnabled: Boolean(pre.data?.twoFactorEnabled)
    });

    const cookiesToSet = isOAuthFlow || cookieOAuthState
      ? [issued.cookieHeader, clearOAuthStateCookie(req)]
      : issued.cookieHeader;

    return sendJson(
      res,
      200,
      {
        ok: true,
        mode: isOAuthFlow ? "oauth" : (type || "signup"),
        csrfToken: issued.csrfToken,
        customer
      },
      { "Set-Cookie": cookiesToSet }
    );
  }

  if (method === "GET" && pathname === "/api/customer/2fa/status") {
    const auth = await requireCustomer(req);
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const [statusRes, preRes] = await Promise.all([
      rpc("customer_mfa_get_status", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: auth.customer.id
      }),
      rpc("customer_auth_precheck", {
        p_server_secret: SESSION_SECRET,
        p_email: auth.customer.email
      }).catch(() => ({ ok: false }))
    ]);
    if (!statusRes.ok || !statusRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load two-factor settings." });
    }
    return sendJson(res, 200, {
      ok: true,
      enabled: Boolean(statusRes.data.enabled),
      enabledAt: statusRes.data.enabledAt || null,
      recoveryCodesRemaining: Number(statusRes.data.recoveryCodesRemaining) || 0,
      hasPassword: preRes.ok ? preRes.data?.hasPassword !== false : true,
      codeLength: EMAIL_OTP_LENGTH
    });
  }

  if (method === "POST" && pathname === "/api/customer/2fa/enable/start") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "mfaSend", { accountKey: auth.customer.id });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many verification email requests. Wait a few minutes before retrying."
      );
    }

    const statusRes = await rpc("customer_mfa_get_status", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: auth.customer.id
    });
    if (!statusRes.ok || !statusRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to check two-factor status." });
    }
    if (statusRes.data.enabled === true) {
      return sendJson(res, 400, {
        ok: false,
        reason: "already-enabled",
        error: "Email two-factor authentication is already turned on."
      });
    }

    const rawChallenge = await startMfaEmailChallenge({
      req,
      res,
      customerId: auth.customer.id,
      email: auth.customer.email,
      purpose: "enable",
      ip: getClientIp(req)
    });
    if (!rawChallenge) return true;

    return sendJson(
      res,
      200,
      {
        ok: true,
        maskedEmail: maskEmail(auth.customer.email),
        codeLength: EMAIL_OTP_LENGTH,
        expiresInSec: MFA_CHALLENGE_TTL_SEC,
        resendCooldownSec: MFA_RESEND_COOLDOWN_SEC
      },
      { "Set-Cookie": buildMfaChallengeCookie(req, rawChallenge, MFA_CHALLENGE_TTL_SEC) }
    );
  }

  if (method === "POST" && pathname === "/api/customer/2fa/enable/confirm") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "mfaVerify", { accountKey: auth.customer.id });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many verification attempts. Wait a few minutes before retrying."
      );
    }

    const body = await readJsonBody(req);
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const verified = await verifyEmailOtpChallenge({
      req,
      res,
      purpose: "enable",
      code,
      expectedCustomerId: auth.customer.id,
      eventType: "mfa_enabled",
      clearPendingOnFail: false,
      missingChallengeMsg: "Start two-factor setup first to receive a verification code."
    });
    if (!verified) return true;

    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(auth.customer.id, c));
    const setRes = await rpc("customer_mfa_set_enabled", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: auth.customer.id,
      p_enabled: true,
      p_recovery_hashes: recoveryHashes,
      p_ip: verified.ip
    });
    if (!setRes.ok || !setRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not save two-factor settings." });
    }

    return sendJson(
      res,
      200,
      {
        ok: true,
        enabled: true,
        recoveryCodes,
        recoveryCodesRemaining: recoveryCodes.length
      },
      { "Set-Cookie": clearMfaChallengeCookie(req) }
    );
  }

  if (method === "POST" && pathname === "/api/customer/2fa/disable/start") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "mfaSend", { accountKey: auth.customer.id });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many verification email requests. Wait a few minutes before retrying."
      );
    }

    const statusRes = await rpc("customer_mfa_get_status", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: auth.customer.id
    });
    if (!statusRes.ok || !statusRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to check two-factor status." });
    }
    if (statusRes.data.enabled !== true) {
      return sendJson(res, 400, {
        ok: false,
        reason: "not-enabled",
        error: "Email two-factor authentication is already off."
      });
    }

    const rawChallenge = await startMfaEmailChallenge({
      req,
      res,
      customerId: auth.customer.id,
      email: auth.customer.email,
      purpose: "disable",
      ip: getClientIp(req)
    });
    if (!rawChallenge) return true;

    return sendJson(
      res,
      200,
      {
        ok: true,
        maskedEmail: maskEmail(auth.customer.email),
        codeLength: EMAIL_OTP_LENGTH,
        expiresInSec: MFA_CHALLENGE_TTL_SEC,
        resendCooldownSec: MFA_RESEND_COOLDOWN_SEC
      },
      { "Set-Cookie": buildMfaChallengeCookie(req, rawChallenge, MFA_CHALLENGE_TTL_SEC) }
    );
  }

  if (method === "POST" && pathname === "/api/customer/2fa/disable/confirm") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "mfaVerify", { accountKey: auth.customer.id });
    if (!limit.allowed) {
      return sendRateLimitRejection(
        res,
        limit,
        "Verification service temporarily busy. Try again shortly.",
        "Too many verification attempts. Wait a few minutes before retrying."
      );
    }

    const [statusRes, preRes] = await Promise.all([
      rpc("customer_mfa_get_status", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: auth.customer.id
      }),
      rpc("customer_auth_precheck", {
        p_server_secret: SESSION_SECRET,
        p_email: auth.customer.email
      }).catch(() => ({ ok: false }))
    ]);
    if (!statusRes.ok || !statusRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to verify two-factor settings." });
    }
    if (statusRes.data.enabled !== true) {
      return sendJson(res, 400, {
        ok: false,
        reason: "not-enabled",
        error: "Email two-factor authentication is already off."
      });
    }

    const body = await readJsonBody(req);
    const ip = getClientIp(req);
    const hasPassword = preRes.ok ? preRes.data?.hasPassword !== false : true;

    if (hasPassword) {
      const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
      if (!currentPassword) {
        return sendJson(res, 400, {
          ok: false,
          reason: "validation-error",
          field: "currentPassword",
          error: "Enter your current password."
        });
      }
      const pwCheck = await authSignIn(auth.customer.email, currentPassword);
      if (!pwCheck.ok || !pwCheck.data?.access_token) {
        return sendJson(res, 401, {
          ok: false,
          reason: "wrong-current-password",
          field: "currentPassword",
          error: "Current password is incorrect."
        });
      }
    }

    const useRecovery =
      body.useRecoveryCode === true ||
      (typeof body.recoveryCode === "string" && body.recoveryCode.trim().length > 0 && !body.code);

    if (useRecovery) {
      const recCheck = validateRecoveryCode(body.recoveryCode);
      if (!recCheck.valid) {
        return sendJson(res, 400, {
          ok: false,
          reason: "validation-error",
          field: "recoveryCode",
          error: recCheck.error
        });
      }
      const normalizedRec = recCheck.value;
      const codeHash = hashRecoveryCode(auth.customer.id, normalizedRec);
      const recRes = await rpc("customer_mfa_consume_recovery_code", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: auth.customer.id,
        p_code_hash: codeHash,
        p_ip: ip
      });
      if (!recRes.ok) {
        return sendJson(res, 502, { ok: false, error: "Could not verify recovery code." });
      }
      if (!recRes.data?.ok) {
        return sendJson(res, 401, {
          ok: false,
          reason: "invalid-code",
          field: "recoveryCode",
          error: "Invalid recovery code. Check the code and try again."
        });
      }
      const rawChallenge = readMfaChallengeCookie(req);
      if (rawChallenge && rawChallenge.length >= 32) {
        await rpc("customer_mfa_challenge_consume", {
          p_server_secret: SESSION_SECRET,
          p_token_hash: hashSessionToken(rawChallenge),
          p_ip: ip,
          p_event_type: "mfa_disabled_with_recovery"
        }).catch(() => {});
      }
    } else {
      const code = typeof body.code === "string" ? body.code.trim() : "";
      const verified = await verifyEmailOtpChallenge({
        req,
        res,
        purpose: "disable",
        code,
        expectedCustomerId: auth.customer.id,
        eventType: "mfa_disabled",
        clearPendingOnFail: false,
        missingChallengeMsg: "Request a verification code first, or use a recovery code.",
        fieldName: "code"
      });
      if (!verified) return true;
    }

    const setRes = await rpc("customer_mfa_set_enabled", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: auth.customer.id,
      p_enabled: false,
      p_recovery_hashes: null,
      p_ip: ip
    });
    if (!setRes.ok || !setRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not turn off two-factor authentication." });
    }

    return sendJson(
      res,
      200,
      { ok: true, enabled: false },
      { "Set-Cookie": clearMfaCookies(req, true) }
    );
  }

  if (method === "POST" && pathname === "/api/customer/auth/reset-password") {
    const body = await readJsonBody(req);
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    const policy = validatePasswordPolicy(newPassword);
    if (!policy.valid) {
      return sendJson(res, 400, { ok: false, reason: "weak-password", error: policy.error });
    }

    const recoveryToken = readRecoveryCookie(req);
    if (recoveryToken) {
      const limit = await consumeRateLimit(req, "passwordChange");
      if (!limit.allowed) {
        return sendJson(
          res,
          limit.status,
          { ok: false, error: "Too many password reset attempts. Wait before retrying." },
          { "Retry-After": String(limit.retryAfterSec) }
        );
      }
      const userRes = await authGetUser(recoveryToken);
      if (!userRes.ok || !userRes.data?.id) {
        return sendJson(
          res,
          401,
          { ok: false, error: "Your password reset link has expired. Request a new one." },
          { "Set-Cookie": clearRecoveryCookie(req) }
        );
      }
      const resRpc = await rpc("customer_change_password", { p_new_password: newPassword }, recoveryToken);
      if (!resRpc.ok) {
        return sendJson(res, 502, { ok: false, error: "Could not update password." });
      }
      if (!resRpc.data?.ok) {
        return sendJson(res, 400, {
          ok: false,
          reason: resRpc.data?.reason,
          error: resRpc.data?.message || "Password reset rejected."
        });
      }
      return sendJson(
        res,
        200,
        { ok: true, message: "Password updated. You can now sign in with your new password." },
        { "Set-Cookie": [clearRecoveryCookie(req), clearCustomerSessionCookie(req)] }
      );
    }

    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "passwordChange", { accountKey: auth.customer.id });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, error: "Too many password change attempts. Wait before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: auth.customer.email
    });
    const hasPassword = pre.ok ? pre.data?.hasPassword !== false : true;

    if (hasPassword) {
      const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
      if (!currentPassword) {
        return sendJson(res, 400, { ok: false, error: "Enter your current password." });
      }
      const verifyCurrent = await authSignIn(auth.customer.email, currentPassword);
      if (!verifyCurrent.ok || !verifyCurrent.data?.access_token) {
        return sendJson(res, 400, { ok: false, reason: "wrong-current-password", error: "Current password is incorrect." });
      }
    }

    const resRpc = await rpc("customer_change_password", { p_new_password: newPassword }, auth.token);
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not update password." });
    }
    if (!resRpc.data?.ok) {
      return sendJson(res, 400, {
        ok: false,
        reason: resRpc.data?.reason,
        error: resRpc.data?.message || "Password change rejected."
      });
    }

    const reSignIn = await authSignIn(auth.customer.email, newPassword);
    if (reSignIn.ok && reSignIn.data?.access_token) {
      const issued = await issueCustomerSession(req, {
        customerId: auth.customer.id,
        accessToken: reSignIn.data.access_token,
        refreshToken: reSignIn.data.refresh_token || "",
        expiresIn: reSignIn.data.expires_in,
        ip: getClientIp(req),
        userAgent: String(req.headers["user-agent"] || "").slice(0, 240)
      });
      if (issued.ok) {
        return sendJson(
          res,
          200,
          {
            ok: true,
            csrfToken: issued.csrfToken,
            message: hasPassword
              ? "Password updated. Other sessions have been signed out."
              : "Password set. Other sessions have been signed out."
          },
          { "Set-Cookie": issued.cookieHeader }
        );
      }
    }
    return sendJson(
      res,
      200,
      {
        ok: true,
        reauthRequired: true,
        message: hasPassword
          ? "Password updated. Sign in again with your new password."
          : "Password set. Sign in again with your email and new password."
      },
      { "Set-Cookie": clearCustomerSessionCookie(req) }
    );
  }

  const oauthMatch = pathname.match(/^\/api\/customer\/auth\/oauth\/(google|facebook)$/);
  if (method === "GET" && oauthMatch) {
    const provider = oauthMatch[1];
    const settingsRes = await authGetSettings();
    if (!settingsRes.ok || settingsRes.data?.external?.[provider] !== true) {
      return sendJson(res, 404, { ok: false, error: "This sign-in provider is not currently enabled." });
    }
    const state = generateRandomToken(24);
    const redirectTo = `${getTrustedOrigin(req)}/login?mode=oauth&oauth_state=${encodeURIComponent(state)}`;
    const target = `${SUPABASE_URL}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(redirectTo)}`;
    applySecurityHeaders(res, { isHtml: false, req });
    res.statusCode = 302;
    res.setHeader("Set-Cookie", buildOAuthStateCookie(req, state));
    res.setHeader("Location", target);
    res.setHeader("Cache-Control", "no-store");
    res.end();
    return true;
  }

  if (method === "GET" && pathname === "/api/customer/profile") {
    const auth = await requireCustomer(req);
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const [profileRes, preRes] = await Promise.all([
      select("customers", "select=*&limit=1", auth.token),
      rpc("customer_auth_precheck", {
        p_server_secret: SESSION_SECRET,
        p_email: auth.customer.email
      }).catch(() => ({ ok: false }))
    ]);
    if (!profileRes.ok || !Array.isArray(profileRes.data) || !profileRes.data[0]) {
      return sendJson(res, 502, { ok: false, error: "Unable to load customer profile." });
    }
    const customer = mapCustomerRow(profileRes.data[0], auth.customer.emailVerified, {
      twoFactorEnabled: auth.customer.twoFactorEnabled,
      recoveryCodesRemaining: auth.customer.recoveryCodesRemaining
    });
    if (preRes.ok && typeof preRes.data?.hasPassword === "boolean") {
      customer.hasPassword = preRes.data.hasPassword;
    }
    return sendJson(res, 200, {
      ok: true,
      customer
    });
  }

  if (method === "PATCH" && pathname === "/api/customer/profile") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const body = await readJsonBody(req);
    const validation = validateCustomerProfile(body);
    if (!validation.valid) {
      return sendJson(res, 400, {
        ok: false,
        reason: "validation-error",
        errors: validation.errors,
        firstErrorField: validation.firstErrorField,
        error: validation.errors[validation.firstErrorField] || "Check your profile details."
      });
    }

    const dbPatch = {};
    const n = validation.normalized;
    if (n.fullName !== undefined) dbPatch.full_name = formatCustomerName(n.fullName);
    if (n.contactNumber !== undefined) dbPatch.contact_number = n.contactNumber;
    if (n.defaultDeliveryAddress !== undefined) dbPatch.default_delivery_address = n.defaultDeliveryAddress;
    if (n.defaultDeliveryLandmark !== undefined) dbPatch.default_delivery_landmark = n.defaultDeliveryLandmark;
    if (n.preferredBranchId !== undefined) dbPatch.preferred_branch_id = n.preferredBranchId;
    if (n.preferredServiceMode !== undefined) dbPatch.preferred_service_mode = n.preferredServiceMode;
    if (n.reducedMotionPref !== undefined) dbPatch.reduced_motion_pref = n.reducedMotionPref;
    if (n.themePref !== undefined) dbPatch.theme_pref = n.themePref;
    const touchedUiPrefs =
      n.preferredServiceMode !== undefined ||
      n.reducedMotionPref !== undefined ||
      n.themePref !== undefined;
    if (touchedUiPrefs) {
      dbPatch.ui_prefs_updated_at = new Date().toISOString();
    }

    if (Object.keys(dbPatch).length === 0) {
      return sendJson(res, 200, {
        ok: true,
        customer: {
          ...auth.customer,
          fullName: formatCustomerName(auth.customer.fullName || ""),
          themePref: auth.customer.themePref || "default",
          uiPrefsUpdatedAt: auth.customer.uiPrefsUpdatedAt || null
        }
      });
    }

    const updated = await patch(
      "customers",
      `id=eq.${encodeURIComponent(auth.customer.id)}`,
      dbPatch,
      auth.token
    );
    if (!updated.ok || !Array.isArray(updated.data) || !updated.data[0]) {
      return sendJson(res, 502, { ok: false, error: "Could not save profile changes." });
    }

    await rpc("customer_record_audit", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: auth.customer.id,
      p_event_type: "profile_updated",
      p_details: { fields: Object.keys(dbPatch) },
      p_ip: getClientIp(req)
    });

    const mappedCustomer = mapCustomerRow(updated.data[0], auth.customer.emailVerified, {
      twoFactorEnabled: auth.customer.twoFactorEnabled,
      recoveryCodesRemaining: auth.customer.recoveryCodesRemaining
    });

    const extraHeaders = {};
    if (touchedUiPrefs && mappedCustomer) {
      const tsMs = mappedCustomer.uiPrefsUpdatedAt ? Date.parse(mappedCustomer.uiPrefsUpdatedAt) || Date.now() : Date.now();
      const payload = encodeURIComponent(
        JSON.stringify({
          t: mappedCustomer.themePref || "default",
          m: mappedCustomer.reducedMotionPref || "system",
          s: mappedCustomer.preferredServiceMode || ORDER_TYPE_PICKUP,
          tu: tsMs,
          mu: tsMs,
          su: tsMs
        })
      );
      const isHttps = isRequestHttps(req);
      extraHeaders["Set-Cookie"] = `mb_ui_prefs=${payload}; Path=/; Max-Age=31536000; SameSite=Lax${isHttps ? "; Secure" : ""}`;
    }

    return sendJson(
      res,
      200,
      {
        ok: true,
        customer: mappedCustomer
      },
      extraHeaders
    );
  }

  if (method === "GET" && pathname === "/api/customer/cart") {
    const auth = await requireCustomer(req);
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const cartRes = await select("customer_carts", "select=*&limit=1", auth.token);
    if (!cartRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load saved cart." });
    }
    const row = Array.isArray(cartRes.data) && cartRes.data[0] ? cartRes.data[0] : null;
    return sendJson(res, 200, {
      ok: true,
      cart: row
        ? {
            branchId: row.branch_id || null,
            items: Array.isArray(row.items) ? row.items : [],
            promoCode: row.promo_code || "",
            orderNote: row.order_note || "",
            orderType: ORDER_TYPES.includes(row.order_type) ? row.order_type : ORDER_TYPE_PICKUP,
            updatedAt: row.updated_at || null
          }
        : null
    });
  }

  if (method === "PUT" && pathname === "/api/customer/cart") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const body = await readJsonBody(req);
    const branchId = typeof body.branchId === "string" && /^[a-z0-9_-]{1,40}$/.test(body.branchId.trim())
      ? body.branchId.trim()
      : null;
    const orderType = ORDER_TYPES.includes(body.orderType) ? body.orderType : ORDER_TYPE_PICKUP;
    const payload = {
      customer_id: auth.customer.id,
      branch_id: branchId,
      items: sanitizeCartItems(body.items),
      promo_code: typeof body.promoCode === "string" ? body.promoCode.trim().toUpperCase().slice(0, 40) : "",
      order_note: typeof body.orderNote === "string" ? body.orderNote.trim().slice(0, 200) : "",
      order_type: orderType
    };

    const upserted = await insert(
      "customer_carts",
      payload,
      auth.token,
      "resolution=merge-duplicates,return=representation"
    );
    if (!upserted.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to save cart." });
    }
    const row = Array.isArray(upserted.data) && upserted.data[0] ? upserted.data[0] : payload;
    return sendJson(res, 200, {
      ok: true,
      cart: {
        branchId: row.branch_id || null,
        items: Array.isArray(row.items) ? row.items : [],
        promoCode: row.promo_code || "",
        orderNote: row.order_note || "",
        orderType: row.order_type || ORDER_TYPE_PICKUP,
        updatedAt: row.updated_at || new Date().toISOString()
      }
    });
  }

  if (method === "GET" && pathname === "/api/customer/orders") {
    const auth = await requireCustomer(req);
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const rpcRes = await rpc("customer_list_orders", {}, auth.token);
    if (!rpcRes.ok || !rpcRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load your orders." });
    }
    const orders = Array.isArray(rpcRes.data.orders) ? rpcRes.data.orders.map(normalizeCustomerOrder) : [];
    return sendJson(res, 200, { ok: true, orders });
  }

  if (method === "POST" && pathname === "/api/customer/orders") {
    return await handlePlaceCustomerOrder(req, res);
  }

  if (method === "POST" && pathname === "/api/customer/orders/claim") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const body = await readJsonBody(req);
    const rawTokens = Array.isArray(body.tokens) ? body.tokens.slice(0, 20) : [];
    const tokens = rawTokens
      .filter((t) => t && typeof t.orderNumber === "string" && typeof t.trackingToken === "string")
      .map((t) => ({
        orderNumber: t.orderNumber.trim().slice(0, 40),
        trackingToken: t.trackingToken.trim().slice(0, 120)
      }));
    if (tokens.length === 0) {
      return sendJson(res, 200, { ok: true, claimed: 0 });
    }
    const rpcRes = await rpc("customer_claim_guest_orders", { p_tokens: tokens }, auth.token);
    if (!rpcRes.ok || !rpcRes.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to claim previous orders." });
    }
    return sendJson(res, 200, { ok: true, claimed: Number(rpcRes.data.claimed) || 0 });
  }

  const custOrderCancelMatch = pathname.match(/^\/api\/customer\/orders\/([A-Za-z0-9-]+)\/cancel$/);
  if (method === "POST" && custOrderCancelMatch) {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const orderNumber = custOrderCancelMatch[1];
    const body = await readJsonBody(req);
    const reason = typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 160)
      : "Cancelled by customer";
    const rpcRes = await rpc(
      "customer_cancel_order",
      { p_order_number: orderNumber, p_reason: reason },
      auth.token
    );
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to cancel order." });
    }
    if (!rpcRes.data?.ok) {
      const code = rpcRes.data?.reason === "not-found" ? 404 : 400;
      return sendJson(res, code, rpcRes.data);
    }
    return sendJson(res, 200, { ok: true, order: normalizeCustomerOrder(rpcRes.data.order) });
  }

  const custOrderMatch = pathname.match(/^\/api\/customer\/orders\/([A-Za-z0-9-]+)$/);
  if (method === "GET" && custOrderMatch) {
    const auth = await requireCustomer(req);
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, reason: auth.reason, error: auth.error });
    }
    const orderNumber = custOrderMatch[1];
    const rpcRes = await rpc("customer_get_order", { p_order_number: orderNumber }, auth.token);
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load order." });
    }
    if (!rpcRes.data?.ok) {
      return sendJson(res, 404, { ok: false, reason: "not-found", error: "Order not found." });
    }
    return sendJson(res, 200, { ok: true, order: normalizeCustomerOrder(rpcRes.data.order) });
  }

  return false;
}
