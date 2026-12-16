import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PUBLIC_TABLES,
  decryptAndVerifyBackupEnvelope,
  findLatestBackupFile,
  getDefaultVaultDir,
  loadDotEnv,
  loadOrCreateMasterKey
} from "./backup-crypto.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

function parseArgs(argv) {
  const opts = {
    backupPath: "",
    confirmTarget: "",
    overwriteConfirmed: false
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--confirm-target=")) opts.confirmTarget = arg.slice(17).trim();
    else if (arg === "--i-understand-overwrite") opts.overwriteConfirmed = true;
    else if (!arg.startsWith("--") && !opts.backupPath) opts.backupPath = path.resolve(arg);
  }
  return opts;
}

function sqlLiteral(value, colMeta) {
  if (value === null || value === undefined) return "NULL";
  if (colMeta.dataType === "jsonb" || colMeta.dataType === "json") {
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    return `'${serialized.replace(/\0/g, "").replace(/'/g, "''")}'::${colMeta.dataType}`;
  }
  if (colMeta.dataType === "ARRAY") {
    const arr = Array.isArray(value) ? value : [];
    if (!arr.length) return `ARRAY[]::${colMeta.udtName.replace(/^_/, "")}[]`;
    const items = arr.map((v) => `'${String(v).replace(/\0/g, "").replace(/'/g, "''")}'`).join(",");
    return `ARRAY[${items}]::${colMeta.udtName.replace(/^_/, "")}[]`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${String(value).replace(/\0/g, "").replace(/'/g, "''")}'`;
}

function runTargetPsql(dbUrl, args, input = undefined) {
  return execFileSync("psql", [dbUrl, "-v", "ON_ERROR_STOP=1", ...args], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
}

function main() {
  loadDotEnv(ROOT);
  const opts = parseArgs(process.argv);
  const dbUrl = (process.env.DATABASE_URL || "").trim();
  if (!dbUrl) {
    throw new Error("DATABASE_URL must be set to restore into a target PostgreSQL database.");
  }
  let targetHost = "";
  try {
    targetHost = new URL(dbUrl).hostname;
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection URI.");
  }
  if (!opts.overwriteConfirmed || opts.confirmTarget !== targetHost) {
    throw new Error(
      `Refusing to write to ${targetHost}. Pass both --confirm-target=${targetHost} and --i-understand-overwrite after preparing the target schema with migrations 001-017.`
    );
  }

  const backupFile = opts.backupPath || findLatestBackupFile(getDefaultVaultDir(), "full");
  const envelope = JSON.parse(fs.readFileSync(backupFile, "utf8"));
  const masterKey = loadOrCreateMasterKey({ allowCreate: false });
  const payload = decryptAndVerifyBackupEnvelope(envelope, masterKey);
  if (payload.mode !== "full") {
    throw new Error("Operator restore requires a full encrypted backup snapshot.");
  }

  const colOut = runTargetPsql(dbUrl, [
    "-At",
    "-F",
    "|",
    "-c",
    "select table_name, column_name, data_type, udt_name, is_identity from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position;"
  ]);
  const schemaMeta = {};
  for (const line of colOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [tableName, colName, dataType, udtName, isIdentity] = line.split("|");
    if (!schemaMeta[tableName]) schemaMeta[tableName] = [];
    schemaMeta[tableName].push({ colName, dataType, udtName, isIdentity: isIdentity === "YES" });
  }

  const nvOut = runTargetPsql(dbUrl, [
    "-At",
    "-F",
    "|",
    "-c",
    "select c.conrelid::regclass::text, c.conname, pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and c.contype = 'c' and not c.convalidated order by c.conname;"
  ]);
  const notValidChecks = nvOut
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      const [tbl, name, ...rest] = l.split("|");
      return { tbl, name, def: rest.join("|") };
    });

  const stmts = ["BEGIN;"];
  for (const chk of notValidChecks) {
    stmts.push(`ALTER TABLE ${chk.tbl} DROP CONSTRAINT IF EXISTS "${chk.name}";`);
  }
  for (const tDef of PUBLIC_TABLES) {
    if (schemaMeta[tDef.name]) {
      stmts.push(`ALTER TABLE public.${tDef.name} DISABLE TRIGGER USER;`);
    }
  }
  for (const tDef of PUBLIC_TABLES) {
    const cols = schemaMeta[tDef.name];
    const rows = payload.tables[tDef.name] || [];
    if (!cols || !rows.length) continue;
    const hasIdentity = cols.some((c) => c.isIdentity);
    const overrideClause = hasIdentity ? " OVERRIDING SYSTEM VALUE" : "";
    for (const row of rows) {
      const presentCols = cols.filter((c) => Object.prototype.hasOwnProperty.call(row, c.colName));
      const useCols = presentCols.length ? presentCols : cols;
      const colList = useCols.map((c) => `"${c.colName}"`).join(", ");
      const values = useCols.map((c) => sqlLiteral(row[c.colName], c)).join(", ");
      stmts.push(`INSERT INTO public.${tDef.name} (${colList})${overrideClause} VALUES (${values}) ON CONFLICT DO NOTHING;`);
    }
    for (const c of cols) {
      if (c.isIdentity) {
        stmts.push(
          `SELECT setval(pg_get_serial_sequence('public.${tDef.name}', '${c.colName}'), GREATEST(1, COALESCE((SELECT MAX("${c.colName}") FROM public.${tDef.name}), 1)), COALESCE((SELECT MAX("${c.colName}") FROM public.${tDef.name}), 0) > 0);`
        );
      }
    }
  }
  for (const tDef of PUBLIC_TABLES) {
    if (schemaMeta[tDef.name]) {
      stmts.push(`ALTER TABLE public.${tDef.name} ENABLE TRIGGER USER;`);
    }
  }
  for (const chk of notValidChecks) {
    stmts.push(`ALTER TABLE ${chk.tbl} ADD CONSTRAINT "${chk.name}" ${chk.def};`);
  }
  stmts.push(
    "SELECT setval('public.po_number_seq', GREATEST(1000, COALESCE((SELECT MAX(substring(po_number from '([0-9]+)$')::bigint) FROM public.purchase_orders WHERE po_number ~ '[0-9]+$'), 1000)), true);"
  );
  stmts.push(
    "SELECT setval('public.order_number_seq', GREATEST(10000, COALESCE((SELECT MAX(substring(order_number from '^MB-([0-9]+)$')::bigint) FROM public.orders WHERE order_number ~ '^MB-[0-9]+$'), 10000)), true);"
  );
  stmts.push("COMMIT;");
  runTargetPsql(dbUrl, ["-q"], stmts.join("\n"));

  const countSql = PUBLIC_TABLES.map(
    (t) => `select '${t.name}', count(*)::bigint from public.${t.name}`
  ).join(" union all ");
  const countOut = runTargetPsql(dbUrl, ["-At", "-F", "|", "-c", countSql]);
  const counts = {};
  for (const line of countOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [t, c] = line.split("|");
    counts[t] = Number(c);
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        targetHost,
        backupFile,
        bundleSha256: envelope.bundleSha256,
        restoredTables: PUBLIC_TABLES.length,
        tableCounts: counts
      },
      null,
      2
    )
  );
}

main();
