import { rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { isValidSlugId, parsePositiveInt32, readJsonBody, sendJson } from "../utils/http.js";
import { ORDER_TYPES } from "../../shared/config.js";

const ORDER_READ_ROLES = ["administrator", "branch_manager", "cashier", "kitchen_staff", "accountant"];
const ORDER_WRITE_ROLES = ["administrator", "branch_manager", "cashier", "kitchen_staff"];
const VALID_ORDER_STATUSES = [
  "placed",
  "confirmed",
  "preparing",
  "ready_for_pickup",
  "ready_for_delivery",
  "out_for_delivery",
  "completed",
  "cancelled"
];

export async function handleStaffOrderRoutes(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/orders") {
    const auth = await requireStaff(req, { roles: ORDER_READ_ROLES });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const filters = ["select=*,order_items(*),order_status_history(*),payments(*)", "order=created_at.desc", "limit=100"];
    const statusFilter = (searchParams.get("status") || "").trim();
    const branchFilter = (searchParams.get("branchId") || "").trim();
    const typeFilter = (searchParams.get("orderType") || "").trim();
    if (statusFilter) {
      if (!VALID_ORDER_STATUSES.includes(statusFilter)) {
        return sendJson(res, 400, { ok: false, error: "Invalid status filter." });
      }
      filters.push(`status=eq.${encodeURIComponent(statusFilter)}`);
    }
    if (branchFilter && !auth.user.branchId) {
      if (!isValidSlugId(branchFilter)) {
        return sendJson(res, 400, { ok: false, error: "Invalid branchId filter." });
      }
      filters.push(`branch_id=eq.${encodeURIComponent(branchFilter)}`);
    }
    if (typeFilter) {
      if (!ORDER_TYPES.includes(typeFilter)) {
        return sendJson(res, 400, { ok: false, error: "Invalid orderType filter." });
      }
      filters.push(`order_type=eq.${encodeURIComponent(typeFilter)}`);
    }

    const ordersRes = await select("orders", filters.join("&"), auth.token);
    if (!ordersRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load branch orders." });
    }

    const hideCustomerContact = auth.user.roleCode === "kitchen_staff" || auth.user.roleCode === "accountant";
    const sanitized = (ordersRes.data || []).map((o) => {
      const copy = { ...o };
      delete copy.tracking_token;
      delete copy.tracking_token_expires_at;
      delete copy.idempotency_key;
      delete copy.customer_id;
      if (hideCustomerContact) {
        delete copy.customer_mobile;
        delete copy.delivery_address;
        delete copy.delivery_landmark;
        delete copy.cash_change_for_php;
      }
      return copy;
    });
    return sendJson(res, 200, { ok: true, orders: sanitized });
  }

  const advanceMatch = pathname.match(/^\/api\/staff\/orders\/(\d+)\/status$/);
  if (method === "POST" && advanceMatch) {
    const auth = await requireStaff(req, { roles: ORDER_WRITE_ROLES, requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const orderId = parsePositiveInt32(advanceMatch[1]);
    if (!orderId) {
      return sendJson(res, 400, { ok: false, error: "Invalid order ID." });
    }
    const body = await readJsonBody(req);
    const nextStatus = typeof body.nextStatus === "string" ? body.nextStatus.trim() : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
    const amountTendered =
      body.amountTenderedPhp !== undefined && body.amountTenderedPhp !== null && String(body.amountTenderedPhp).trim() !== ""
        ? Number.parseInt(String(body.amountTenderedPhp), 10)
        : null;

    if (!VALID_ORDER_STATUSES.includes(nextStatus)) {
      return sendJson(res, 400, { ok: false, error: "Valid nextStatus is required." });
    }
    if (nextStatus === "cancelled" && !note) {
      return sendJson(res, 400, { ok: false, error: "Provide a cancellation reason." });
    }

    const resRpc = await rpc(
      "staff_advance_order_status",
      {
        p_order_id: orderId,
        p_next_status: nextStatus,
        p_note: note,
        p_amount_tendered_php: Number.isFinite(amountTendered) ? amountTendered : null
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Failed to update order status." });
    }
    if (!resRpc.data?.ok) {
      const status = resRpc.data?.reason === "forbidden" || resRpc.data?.reason === "forbidden-branch" ? 403 : 400;
      return sendJson(res, status, { ok: false, ...resRpc.data, error: resRpc.data?.message || "Transition rejected." });
    }
    return sendJson(res, 200, resRpc.data);
  }

  return false;
}
