import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PUBLIC_TABLES,
  decryptAndVerifyBackupEnvelope,
  findLatestBackupFile,
  getDefaultVaultDir,
  loadDotEnv,
  loadOrCreateMasterKey,
  sha256Json
} from "./backup-crypto.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const REQUIRED_TABLES = PUBLIC_TABLES.map((t) => t.name);

function resolveTargetFile(argPath) {
  if (argPath && !argPath.startsWith("--")) return path.resolve(argPath);
  const vaultDir = getDefaultVaultDir();
  return findLatestBackupFile(vaultDir, "full");
}

function verifyReferentialIntegrity(tables) {
  const issues = [];
  const warnings = [];
  const branchIds = new Set((tables.branches || []).map((r) => r.id));
  const roleCodes = new Set((tables.roles || []).map((r) => r.code));
  const categoryIds = new Set((tables.categories || []).map((r) => r.id));
  const itemIds = new Set((tables.menu_items || []).map((r) => r.id));
  const ingIds = new Set((tables.ingredients || []).map((r) => r.id));
  const orderIds = new Set((tables.orders || []).map((r) => r.id));
  const poIds = new Set((tables.purchase_orders || []).map((r) => r.id));
  const supplierIds = new Set((tables.suppliers || []).map((r) => r.id));
  const discountIds = new Set((tables.discounts || []).map((r) => r.id));
  const feedbackIds = new Set((tables.order_feedback || []).map((r) => r.id));

  for (const staff of tables.staff_users || []) {
    if (!roleCodes.has(staff.role_code)) issues.push(`staff_users(${staff.id}) unknown role_code ${staff.role_code}`);
    if (staff.branch_id && !branchIds.has(staff.branch_id)) issues.push(`staff_users(${staff.id}) unknown branch_id ${staff.branch_id}`);
  }
  for (const item of tables.menu_items || []) {
    if (!categoryIds.has(item.category_id)) issues.push(`menu_items(${item.id}) unknown category_id ${item.category_id}`);
  }
  for (const bmi of tables.branch_menu_items || []) {
    if (!branchIds.has(bmi.branch_id)) issues.push(`branch_menu_items unknown branch_id ${bmi.branch_id}`);
    if (!itemIds.has(bmi.menu_item_id)) issues.push(`branch_menu_items unknown menu_item_id ${bmi.menu_item_id}`);
  }
  for (const bom of tables.menu_item_ingredients || []) {
    if (!itemIds.has(bom.menu_item_id)) issues.push(`menu_item_ingredients unknown menu_item_id ${bom.menu_item_id}`);
    if (!ingIds.has(bom.ingredient_id)) issues.push(`menu_item_ingredients unknown ingredient_id ${bom.ingredient_id}`);
  }
  for (const inv of tables.branch_inventory || []) {
    if (!branchIds.has(inv.branch_id)) issues.push(`branch_inventory unknown branch_id ${inv.branch_id}`);
    if (!ingIds.has(inv.ingredient_id)) issues.push(`branch_inventory unknown ingredient_id ${inv.ingredient_id}`);
  }
  for (const order of tables.orders || []) {
    if (!branchIds.has(order.branch_id)) issues.push(`orders(${order.id}) unknown branch_id ${order.branch_id}`);
    if (order.order_type !== "delivery" && order.order_type !== "pickup") {
      issues.push(`orders(${order.id}) invalid order_type ${order.order_type}`);
    }
    if (order.order_type === "delivery" && order.payment_method !== "cash") {
      issues.push(`orders(${order.id}) invalid delivery payment_method ${order.payment_method}`);
    }
    if (order.order_type === "pickup" && order.payment_method !== "pay_at_counter") {
      if (order.payment_method === "cash") {
        warnings.push(`orders(${order.id}) legacy pre-008 pickup order with payment_method cash`);
      } else {
        issues.push(`orders(${order.id}) invalid pickup payment_method ${order.payment_method}`);
      }
    }
  }
  for (const line of tables.order_items || []) {
    if (!orderIds.has(line.order_id)) issues.push(`order_items(${line.id}) unknown order_id ${line.order_id}`);
    if (!itemIds.has(line.menu_item_id)) issues.push(`order_items(${line.id}) unknown menu_item_id ${line.menu_item_id}`);
  }
  for (const hist of tables.order_status_history || []) {
    if (!orderIds.has(hist.order_id)) issues.push(`order_status_history(${hist.id}) unknown order_id ${hist.order_id}`);
  }
  for (const pay of tables.payments || []) {
    if (!orderIds.has(pay.order_id)) issues.push(`payments(${pay.id}) unknown order_id ${pay.order_id}`);
  }
  for (const red of tables.discount_redemptions || []) {
    if (!discountIds.has(red.discount_id)) issues.push(`discount_redemptions(${red.id}) unknown discount_id ${red.discount_id}`);
    if (!orderIds.has(red.order_id)) issues.push(`discount_redemptions(${red.id}) unknown order_id ${red.order_id}`);
  }
  for (const fb of tables.order_feedback || []) {
    if (!orderIds.has(fb.order_id)) issues.push(`order_feedback(${fb.id}) unknown order_id ${fb.order_id}`);
  }
  for (const fbi of tables.order_feedback_items || []) {
    if (!feedbackIds.has(fbi.feedback_id)) issues.push(`order_feedback_items(${fbi.id}) unknown feedback_id ${fbi.feedback_id}`);
  }
  for (const fbr of tables.order_feedback_responses || []) {
    if (!feedbackIds.has(fbr.feedback_id)) issues.push(`order_feedback_responses(${fbr.id}) unknown feedback_id ${fbr.feedback_id}`);
  }
  for (const po of tables.purchase_orders || []) {
    if (!branchIds.has(po.branch_id)) issues.push(`purchase_orders(${po.id}) unknown branch_id ${po.branch_id}`);
    if (!supplierIds.has(po.supplier_id)) issues.push(`purchase_orders(${po.id}) unknown supplier_id ${po.supplier_id}`);
  }
  for (const poi of tables.purchase_order_items || []) {
    if (!poIds.has(poi.purchase_order_id)) issues.push(`purchase_order_items(${poi.id}) unknown purchase_order_id ${poi.purchase_order_id}`);
    if (!ingIds.has(poi.ingredient_id)) issues.push(`purchase_order_items(${poi.id}) unknown ingredient_id ${poi.ingredient_id}`);
  }
  for (const pop of tables.purchase_order_payments || []) {
    if (!poIds.has(pop.purchase_order_id)) issues.push(`purchase_order_payments(${pop.id}) unknown purchase_order_id ${pop.purchase_order_id}`);
    if (!branchIds.has(pop.branch_id)) issues.push(`purchase_order_payments(${pop.id}) unknown branch_id ${pop.branch_id}`);
    if (!supplierIds.has(pop.supplier_id)) issues.push(`purchase_order_payments(${pop.id}) unknown supplier_id ${pop.supplier_id}`);
  }
  return { issues, warnings };
}

function main() {
  loadDotEnv(ROOT);
  const filePath = resolveTargetFile(process.argv[2]);
  const raw = fs.readFileSync(filePath, "utf8");
  const envelope = JSON.parse(raw);
  const masterKey = loadOrCreateMasterKey({ allowCreate: false });
  const data = decryptAndVerifyBackupEnvelope(envelope, masterKey);

  const errors = [];
  for (const table of REQUIRED_TABLES) {
    if (!Array.isArray(data.tables?.[table])) {
      errors.push(`Missing table array: ${table}`);
      continue;
    }
    const expectedHash = data.manifest?.[table]?.sha256;
    const expectedCount = data.manifest?.[table]?.rowCount;
    const actualHash = sha256Json(data.tables[table]);
    const actualCount = data.tables[table].length;
    if (expectedCount !== actualCount) {
      errors.push(`Row count mismatch on ${table}: manifest=${expectedCount} actual=${actualCount}`);
    }
    if (expectedHash !== actualHash) {
      errors.push(`SHA-256 mismatch on ${table}`);
    }
  }

  const warnings = [];
  if (data.mode === "full") {
    if ((data.tables?.branches || []).length < 2) errors.push("Expected at least 2 branches");
    if ((data.tables?.menu_items || []).length < 18) errors.push("Expected at least 18 menu_items");
    if ((data.tables?.roles || []).length < 7) errors.push("Expected at least 7 roles");
    const refCheck = verifyReferentialIntegrity(data.tables || {});
    errors.push(...refCheck.issues);
    warnings.push(...refCheck.warnings);
  }

  const report = {
    ok: errors.length === 0,
    filePath,
    mode: data.mode,
    createdAt: data.createdAt,
    encryptionAlg: envelope.alg,
    keyFingerprint: envelope.keyFingerprint,
    hmacVerified: true,
    aeadVerified: true,
    bundleSha256: envelope.bundleSha256,
    verifiedTables: REQUIRED_TABLES.length,
    totalRows: REQUIRED_TABLES.reduce((sum, t) => sum + (data.tables?.[t]?.length || 0), 0),
    warnings,
    errors
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

main();
