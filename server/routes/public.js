import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CLIENT_DIR } from "../config/env.js";
import { rpc, select } from "../db/supabase.js";
import { requireCustomer } from "../middleware/customerAuth.js";
import { consumeRateLimit } from "../middleware/rateLimit.js";
import { isValidSlugId, readJsonBody, sendJson } from "../utils/http.js";
import { ORDER_TYPE_PICKUP } from "../../shared/config.js";
import { formatCustomerName, validateCheckoutDetails } from "../../shared/validation.js";

const PRODUCT_ASSET_VERSIONS = new Map();
try {
  const productsDir = path.join(CLIENT_DIR, "assets", "products");
  for (const name of fs.readdirSync(productsDir)) {
    if (!name.endsWith(".webp")) continue;
    const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(productsDir, name))).digest("hex").slice(0, 8);
    PRODUCT_ASSET_VERSIONS.set(`/assets/products/${name}`, hash);
  }
} catch {}

function versionAssetUrl(urlPath) {
  if (typeof urlPath !== "string" || !urlPath) return urlPath;
  const clean = urlPath.split("?")[0];
  const hash = PRODUCT_ASSET_VERSIONS.get(clean);
  return hash ? `${clean}?v=${hash}` : urlPath;
}

function mapBranch(row) {
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    address: row.address,
    phone: row.phone,
    deliveryFeePhp: Number(row.delivery_fee_php) || 0,
    isActive: Boolean(row.is_active)
  };
}

export function normalizeCustomerOrder(raw) {
  if (!raw || typeof raw !== "object") return raw;
  const branch = raw.branch || {};
  const customer = raw.customer || {};
  const discount = raw.discount || null;
  const totals = raw.totals || {};
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => ({
        ...item,
        imageSm: item.imageSm ? versionAssetUrl(item.imageSm) : item.imageSm,
        imageLg: item.imageLg ? versionAssetUrl(item.imageLg) : item.imageLg,
        productName: item.productName || item.name || "",
        specialRequest: item.specialRequest !== undefined ? item.specialRequest : (item.note || ""),
        unitPricePhp: item.unitPricePhp !== undefined ? item.unitPricePhp : (item.unitPrice || 0),
        lineTotalPhp: item.lineTotalPhp !== undefined ? item.lineTotalPhp : (item.lineTotal || 0)
      }))
    : [];
  const normalizedName = formatCustomerName(raw.customerName || customer.name || "");
  return {
    ...raw,
    branchId: raw.branchId || branch.id || "",
    branchName: raw.branchName || branch.name || "",
    branchAddress: raw.branchAddress || branch.address || "",
    branchPhone: raw.branchPhone !== undefined ? raw.branchPhone : (branch.phone || null),
    customer: raw.customer && typeof raw.customer === "object"
      ? { ...customer, name: normalizedName }
      : raw.customer,
    customerName: normalizedName,
    customerMobile: raw.customerMobile || customer.mobile || "",
    deliveryAddress: raw.deliveryAddress !== undefined ? raw.deliveryAddress : (customer.deliveryAddress || null),
    deliveryLandmark: raw.deliveryLandmark !== undefined ? raw.deliveryLandmark : (customer.deliveryLandmark || null),
    cashChangeForPhp: raw.cashChangeForPhp !== undefined ? raw.cashChangeForPhp : (customer.cashChangeFor ?? null),
    discountType: raw.discountType !== undefined ? raw.discountType : (discount ? discount.type : null),
    discountCode: raw.discountCode !== undefined ? raw.discountCode : (discount ? discount.code : null),
    discountLabel: raw.discountLabel !== undefined ? raw.discountLabel : (discount ? discount.label : null),
    subtotalPhp: raw.subtotalPhp !== undefined ? raw.subtotalPhp : Number(totals.subtotal || 0),
    deliveryFeePhp: raw.deliveryFeePhp !== undefined ? raw.deliveryFeePhp : Number(totals.deliveryFeePhp || 0),
    discountAmountPhp: raw.discountAmountPhp !== undefined ? raw.discountAmountPhp : Number(totals.discountAmount || 0),
    vatIncludedPhp: raw.vatIncludedPhp !== undefined ? raw.vatIncludedPhp : Number(totals.vatIncluded || 0),
    totalPhp: raw.totalPhp !== undefined ? raw.totalPhp : Number(totals.total || 0),
    items
  };
}

function mapMenuItem(row, branchEntry, variants, options) {
  const itemVariants = (variants || [])
    .filter((v) => v.menu_item_id === row.id)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((v) => {
      const overrides = branchEntry?.variant_price_overrides || {};
      const hasOverride = Object.prototype.hasOwnProperty.call(overrides, v.variant_key);
      return {
        id: v.variant_key,
        dbId: v.id,
        label: v.label,
        price: hasOverride ? Number(overrides[v.variant_key]) : Number(v.price_php),
        isDefault: Boolean(v.is_default)
      };
    });

  const itemOptions = (options || [])
    .filter((o) => o.menu_item_id === row.id)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((o) => ({
      id: o.option_key,
      label: o.label,
      group: o.option_type || "removable",
      summaryText: o.summary_text || ""
    }));

  const defaultVariant = itemVariants.find((v) => v.isDefault) || itemVariants[0] || null;
  const effectivePrice = itemVariants.length
    ? defaultVariant.price
    : branchEntry?.price_override_php !== null && branchEntry?.price_override_php !== undefined
      ? Number(branchEntry.price_override_php)
      : Number(row.base_price_php || 0);

  return {
    id: row.id,
    code: row.code,
    category: row.category_id,
    stageKind: row.stage_kind,
    name: row.name,
    tagline: row.tagline,
    price: effectivePrice,
    sizeLabel: row.size_label || "",
    ingredients: Array.isArray(row.ingredients_list) ? row.ingredients_list : [],
    includes: Array.isArray(row.includes_list) ? row.includes_list : [],
    isFeatured: Boolean(row.is_featured),
    isNew: Boolean(row.is_new),
    available: branchEntry ? Boolean(branchEntry.is_available) : true,
    soldOut: branchEntry ? Boolean(branchEntry.is_sold_out) : false,
    variants: itemVariants,
    options: itemOptions,
    image: {
      sm: versionAssetUrl(row.image_sm),
      lg: versionAssetUrl(row.image_lg),
      ...(row.image_meta && typeof row.image_meta === "object" ? row.image_meta : {})
    },
    sortOrder: Number(row.sort_order) || 0
  };
}

export async function handlePlaceCustomerOrder(req, res) {
  const auth = await requireCustomer(req, { requireCsrf: true });
  if (!auth.ok) {
    return sendJson(res, auth.status, {
      ok: false,
      reason: auth.reason || "auth-required",
      error: auth.error,
      message: auth.error
    });
  }

  const limit = await consumeRateLimit(req, "orders", { accountKey: auth.customer.id });
  if (!limit.allowed) {
    return sendJson(
      res,
      limit.status,
      { ok: false, error: "Too many order attempts. Please wait a moment and try again." },
      { "Retry-After": String(limit.retryAfterSec) }
    );
  }

  const body = await readJsonBody(req);
  const rawBranchId = typeof body.branchId === "string" ? body.branchId.trim() : "";
  if (!isValidSlugId(rawBranchId)) {
    return sendJson(res, 400, { ok: false, reason: "invalid-branch", message: "Choose a valid branch." });
  }
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
    return sendJson(res, 400, { ok: false, reason: "invalid-items", message: "Orders must contain between 1 and 30 item lines." });
  }
  if (typeof body.seniorPwdType === "string" && body.seniorPwdType.trim() !== "") {
    return sendJson(res, 400, {
      ok: false,
      reason: "discount-not-supported",
      message: "Only promo codes are supported for discounts."
    });
  }

  const rawType = typeof body.orderType === "string" ? body.orderType.trim().toLowerCase() : "";
  if (rawType === ORDER_TYPE_PICKUP) {
    const hasAddr = typeof body.deliveryAddress === "string" && body.deliveryAddress.trim() !== "";
    const hasLandmark = typeof body.deliveryLandmark === "string" && body.deliveryLandmark.trim() !== "";
    const hasCashChange =
      body.cashChangeFor !== undefined &&
      body.cashChangeFor !== null &&
      String(body.cashChangeFor).trim() !== "";
    if (hasAddr || hasLandmark || hasCashChange) {
      return sendJson(res, 400, {
        ok: false,
        reason: "invalid-pickup-fields",
        message: "Delivery address and cash change fields are not accepted for Pick-up orders."
      });
    }
  }

  const validation = validateCheckoutDetails(
    {
      orderType: body.orderType,
      paymentMethod: body.paymentMethod,
      customerName: body.customerName,
      mobile: body.customerMobile || body.mobile,
      deliveryAddress: body.deliveryAddress,
      deliveryLandmark: body.deliveryLandmark,
      cashChangeFor: body.cashChangeFor,
      orderNote: body.orderNote
    },
    0
  );
  if (!validation.valid) {
    return sendJson(res, 400, {
      ok: false,
      reason: "validation-error",
      errors: validation.errors,
      firstErrorField: validation.firstErrorField,
      message: validation.errors[validation.firstErrorField] || "Check your checkout details."
    });
  }

  const sanitizedPayload = {
    idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim().slice(0, 80) : "",
    branchId: typeof body.branchId === "string" ? body.branchId.trim() : "",
    orderType: validation.normalized.orderType,
    paymentMethod: validation.normalized.paymentMethod,
    customerName: validation.normalized.customerName,
    customerMobile: validation.normalized.mobile,
    deliveryAddress: validation.normalized.deliveryAddress,
    deliveryLandmark: validation.normalized.deliveryLandmark,
    cashChangeFor: validation.normalized.cashChangeFor,
    orderNote: validation.normalized.orderNote,
    promoCode: typeof body.promoCode === "string" ? body.promoCode.trim().toUpperCase() : "",
    items: Array.isArray(body.items) ? body.items : []
  };

  const rpcRes = await rpc("place_customer_order", { p_payload: sanitizedPayload }, auth.token);
  if (!rpcRes.ok) {
    return sendJson(res, 502, { ok: false, message: "Could not submit order to database." });
  }
  if (!rpcRes.data?.ok) {
    return sendJson(res, 400, rpcRes.data);
  }
  const order = normalizeCustomerOrder(rpcRes.data.order);
  const responsePayload = {
    ok: true,
    orderNumber: order.orderNumber,
    order
  };
  if (order.trackingToken) {
    responsePayload.trackingToken = order.trackingToken;
  }
  return sendJson(res, 201, responsePayload);
}

export async function handlePublicRoutes(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/public/bootstrap") {
    const [branchesRes, categoriesRes, featuredRes] = await Promise.all([
      select("branches", "select=id,name,short_name,address,phone,delivery_fee_php,is_active&is_active=eq.true&order=name.asc"),
      select("categories", "select=id,label,sort_order&order=sort_order.asc"),
      select("menu_items", "select=*&is_active=eq.true&is_featured=eq.true&order=sort_order.asc&limit=1")
    ]);

    if (!branchesRes.ok || !categoriesRes.ok || !featuredRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load MenuBurger catalog from database." });
    }

    const featuredRow = Array.isArray(featuredRes.data) && featuredRes.data[0] ? featuredRes.data[0] : null;
    return sendJson(res, 200, {
      ok: true,
      branches: (branchesRes.data || []).map(mapBranch),
      categories: (categoriesRes.data || []).map((c) => ({ id: c.id, label: c.label, sortOrder: c.sort_order })),
      featuredItem: featuredRow ? mapMenuItem(featuredRow, null, [], []) : null
    });
  }

  if (method === "GET" && pathname === "/api/public/branches") {
    const branchesRes = await select(
      "branches",
      "select=id,name,short_name,address,phone,delivery_fee_php,is_active&is_active=eq.true&order=name.asc"
    );
    if (!branchesRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load branches." });
    }
    return sendJson(res, 200, {
      ok: true,
      branches: (branchesRes.data || []).map(mapBranch)
    });
  }

  const branchMenuMatch = pathname.match(/^\/api\/public\/branches\/([a-z0-9_-]+)\/menu$/);
  if (method === "GET" && branchMenuMatch) {
    const branchId = branchMenuMatch[1];
    const [branchRes, categoriesRes, itemsRes, variantsRes, optionsRes, branchItemsRes] = await Promise.all([
      select("branches", `select=*&id=eq.${encodeURIComponent(branchId)}&is_active=eq.true&limit=1`),
      select("categories", "select=id,label,sort_order&order=sort_order.asc"),
      select("menu_items", "select=*&is_active=eq.true&order=sort_order.asc"),
      select("menu_item_variants", "select=*&order=sort_order.asc"),
      select("menu_item_options", "select=*&order=sort_order.asc"),
      select("branch_menu_items", `select=*&branch_id=eq.${encodeURIComponent(branchId)}`)
    ]);

    if (!branchRes.ok || !Array.isArray(branchRes.data) || branchRes.data.length === 0) {
      return sendJson(res, 404, { ok: false, error: "Branch not found." });
    }
    if (!categoriesRes.ok || !itemsRes.ok || !variantsRes.ok || !optionsRes.ok || !branchItemsRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load branch menu." });
    }

    const bmiMap = new Map((branchItemsRes.data || []).map((b) => [b.menu_item_id, b]));
    const items = (itemsRes.data || [])
      .filter((row) => {
        const entry = bmiMap.get(row.id);
        return entry && entry.is_available === true;
      })
      .map((row) => mapMenuItem(row, bmiMap.get(row.id), variantsRes.data, optionsRes.data));

    return sendJson(res, 200, {
      ok: true,
      branch: mapBranch(branchRes.data[0]),
      categories: (categoriesRes.data || []).map((c) => ({ id: c.id, label: c.label, sortOrder: c.sort_order })),
      items
    });
  }

  if (method === "POST" && pathname === "/api/public/discounts/validate") {
    const limit = await consumeRateLimit(req, "promo");
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, error: "Too many promo checks. Wait a moment before trying again." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const body = await readJsonBody(req);
    const code = typeof body.code === "string" ? body.code.trim().slice(0, 40) : "";
    const rawBranch = typeof body.branchId === "string" ? body.branchId.trim() : "";
    const branchId = rawBranch && isValidSlugId(rawBranch) ? rawBranch : null;
    const subtotal = Math.max(0, Math.min(10000000, Math.trunc(Number(body.subtotal) || 0)));
    const rpcRes = await rpc("validate_promo_public", {
      p_code: code,
      p_branch_id: branchId,
      p_subtotal: subtotal
    });
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to validate promo code." });
    }
    return sendJson(res, 200, rpcRes.data);
  }

  if (method === "POST" && pathname === "/api/public/orders") {
    return await handlePlaceCustomerOrder(req, res);
  }

  if (method === "POST" && pathname === "/api/public/orders/track") {
    const limit = await consumeRateLimit(req, "track");
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, message: "Too many tracking requests. Wait a moment before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const body = await readJsonBody(req);
    const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber.trim().slice(0, 40) : "";
    const token = typeof body.trackingToken === "string" ? body.trackingToken.trim().slice(0, 120) : "";
    if (!orderNumber || !token || !/^[A-Za-z0-9-]+$/.test(orderNumber)) {
      return sendJson(res, 404, { ok: false, reason: "not-found", message: "Order not found." });
    }
    const rpcRes = await rpc("get_customer_order", {
      p_order_number: orderNumber,
      p_tracking_token: token
    });
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, message: "Unable to load order." });
    }
    if (!rpcRes.data?.ok) {
      return sendJson(res, 404, { ok: false, reason: "not-found", message: "Order not found." });
    }
    return sendJson(res, 200, { ok: true, order: normalizeCustomerOrder(rpcRes.data.order) });
  }

  if (method === "POST" && pathname === "/api/public/orders/lookup") {
    const body = await readJsonBody(req);
    const tokens = Array.isArray(body.tokens) ? body.tokens.slice(0, 20) : [];
    const limit = await consumeRateLimit(req, "track", { cost: Math.max(1, tokens.length) });
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, orders: [], error: "Too many lookup requests. Wait a moment." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const rpcRes = await rpc("get_customer_orders_by_tokens", { p_tokens: tokens });
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, orders: [] });
    }
    const orders = Array.isArray(rpcRes.data?.orders) ? rpcRes.data.orders.map(normalizeCustomerOrder) : [];
    return sendJson(res, 200, { ok: true, orders });
  }

  const orderStatusMatch = pathname.match(/^\/api\/public\/orders\/([A-Za-z0-9-]+)$/);
  if (method === "GET" && orderStatusMatch) {
    const limit = await consumeRateLimit(req, "track");
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, message: "Too many tracking requests. Wait a moment before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const orderNumber = orderStatusMatch[1];
    const token = (searchParams.get("token") || "").trim();
    if (!token) {
      return sendJson(res, 404, { ok: false, reason: "not-found", message: "Order not found." });
    }
    const rpcRes = await rpc("get_customer_order", {
      p_order_number: orderNumber,
      p_tracking_token: token
    });
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, message: "Unable to load order." });
    }
    if (!rpcRes.data?.ok) {
      return sendJson(res, 404, { ok: false, reason: "not-found", message: "Order not found." });
    }
    return sendJson(res, 200, { ok: true, order: normalizeCustomerOrder(rpcRes.data.order) });
  }

  const cancelMatch = pathname.match(/^\/api\/public\/orders\/([A-Za-z0-9-]+)\/cancel$/);
  if (method === "POST" && cancelMatch) {
    const limit = await consumeRateLimit(req, "track");
    if (!limit.allowed) {
      return sendJson(
        res,
        limit.status,
        { ok: false, message: "Too many requests. Wait a moment before retrying." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }
    const orderNumber = cancelMatch[1];
    const body = await readJsonBody(req);
    const token = typeof body.trackingToken === "string" ? body.trackingToken.trim() : "";
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 160) : "Cancelled by customer";
    if (!token) {
      return sendJson(res, 404, { ok: false, reason: "not-found", message: "Order not found." });
    }
    const rpcRes = await rpc("cancel_customer_order", {
      p_order_number: orderNumber,
      p_tracking_token: token,
      p_reason: reason
    });
    if (!rpcRes.ok) {
      return sendJson(res, 502, { ok: false, message: "Unable to cancel order." });
    }
    if (!rpcRes.data?.ok) {
      const code = rpcRes.data?.reason === "not-found" ? 404 : 400;
      return sendJson(res, code, rpcRes.data);
    }
    return sendJson(res, 200, { ok: true, order: normalizeCustomerOrder(rpcRes.data.order) });
  }

  return false;
}
