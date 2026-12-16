import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENCRYPTION_ALG,
  PUBLIC_TABLES,
  decryptAndVerifyBackupEnvelope,
  findLatestBackupFile,
  getDefaultVaultDir,
  loadDotEnv,
  loadOrCreateMasterKey,
  resolveAdminCreds
} from "./backup-crypto.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const MIGRATIONS_DIR = path.join(ROOT, "database", "migrations");
const DB_NAME = "menuburger_restore_test";
const DB_USER = "menuburger_test";

const SUPABASE_SHIM_SQL = `
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists auth;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
end;
$$;

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;

create table if not exists auth.users (
  instance_id uuid,
  id uuid primary key,
  aud text,
  role text,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  confirmation_token text default '',
  recovery_token text default '',
  email_change_token_new text default '',
  email_change text default '',
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  is_sso_user boolean default false,
  is_anonymous boolean default false
);

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  provider_id text,
  identity_data jsonb default '{}'::jsonb,
  provider text,
  last_sign_in_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists auth.refresh_tokens (
  id bigint generated always as identity primary key,
  user_id text,
  token text,
  revoked boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon');
$$;
`;

function parseArgs(argv) {
  const opts = {
    backupPath: "",
    schemaOnly: false,
    record: false
  };
  for (const arg of argv.slice(2)) {
    if (arg === "--schema-only") opts.schemaOnly = true;
    else if (arg === "--record") opts.record = true;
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

function runPsql(socketDir, args, input = undefined) {
  return execFileSync(
    "psql",
    ["-h", socketDir, "-U", DB_USER, "-d", DB_NAME, "-v", "ON_ERROR_STOP=1", ...args],
    {
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024
    }
  );
}

function applyAllMigrations(socketDir) {
  runPsql(socketDir, ["-q"], SUPABASE_SHIM_SQL);
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
  for (const file of files) {
    runPsql(socketDir, ["-q", "-f", path.join(MIGRATIONS_DIR, file)]);
  }
  return files;
}

function loadSchemaMetadata(socketDir) {
  const out = runPsql(socketDir, [
    "-At",
    "-F",
    "|",
    "-c",
    "select table_name, column_name, data_type, udt_name, is_identity from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position;"
  ]);
  const byTable = {};
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [tableName, colName, dataType, udtName, isIdentity] = line.split("|");
    if (!byTable[tableName]) byTable[tableName] = [];
    byTable[tableName].push({ colName, dataType, udtName, isIdentity: isIdentity === "YES" });
  }
  return byTable;
}

function buildAuthUsersStubSql(tables) {
  const users = new Map();
  for (const s of tables.staff_users || []) {
    if (s.id) users.set(s.id, s.email || `${s.id}@restored.local`);
  }
  for (const c of tables.customers || []) {
    if (c.id && !users.has(c.id)) users.set(c.id, c.email || `${c.id}@restored.local`);
  }
  const extraUuidCols = [
    ["orders", "customer_id"],
    ["orders", "handled_by"],
    ["audit_logs", "actor_user_id"],
    ["audit_logs", "actor_customer_id"],
    ["backup_runs", "recorded_by"]
  ];
  for (const [tbl, col] of extraUuidCols) {
    for (const r of tables[tbl] || []) {
      const id = r[col];
      if (id && !users.has(id)) users.set(id, `${id}@restored.local`);
    }
  }
  const stmts = [];
  for (const [id, email] of users.entries()) {
    const safeEmail = String(email).replace(/'/g, "''");
    stmts.push(
      `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous) values ('00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', '${safeEmail}', '', now(), '', '', '', '', '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false) on conflict (id) do nothing;`
    );
  }
  return stmts.join("\n");
}

function loadNotValidChecks(socketDir) {
  const out = runPsql(socketDir, [
    "-At",
    "-F",
    "|",
    "-c",
    "select c.conrelid::regclass::text, c.conname, pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and c.contype = 'c' and not c.convalidated order by c.conname;"
  ]);
  const list = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [tbl, name, ...rest] = line.split("|");
    list.push({ tbl, name, def: rest.join("|") });
  }
  return list;
}

function restoreTablesIntoDb(socketDir, tablesData) {
  const schemaMeta = loadSchemaMetadata(socketDir);
  const notValidChecks = loadNotValidChecks(socketDir);
  const stmts = ["BEGIN;"];
  stmts.push(buildAuthUsersStubSql(tablesData));

  for (const chk of notValidChecks) {
    stmts.push(`ALTER TABLE ${chk.tbl} DROP CONSTRAINT IF EXISTS "${chk.name}";`);
  }

  for (const tDef of PUBLIC_TABLES) {
    if (schemaMeta[tDef.name]) {
      stmts.push(`ALTER TABLE public.${tDef.name} DISABLE TRIGGER USER;`);
    }
  }

  for (const tDef of PUBLIC_TABLES) {
    const tableName = tDef.name;
    const cols = schemaMeta[tableName];
    const rows = tablesData[tableName] || [];
    if (!cols || !rows.length) continue;
    const hasIdentity = cols.some((c) => c.isIdentity);
    const overrideClause = hasIdentity ? " OVERRIDING SYSTEM VALUE" : "";

    for (const row of rows) {
      const presentCols = cols.filter((c) => Object.prototype.hasOwnProperty.call(row, c.colName));
      const useCols = presentCols.length ? presentCols : cols;
      const useColList = useCols.map((c) => `"${c.colName}"`).join(", ");
      const values = useCols.map((c) => sqlLiteral(row[c.colName], c)).join(", ");
      stmts.push(`INSERT INTO public.${tableName} (${useColList})${overrideClause} VALUES (${values});`);
    }

    for (const c of cols) {
      if (c.isIdentity) {
        stmts.push(
          `SELECT setval(pg_get_serial_sequence('public.${tableName}', '${c.colName}'), GREATEST(1, COALESCE((SELECT MAX("${c.colName}") FROM public.${tableName}), 1)), COALESCE((SELECT MAX("${c.colName}") FROM public.${tableName}), 0) > 0);`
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
  runPsql(socketDir, ["-q"], stmts.join("\n"));
}

function collectRowCountsAndSums(socketDir) {
  const countQueries = PUBLIC_TABLES.map(
    (t) => `select '${t.name}' as tbl, count(*)::bigint as cnt from public.${t.name}`
  ).join(" union all ");
  const out = runPsql(socketDir, ["-At", "-F", "|", "-c", countQueries]);
  const counts = {};
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [tbl, cnt] = line.split("|");
    counts[tbl] = Number(cnt);
  }
  const sumOut = runPsql(socketDir, [
    "-At",
    "-F",
    "|",
    "-c",
    "select coalesce((select sum(total_php) from public.orders), 0), coalesce((select sum(total_cost_php) from public.purchase_orders), 0), coalesce((select sum(amount_php) from public.purchase_order_payments), 0);"
  ]).trim();
  const [ordersTotalPhp, poTotalPhp, payablesTotalPhp] = sumOut.split("|").map(Number);
  return { counts, sums: { ordersTotalPhp, poTotalPhp, payablesTotalPhp } };
}

function verifySecurityGuards(socketDir) {
  const privOut = runPsql(socketDir, [
    "-At",
    "-F",
    "|",
    "-c",
    "select has_table_privilege('authenticated', 'public.orders', 'DELETE'), has_table_privilege('authenticated', 'public.purchase_orders', 'INSERT'), has_table_privilege('authenticated', 'public.purchase_orders', 'UPDATE'), has_table_privilege('authenticated', 'public.purchase_order_payments', 'INSERT'), has_table_privilege('authenticated', 'public.backup_runs', 'INSERT');"
  ]).trim();
  const flags = privOut.split("|");
  if (flags.some((f) => f !== "f")) {
    throw new Error(`Privilege guard failure on authenticated role: ${privOut}`);
  }

  let immutBlocked = false;
  try {
    runPsql(socketDir, ["-c", "DELETE FROM public.audit_logs WHERE id = (SELECT id FROM public.audit_logs LIMIT 1);"]);
  } catch (err) {
    if (String(err.stderr || err.message || "").includes("IMMUTABLE_LOG_TABLE")) {
      immutBlocked = true;
    } else {
      throw err;
    }
  }
  const auditCount = Number(runPsql(socketDir, ["-At", "-c", "select count(*) from public.audit_logs;"]).trim());
  if (auditCount > 0 && !immutBlocked) {
    throw new Error("Immutability trigger on audit_logs did not block DELETE.");
  }
  return { authenticatedPrivilegesRevoked: true, auditLogImmutabilityVerified: auditCount === 0 ? "no-rows" : immutBlocked };
}

function verifyTamperRejection(envelope, masterKey) {
  const tamperedCipher = {
    ...envelope,
    ciphertextB64: envelope.ciphertextB64.slice(0, -4) + (envelope.ciphertextB64.endsWith("AAAA") ? "BBBB" : "AAAA")
  };
  let cipherRejected = false;
  try {
    decryptAndVerifyBackupEnvelope(tamperedCipher, masterKey);
  } catch {
    cipherRejected = true;
  }

  const tamperedMeta = {
    ...envelope,
    totalRows: Number(envelope.totalRows || 0) + 1,
    manifest: { ...envelope.manifest, branches: { ...(envelope.manifest?.branches || {}), rowCount: 999 } }
  };
  let manifestRejected = false;
  try {
    decryptAndVerifyBackupEnvelope(tamperedMeta, masterKey);
  } catch {
    manifestRejected = true;
  }

  if (!cipherRejected || !manifestRejected) {
    throw new Error(`Tamper rejection check failed: cipherRejected=${cipherRejected}, manifestRejected=${manifestRejected}`);
  }
  return { cipherRejected, manifestRejected };
}

async function recordVerifiedDrill(envelope, totalRows) {
  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
  const { email, password } = resolveAdminCreds(process.argv);
  if (!supabaseUrl || !apiKey || !email || !password) {
    return { recorded: false, reason: "missing-creds" };
  }
  const loginRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: apiKey, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(20000)
  });
  const loginData = await loginRes.json();
  if (!loginRes.ok || !loginData.access_token) {
    return { recorded: false, reason: `login-${loginRes.status}` };
  }
  const token = loginData.access_token;
  try {
    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/staff_record_backup_run`, {
      method: "POST",
      headers: {
        apikey: apiKey,
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        p_backup_type: envelope.mode || "full",
        p_trigger_source: "restore_drill",
        p_storage_target: "posix-encrypted-vault",
        p_encryption_alg: ENCRYPTION_ALG,
        p_bundle_sha256: envelope.bundleSha256,
        p_manifest_hmac_sha256: envelope.manifestHmacSha256 || "",
        p_table_count: PUBLIC_TABLES.length,
        p_total_rows: totalRows,
        p_restore_verified: true,
        p_restore_verified_rows: totalRows,
        p_status: "verified",
        p_notes: "Verified via local PostgreSQL scratch restore and wipe-recovery drill",
        p_verify_bundle_sha256: envelope.bundleSha256
      }),
      signal: AbortSignal.timeout(15000)
    });
    const rpcData = await rpcRes.json();
    return { recorded: Boolean(rpcRes.ok && rpcData?.ok), runId: rpcData?.runId || null };
  } finally {
    try {
      await fetch(`${supabaseUrl}/auth/v1/logout`, {
        method: "POST",
        headers: { apikey: apiKey, authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      });
    } catch {}
  }
}

async function main() {
  loadDotEnv(ROOT);
  const opts = parseArgs(process.argv);
  const startedAt = Date.now();
  const baseCache = path.join(os.tmpdir(), "mbr");
  const workDir = path.join(baseCache, `${process.pid}`);
  const pgData = path.join(workDir, "d");
  const socketDir = path.join(workDir, "s");
  const pgLog = path.join(workDir, "pg.log");

  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(socketDir, { recursive: true, mode: 0o700 });
  let pgStarted = false;

  try {
    execFileSync("initdb", ["-D", pgData, "--no-locale", "--encoding=UTF8", "-U", DB_USER, "-A", "trust"], {
      stdio: "pipe"
    });
    try {
      execFileSync(
        "pg_ctl",
        ["-D", pgData, "-l", pgLog, "-o", `-c listen_addresses='' -k '${socketDir}'`, "start"],
        { stdio: "pipe" }
      );
    } catch (startErr) {
      const logTail = fs.existsSync(pgLog) ? fs.readFileSync(pgLog, "utf8").slice(-1500) : "";
      throw new Error(`${startErr.message}\n${logTail}`);
    }
    pgStarted = true;
    execFileSync("createdb", ["-h", socketDir, "-U", DB_USER, DB_NAME], { stdio: "pipe" });

    const appliedMigrations = applyAllMigrations(socketDir);
    const tableCountsOut = runPsql(socketDir, [
      "-At",
      "-F",
      "|",
      "-c",
      "select table_schema, count(*) from information_schema.tables where table_schema in ('public','private') and table_type = 'BASE TABLE' group by table_schema order by table_schema;"
    ]);
    const schemaTableCounts = {};
    for (const line of tableCountsOut.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [schema, cnt] = line.split("|");
      schemaTableCounts[schema] = Number(cnt);
    }

    if (opts.schemaOnly) {
      console.log(
        JSON.stringify(
          {
            ok: schemaTableCounts.public === PUBLIC_TABLES.length && schemaTableCounts.private === 8,
            mode: "schema-only",
            migrationsApplied: appliedMigrations.length,
            schemaTableCounts,
            elapsedMs: Date.now() - startedAt
          },
          null,
          2
        )
      );
      if (schemaTableCounts.public !== PUBLIC_TABLES.length || schemaTableCounts.private !== 8) {
        process.exitCode = 1;
      }
      return;
    }

    const backupFile = opts.backupPath || findLatestBackupFile(getDefaultVaultDir(), "full");
    const envelope = JSON.parse(fs.readFileSync(backupFile, "utf8"));
    const masterKey = loadOrCreateMasterKey({ allowCreate: false });
    const tamperCheck = verifyTamperRejection(envelope, masterKey);
    const payload = decryptAndVerifyBackupEnvelope(envelope, masterKey);

    restoreTablesIntoDb(socketDir, payload.tables);
    const phaseA = collectRowCountsAndSums(socketDir);

    const phaseAMismatches = [];
    let expectedTotalRows = 0;
    for (const tDef of PUBLIC_TABLES) {
      const exp = (payload.tables[tDef.name] || []).length;
      const got = phaseA.counts[tDef.name] ?? -1;
      expectedTotalRows += exp;
      if (exp !== got) {
        phaseAMismatches.push({ table: tDef.name, expected: exp, restored: got });
      }
    }
    if (phaseAMismatches.length) {
      throw new Error(`Phase A row-count mismatches: ${JSON.stringify(phaseAMismatches)}`);
    }

    const securityGuards = verifySecurityGuards(socketDir);

    runPsql(
      socketDir,
      ["-q"],
      "DROP SCHEMA public CASCADE; DROP SCHEMA private CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public;"
    );
    applyAllMigrations(socketDir);
    restoreTablesIntoDb(socketDir, payload.tables);
    const phaseB = collectRowCountsAndSums(socketDir);

    const phaseBMismatches = [];
    for (const tDef of PUBLIC_TABLES) {
      const exp = (payload.tables[tDef.name] || []).length;
      const got = phaseB.counts[tDef.name] ?? -1;
      if (exp !== got) {
        phaseBMismatches.push({ table: tDef.name, expected: exp, restored: got });
      }
    }
    if (
      phaseBMismatches.length ||
      phaseA.sums.ordersTotalPhp !== phaseB.sums.ordersTotalPhp ||
      phaseA.sums.poTotalPhp !== phaseB.sums.poTotalPhp ||
      phaseA.sums.payablesTotalPhp !== phaseB.sums.payablesTotalPhp
    ) {
      throw new Error(`Phase B wipe-and-recover parity check failed: ${JSON.stringify(phaseBMismatches)}`);
    }

    let drillRecord = { recorded: false };
    if (opts.record) {
      drillRecord = await recordVerifiedDrill(envelope, expectedTotalRows);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          backupFile,
          bundleSha256: envelope.bundleSha256,
          migrationsApplied: appliedMigrations.length,
          schemaTableCounts,
          verifiedTables: PUBLIC_TABLES.length,
          totalRestoredRows: expectedTotalRows,
          phaseAExactParity: true,
          phaseBWipeAndRecoverParity: true,
          sums: phaseB.sums,
          tableCounts: phaseB.counts,
          tamperCheck,
          securityGuards,
          drillRecord,
          elapsedMs: Date.now() - startedAt
        },
        null,
        2
      )
    );
  } finally {
    if (pgStarted) {
      try {
        execFileSync("pg_ctl", ["-D", pgData, "-m", "fast", "stop"], { stdio: "pipe" });
      } catch {}
    }
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
