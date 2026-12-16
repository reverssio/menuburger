import { SESSION_SECRET } from "../config/env.js";
import { rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { getClientIp } from "../middleware/rateLimit.js";
import { applySecurityHeaders } from "../middleware/securityHeaders.js";
import { escapeCsvCell, isValidSlugId, sendJson } from "../utils/http.js";
import { formatCustomerName } from "../../shared/validation.js";

export async function handleStaffReportRoutes(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/reports/summary") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const rawBranch = !auth.user.branchId
      ? (searchParams.get("branchId") || searchParams.get("branch") || "").trim()
      : "";
    if (rawBranch && !isValidSlugId(rawBranch)) {
      return sendJson(res, 400, { ok: false, error: "Invalid branchId filter." });
    }
    const branchParam = rawBranch || null;
    const orderQuery = branchParam
      ? `select=id,order_number,branch_id,order_type,payment_method,status,subtotal_php,delivery_fee_php,discount_type,discount_code,discount_amount_php,vat_included_php,total_php,created_at&branch_id=eq.${encodeURIComponent(branchParam)}&order=created_at.desc&limit=500`
      : "select=id,order_number,branch_id,order_type,payment_method,status,subtotal_php,delivery_fee_php,discount_type,discount_code,discount_amount_php,vat_included_php,total_php,created_at&order=created_at.desc&limit=500";
    const poQuery = branchParam
      ? `select=id,po_number,branch_id,status,payment_terms,total_cost_php,created_at,purchase_order_payments(status,amount_php,due_date,paid_at)&branch_id=eq.${encodeURIComponent(branchParam)}&order=created_at.desc&limit=200`
      : "select=id,po_number,branch_id,status,payment_terms,total_cost_php,created_at,purchase_order_payments(status,amount_php,due_date,paid_at)&order=created_at.desc&limit=200";
    const invQuery = branchParam
      ? `select=branch_id,quantity_on_hand,ingredients(reorder_level)&branch_id=eq.${encodeURIComponent(branchParam)}`
      : "select=branch_id,quantity_on_hand,ingredients(reorder_level)";

    const [ordersRes, poRes, invRes, priceRes, auditRes, branchesRes] = await Promise.all([
      select("orders", orderQuery, auth.token),
      select("purchase_orders", poQuery, auth.token),
      select("branch_inventory", invQuery, auth.token),
      select("price_change_logs", "select=*&order=created_at.desc&limit=30", auth.token),
      select("audit_logs", "select=*&order=created_at.desc&limit=40", auth.token),
      select("branches", "select=id,name,short_name&order=name.asc", auth.token)
    ]);

    if (!ordersRes.ok) return sendJson(res, 502, { ok: false, error: "Unable to generate report." });

    const orders = ordersRes.data || [];
    const activeOrders = orders.filter((o) => o.status !== "cancelled");
    const completedOrders = orders.filter((o) => o.status === "completed");
    const cancelledOrders = orders.filter((o) => o.status === "cancelled");

    const totals = {
      orderCount: orders.length,
      activeOrderCount: activeOrders.length,
      completedOrderCount: completedOrders.length,
      cancelledOrderCount: cancelledOrders.length,
      grossSubtotalPhp: activeOrders.reduce((s, o) => s + Number(o.subtotal_php || 0), 0),
      deliveryFeesPhp: activeOrders.reduce((s, o) => s + Number(o.delivery_fee_php || 0), 0),
      discountsPhp: activeOrders.reduce((s, o) => s + Number(o.discount_amount_php || 0), 0),
      vatIncludedPhp: activeOrders.reduce((s, o) => s + Number(o.vat_included_php || 0), 0),
      netSalesPhp: activeOrders.reduce((s, o) => s + Number(o.total_php || 0), 0),
      completedRevenuePhp: completedOrders.reduce((s, o) => s + Number(o.total_php || 0), 0),
      promoCount: activeOrders.filter((o) => o.discount_type === "promo").length
    };

    const byOrderType = {
      delivery: { count: 0, revenuePhp: 0 },
      pickup: { count: 0, revenuePhp: 0 }
    };
    const byPayment = {
      cash: { count: 0, revenuePhp: 0 },
      pay_at_counter: { count: 0, revenuePhp: 0 }
    };
    const byBranchMap = {};

    for (const o of activeOrders) {
      if (byOrderType[o.order_type]) {
        byOrderType[o.order_type].count += 1;
        byOrderType[o.order_type].revenuePhp += Number(o.total_php || 0);
      }
      if (byPayment[o.payment_method]) {
        byPayment[o.payment_method].count += 1;
        byPayment[o.payment_method].revenuePhp += Number(o.total_php || 0);
      }
      if (!byBranchMap[o.branch_id]) {
        byBranchMap[o.branch_id] = { branchId: o.branch_id, orderCount: 0, netSalesPhp: 0, discountsPhp: 0, vatIncludedPhp: 0 };
      }
      byBranchMap[o.branch_id].orderCount += 1;
      byBranchMap[o.branch_id].netSalesPhp += Number(o.total_php || 0);
      byBranchMap[o.branch_id].discountsPhp += Number(o.discount_amount_php || 0);
      byBranchMap[o.branch_id].vatIncludedPhp += Number(o.vat_included_php || 0);
    }

    const pos = poRes.ok ? poRes.data || [] : [];
    const todayManila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
    let unpaidPayablesPhp = 0;
    let requestedPayablesPhp = 0;
    let paidPoSpendPhp = 0;
    let overduePayablesCount = 0;
    for (const p of pos) {
      const rawPay = p.purchase_order_payments;
      const pay = Array.isArray(rawPay) ? rawPay[0] : rawPay;
      if (!pay) continue;
      const amt = Number(pay.amount_php ?? p.total_cost_php ?? 0);
      if (pay.status === "unpaid") {
        unpaidPayablesPhp += amt;
        if (pay.due_date && String(pay.due_date) < todayManila) overduePayablesCount += 1;
      } else if (pay.status === "payment_requested") {
        requestedPayablesPhp += amt;
        if (pay.due_date && String(pay.due_date) < todayManila) overduePayablesCount += 1;
      } else if (pay.status === "paid") {
        paidPoSpendPhp += amt;
      }
    }
    const poSummary = {
      totalCount: pos.length,
      approvedOrReceivedPhp: pos
        .filter((p) => p.status === "approved" || p.status === "received")
        .reduce((s, p) => s + Number(p.total_cost_php || 0), 0),
      receivedPhp: pos
        .filter((p) => p.status === "received")
        .reduce((s, p) => s + Number(p.total_cost_php || 0), 0),
      unpaidPayablesPhp,
      requestedPayablesPhp,
      paidPoSpendPhp,
      overduePayablesCount
    };

    const lowStockCount = (invRes.ok ? invRes.data || [] : []).filter(
      (r) => Number(r.quantity_on_hand) <= Number(r.ingredients?.reorder_level || 0)
    ).length;

    return sendJson(res, 200, {
      ok: true,
      branches: branchesRes.ok ? branchesRes.data || [] : [],
      totals,
      byOrderType,
      byPayment,
      byBranch: Object.values(byBranchMap),
      procurement: poSummary,
      lowStockCount,
      recentOrders: orders.slice(0, 40),
      recentPriceChanges: priceRes.ok ? priceRes.data || [] : [],
      recentAuditLogs: auditRes.ok ? auditRes.data || [] : []
    });
  }

  if (method === "GET" && pathname === "/api/staff/reports/export.csv") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const rawBranch = !auth.user.branchId
      ? (searchParams.get("branchId") || searchParams.get("branch") || "").trim()
      : "";
    if (rawBranch && !isValidSlugId(rawBranch)) {
      return sendJson(res, 400, { ok: false, error: "Invalid branchId filter." });
    }
    const branchParam = rawBranch || null;
    const orderQuery = branchParam
      ? `select=order_number,branch_id,order_type,payment_method,status,customer_name,subtotal_php,delivery_fee_php,discount_type,discount_code,discount_amount_php,vat_included_php,total_php,created_at&branch_id=eq.${encodeURIComponent(branchParam)}&order=created_at.desc&limit=1000`
      : "select=order_number,branch_id,order_type,payment_method,status,customer_name,subtotal_php,delivery_fee_php,discount_type,discount_code,discount_amount_php,vat_included_php,total_php,created_at&order=created_at.desc&limit=1000";

    const ordersRes = await select("orders", orderQuery, auth.token);
    if (!ordersRes.ok) return sendJson(res, 502, { ok: false, error: "Unable to export orders CSV." });

    await rpc("server_record_staff_audit", {
      p_server_secret: SESSION_SECRET,
      p_actor_id: auth.user.id,
      p_actor_role: auth.user.roleCode,
      p_branch_id: branchParam || auth.user.branchId || null,
      p_event_type: "sales_report_exported",
      p_entity_type: "orders",
      p_entity_id: branchParam || "all",
      p_details: { rowCount: (ordersRes.data || []).length },
      p_ip: getClientIp(req)
    });

    const headers = [
      "Order Number",
      "Branch",
      "Order Type",
      "Payment Method",
      "Status",
      "Customer",
      "Subtotal PHP",
      "Delivery Fee PHP",
      "Discount Type",
      "Discount Code",
      "Discount PHP",
      "VAT Included PHP",
      "Total PHP",
      "Placed At"
    ];
    const lines = [headers.map(escapeCsvCell).join(",")];
    for (const o of ordersRes.data || []) {
      lines.push(
        [
          o.order_number,
          o.branch_id,
          o.order_type,
          o.payment_method,
          o.status,
          formatCustomerName(o.customer_name || ""),
          o.subtotal_php,
          o.delivery_fee_php,
          o.discount_type || "",
          o.discount_code || "",
          o.discount_amount_php,
          o.vat_included_php,
          o.total_php,
          o.created_at
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }

    applySecurityHeaders(res, { isHtml: false, isStaff: true, req });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="menuburger-sales-report.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.statusCode = 200;
    res.end(lines.join("\r\n"));
    return true;
  }

  return false;
}
