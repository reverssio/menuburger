import { SESSION_SECRET } from "../config/env.js";
import { insert, patch, rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { getClientIp } from "../middleware/rateLimit.js";
import { isValidSlugId, parsePositiveInt32, readJsonBody, sendJson } from "../utils/http.js";

async function auditStaffAction(req, auth, eventType, targetTable, targetId, details = {}) {
  await rpc("server_record_staff_audit", {
    p_server_secret: SESSION_SECRET,
    p_actor_id: auth.user.id,
    p_actor_role: auth.user.roleCode,
    p_branch_id: auth.user.branchId || null,
    p_event_type: eventType,
    p_entity_type: targetTable,
    p_entity_id: String(targetId || ""),
    p_details: details,
    p_ip: getClientIp(req)
  });
}

export async function handleStaffProcurementRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/suppliers") {
    const auth = await requireStaff(req, {
      roles: ["administrator", "procurement_officer", "branch_manager", "inventory_staff", "accountant"]
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("suppliers", "select=*&order=name.asc", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Unable to load suppliers." });
    return sendJson(res, 200, { ok: true, suppliers: resData.data || [] });
  }

  if (method === "POST" && pathname === "/api/staff/suppliers") {
    const auth = await requireStaff(req, { roles: ["administrator", "procurement_officer"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const name = String(body.name || "").trim().slice(0, 120);
    if (name.length < 2) return sendJson(res, 400, { ok: false, error: "Supplier name is required." });

    const slug = `sup-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24)}-${Date.now().toString(36).slice(-4)}`;
    const created = await insert(
      "suppliers",
      {
        id: slug,
        name,
        contact_person: String(body.contact_person || "").trim().slice(0, 80) || null,
        phone: String(body.phone || "").trim().slice(0, 40) || null,
        email: String(body.email || "").trim().slice(0, 120) || null,
        address: String(body.address || "").trim().slice(0, 240) || null,
        is_active: true
      },
      auth.token
    );
    if (!created.ok) return sendJson(res, 400, { ok: false, error: "Could not create supplier." });
    await auditStaffAction(req, auth, "supplier_created", "suppliers", slug, { name });
    return sendJson(res, 201, { ok: true, supplier: created.data?.[0] || null });
  }

  const supPatchMatch = pathname.match(/^\/api\/staff\/suppliers\/([a-z0-9_-]+)$/);
  if (method === "PATCH" && supPatchMatch) {
    const auth = await requireStaff(req, { roles: ["administrator", "procurement_officer"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const updates = {};
    if (typeof body.name === "string" && body.name.trim()) updates.name = body.name.trim().slice(0, 120);
    if (typeof body.contact_person === "string") updates.contact_person = body.contact_person.trim().slice(0, 80) || null;
    if (typeof body.phone === "string") updates.phone = body.phone.trim().slice(0, 40) || null;
    if (typeof body.email === "string") updates.email = body.email.trim().slice(0, 120) || null;
    if (typeof body.address === "string") updates.address = body.address.trim().slice(0, 240) || null;
    if (typeof body.is_active === "boolean") updates.is_active = body.is_active;

    if (Object.keys(updates).length === 0) {
      return sendJson(res, 400, { ok: false, error: "No valid supplier fields provided." });
    }

    const updated = await patch("suppliers", `id=eq.${encodeURIComponent(supPatchMatch[1])}`, updates, auth.token);
    if (!updated.ok || !updated.data?.length) return sendJson(res, 400, { ok: false, error: "Could not update supplier." });
    await auditStaffAction(req, auth, "supplier_updated", "suppliers", supPatchMatch[1], { fields: Object.keys(updates) });
    return sendJson(res, 200, { ok: true, supplier: updated.data[0] });
  }

  if (method === "GET" && pathname === "/api/staff/purchase-orders") {
    const auth = await requireStaff(req, {
      roles: ["administrator", "procurement_officer", "branch_manager", "inventory_staff", "accountant"]
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const poRes = await select(
      "purchase_orders",
      "select=*,suppliers(id,name),branches(id,name),purchase_order_items(*,ingredients(id,sku,name,unit))&order=created_at.desc&limit=60",
      auth.token
    );
    if (!poRes.ok) return sendJson(res, 502, { ok: false, error: "Unable to load purchase orders." });
    return sendJson(res, 200, { ok: true, purchaseOrders: poRes.data || [] });
  }

  if (method === "POST" && pathname === "/api/staff/purchase-orders") {
    const auth = await requireStaff(req, { roles: ["administrator", "procurement_officer"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const branchId = String(body.branchId || "").trim();
    const supplierId = String(body.supplierId || "").trim();
    const notes = String(body.notes || "").trim().slice(0, 240);
    const items = Array.isArray(body.items) ? body.items : [];
    const approveImmediately = Boolean(body.approveImmediately);

    if (!isValidSlugId(branchId) || !isValidSlugId(supplierId, 60) || items.length === 0 || items.length > 50) {
      return sendJson(res, 400, { ok: false, error: "Valid branch, supplier, and 1-50 ingredient lines are required." });
    }

    const normalizedItems = [];
    for (const line of items) {
      const ingredientId = String(line.ingredientId || "").trim();
      const qty = Number(line.quantity);
      const unitCost = Number(line.unitCostPhp);
      if (!isValidSlugId(ingredientId, 60) || !Number.isFinite(qty) || qty <= 0 || qty > 100000 || !Number.isFinite(unitCost) || unitCost < 0 || unitCost > 1000000) {
        return sendJson(res, 400, { ok: false, error: "Every PO line needs a valid ingredient, positive quantity, and non-negative unit cost." });
      }
      normalizedItems.push({ ingredientId, quantity: qty, unitCostPhp: unitCost });
    }

    const resRpc = await rpc(
      "staff_create_purchase_order",
      {
        p_branch_id: branchId,
        p_supplier_id: supplierId,
        p_notes: notes,
        p_items: normalizedItems
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Failed to create purchase order." });
    }
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Failed to create purchase order." });
    }
    return sendJson(res, 201, {
      ok: true,
      purchaseOrder: {
        id: resRpc.data.id,
        poNumber: resRpc.data.poNumber,
        po_number: resRpc.data.poNumber,
        totalCostPhp: resRpc.data.totalCostPhp,
        status: "approved"
      }
    });
  }

  const poStatusMatch = pathname.match(/^\/api\/staff\/purchase-orders\/(\d+)\/status$/);
  if (method === "PATCH" && poStatusMatch) {
    const auth = await requireStaff(req, { roles: ["administrator", "procurement_officer"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const poId = parsePositiveInt32(poStatusMatch[1]);
    if (!poId) return sendJson(res, 400, { ok: false, error: "Invalid purchase order ID." });

    const body = await readJsonBody(req);
    const nextStatus = String(body.status || "").trim();
    if (!["submitted", "approved", "cancelled"].includes(nextStatus)) {
      return sendJson(res, 400, { ok: false, error: "Status must be submitted, approved, or cancelled." });
    }
    const resRpc = await rpc(
      "staff_update_purchase_order_status",
      { p_po_id: poId, p_status: nextStatus },
      auth.token
    );
    if (!resRpc.ok) return sendJson(res, 502, { ok: false, error: "Could not update PO status." });
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Could not update PO status." });
    }
    return sendJson(res, 200, {
      ok: true,
      purchaseOrder: {
        id: resRpc.data.id,
        poNumber: resRpc.data.poNumber,
        po_number: resRpc.data.poNumber,
        status: resRpc.data.status
      }
    });
  }

  const poReceiveMatch = pathname.match(/^\/api\/staff\/purchase-orders\/(\d+)\/receive$/);
  if (method === "POST" && poReceiveMatch) {
    const auth = await requireStaff(req, {
      roles: ["administrator", "procurement_officer", "branch_manager", "inventory_staff"],
      requireCsrf: true
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const poId = parsePositiveInt32(poReceiveMatch[1]);
    if (!poId) return sendJson(res, 400, { ok: false, error: "Invalid purchase order ID." });

    const resRpc = await rpc("staff_receive_purchase_order", { p_po_id: poId }, auth.token);
    if (!resRpc.ok) return sendJson(res, 502, { ok: false, error: "Failed to receive purchase order." });
    if (!resRpc.data?.ok) {
      const code = resRpc.data?.reason === "forbidden" || resRpc.data?.reason === "forbidden-branch" ? 403 : 400;
      return sendJson(res, code, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Cannot receive PO." });
    }
    return sendJson(res, 200, resRpc.data);
  }

  return false;
}
