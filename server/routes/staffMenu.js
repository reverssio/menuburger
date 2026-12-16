import { SESSION_SECRET } from "../config/env.js";
import { insert, patch, remove, rpc, select } from "../db/supabase.js";
import { requireStaff } from "../middleware/auth.js";
import { getClientIp } from "../middleware/rateLimit.js";
import { isValidSlugId, parsePositiveInt32, readJsonBody, sendJson } from "../utils/http.js";

async function auditStaffAction(req, auth, eventType, targetTable, targetId, details = {}, branchId = null) {
  await rpc("server_record_staff_audit", {
    p_server_secret: SESSION_SECRET,
    p_actor_id: auth.user.id,
    p_actor_role: auth.user.roleCode,
    p_branch_id: branchId || auth.user.branchId || null,
    p_event_type: eventType,
    p_entity_type: targetTable,
    p_entity_id: String(targetId || ""),
    p_details: details,
    p_ip: getClientIp(req)
  });
}

export async function handleStaffMenuRoutes(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method;

  if (method === "GET" && pathname === "/api/staff/menu") {
    const auth = await requireStaff(req, {
      roles: ["administrator", "branch_manager", "cashier", "kitchen_staff", "inventory_staff", "accountant"]
    });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const bmiFilter = auth.user.branchId
      ? `select=*&branch_id=eq.${encodeURIComponent(auth.user.branchId)}`
      : "select=*";

    const [categoriesRes, itemsRes, variantsRes, branchItemsRes, bomRes] = await Promise.all([
      select("categories", "select=*&order=sort_order.asc", auth.token),
      select("menu_items", "select=*&order=sort_order.asc", auth.token),
      select("menu_item_variants", "select=*&order=sort_order.asc", auth.token),
      select("branch_menu_items", bmiFilter, auth.token),
      select("menu_item_ingredients", "select=*,ingredients(id,sku,name,unit,category)", auth.token)
    ]);

    if (!categoriesRes.ok || !itemsRes.ok || !variantsRes.ok || !branchItemsRes.ok) {
      return sendJson(res, 502, { ok: false, error: "Unable to load menu catalog." });
    }

    return sendJson(res, 200, {
      ok: true,
      categories: categoriesRes.data || [],
      items: itemsRes.data || [],
      variants: variantsRes.data || [],
      branchMenuItems: branchItemsRes.data || [],
      bom: bomRes.ok ? bomRes.data || [] : []
    });
  }

  const itemPatchMatch = pathname.match(/^\/api\/staff\/menu\/items\/([a-z0-9_-]+)$/);
  if (method === "PATCH" && itemPatchMatch) {
    const auth = await requireStaff(req, { roles: ["administrator"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const itemId = itemPatchMatch[1];
    const body = await readJsonBody(req);
    const updates = {};
    if (body.base_price_php !== undefined) {
      const price = Number.parseInt(String(body.base_price_php), 10);
      if (!Number.isFinite(price) || price < 0 || price > 100000) return sendJson(res, 400, { ok: false, error: "Invalid price." });
      updates.base_price_php = price;
    }
    if (typeof body.is_active === "boolean") updates.is_active = body.is_active;
    if (typeof body.is_featured === "boolean") updates.is_featured = body.is_featured;
    if (typeof body.is_new === "boolean") updates.is_new = body.is_new;
    if (typeof body.name === "string" && body.name.trim()) updates.name = body.name.trim().slice(0, 80);
    if (typeof body.tagline === "string") updates.tagline = body.tagline.trim().slice(0, 240);

    if (Object.keys(updates).length === 0) {
      return sendJson(res, 400, { ok: false, error: "No valid fields to update." });
    }
    const updated = await patch("menu_items", `id=eq.${encodeURIComponent(itemId)}`, updates, auth.token);
    if (!updated.ok) return sendJson(res, 400, { ok: false, error: "Failed to update menu item." });
    await auditStaffAction(req, auth, "menu_item_updated", "menu_items", itemId, { fields: Object.keys(updates) });
    return sendJson(res, 200, { ok: true, item: updated.data?.[0] || null });
  }

  const varPatchMatch = pathname.match(/^\/api\/staff\/menu\/variants\/([a-z0-9_-]+)$/i);
  if (method === "PATCH" && varPatchMatch) {
    const auth = await requireStaff(req, { roles: ["administrator"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const varId = varPatchMatch[1];
    const body = await readJsonBody(req);
    const price = Number.parseInt(String(body.price_php), 10);
    if (!Number.isFinite(price) || price < 0 || price > 100000) {
      return sendJson(res, 400, { ok: false, error: "Invalid variant price." });
    }
    const updated = await patch("menu_item_variants", `id=eq.${encodeURIComponent(varId)}`, { price_php: price }, auth.token);
    if (!updated.ok) return sendJson(res, 400, { ok: false, error: "Failed to update variant price." });
    await auditStaffAction(req, auth, "menu_variant_updated", "menu_item_variants", varId, { price_php: price });
    return sendJson(res, 200, { ok: true, variant: updated.data?.[0] || null });
  }

  if (method === "PATCH" && pathname === "/api/staff/menu/branch-items") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const targetBranch = auth.user.roleCode === "branch_manager" ? auth.user.branchId : String(body.branchId || "").trim();
    const menuItemId = String(body.menuItemId || "").trim();
    if (!isValidSlugId(targetBranch) || !isValidSlugId(menuItemId, 60)) {
      return sendJson(res, 400, { ok: false, error: "Valid branchId and menuItemId are required." });
    }
    if (auth.user.roleCode === "branch_manager" && body.branchId && body.branchId !== auth.user.branchId) {
      return sendJson(res, 403, { ok: false, error: "Branch Managers can only edit their assigned branch." });
    }

    const updates = {};
    if (typeof body.is_available === "boolean") updates.is_available = body.is_available;
    if (typeof body.is_sold_out === "boolean") updates.is_sold_out = body.is_sold_out;
    if (body.price_override_php !== undefined) {
      if (body.price_override_php === null || body.price_override_php === "") {
        updates.price_override_php = null;
      } else {
        const varCheck = await select(
          "menu_item_variants",
          `select=id&menu_item_id=eq.${encodeURIComponent(menuItemId)}&limit=1`,
          auth.token
        );
        if (varCheck.ok && Array.isArray(varCheck.data) && varCheck.data.length > 0) {
          return sendJson(res, 400, {
            ok: false,
            error: "Variant-priced items do not use a single override price."
          });
        }
        const p = Number.parseInt(String(body.price_override_php), 10);
        if (!Number.isFinite(p) || p < 0 || p > 100000) return sendJson(res, 400, { ok: false, error: "Invalid branch override price." });
        updates.price_override_php = p;
      }
    }
    if (Object.keys(updates).length === 0) {
      return sendJson(res, 400, { ok: false, error: "No valid branch item fields provided." });
    }

    const updated = await patch(
      "branch_menu_items",
      `branch_id=eq.${encodeURIComponent(targetBranch)}&menu_item_id=eq.${encodeURIComponent(menuItemId)}`,
      updates,
      auth.token
    );
    if (!updated.ok || !Array.isArray(updated.data) || updated.data.length === 0) {
      return sendJson(res, 400, { ok: false, error: "Could not update branch menu availability." });
    }
    await auditStaffAction(req, auth, "branch_menu_item_updated", "branch_menu_items", `${targetBranch}:${menuItemId}`, updates, targetBranch);
    return sendJson(res, 200, { ok: true, branchMenuItem: updated.data[0] });
  }

  const branchPatchMatch = pathname.match(/^\/api\/staff\/branches\/([a-z0-9_-]+)$/);
  if (method === "PATCH" && branchPatchMatch) {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const branchId = branchPatchMatch[1];
    if (auth.user.roleCode === "branch_manager" && branchId !== auth.user.branchId) {
      return sendJson(res, 403, { ok: false, error: "Branch Managers can only edit their assigned branch." });
    }
    const body = await readJsonBody(req);
    const updates = {};
    if (typeof body.address === "string" && body.address.trim().length >= 8) updates.address = body.address.trim().slice(0, 240);
    if (typeof body.phone === "string") updates.phone = body.phone.trim().slice(0, 40) || null;
    if (body.delivery_fee_php !== undefined) {
      const fee = Number.parseInt(String(body.delivery_fee_php), 10);
      if (!Number.isFinite(fee) || fee < 0 || fee > 500) {
        return sendJson(res, 400, { ok: false, error: "Delivery fee must be between 0 and 500 PHP." });
      }
      updates.delivery_fee_php = fee;
    }
    if (Object.keys(updates).length === 0) {
      return sendJson(res, 400, { ok: false, error: "No valid branch fields provided." });
    }
    const updated = await patch("branches", `id=eq.${encodeURIComponent(branchId)}`, updates, auth.token);
    if (!updated.ok || !updated.data?.length) {
      return sendJson(res, 400, { ok: false, error: "Failed to update branch." });
    }
    await auditStaffAction(req, auth, "branch_updated", "branches", branchId, { fields: Object.keys(updates) }, branchId);
    return sendJson(res, 200, { ok: true, branch: updated.data[0] });
  }

  if (method === "GET" && pathname === "/api/staff/discounts") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager", "cashier", "accountant"] });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const resData = await select("discounts", "select=*&order=created_at.desc", auth.token);
    if (!resData.ok) return sendJson(res, 502, { ok: false, error: "Failed to load discounts." });
    return sendJson(res, 200, { ok: true, discounts: resData.data || [] });
  }

  if (method === "POST" && pathname === "/api/staff/discounts") {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const body = await readJsonBody(req);
    const code = String(body.code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
    const label = String(body.label || "").trim().slice(0, 120);
    const discountType = body.discount_type === "fixed" ? "fixed" : "percent";
    const discountValue = Number.parseInt(String(body.discount_value || 0), 10);
    const minSpend = Math.max(0, Math.min(100000, Number.parseInt(String(body.min_spend_php || 0), 10) || 0));
    const rawBranch = typeof body.branch_id === "string" ? body.branch_id.trim() : "";
    const branchId = auth.user.roleCode === "branch_manager" ? auth.user.branchId : (rawBranch && isValidSlugId(rawBranch) ? rawBranch : null);

    if (code.length < 3 || !label || !Number.isFinite(discountValue) || discountValue <= 0) {
      return sendJson(res, 400, { ok: false, error: "Valid code, label, and positive discount value are required." });
    }
    if (discountType === "percent" && discountValue > 80) {
      return sendJson(res, 400, { ok: false, error: "Percentage discounts cannot exceed 80%." });
    }
    if (discountType === "fixed" && discountValue > 5000) {
      return sendJson(res, 400, { ok: false, error: "Fixed discounts cannot exceed 5000 PHP." });
    }
    const created = await insert(
      "discounts",
      {
        code,
        label,
        discount_type: discountType,
        discount_value: discountValue,
        min_spend_php: minSpend,
        branch_id: branchId,
        is_active: true
      },
      auth.token
    );
    if (!created.ok) {
      return sendJson(res, 400, { ok: false, error: "Could not create discount code. Check that the code is unique." });
    }
    await auditStaffAction(req, auth, "discount_created", "discounts", created.data?.[0]?.id || code, { code, discountType, discountValue }, branchId);
    return sendJson(res, 201, { ok: true, discount: created.data?.[0] || null });
  }

  const discountMatch = pathname.match(/^\/api\/staff\/discounts\/(\d+)$/);
  if ((method === "PATCH" || method === "DELETE") && discountMatch) {
    const auth = await requireStaff(req, { roles: ["administrator", "branch_manager"], requireCsrf: true });
    if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });

    const id = parsePositiveInt32(discountMatch[1]);
    if (!id) return sendJson(res, 400, { ok: false, error: "Invalid discount ID." });

    if (method === "DELETE") {
      const deleted = await remove("discounts", `id=eq.${id}`, auth.token);
      if (!deleted.ok || !Array.isArray(deleted.data) || deleted.data.length === 0) {
        return sendJson(res, 404, { ok: false, error: "Discount not found or not permitted for your branch." });
      }
      await auditStaffAction(req, auth, "discount_deleted", "discounts", id, {}, deleted.data[0]?.branch_id || null);
      return sendJson(res, 200, { ok: true });
    }
    const body = await readJsonBody(req);
    const updates = {};
    if (typeof body.is_active === "boolean") updates.is_active = body.is_active;
    if (typeof body.label === "string" && body.label.trim()) updates.label = body.label.trim().slice(0, 120);
    if (body.min_spend_php !== undefined) {
      updates.min_spend_php = Math.max(0, Math.min(100000, Number.parseInt(String(body.min_spend_php), 10) || 0));
    }
    if (Object.keys(updates).length === 0) {
      return sendJson(res, 400, { ok: false, error: "No valid discount fields provided." });
    }
    const updated = await patch("discounts", `id=eq.${id}`, updates, auth.token);
    if (!updated.ok || !updated.data?.length) return sendJson(res, 400, { ok: false, error: "Could not update discount." });
    await auditStaffAction(req, auth, "discount_updated", "discounts", id, updates, updated.data[0]?.branch_id || null);
    return sendJson(res, 200, { ok: true, discount: updated.data[0] });
  }

  return false;
}
