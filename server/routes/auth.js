import { SESSION_SECRET } from "../config/env.js";
import { authSignIn, rpc } from "../db/supabase.js";
import {
  buildSessionCookie,
  clearSessionCookie,
  generateRandomToken,
  getActiveStaffSession,
  hashSessionToken,
  requireStaff
} from "../middleware/auth.js";
import { checkRateLimit, getClientIp } from "../middleware/rateLimit.js";
import { readJsonBody, sendJson } from "../utils/http.js";
import { STAFF_ROLES } from "../../shared/config.js";
import { validatePasswordPolicy } from "../../shared/validation.js";

export async function handleAuthRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/auth/me") {
    const ctx = await getActiveStaffSession(req);
    if (!ctx) {
      return sendJson(res, 200, { authenticated: false, user: null, csrfToken: null });
    }
    const roleMeta = STAFF_ROLES[ctx.user.roleCode] || null;
    return sendJson(res, 200, {
      authenticated: true,
      user: {
        ...ctx.user,
        roleLabel: roleMeta ? roleMeta.label : ctx.user.roleCode,
        homePath: roleMeta ? roleMeta.homePath : "/staff/login"
      },
      csrfToken: ctx.session.csrfToken
    });
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    const limit = checkRateLimit(req, "login");
    if (!limit.allowed) {
      return sendJson(
        res,
        429,
        { ok: false, error: "Too many sign-in attempts. Wait a few minutes before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    const body = await readJsonBody(req);
    const identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!identifier || !password) {
      return sendJson(res, 400, { ok: false, error: "Enter your username or email and password." });
    }

    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 240);

    const pre = await rpc("staff_auth_precheck", {
      p_server_secret: SESSION_SECRET,
      p_identifier: identifier
    });
    if (!pre.ok) {
      return sendJson(res, 502, { ok: false, error: "Authentication service unavailable." });
    }
    if (!pre.data?.ok) {
      if (pre.data?.reason === "locked") {
        return sendJson(res, 423, {
          ok: false,
          reason: "locked",
          lockedUntil: pre.data.lockedUntil,
          error: pre.data.message || "Account temporarily locked."
        });
      }
      if (pre.data?.reason === "inactive") {
        return sendJson(res, 403, { ok: false, reason: "inactive", error: "This staff account is deactivated." });
      }
      return sendJson(res, 401, { ok: false, error: "Invalid username/email or password." });
    }

    const signIn = await authSignIn(pre.data.email, password);
    if (!signIn.ok || !signIn.data?.access_token) {
      const rec = await rpc("staff_auth_record_attempt", {
        p_server_secret: SESSION_SECRET,
        p_identifier: identifier,
        p_success: false,
        p_ip: ip,
        p_user_agent: userAgent
      });
      if (rec.data?.locked) {
        return sendJson(res, 423, {
          ok: false,
          reason: "locked",
          lockedUntil: rec.data.lockedUntil,
          error: "Too many failed attempts. Account locked for 15 minutes."
        });
      }
      return sendJson(res, 401, { ok: false, error: "Invalid username/email or password." });
    }

    await rpc("staff_auth_record_attempt", {
      p_server_secret: SESSION_SECRET,
      p_identifier: identifier,
      p_success: true,
      p_ip: ip,
      p_user_agent: userAgent
    });

    const rawSid = generateRandomToken(32);
    const tokenHash = hashSessionToken(rawSid);
    const csrfToken = generateRandomToken(24);
    const accessExpiresAt = new Date(
      Date.now() + (Number(signIn.data.expires_in) || 3600) * 1000
    ).toISOString();
    const sessionExpiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();

    const created = await rpc("staff_session_create", {
      p_server_secret: SESSION_SECRET,
      p_user_id: pre.data.userId,
      p_token_hash: tokenHash,
      p_csrf_token: csrfToken,
      p_access_token: signIn.data.access_token,
      p_refresh_token: signIn.data.refresh_token || "",
      p_access_expires_at: accessExpiresAt,
      p_expires_at: sessionExpiresAt,
      p_ip: ip,
      p_user_agent: userAgent
    });
    if (!created.ok || !created.data?.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not initialize staff session." });
    }

    const roleMeta = STAFF_ROLES[pre.data.roleCode] || null;
    return sendJson(
      res,
      200,
      {
        ok: true,
        csrfToken,
        homePath: roleMeta ? roleMeta.homePath : "/staff/login",
        user: {
          id: pre.data.userId,
          username: pre.data.username,
          email: pre.data.email,
          roleCode: pre.data.roleCode,
          roleLabel: roleMeta ? roleMeta.label : pre.data.roleCode,
          branchId: pre.data.branchId,
          mustChangePassword: Boolean(pre.data.mustChangePassword)
        }
      },
      { "Set-Cookie": buildSessionCookie(req, rawSid) }
    );
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const auth = await requireStaff(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    await rpc("staff_session_revoke", {
      p_server_secret: SESSION_SECRET,
      p_token_hash: auth.tokenHash,
      p_ip: getClientIp(req)
    });
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
  }

  if (method === "POST" && pathname === "/api/auth/change-password") {
    const auth = await requireStaff(req, { requireCsrf: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    const body = await readJsonBody(req);
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    const policy = validatePasswordPolicy(newPassword);
    if (!policy.valid) {
      return sendJson(res, 400, { ok: false, reason: "weak-password", error: policy.error });
    }
    const resRpc = await rpc("staff_change_password", { p_new_password: newPassword }, auth.token);
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not update password." });
    }
    if (!resRpc.data?.ok) {
      return sendJson(res, 400, { ok: false, reason: resRpc.data?.reason, error: resRpc.data?.message || "Password change rejected." });
    }
    return sendJson(res, 200, { ok: true });
  }

  return false;
}
