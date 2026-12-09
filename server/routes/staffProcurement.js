import { insert, patch, rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { readJsonBody, sendJson } from "../utils/http.js";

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

    const updated = await patch("suppliers", `id=eq.${encodeURIComponent(supPatchMatch[1])}`, updates, auth.token);
    if (!updated.ok || !updated.data?.length) return sendJson(res, 400, { ok: false, error: "Could not update supplier." });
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
    const status = body.approveImmediately ? "approved" : "submitted";

    if (!branchId || !supplierId || items.length === 0) {
      return sendJson(res, 400, { ok: false, error: "Branch, supplier, and at least one ingredient line are required." });
    }

    const normalizedItems = [];
    let totalCost = 0;
    for (const line of items) {
      const ingredientId = String(line.ingredientId || "").trim();
      const qty = Number(line.quantity);
      const unitCost = Number(line.unitCostPhp);
      if (!ingredientId || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
        return sendJson(res, 400, { ok: false, error: "Every PO line needs a valid ingredient, positive quantity, and non-negative unit cost." });
      }
      const lineTotal = Math.round(qty * unitCost * 100) / 100;
      totalCost += lineTotal;
      normalizedItems.push({ ingredient_id: ingredientId, quantity: qty, unit_cost_php: unitCost, line_total_php: lineTotal });
    }

    const poNumber = `PO-${new Date().getUTCFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const poCreate = await insert(
      "purchase_orders",
      {
        po_number: poNumber,
        branch_id: branchId,
        supplier_id: supplierId,
        status,
        total_cost_php: Math.round(totalCost * 100) / 100,
        notes: notes || null,
        created_by: auth.user.id,
        approved_by: status === "approved" ? auth.user.id : null
      },
      auth.token
    );
    if (!poCreate.ok || !poCreate.data?.[0]) {
      return sendJson(res, 400, { ok: false, error: "Failed to create purchase order." });
    }
    const poRow = poCreate.data[0];

    const itemsPayload = normalizedItems.map((l) => ({ ...l, purchase_order_id: poRow.id }));
    const itemsCreate = await insert("purchase_order_items", itemsPayload, auth.token);
    if (!itemsCreate.ok) {
      return sendJson(res, 400, { ok: false, error: "PO header created, but line items failed to save." });
    }

    return sendJson(res, 201, { ok: true, purchaseOrder: { ...poRow, purchase_order_items: itemsCreate.data || [] } });
  }

  const poStatusMatch = pathname.match(/^\/api\/staff\/purchase-orders\/(\d+)\/status$/);
  if (method === "PATCH" && poStatusMatch) {
    const auth = await requireStaff(req, { roles: ["administrator", "procurement_officer"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const poId = Number.parseInt(poStatusMatch[1], 10);
    const body = await readJsonBody(req);
    const nextStatus = String(body.status || "").trim();
    if (!["submitted", "approved", "cancelled"].includes(nextStatus)) {
      return sendJson(res, 400, { ok: false, error: "Status must be submitted, approved, or cancelled." });
    }
    const updates = { status: nextStatus };
    if (nextStatus === "approved") updates.approved_by = auth.user.id;
    const updated = await patch("purchase_orders", `id=eq.${poId}`, updates, auth.token);
    if (!updated.ok || !updated.data?.length) return sendJson(res, 400, { ok: false, error: "Could not update PO status." });
    return sendJson(res, 200, { ok: true, purchaseOrder: updated.data[0] });
  }

  const poReceiveMatch = pathname.match(/^\/api\/staff\/purchase-orders\/(\d+)\/receive$/);
  if (method === "POST" && poReceiveMatch) {
    const auth = await requireStaff(req, {
      roles: ["administrator", "procurement_officer", "branch_manager", "inventory_staff"],
      requireCsrf: true
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const poId = Number.parseInt(poReceiveMatch[1], 10);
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
