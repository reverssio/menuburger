import { rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { isValidSlugId, readJsonBody, sendJson } from "../utils/http.js";
import { validateEmail, validatePasswordPolicy } from "../../shared/validation.js";

const VALID_ROLE_CODES = [
  "administrator",
  "branch_manager",
  "cashier",
  "kitchen_staff",
  "inventory_staff",
  "procurement_officer",
  "accountant"
];

export async function handleStaffAdminRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/branches") {
    const auth = await requireStaff(req);
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("branches", "select=*&order=name.asc", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Unable to load branches." });
    return sendJson(res, 200, { ok: true, branches: resData.data || [] });
  }

  if (method === "GET" && pathname === "/api/staff/admin/users") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const userSelect =
      auth.user.roleCode === "administrator"
        ? "select=id,username,email,full_name,role_code,branch_id,is_active,must_change_password,failed_login_attempts,locked_until,last_login_at,created_at,branches(id,name),roles(code,name,is_branch_scoped)&order=created_at.asc"
        : auth.user.roleCode === "branch_manager"
          ? "select=id,username,email,full_name,role_code,branch_id,is_active,locked_until,last_login_at,created_at,branches(id,name),roles(code,name,is_branch_scoped)&order=created_at.asc"
          : "select=id,username,email,full_name,role_code,branch_id,is_active,created_at,branches(id,name),roles(code,name,is_branch_scoped)&order=created_at.asc";

    const [usersRes, rolesRes] = await Promise.all([
      select("staff_users", userSelect, auth.token),
      select("roles", "select=*&order=code.asc", auth.token)
    ]);
    if (!usersRes.ok) return sendJson(res, 502, { ok: false, error: "Unable to load staff accounts." });
    return sendJson(res, 200, { ok: true, users: usersRes.data || [], roles: rolesRes.data || [] });
  }

  if (method === "POST" && pathname === "/api/staff/admin/users") {
    const auth = await requireStaff(req, { roles: ["administrator"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const username = String(body.username || "").trim().slice(0, 40);
    const emailRes = validateEmail(body.email);
    const fullName = String(body.fullName || "").trim().slice(0, 80);
    const roleCode = String(body.roleCode || "").trim();
    const rawBranch = body.branchId ? String(body.branchId).trim() : "";

    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      return sendJson(res, 400, { ok: false, error: "Username must be 3-40 letters, digits, dots, underscores, or hyphens." });
    }
    if (!emailRes.valid) {
      return sendJson(res, 400, { ok: false, error: emailRes.error });
    }
    if (fullName.length < 2) {
      return sendJson(res, 400, { ok: false, error: "Full name is required." });
    }
    if (!VALID_ROLE_CODES.includes(roleCode)) {
      return sendJson(res, 400, { ok: false, error: "Choose a valid staff role." });
    }
    if (rawBranch && !isValidSlugId(rawBranch)) {
      return sendJson(res, 400, { ok: false, error: "Invalid branchId." });
    }

    const pw = validatePasswordPolicy(body.password);
    if (!pw.valid) {
      return sendJson(res, 400, { ok: false, reason: "weak-password", error: pw.error });
    }

    const resRpc = await rpc(
      "staff_admin_create_user",
      {
        p_username: username,
        p_email: emailRes.value,
        p_full_name: fullName,
        p_role_code: roleCode,
        p_branch_id: rawBranch || null,
        p_password: String(body.password || "")
      },
      auth.token
    );
    if (!resRpc.ok) return sendJson(res, 502, { ok: false, error: "Unable to create staff account." });
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Account creation rejected." });
    }
    return sendJson(res, 201, resRpc.data);
  }

  const userPatchMatch = pathname.match(/^\/api\/staff\/admin\/users\/([0-9a-f-]+)$/i);
  if (method === "PATCH" && userPatchMatch) {
    const auth = await requireStaff(req, { roles: ["administrator"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const roleCode = body.roleCode ? String(body.roleCode).trim() : null;
    if (roleCode && !VALID_ROLE_CODES.includes(roleCode)) {
      return sendJson(res, 400, { ok: false, error: "Invalid staff role." });
    }
    const rawBranch = body.branchId !== undefined && body.branchId !== null ? String(body.branchId).trim() : null;
    if (rawBranch && !isValidSlugId(rawBranch)) {
      return sendJson(res, 400, { ok: false, error: "Invalid branchId." });
    }

    const resRpc = await rpc(
      "staff_admin_update_user",
      {
        p_user_id: userPatchMatch[1],
        p_role_code: roleCode,
        p_branch_id: rawBranch || null,
        p_is_active: typeof body.isActive === "boolean" ? body.isActive : null,
        p_unlock: Boolean(body.unlock)
      },
      auth.token
    );
    if (!resRpc.ok) return sendJson(res, 502, { ok: false, error: "Unable to update staff account." });
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Update rejected." });
    }
    return sendJson(res, 200, resRpc.data);
  }

  if (method === "GET" && pathname === "/api/staff/admin/audit-logs") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("audit_logs", "select=*&order=created_at.desc&limit=100", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Unable to load audit logs." });
    return sendJson(res, 200, { ok: true, logs: resData.data || [] });
  }

  if (method === "GET" && pathname === "/api/staff/admin/price-logs") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("price_change_logs", "select=*&order=created_at.desc&limit=100", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Unable to load price change logs." });
    return sendJson(res, 200, { ok: true, logs: resData.data || [] });
  }

  if (method === "GET" && pathname === "/api/staff/admin/backup-runs") {
    const auth = await requireStaff(req, { roles: ["administrator", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("backup_runs", "select=*&order=created_at.desc&limit=30", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Unable to load backup history." });
    return sendJson(res, 200, {
      ok: true,
      runs: resData.data || [],
      policy: {
        schedule: "Daily incremental and weekly full encrypted backups",
        retention: "14 daily incrementals and 8 weekly full snapshots",
        encryption: "AES-256-GCM with HKDF-HMAC-SHA256 verification",
        rpoTarget: "Up to 24 hours (daily incremental)",
        rtoTarget: "Under 30 minutes (operator CLI restore)"
      }
    });
  }

  return false;
}
