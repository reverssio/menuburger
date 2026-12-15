import { SESSION_SECRET } from "../config/env.js";
import { rpc } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { consumeRateLimit, getClientIp } from "../middleware/rateLimit.js";
import { isValidSlugId, parsePositiveInt32, readJsonBody, sendJson } from "../utils/http.js";
import { ORDER_TYPES } from "../../shared/config.js";
import {
  FEEDBACK_TRIAGE_STATUSES,
  validateStaffFeedbackReply,
  validateStaffFeedbackTriage
} from "../../shared/validation.js";

const FEEDBACK_VIEW_ROLES = ["administrator", "branch_manager", "kitchen_staff", "cashier", "accountant"];
const FEEDBACK_MANAGE_ROLES = ["administrator", "branch_manager"];

async function auditFeedbackAction(req, auth, eventType, targetId, details = {}, branchId = null) {
  await rpc("server_record_staff_audit", {
    p_server_secret: SESSION_SECRET,
    p_actor_id: auth.user.id,
    p_actor_role: auth.user.roleCode,
    p_branch_id: branchId || auth.user.branchId || null,
    p_event_type: eventType,
    p_entity_type: "order_feedback",
    p_entity_id: String(targetId || ""),
    p_details: details,
    p_ip: getClientIp(req)
  });
}

function parseIsoDateParam(raw, { endOfDay = false } = {}) {
  const val = String(raw || "").trim();
  if (!val) return { valid: true, value: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
    const parsed = new Date(`${val}${suffix}`);
    if (Number.isNaN(parsed.getTime())) return { valid: false, value: null };
    return { valid: true, value: parsed.toISOString() };
  }
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return { valid: false, value: null };
  return { valid: true, value: parsed.toISOString() };
}

function mapStaffFeedbackRpcError(reason, fallbackMessage) {
  if (reason === "forbidden" || reason === "branch-forbidden") {
    return { status: 403, error: fallbackMessage || "You do not have permission for that feedback action." };
  }
  if (reason === "not-found") {
    return { status: 404, error: fallbackMessage || "Feedback entry not found." };
  }
  if (reason === "already-replied") {
    return { status: 409, error: fallbackMessage || "A reply has already been posted for this feedback." };
  }
  return { status: 400, error: fallbackMessage || "Unable to complete that feedback request." };
}

export async function handleStaffFeedbackRoutes(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/feedback") {
    const auth = await requireStaff(req, { roles: FEEDBACK_VIEW_ROLES });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const branchParam = (searchParams.get("branchId") || "").trim();
    if (branchParam) {
      if (!isValidSlugId(branchParam)) {
        return sendJson(res, 400, { ok: false, error: "Invalid branch filter." });
      }
      if (auth.user.branchId && branchParam !== auth.user.branchId) {
        return sendJson(res, 403, { ok: false, error: "You can only view feedback for your assigned branch." });
      }
    }

    const ratingRaw = (searchParams.get("rating") || "").trim();
    let rating = null;
    if (ratingRaw) {
      const parsed = Number.parseInt(ratingRaw, 10);
      if (!/^[1-5]$/.test(ratingRaw) || !Number.isInteger(parsed)) {
        return sendJson(res, 400, { ok: false, error: "Rating filter must be between 1 and 5." });
      }
      rating = parsed;
    }

    const orderType = (searchParams.get("orderType") || "").trim().toLowerCase();
    if (orderType && !ORDER_TYPES.includes(orderType)) {
      return sendJson(res, 400, { ok: false, error: "Invalid order type filter." });
    }

    const triageStatus = (searchParams.get("triageStatus") || "").trim().toLowerCase();
    if (triageStatus && !FEEDBACK_TRIAGE_STATUSES.includes(triageStatus)) {
      return sendJson(res, 400, { ok: false, error: "Invalid triage status filter." });
    }

    const dateFromRes = parseIsoDateParam(searchParams.get("dateFrom"), { endOfDay: false });
    if (!dateFromRes.valid) {
      return sendJson(res, 400, { ok: false, error: "Invalid start date filter." });
    }
    const dateToRes = parseIsoDateParam(searchParams.get("dateTo"), { endOfDay: true });
    if (!dateToRes.valid) {
      return sendJson(res, 400, { ok: false, error: "Invalid end date filter." });
    }

    const rawLimit = searchParams.get("limit");
    const rawOffset = searchParams.get("offset");
    const limit = rawLimit ? Math.max(1, Math.min(100, Number.parseInt(rawLimit, 10) || 50)) : 50;
    const offset = rawOffset ? Math.max(0, Number.parseInt(rawOffset, 10) || 0) : 0;

    const resRpc = await rpc(
      "staff_get_feedback_dashboard",
      {
        p_branch_id: auth.user.branchId || branchParam || null,
        p_rating: rating,
        p_order_type: orderType || null,
        p_triage_status: triageStatus || null,
        p_date_from: dateFromRes.value,
        p_date_to: dateToRes.value,
        p_limit: limit,
        p_offset: offset
      },
      auth.token
    );

    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load customer feedback." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapStaffFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }
    return sendJson(res, 200, resRpc.data);
  }

  const triageMatch = pathname.match(/^\/api\/staff\/feedback\/(\d+)\/triage$/);
  if (method === "PATCH" && triageMatch) {
    const auth = await requireStaff(req, { roles: FEEDBACK_MANAGE_ROLES, requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const feedbackId = parsePositiveInt32(triageMatch[1]);
    if (!feedbackId) {
      return sendJson(res, 400, { ok: false, error: "Invalid feedback ID." });
    }

    const body = await readJsonBody(req);
    const check = validateStaffFeedbackTriage(body);
    if (!check.valid) {
      return sendJson(res, 400, { ok: false, error: check.error });
    }

    const resRpc = await rpc(
      "staff_update_feedback_triage",
      {
        p_feedback_id: feedbackId,
        p_next_status: check.value
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not update feedback status right now." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapStaffFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }

    await auditFeedbackAction(
      req,
      auth,
      "feedback_status_updated",
      resRpc.data.orderNumber || feedbackId,
      {
        feedbackId,
        fromStatus: resRpc.data.fromStatus,
        toStatus: resRpc.data.toStatus
      },
      resRpc.data.branchId
    );

    return sendJson(res, 200, resRpc.data);
  }

  const replyMatch = pathname.match(/^\/api\/staff\/feedback\/(\d+)\/reply$/);
  if (method === "POST" && replyMatch) {
    const auth = await requireStaff(req, { roles: FEEDBACK_MANAGE_ROLES, requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const rl = await consumeRateLimit(req, "feedback", { accountKey: auth.user.id });
    if (!rl.allowed) {
      return sendJson(
        res,
        rl.status || 429,
        { ok: false, error: "Too many replies sent in a short time. Wait a moment and try again." },
        { "Retry-After": String(rl.retryAfterSec || 30) }
      );
    }

    const feedbackId = parsePositiveInt32(replyMatch[1]);
    if (!feedbackId) {
      return sendJson(res, 400, { ok: false, error: "Invalid feedback ID." });
    }

    const body = await readJsonBody(req);
    const check = validateStaffFeedbackReply(body);
    if (!check.valid) {
      return sendJson(res, 400, { ok: false, error: check.error });
    }

    const resRpc = await rpc(
      "staff_reply_to_feedback",
      {
        p_feedback_id: feedbackId,
        p_reply_text: check.value
      },
      auth.token
    );
    if (!resRpc.ok) {
      return sendJson(res, 502, { ok: false, error: "Could not post your reply right now." });
    }
    if (!resRpc.data?.ok) {
      const mapped = mapStaffFeedbackRpcError(resRpc.data?.reason, resRpc.data?.message);
      return sendJson(res, mapped.status, { ok: false, reason: resRpc.data?.reason, error: mapped.error });
    }

    await auditFeedbackAction(
      req,
      auth,
      "feedback_replied",
      resRpc.data.orderNumber || feedbackId,
      {
        feedbackId,
        replyId: resRpc.data.reply?.id || null,
        triageStatus: resRpc.data.triageStatus
      },
      resRpc.data.branchId
    );

    return sendJson(res, 201, resRpc.data);
  }

  return false;
}
