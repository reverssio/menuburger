import { SESSION_SECRET } from "../config/env.js";
import { authSignIn, authSignOut, rpc } from "../db/supabase.js";
import {
  buildSessionCookie,
  clearSessionCookie,
  encryptTokenValue,
  generateRandomToken,
  getActiveStaffSession,
  hashSessionToken,
  HOST_SESSION_COOKIE_NAME,
  parseCookies,
  requireStaff,
  SESSION_COOKIE_NAME
} from "../middleware/auth.js";
import { consumeRateLimit, getClientIp, hashRateKey } from "../middleware/rateLimit.js";
import { enforceMinDelay, readJsonBody, sendJson } from "../utils/http.js";
import { STAFF_ROLES } from "../../shared/config.js";
import { validatePasswordPolicy } from "../../shared/validation.js";

async function issueStaffSession(req, { userId, accessToken, refreshToken, expiresIn, ip, userAgent }) {
  const prevCookies = parseCookies(req);
  const prevSid = prevCookies[HOST_SESSION_COOKIE_NAME] || prevCookies[SESSION_COOKIE_NAME];
  if (prevSid && prevSid.length >= 32) {
    await rpc("staff_session_revoke", {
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
  const sessionExpiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();

  const created = await rpc("staff_session_create", {
    p_server_secret: SESSION_SECRET,
    p_user_id: userId,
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
    return { ok: false, error: "Could not initialize staff session." };
  }
  return {
    ok: true,
    csrfToken,
    cookieHeader: buildSessionCookie(req, rawSid)
  };
}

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
    const startedAt = Date.now();
    const body = await readJsonBody(req);
    const identifier = typeof body.identifier === "string" ? body.identifier.trim().slice(0, 160) : "";
    const password = typeof body.password === "string" ? body.password : "";

    const limit = await consumeRateLimit(req, "login", { accountKey: identifier });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        {
          ok: false,
          error:
            limit.status === 503
              ? "Authentication service temporarily busy. Try again shortly."
              : "Too many sign-in attempts. Wait a few minutes before retrying."
        },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!identifier || !password || password.length > 128) {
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
    if (!pre.data?.ok || !pre.data?.found || !pre.data?.allowed) {
      if (!pre.data?.found) {
        await rpc("server_record_staff_audit", {
          p_server_secret: SESSION_SECRET,
          p_actor_id: null,
          p_actor_role: "anonymous",
          p_branch_id: null,
          p_event_type: "staff_login_unknown_identifier",
          p_entity_type: "staff_users",
          p_entity_id: hashRateKey(identifier),
          p_details: { identifierHash: hashRateKey(identifier) },
          p_ip: ip
        });
      }
      await enforceMinDelay(startedAt);
      if (pre.data?.reason === "locked") {
        return sendJson(res, 423, {
          ok: false,
          reason: "locked",
          error: "Too many failed attempts. Account temporarily locked."
        });
      }
      return sendJson(res, 401, { ok: false, error: "Invalid credentials." });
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
      await enforceMinDelay(startedAt);
      if (rec.data?.locked) {
        return sendJson(res, 423, {
          ok: false,
          reason: "locked",
          error: "Too many failed attempts. Account locked for 15 minutes."
        });
      }
      return sendJson(res, 401, { ok: false, error: "Invalid credentials." });
    }

    await rpc("staff_auth_record_attempt", {
      p_server_secret: SESSION_SECRET,
      p_identifier: identifier,
      p_success: true,
      p_ip: ip,
      p_user_agent: userAgent
    });

    const issued = await issueStaffSession(req, {
      userId: pre.data.userId,
      accessToken: signIn.data.access_token,
      refreshToken: signIn.data.refresh_token || "",
      expiresIn: signIn.data.expires_in,
      ip,
      userAgent
    });
    if (!issued.ok) {
      return sendJson(res, 502, { ok: false, error: issued.error });
    }

    const roleMeta = STAFF_ROLES[pre.data.roleCode] || null;
    return sendJson(
      res,
      200,
      {
        ok: true,
        csrfToken: issued.csrfToken,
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
      { "Set-Cookie": issued.cookieHeader }
    );
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const auth = await requireStaff(req, { requireCsrf: true, allowPendingPasswordChange: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    await Promise.allSettled([
      rpc("staff_session_revoke", {
        p_server_secret: SESSION_SECRET,
        p_token_hash: auth.tokenHash,
        p_ip: getClientIp(req)
      }),
      authSignOut(auth.token)
    ]);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
  }

  if (method === "POST" && pathname === "/api/auth/logout-all") {
    const auth = await requireStaff(req, { requireCsrf: true, allowPendingPasswordChange: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    await Promise.allSettled([
      rpc("staff_sessions_revoke_all", {
        p_server_secret: SESSION_SECRET,
        p_user_id: auth.user.id,
        p_ip: getClientIp(req)
      }),
      authSignOut(auth.token)
    ]);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
  }

  if (method === "POST" && pathname === "/api/auth/change-password") {
    const auth = await requireStaff(req, { requireCsrf: true, allowPendingPasswordChange: true });
    if (!auth.ok) {
      return sendJson(res, auth.status, { ok: false, error: auth.error });
    }
    const limit = await consumeRateLimit(req, "passwordChange", { accountKey: auth.user.id });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, error: "Too many password change attempts. Wait before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    const body = await readJsonBody(req);
    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    if (!currentPassword) {
      return sendJson(res, 400, { ok: false, error: "Enter your current password." });
    }
    const policy = validatePasswordPolicy(newPassword);
    if (!policy.valid) {
      return sendJson(res, 400, { ok: false, reason: "weak-password", error: policy.error });
    }

    const verifyCurrent = await authSignIn(auth.user.email, currentPassword);
    if (!verifyCurrent.ok || !verifyCurrent.data?.access_token) {
      return sendJson(res, 400, { ok: false, reason: "wrong-current-password", error: "Current password is incorrect." });
    }

    const resRpc = await rpc("staff_change_password", { p_new_password: newPassword }, auth.token);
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

    const reSignIn = await authSignIn(auth.user.email, newPassword);
    if (reSignIn.ok && reSignIn.data?.access_token) {
      const issued = await issueStaffSession(req, {
        userId: auth.user.id,
        accessToken: reSignIn.data.access_token,
        refreshToken: reSignIn.data.refresh_token || "",
        expiresIn: reSignIn.data.expires_in,
        ip: getClientIp(req),
        userAgent: String(req.headers["user-agent"] || "").slice(0, 240)
      });
      if (issued.ok) {
        return sendJson(res, 200, { ok: true, csrfToken: issued.csrfToken }, { "Set-Cookie": issued.cookieHeader });
      }
    }
    return sendJson(res, 200, { ok: true, reauthRequired: true }, { "Set-Cookie": clearSessionCookie(req) });
  }

  return false;
}
