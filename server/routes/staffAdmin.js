import { rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { readJsonBody, sendJson } from "../utils/http.js";
import { validatePasswordPolicy } from "../../shared/validation.js";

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

    const [usersRes, rolesRes] = await Promise.all([
      select("staff_users", "select=*,branches(id,name),roles(code,name,is_branch_scoped)&order=created_at.asc", auth.token),
      select("roles", "select=*&order=code.asc", auth.token)
    ]);
    if (!usersRes.ok) return sendJson(res, 502, { ok: false, error: "Unable to load staff accounts." });
    return sendJson(res, 200, { ok: true, users: usersRes.data || [], roles: rolesRes.data || [] });
  }

  if (method === "POST" && pathname === "/api/staff/admin/users") {
    const auth = await requireStaff(req, { roles: ["administrator"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const pw = validatePasswordPolicy(body.password);
    if (!pw.valid) {
      return sendJson(res, 400, { ok: false, reason: "weak-password", error: pw.error });
    }

    const resRpc = await rpc(
      "staff_admin_create_user",
      {
        p_username: String(body.username || "").trim(),
        p_email: String(body.email || "").trim(),
        p_full_name: String(body.fullName || "").trim(),
        p_role_code: String(body.roleCode || "").trim(),
        p_branch_id: body.branchId ? String(body.branchId).trim() : null,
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
    const resRpc = await rpc(
      "staff_admin_update_user",
      {
        p_user_id: userPatchMatch[1],
        p_role_code: body.roleCode || null,
        p_branch_id: body.branchId !== undefined ? (body.branchId || null) : null,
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

  return false;
}
