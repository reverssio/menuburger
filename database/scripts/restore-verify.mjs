import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const BACKUP_DIR = path.join(ROOT, "database", "backups");

const REQUIRED_TABLES = [
  "branches",
  "roles",
  "staff_users",
  "categories",
  "menu_items",
  "menu_item_variants",
  "menu_item_options",
  "branch_menu_items",
  "ingredients",
  "menu_item_ingredients",
  "branch_inventory",
  "inventory_adjustments",
  "inventory_transactions",
  "suppliers",
  "purchase_orders",
  "purchase_order_items",
  "discounts",
  "orders",
  "order_items",
  "order_status_history",
  "payments",
  "price_change_logs",
  "audit_logs",
  "customers",
  "customer_carts"
];

function sha256Json(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function resolveTargetFile(argPath) {
  if (argPath) return path.resolve(argPath);
  if (!fs.existsSync(BACKUP_DIR)) {
    throw new Error(`No backup directory found at ${BACKUP_DIR}`);
  }
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort();
  if (!files.length) {
    throw new Error(`No backup files found in ${BACKUP_DIR}`);
  }
  return path.join(BACKUP_DIR, files[files.length - 1]);
}

function verifyReferentialIntegrity(tables) {
  const issues = [];
  const branchIds = new Set((tables.branches || []).map((r) => r.id));
  const roleCodes = new Set((tables.roles || []).map((r) => r.code));
  const categoryIds = new Set((tables.categories || []).map((r) => r.id));
  const itemIds = new Set((tables.menu_items || []).map((r) => r.id));
  const ingIds = new Set((tables.ingredients || []).map((r) => r.id));
  const orderIds = new Set((tables.orders || []).map((r) => r.id));
  const poIds = new Set((tables.purchase_orders || []).map((r) => r.id));
  const supplierIds = new Set((tables.suppliers || []).map((r) => r.id));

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
  }
  for (const line of tables.order_items || []) {
    if (!orderIds.has(line.order_id)) issues.push(`order_items(${line.id}) unknown order_id ${line.order_id}`);
    if (!itemIds.has(line.menu_item_id)) issues.push(`order_items(${line.id}) unknown menu_item_id ${line.menu_item_id}`);
  }
  for (const po of tables.purchase_orders || []) {
    if (!branchIds.has(po.branch_id)) issues.push(`purchase_orders(${po.id}) unknown branch_id ${po.branch_id}`);
    if (!supplierIds.has(po.supplier_id)) issues.push(`purchase_orders(${po.id}) unknown supplier_id ${po.supplier_id}`);
  }
  for (const poi of tables.purchase_order_items || []) {
    if (!poIds.has(poi.purchase_order_id)) issues.push(`purchase_order_items(${poi.id}) unknown purchase_order_id ${poi.purchase_order_id}`);
    if (!ingIds.has(poi.ingredient_id)) issues.push(`purchase_order_items(${poi.id}) unknown ingredient_id ${poi.ingredient_id}`);
  }
  return issues;
}

function main() {
  const filePath = resolveTargetFile(process.argv[2]);
  const raw = fs.readFileSync(filePath, "utf8");
  const data = JSON.parse(raw);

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

  const computedBundle = sha256Json({ manifest: data.manifest, tables: data.tables });
  if (computedBundle !== data.bundleSha256) {
    errors.push("Bundle SHA-256 checksum mismatch");
  }

  if ((data.tables?.branches || []).length < 2) errors.push("Expected at least 2 branches");
  if ((data.tables?.menu_items || []).length < 18) errors.push("Expected at least 18 menu_items");
  if ((data.tables?.roles || []).length < 7) errors.push("Expected at least 7 roles");

  errors.push(...verifyReferentialIntegrity(data.tables || {}));

  const report = {
    ok: errors.length === 0,
    filePath,
    createdAt: data.createdAt,
    verifiedTables: REQUIRED_TABLES.length,
    totalRows: REQUIRED_TABLES.reduce((sum, t) => sum + (data.tables?.[t]?.length || 0), 0),
    errors
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

main();
