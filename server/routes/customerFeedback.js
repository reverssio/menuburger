import { rpc } from "../db/supabase.js";
import { requireCustomer } from "../middleware/customerAuth.js";
import { consumeRateLimit } from "../middleware/rateLimit.js";
import { readJsonBody, sendJson } from "../utils/http.js";
import { validateCustomerFeedback } from "../../shared/validation.js";

const ORDER_NUMBER_RE = /^[A-Z0-9-]{4,32}$/i;

function mapFeedbackRpcError(reason, fallbackMessage) {
  if (reason === "unauthorized") return { status: 401, error: fallbackMessage || "Sign in to your account to continue." };
  if (reason === "not-found") return { status: 404, error: fallbackMessage || "We could not find that order." };
  if (reason === "order-not-completed") return { status: 409, error: fallbackMessage || "You can rate an order once it is completed." };
  if (reason === "edit-window-closed") return { status: 409, error: fallbackMessage || "The 24-hour edit window for this rating has closed." };
  if (reason === "invalid-item" || reason === "invalid-input") return { status: 400, error: fallbackMessage || "Check your feedback entries and try again." };
  return { status: 400, error: fallbackMessage || "Unable to save feedback right now." };
}

export async function handleCustomerFeedbackRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/customer/feedback/status") {
    const auth = await requireCustomer(req);
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resRpc = await rpc("customer_list_feedback_status", {}, auth.token);
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load your feedback status right now." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }
    return sendJson(res, 200, resRpc.data);
  }

  const orderMatch = pathname.match(/^\/api\/customer\/orders\/([^/]+)\/feedback$/);
  if (!orderMatch) return false;

  let orderNumber = "";
  try {
    orderNumber = decodeURIComponent(orderMatch[1]).trim().toUpperCase();
  } catch {
    return sendJson(res, 400, { ok: false, error: "Invalid order number." });
  }
  if (!ORDER_NUMBER_RE.test(orderNumber)) {
    return sendJson(res, 400, { ok: false, error: "Invalid order number." });
  }

  if (method === "GET") {
    const auth = await requireCustomer(req);
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resRpc = await rpc(
      "customer_get_order_feedback",
      { p_order_number: orderNumber },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load feedback for this order." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }
    return sendJson(res, 200, resRpc.data);
  }

  if (method === "POST" || method === "PATCH") {
    const auth = await requireCustomer(req, { requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const rl = await consumeRateLimit(req, "feedback", { accountKey: auth.customer.id });
    if (!rl.allowed) {
      return sendJson(
        res,
        rl.status || 429,
        { ok: false, error: "Too many feedback updates in a short time. Wait a moment and try again." },
        { "Retry-After": String(rl.retryAfterSec || 30) }
      );
    }

    const body = await readJsonBody(req);
    const check = validateCustomerFeedback(body);
    if (!check.valid) {
      return sendJson(res, 400, {
        ok: false,
        reason: "invalid-input",
        firstErrorField: check.firstErrorField,
        errors: check.errors,
        error: check.errors[check.firstErrorField] || "Check your feedback entries and try again."
      });
    }

    const n = check.normalized;
    const resRpc = await rpc(
      "customer_submit_or_edit_feedback",
      {
        p_order_number: orderNumber,
        p_overall_rating: n.overallRating,
        p_food_quality_rating: n.foodQualityRating,
        p_speed_rating: n.speedRating,
        p_service_rating: n.serviceRating,
        p_would_order_again: n.wouldOrderAgain,
        p_comment: n.comment,
        p_follow_up_note: n.followUpNote,
        p_allow_public_display: n.allowPublicDisplay,
        p_items: n.items
      },
      auth.token
    );

    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not save your feedback right now. Try again." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }

    const status = resRpc.data.isEdit ? 200 : 201;
    return sendJson(res, status, resRpc.data);
  }

  return sendJson(res, 405, { ok: false, error: "Method not allowed." }, { Allow: "GET, POST, PATCH" });
}
