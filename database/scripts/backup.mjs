import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENCRYPTION_ALG,
  PUBLIC_TABLES,
  encryptBackupPayload,
  enforceRetention,
  getDefaultVaultDir,
  loadDotEnv,
  loadOrCreateMasterKey,
  resolveAdminCreds,
  sha256Json
} from "./backup-crypto.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

function parseArgs(argv) {
  const opts = {
    mode: "full",
    since: "",
    outDir: "",
    record: true
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--mode=")) opts.mode = arg.slice(7).trim().toLowerCase();
    else if (arg.startsWith("--since=")) opts.since = arg.slice(8).trim();
    else if (arg.startsWith("--out-dir=")) opts.outDir = arg.slice(10).trim();
    else if (arg === "--no-record") opts.record = false;
  }
  if (opts.mode !== "full" && opts.mode !== "incremental") {
    throw new Error("Backup --mode must be full or incremental.");
  }
  return opts;
}

async function signInAdmin(supabaseUrl, apiKey, email, password) {
  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: apiKey,
      "content-type": "application/json"
    },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(25000)
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Admin sign-in failed (${res.status}): ${data.error_description || data.msg || "unknown error"}`);
  }
  return data.access_token;
}

async function signOutAdmin(supabaseUrl, apiKey, token) {
  if (!token) return;
  try {
    await fetch(`${supabaseUrl}/auth/v1/logout`, {
      method: "POST",
      headers: {
        apikey: apiKey,
        authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch {}
}

function buildTableQuery(tableDef, mode, sinceIso) {
  const params = [`select=*`, `order=${tableDef.order}`];
  if (mode === "incremental" && sinceIso) {
    if (tableDef.incrementalOr && tableDef.incrementalOr.length) {
      const clauses = tableDef.incrementalOr.map((col) => `${col}.gte.${sinceIso}`).join(",");
      params.push(`or=(${encodeURIComponent(clauses)})`);
    } else if (tableDef.incrementalCol) {
      params.push(`${tableDef.incrementalCol}=gte.${encodeURIComponent(sinceIso)}`);
    }
  }
  return params.join("&");
}

async function fetchAllRows(supabaseUrl, apiKey, token, tableDef, mode, sinceIso) {
  const pageSize = 1000;
  let offset = 0;
  let expectedTotal = null;
  const rows = [];
  const query = buildTableQuery(tableDef, mode, sinceIso);

  while (true) {
    const res = await fetch(`${supabaseUrl}/rest/v1/${tableDef.name}?${query}`, {
      headers: {
        apikey: apiKey,
        authorization: `Bearer ${token}`,
        prefer: "count=exact",
        range: `${offset}-${offset + pageSize - 1}`
      },
      signal: AbortSignal.timeout(25000)
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed reading ${tableDef.name} (${res.status}): ${text}`);
    }
    const contentRange = res.headers.get("content-range") || "";
    const slashIdx = contentRange.indexOf("/");
    if (slashIdx >= 0) {
      const totalStr = contentRange.slice(slashIdx + 1).trim();
      if (/^\d+$/.test(totalStr)) {
        expectedTotal = Number(totalStr);
      }
    }
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < pageSize) break;
    if (expectedTotal !== null && rows.length >= expectedTotal) break;
    offset += pageSize;
  }

  if (expectedTotal !== null && rows.length !== expectedTotal) {
    throw new Error(`Incomplete snapshot on ${tableDef.name}: fetched ${rows.length} of ${expectedTotal} rows.`);
  }
  return rows;
}

function detectLastBackupTimestamp(vaultDir) {
  const latestMetaPath = path.join(vaultDir, "latest-manifest.json");
  if (!fs.existsSync(latestMetaPath)) return "";
  try {
    const meta = JSON.parse(fs.readFileSync(latestMetaPath, "utf8"));
    return typeof meta.createdAt === "string" ? meta.createdAt : "";
  } catch {
    return "";
  }
}

async function recordBackupRun(supabaseUrl, apiKey, token, details) {
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/staff_record_backup_run`, {
    method: "POST",
    headers: {
      apikey: apiKey,
      authorization: `Bearer ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      p_backup_type: details.mode,
      p_trigger_source: "cli_backup",
      p_storage_target: "posix-encrypted-vault",
      p_encryption_alg: ENCRYPTION_ALG,
      p_bundle_sha256: details.bundleSha256,
      p_manifest_hmac_sha256: details.manifestHmacSha256,
      p_table_count: details.tableCount,
      p_total_rows: details.totalRows,
      p_restore_verified: false,
      p_restore_verified_rows: null,
      p_status: "completed",
      p_notes: details.mode === "incremental" && details.sinceAt ? `Incremental since ${details.sinceAt}` : "Full encrypted snapshot"
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    return { recorded: false, status: res.status };
  }
  const data = await res.json();
  return { recorded: Boolean(data?.ok), runId: data?.runId || null };
}

async function main() {
  loadDotEnv(ROOT);
  const opts = parseArgs(process.argv);
  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
  const { email, password } = resolveAdminCreds(process.argv);

  if (!supabaseUrl || !apiKey) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set in .env");
  }
  if (apiKey.startsWith("sb_secret_")) {
    throw new Error("Refusing to run backup with a Supabase secret/service_role key.");
  }
  const jwtParts = apiKey.split(".");
  if (jwtParts.length === 3) {
    try {
      const claims = JSON.parse(Buffer.from(jwtParts[1], "base64url").toString("utf8"));
      if (claims?.role === "service_role") {
        throw new Error("Refusing to run backup with a Supabase service_role JWT.");
      }
    } catch (err) {
      if (err.message.includes("service_role")) throw err;
    }
  }
  if (!email || !password) {
    throw new Error("Set BACKUP_ADMIN_EMAIL and BACKUP_ADMIN_PASSWORD (or pass --accounts=<path>) to run an administrator backup.");
  }

  const vaultDir = opts.outDir ? path.resolve(opts.outDir) : getDefaultVaultDir();
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(vaultDir, 0o700);
  } catch {}

  let sinceAt = opts.since;
  if (opts.mode === "incremental" && !sinceAt) {
    sinceAt = detectLastBackupTimestamp(vaultDir);
    if (!sinceAt) {
      sinceAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    }
  }

  const masterKey = loadOrCreateMasterKey({ allowCreate: true });
  const token = await signInAdmin(supabaseUrl, apiKey, email, password);

  try {
    const tablesData = {};
    const manifest = {};

    for (const tableDef of PUBLIC_TABLES) {
      const rows = await fetchAllRows(supabaseUrl, apiKey, token, tableDef, opts.mode, sinceAt);
      tablesData[tableDef.name] = rows;
      manifest[tableDef.name] = {
        rowCount: rows.length,
        sha256: sha256Json(rows),
        incrementalScoped: Boolean(opts.mode === "incremental" && (tableDef.incrementalCol || tableDef.incrementalOr))
      };
    }

    const createdAt = new Date().toISOString();
    const totalRows = Object.values(manifest).reduce((sum, item) => sum + item.rowCount, 0);
    const bundleSha256 = sha256Json({ manifest, tables: tablesData });
    const payload = {
      schemaVersion: 2,
      mode: opts.mode,
      createdAt,
      sinceAt: opts.mode === "incremental" ? sinceAt : null,
      sourceUrl: supabaseUrl,
      tableCount: PUBLIC_TABLES.length,
      totalRows,
      manifest,
      tables: tablesData,
      bundleSha256
    };

    const envelope = encryptBackupPayload(
      payload,
      {
        mode: opts.mode,
        createdAt,
        sinceAt: opts.mode === "incremental" ? sinceAt : null,
        tableCount: PUBLIC_TABLES.length,
        totalRows,
        manifest,
        bundleSha256
      },
      masterKey
    );

    const stamp = createdAt.replace(/[:.]/g, "-");
    const outPath = path.join(vaultDir, `menuburger-${opts.mode}-${stamp}.mbk.enc`);
    fs.writeFileSync(outPath, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(outPath, 0o600);
    } catch {}

    const latestMeta = {
      mode: opts.mode,
      fileName: path.basename(outPath),
      createdAt,
      sinceAt: opts.mode === "incremental" ? sinceAt : null,
      tableCount: PUBLIC_TABLES.length,
      totalRows,
      encryptionAlg: ENCRYPTION_ALG,
      keyFingerprint: envelope.keyFingerprint,
      bundleSha256,
      manifestHmacSha256: envelope.manifestHmacSha256
    };
    const latestMetaPath = path.join(vaultDir, "latest-manifest.json");
    fs.writeFileSync(latestMetaPath, JSON.stringify(latestMeta, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
    try {
      fs.chmodSync(latestMetaPath, 0o600);
    } catch {}

    const keepFull = Math.max(1, Number.parseInt(process.env.BACKUP_KEEP_FULL || "8", 10) || 8);
    const keepIncremental = Math.max(1, Number.parseInt(process.env.BACKUP_KEEP_INCREMENTAL || "14", 10) || 14);
    const retention = enforceRetention(vaultDir, { keepFull, keepIncremental });

    let auditRecord = { recorded: false };
    if (opts.record) {
      auditRecord = await recordBackupRun(supabaseUrl, apiKey, token, {
        mode: opts.mode,
        sinceAt,
        bundleSha256,
        manifestHmacSha256: envelope.manifestHmacSha256,
        tableCount: PUBLIC_TABLES.length,
        totalRows
      });
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: opts.mode,
          backupFile: outPath,
          createdAt,
          sinceAt: opts.mode === "incremental" ? sinceAt : null,
          tableCount: PUBLIC_TABLES.length,
          totalRows,
          encryptionAlg: ENCRYPTION_ALG,
          keyFingerprint: envelope.keyFingerprint,
          bundleSha256,
          manifestHmacSha256: envelope.manifestHmacSha256,
          retentionRemoved: retention.removed.length,
          auditRecord
        },
        null,
        2
      )
    );
  } finally {
    await signOutAdmin(supabaseUrl, apiKey, token);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
