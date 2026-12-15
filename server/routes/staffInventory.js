import { rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { isValidSlugId, parsePositiveInt32, readJsonBody, sendJson } from "../utils/http.js";

export async function handleStaffInventoryRoutes(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/inventory") {
    const auth = await requireStaff(req, {
      roles: ["administrator", "branch_manager", "inventory_staff", "kitchen_staff", "procurement_officer", "accountant"]
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const rawBranch = !auth.user.branchId ? (searchParams.get("branchId") || "").trim() : "";
    if (rawBranch && !isValidSlugId(rawBranch)) {
      return sendJson(res, 400, { ok: false, error: "Invalid branchId filter." });
    }
    const branchParam = rawBranch || null;
    const invFilter = branchParam
      ? `select=*,ingredients(*)&branch_id=eq.${encodeURIComponent(branchParam)}&order=ingredient_id.asc`
      : "select=*,ingredients(*)&order=branch_id.asc,ingredient_id.asc";
    const adjFilter = branchParam
      ? `select=*,ingredients(name,unit,sku)&branch_id=eq.${encodeURIComponent(branchParam)}&order=created_at.desc&limit=50`
      : "select=*,ingredients(name,unit,sku)&order=created_at.desc&limit=50";
    const txFilter = branchParam
      ? `select=*,ingredients(name,unit,sku)&branch_id=eq.${encodeURIComponent(branchParam)}&order=created_at.desc&limit=250`
      : "select=*,ingredients(name,unit,sku)&order=created_at.desc&limit=250";

    const canSeeAdj = ["administrator", "branch_manager", "inventory_staff", "accountant"].includes(auth.user.roleCode);
    const canSeeTx = ["administrator", "branch_manager", "inventory_staff", "procurement_officer", "accountant"].includes(auth.user.roleCode);

    const [invRes, adjRes, txRes] = await Promise.all([
      select("branch_inventory", invFilter, auth.token),
      canSeeAdj ? select("inventory_adjustments", adjFilter, auth.token) : Promise.resolve({ ok: true, data: [] }),
      canSeeTx ? select("inventory_transactions", txFilter, auth.token) : Promise.resolve({ ok: true, data: [] })
    ]);

    if (!invRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load inventory." });
    }

    const stock = (invRes.data || []).map((row) => ({
      ...row,
      isLowStock: Number(row.quantity_on_hand) <= Number(row.ingredients?.reorder_level || 0)
    }));

    return sendJson(res, 200, {
      ok: true,
      stock,
      adjustments: adjRes.ok ? adjRes.data || [] : [],
      transactions: txRes.ok ? txRes.data || [] : []
    });
  }

  if (method === "POST" && pathname === "/api/staff/inventory/adjustments") {
    const auth = await requireStaff(req, {
      roles: ["administrator", "branch_manager", "inventory_staff"],
      requireCsrf: true
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const branchId = auth.user.branchId || String(body.branchId || "").trim();
    const ingredientId = String(body.ingredientId || "").trim();
    const deltaQty = Number(body.deltaQty);
    const reason = String(body.reason || "").trim().slice(0, 240);

    if (!isValidSlugId(branchId) || !isValidSlugId(ingredientId, 60) || !Number.isFinite(deltaQty) || deltaQty === 0 || Math.abs(deltaQty) > 100000) {
      return sendJson(res, 400, { ok: false, error: "Valid branch, ingredient, and a non-zero quantity delta are required." });
    }
    if (reason.length < 4) {
      return sendJson(res, 400, { ok: false, error: "A clear reason (at least 4 characters) is required for every inventory adjustment." });
    }
    if (auth.user.branchId && body.branchId && body.branchId !== auth.user.branchId) {
      return sendJson(res, 403, { ok: false, error: "Cannot adjust another branch's inventory." });
    }

    const resRpc = await rpc(
      "staff_submit_inventory_adjustment",
      {
        p_branch_id: branchId,
        p_ingredient_id: ingredientId,
        p_delta_qty: deltaQty,
        p_reason: reason
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Failed to submit inventory adjustment." });
    }
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Adjustment rejected." });
    }
    return sendJson(res, 201, resRpc.data);
  }

  const reviewMatch = pathname.match(/^\/api\/staff\/inventory\/adjustments\/(\d+)\/review$/);
  if (method === "POST" && reviewMatch) {
    const auth = await requireStaff(req, {
      roles: ["administrator", "branch_manager"],
      requireCsrf: true
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const adjId = parsePositiveInt32(reviewMatch[1]);
    if (!adjId) {
      return sendJson(res, 400, { ok: false, error: "Invalid adjustment ID." });
    }
    const body = await readJsonBody(req);
    const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : "";
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 240) : "";

    if (!decision) {
      return sendJson(res, 400, { ok: false, error: "Decision must be approved or rejected." });
    }

    const resRpc = await rpc(
      "staff_review_inventory_adjustment",
      {
        p_adjustment_id: adjId,
        p_decision: decision,
        p_notes: notes
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Failed to review inventory adjustment." });
    }
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" || resRpc.data?.reason === "forbidden-branch" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Review rejected." });
    }
    return sendJson(res, 200, resRpc.data);
  }

  return false;
}
