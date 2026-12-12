import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const BACKUP_DIR = path.join(ROOT, "database", "backups");

const TABLES = [
  "branches",
  "roles",
  "staff_users",
  "customers",
  "customer_carts",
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
  "audit_logs"
];

function loadDotEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

async function signInAdmin(supabaseUrl, apiKey, email, password) {
  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: apiKey,
      "content-type": "application/json"
    },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Admin sign-in failed (${res.status}): ${data.error_description || data.msg || "unknown error"}`);
  }
  return data.access_token;
}

async function fetchAllRows(supabaseUrl, apiKey, token, table) {
  const pageSize = 1000;
  let offset = 0;
  const rows = [];
  while (true) {
    const res = await fetch(`${supabaseUrl}/rest/v1/${table}?select=*`, {
      headers: {
        apikey: apiKey,
        authorization: `Bearer ${token}`,
        range: `${offset}-${offset + pageSize - 1}`
      }
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed reading ${table} (${res.status}): ${text}`);
    }
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

function sha256Json(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function main() {
  loadDotEnv();
  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
  const email = process.env.BACKUP_ADMIN_EMAIL || "";
  const password = process.env.BACKUP_ADMIN_PASSWORD || "";

  if (!supabaseUrl || !apiKey) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set in .env");
  }
  if (!email || !password) {
    throw new Error("Set BACKUP_ADMIN_EMAIL and BACKUP_ADMIN_PASSWORD to run an authenticated administrator snapshot.");
  }

  const token = await signInAdmin(supabaseUrl, apiKey, email, password);
  const tablesData = {};
  const manifest = {};

  for (const table of TABLES) {
    const rows = await fetchAllRows(supabaseUrl, apiKey, token, table);
    tablesData[table] = rows;
    manifest[table] = {
      rowCount: rows.length,
      sha256: sha256Json(rows)
    };
  }

  const createdAt = new Date().toISOString();
  const payload = {
    schemaVersion: 1,
    createdAt,
    sourceUrl: supabaseUrl,
    tableCount: TABLES.length,
    manifest,
    tables: tablesData
  };
  payload.bundleSha256 = sha256Json({ manifest, tables: tablesData });

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = createdAt.replace(/[:.]/g, "-");
  const outPath = path.join(BACKUP_DIR, `menuburger-backup-${stamp}.json`);
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");

  console.log(JSON.stringify({
    ok: true,
    backupFile: outPath,
    createdAt,
    tableCount: TABLES.length,
    totalRows: Object.values(manifest).reduce((sum, item) => sum + item.rowCount, 0),
    bundleSha256: payload.bundleSha256
  }, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
