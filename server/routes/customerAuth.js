import { SESSION_SECRET, SUPABASE_URL, getTrustedOrigin } from "../config/env.js";
import {
  authGetSettings,
  authGetUser,
  authRecoverPassword,
  authResendVerification,
  authSignIn,
  authSignOut,
  authSignUp,
  authVerifyOtp,
  insert,
  patch,
  rpc,
  select
} from "../db/supabase.js";
import { generateRandomToken } from "../middleware/auth.js";
import {
  buildOAuthStateCookie,
  buildRecoveryCookie,
  clearCustomerSessionCookie,
  clearRecoveryCookie,
  getActiveCustomerSession,
  issueCustomerSession,
  readRecoveryCookie,
  requireCustomer
} from "../middleware/customerAuth.js";
import { applySecurityHeaders } from "../middleware/securityHeaders.js";
import { consumeRateLimit, getClientIp } from "../middleware/rateLimit.js";
import { enforceMinDelay, readJsonBody, sendJson } from "../utils/http.js";
import { normalizeCustomerOrder, handlePlaceCustomerOrder } from "./public.js";
import {
  ORDER_TYPES,
  ORDER_TYPE_PICKUP
} from "../../shared/config.js";
import {
  validateCustomerName,
  validateCustomerProfile,
  validateEmail,
  validatePasswordPolicy,
  validatePhilippineMobile
} from "../../shared/validation.js";

function mapCustomerRow(row, emailVerified = true) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    fullName: row.full_name || "",
    email: row.email || "",
    contactNumber: row.contact_number || "",
    defaultDeliveryAddress: row.default_delivery_address || null,
    defaultDeliveryLandmark: row.default_delivery_landmark || null,
    preferredBranchId: row.preferred_branch_id || null,
    preferredServiceMode: row.preferred_service_mode || ORDER_TYPE_PICKUP,
    reducedMotionPref: row.reduced_motion_pref || "system",
    emailVerified: Boolean(emailVerified),
    createdAt: row.created_at || null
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
      customer: ctx.customer,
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

    const genericSignupMessage =
      "Check your email inbox to continue creating your account. If an account already exists for this email, sign in instead.";

    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: emailRes.value
    });
    if (!pre.ok) {
      return sendJson(res, 502, { ok: false, error: "Authentication service unavailable." });
    }
    if (pre.data?.blocked === "staff" || pre.data?.found) {
      await enforceMinDelay(startedAt);
      return sendJson(res, 200, {
        ok: true,
        authenticated: false,
        needsVerification: true,
        message: genericSignupMessage
      });
    }

    const origin = getTrustedOrigin(req);
    const signUpRes = await authSignUp({
      email: emailRes.value,
      password,
      emailRedirectTo: `${origin}/login?verified=1`,
      data: {
        full_name: nameRes.value,
        contact_number: contactRes.value,
        account_type: "customer"
      }
    });

    if (!signUpRes.ok) {
      await enforceMinDelay(startedAt);
      const code = String(signUpRes.data?.error_code || "").toLowerCase();
      if (code === "user_already_exists" || code === "email_exists") {
        return sendJson(res, 200, {
          ok: true,
          authenticated: false,
          needsVerification: true,
          message: genericSignupMessage
        });
      }
      if (signUpRes.status === 429 || code.includes("rate_limit")) {
        return sendJson(res, 200, {
          ok: true,
          authenticated: false,
          needsVerification: true,
          message: genericSignupMessage
        });
      }
      return sendJson(res, 400, {
        ok: false,
        reason: "signup-failed",
        error: "Could not create account. Check your details and try again."
      });
    }

    const userObj = signUpRes.data?.user || signUpRes.data;
    const userId = userObj?.id;
    const identities = Array.isArray(userObj?.identities) ? userObj.identities : null;
    if (!userId || (identities && identities.length === 0)) {
      await enforceMinDelay(startedAt);
      return sendJson(res, 200, {
        ok: true,
        authenticated: false,
        needsVerification: true,
        message: genericSignupMessage
      });
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);
    const reg = await rpc("customer_register_profile", {
      p_server_secret: SESSION_SECRET,
      p_user_id: userId,
      p_email: emailRes.value,
      p_full_name: nameRes.value,
      p_contact_number: contactRes.value,
      p_ip: ip,
      p_user_agent: userAgent
    });
    if (!reg.ok || !reg.data?.ok) {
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
            fullName: nameRes.value,
            email: emailRes.value,
            contactNumber: contactRes.value,
            defaultDeliveryAddress: null,
            defaultDeliveryLandmark: null,
            preferredBranchId: null,
            preferredServiceMode: ORDER_TYPE_PICKUP,
            reducedMotionPref: "system",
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
      message: genericSignupMessage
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

    const profileRes = await select("customers", "select=*&limit=1", signIn.data.access_token);
    const customer = profileRes.ok && Array.isArray(profileRes.data) && profileRes.data[0]
      ? mapCustomerRow(profileRes.data[0], true)
      : {
          id: pre.data.customerId,
          fullName: pre.data.fullName,
          email: pre.data.email,
          contactNumber: pre.data.contactNumber || "",
          defaultDeliveryAddress: null,
          defaultDeliveryLandmark: null,
          preferredBranchId: null,
          preferredServiceMode: ORDER_TYPE_PICKUP,
          reducedMotionPref: "system",
          emailVerified: true
        };

    return sendJson(
      res,
      200,
      {
        ok: true,
        csrfToken: issued.csrfToken,
        customer
      },
      { "Set-Cookie": issued.cookieHeader }
    );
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
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearCustomerSessionCookie(req) });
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
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearCustomerSessionCookie(req) });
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
        { ok: false, reason: "rate-limited", error: "Please wait before requesting another verification email." },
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
      await authResendVerification({
        email: emailRes.value,
        emailRedirectTo: `${getTrustedOrigin(req)}/login?verified=1`
      });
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
        { ok: false, reason: "rate-limited", error: "Please wait before requesting another reset email." },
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
      await authRecoverPassword({
        email: emailRes.value,
        redirectTo: `${getTrustedOrigin(req)}/login?mode=reset`
      });
      await rpc("customer_record_audit", {
        p_server_secret: SESSION_SECRET,
        p_customer_id: pre.data.customerId,
        p_event_type: "password_reset_requested",
        p_details: {},
        p_ip: getClientIp(req)
      });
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

    if (!accessToken && tokenHash) {
      const verified = await authVerifyOtp({ tokenHash, type });
      if (!verified.ok || !verified.data?.access_token) {
        return sendJson(res, 400, { ok: false, error: "This verification link is invalid or has expired." });
      }
      accessToken = verified.data.access_token;
      refreshToken = verified.data.refresh_token || "";
      expiresIn = Number(verified.data.expires_in) || 3600;
    }

    if (!accessToken) {
      return sendJson(res, 400, { ok: false, error: "Missing verification token." });
    }

    const userRes = await authGetUser(accessToken);
    if (!userRes.ok || !userRes.data?.id || !userRes.data?.email) {
      return sendJson(res, 401, { ok: false, error: "This verification link is invalid or has expired." });
    }

    const user = userRes.data;
    const pre = await rpc("customer_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_email: user.email
    });
    if (!pre.ok || pre.data?.blocked === "staff" || pre.data?.reason === "deactivated" || pre.data?.reason === "locked") {
      return sendJson(res, 403, { ok: false, error: "This account cannot be used for customer sign-in." });
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);

    if (!pre.data?.found) {
      const metaName =
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        String(user.email).split("@")[0].replace(/[^a-zA-Z0-9 .'-]/g, " ").trim() ||
        "MenuBurger Customer";
      const reg = await rpc("customer_register_profile", {
        p_server_secret: SESSION_SECRET,
        p_user_id: user.id,
        p_email: user.email,
        p_full_name: metaName.slice(0, 40),
        p_contact_number: user.user_metadata?.contact_number || "",
        p_ip: ip,
        p_user_agent: userAgent
      });
      if (!reg.ok || !reg.data?.ok) {
        return sendJson(res, 502, { ok: false, error: "Could not initialize customer profile." });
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

    await rpc("customer_record_audit", {
      p_server_secret: SESSION_SECRET,
      p_customer_id: user.id,
      p_event_type: "email_verified",
      p_details: { type },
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
      return sendJson(res, 502, { ok: false, error: issued.error });
    }

    const profileRes = await select("customers", "select=*&limit=1", accessToken);
    const customer = profileRes.ok && Array.isArray(profileRes.data) && profileRes.data[0]
      ? mapCustomerRow(profileRes.data[0], true)
      : {
          id: user.id,
          fullName: user.user_metadata?.full_name || "Customer",
          email: user.email,
          contactNumber: "",
          defaultDeliveryAddress: null,
          defaultDeliveryLandmark: null,
          preferredBranchId: null,
          preferredServiceMode: ORDER_TYPE_PICKUP,
          reducedMotionPref: "system",
          emailVerified: true
        };

    return sendJson(
      res,
      200,
      {
        ok: true,
        mode: type || "signup",
        csrfToken: issued.csrfToken,
        customer
      },
      { "Set-Cookie": issued.cookieHeader }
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
    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (!currentPassword) {
      return sendJson(res, 400, { ok: false, error: "Enter your current password." });
    }
    const verifyCurrent = await authSignIn(auth.customer.email, currentPassword);
    if (!verifyCurrent.ok || !verifyCurrent.data?.access_token) {
      return sendJson(res, 400, { ok: false, reason: "wrong-current-password", error: "Current password is incorrect." });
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
          { ok: true, csrfToken: issued.csrfToken, message: "Password updated. Other sessions have been signed out." },
          { "Set-Cookie": issued.cookieHeader }
        );
      }
    }
    return sendJson(
      res,
      200,
      { ok: true, reauthRequired: true, message: "Password updated. Sign in again with your new password." },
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
    const redirectTo = `${getTrustedOrigin(req)}/login?mode=oauth`;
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
    const profileRes = await select("customers", "select=*&limit=1", auth.token);
    if (!profileRes.ok || !Array.isArray(profileRes.data) || !profileRes.data[0]) {
      return sendJson(res, 502, { ok: false, error: "Unable to load customer profile." });
    }
    return sendJson(res, 200, {
      ok: true,
      customer: mapCustomerRow(profileRes.data[0], auth.customer.emailVerified)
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
    if (n.fullName !== undefined) dbPatch.full_name = n.fullName;
    if (n.contactNumber !== undefined) dbPatch.contact_number = n.contactNumber;
    if (n.defaultDeliveryAddress !== undefined) dbPatch.default_delivery_address = n.defaultDeliveryAddress;
    if (n.defaultDeliveryLandmark !== undefined) dbPatch.default_delivery_landmark = n.defaultDeliveryLandmark;
    if (n.preferredBranchId !== undefined) dbPatch.preferred_branch_id = n.preferredBranchId;
    if (n.preferredServiceMode !== undefined) dbPatch.preferred_service_mode = n.preferredServiceMode;
    if (n.reducedMotionPref !== undefined) dbPatch.reduced_motion_pref = n.reducedMotionPref;

    if (Object.keys(dbPatch).length === 0) {
      return sendJson(res, 200, { ok: true, customer: auth.customer });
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

    return sendJson(res, 200, {
      ok: true,
      customer: mapCustomerRow(updated.data[0], auth.customer.emailVerified)
    });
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
