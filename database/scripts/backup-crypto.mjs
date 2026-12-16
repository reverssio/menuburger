import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const BACKUP_FORMAT = "menuburger-backup-v2";
export const ENCRYPTION_ALG = "aes-256-gcm";
export const KDF_ALG = "hkdf-sha256";

export const PUBLIC_TABLES = [
  { name: "branches", order: "id.asc", incrementalCol: "updated_at" },
  { name: "roles", order: "code.asc", incrementalCol: null },
  { name: "staff_users", order: "id.asc", incrementalCol: "updated_at" },
  { name: "customers", order: "id.asc", incrementalCol: "updated_at" },
  { name: "customer_carts", order: "customer_id.asc", incrementalCol: "updated_at" },
  { name: "categories", order: "id.asc", incrementalCol: null },
  { name: "ingredients", order: "id.asc", incrementalCol: "updated_at" },
  { name: "menu_items", order: "id.asc", incrementalCol: "updated_at" },
  { name: "menu_item_variants", order: "id.asc", incrementalCol: null },
  { name: "menu_item_options", order: "id.asc", incrementalCol: null },
  { name: "branch_menu_items", order: "branch_id.asc,menu_item_id.asc", incrementalCol: "updated_at" },
  { name: "menu_item_ingredients", order: "id.asc", incrementalCol: null },
  { name: "branch_inventory", order: "branch_id.asc,ingredient_id.asc", incrementalCol: "updated_at" },
  { name: "inventory_adjustments", order: "id.asc", incrementalOr: ["created_at", "reviewed_at"] },
  { name: "inventory_transactions", order: "id.asc", incrementalCol: "created_at" },
  { name: "suppliers", order: "id.asc", incrementalCol: "updated_at" },
  { name: "purchase_orders", order: "id.asc", incrementalCol: "updated_at" },
  { name: "purchase_order_items", order: "id.asc", incrementalCol: null },
  { name: "purchase_order_payments", order: "id.asc", incrementalCol: "updated_at" },
  { name: "discounts", order: "id.asc", incrementalCol: "updated_at" },
  { name: "orders", order: "id.asc", incrementalCol: "updated_at" },
  { name: "discount_redemptions", order: "id.asc", incrementalOr: ["created_at", "revoked_at"] },
  { name: "order_items", order: "id.asc", incrementalCol: null },
  { name: "order_status_history", order: "id.asc", incrementalCol: "created_at" },
  { name: "payments", order: "id.asc", incrementalCol: "created_at" },
  { name: "order_feedback", order: "id.asc", incrementalCol: "updated_at" },
  { name: "order_feedback_items", order: "id.asc", incrementalCol: null },
  { name: "order_feedback_responses", order: "id.asc", incrementalCol: "created_at" },
  { name: "price_change_logs", order: "id.asc", incrementalCol: "created_at" },
  { name: "audit_logs", order: "id.asc", incrementalCol: "created_at" },
  { name: "backup_runs", order: "id.asc", incrementalCol: "created_at" }
];

export function loadDotEnv(rootDir) {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key || key.startsWith("#")) continue;
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

export function getDefaultVaultDir() {
  return process.env.BACKUP_DIR || path.join(os.homedir(), ".local", "share", "menuburger-backups");
}

export function getKeyFilePath() {
  return process.env.BACKUP_KEY_FILE || path.join(os.homedir(), ".config", "menuburger-backup", "backup.key");
}

export function loadOrCreateMasterKey({ allowCreate = false } = {}) {
  const envHex = (process.env.BACKUP_ENCRYPTION_KEY || "").trim();
  if (envHex) {
    if (!/^[0-9a-fA-F]{64}$/.test(envHex)) {
      throw new Error("BACKUP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).");
    }
    return Buffer.from(envHex, "hex");
  }
  const keyPath = getKeyFilePath();
  if (fs.existsSync(keyPath)) {
    const fileHex = fs.readFileSync(keyPath, "utf8").trim();
    if (!/^[0-9a-fA-F]{64}$/.test(fileHex)) {
      throw new Error(`Invalid key format in ${keyPath}. Expected 64 hex characters.`);
    }
    return Buffer.from(fileHex, "hex");
  }
  if (!allowCreate) {
    throw new Error(`Backup encryption key not found at ${keyPath} and BACKUP_ENCRYPTION_KEY is not set.`);
  }
  const dir = path.dirname(keyPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
  const rawKey = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, `${rawKey.toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {}
  return rawKey;
}

export function deriveSubkeys(masterKey) {
  const encKey = Buffer.from(
    crypto.hkdfSync("sha256", masterKey, Buffer.alloc(0), Buffer.from("menuburger-backup-aes256gcm-v2"), 32)
  );
  const macKey = Buffer.from(
    crypto.hkdfSync("sha256", masterKey, Buffer.alloc(0), Buffer.from("menuburger-backup-hmac-sha256-v2"), 32)
  );
  const keyFingerprint = crypto.createHash("sha256").update(masterKey).digest("hex").slice(0, 16);
  return { encKey, macKey, keyFingerprint };
}

export function sha256Json(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function canonicalManifest(manifest) {
  const ordered = {};
  for (const key of Object.keys(manifest || {}).sort()) {
    ordered[key] = manifest[key];
  }
  return ordered;
}

function computeEnvelopeHmac(macKey, envelopeFields) {
  const material = JSON.stringify([
    envelopeFields.format,
    envelopeFields.alg,
    envelopeFields.mode,
    envelopeFields.createdAt,
    envelopeFields.sinceAt || "",
    envelopeFields.bundleSha256,
    envelopeFields.ivB64,
    envelopeFields.authTagB64,
    canonicalManifest(envelopeFields.manifest)
  ]);
  return crypto.createHmac("sha256", macKey).update(material).digest("hex");
}

export function encryptBackupPayload(payload, meta, masterKey) {
  const { encKey, macKey, keyFingerprint } = deriveSubkeys(masterKey);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALG, encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope = {
    format: BACKUP_FORMAT,
    alg: ENCRYPTION_ALG,
    kdf: KDF_ALG,
    compression: "gzip",
    mode: meta.mode || "full",
    createdAt: meta.createdAt,
    sinceAt: meta.sinceAt || null,
    keyFingerprint,
    tableCount: meta.tableCount,
    totalRows: meta.totalRows,
    manifest: canonicalManifest(meta.manifest),
    bundleSha256: meta.bundleSha256,
    ivB64: iv.toString("base64"),
    authTagB64: authTag.toString("base64"),
    ciphertextB64: ciphertext.toString("base64")
  };
  envelope.manifestHmacSha256 = computeEnvelopeHmac(macKey, envelope);
  return envelope;
}

export function decryptAndVerifyBackupEnvelope(envelope, masterKey) {
  if (!envelope || envelope.format !== BACKUP_FORMAT) {
    throw new Error("Unsupported backup envelope format.");
  }
  const { encKey, macKey, keyFingerprint } = deriveSubkeys(masterKey);
  if (envelope.keyFingerprint && envelope.keyFingerprint !== keyFingerprint) {
    throw new Error("Backup encryption key fingerprint mismatch.");
  }
  const expectedHmac = computeEnvelopeHmac(macKey, envelope);
  const suppliedHmac = String(envelope.manifestHmacSha256 || "");
  const suppliedBuf = Buffer.from(suppliedHmac, "utf8");
  const expectedBuf = Buffer.from(expectedHmac, "utf8");
  if (suppliedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
    throw new Error("Manifest HMAC verification failed. Backup file may have been modified.");
  }

  const iv = Buffer.from(String(envelope.ivB64 || ""), "base64");
  const authTag = Buffer.from(String(envelope.authTagB64 || ""), "base64");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid AES-256-GCM IV or authentication tag length.");
  }
  const ciphertext = Buffer.from(String(envelope.ciphertextB64 || ""), "base64");
  const decipher = crypto.createDecipheriv(ENCRYPTION_ALG, encKey, iv);
  decipher.setAuthTag(authTag);

  let compressed;
  try {
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("AES-256-GCM authentication failed. Ciphertext or key is invalid.");
  }

  const jsonText = zlib.gunzipSync(compressed).toString("utf8");
  const payload = JSON.parse(jsonText);

  const computedBundle = sha256Json({ manifest: payload.manifest, tables: payload.tables });
  if (computedBundle !== envelope.bundleSha256 || computedBundle !== payload.bundleSha256) {
    throw new Error("Decrypted bundle SHA-256 checksum mismatch.");
  }
  return payload;
}

export function encryptBinaryBuffer(buffer, meta, masterKey) {
  const { encKey, macKey, keyFingerprint } = deriveSubkeys(masterKey);
  const bundleSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALG, encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = {
    format: BACKUP_FORMAT,
    alg: ENCRYPTION_ALG,
    kdf: KDF_ALG,
    compression: "none",
    mode: meta.mode || "pg_dump",
    createdAt: meta.createdAt || new Date().toISOString(),
    sinceAt: null,
    keyFingerprint,
    tableCount: 0,
    totalRows: 0,
    manifest: { archiveBytes: buffer.length },
    bundleSha256,
    ivB64: iv.toString("base64"),
    authTagB64: authTag.toString("base64"),
    ciphertextB64: ciphertext.toString("base64")
  };
  envelope.manifestHmacSha256 = computeEnvelopeHmac(macKey, envelope);
  return envelope;
}

export function decryptBinaryEnvelope(envelope, masterKey) {
  if (!envelope || envelope.format !== BACKUP_FORMAT) {
    throw new Error("Unsupported binary backup envelope format.");
  }
  const { encKey, macKey, keyFingerprint } = deriveSubkeys(masterKey);
  if (envelope.keyFingerprint && envelope.keyFingerprint !== keyFingerprint) {
    throw new Error("Binary backup encryption key fingerprint mismatch.");
  }
  const expectedHmac = computeEnvelopeHmac(macKey, envelope);
  const suppliedHmac = String(envelope.manifestHmacSha256 || "");
  const suppliedBuf = Buffer.from(suppliedHmac, "utf8");
  const expectedBuf = Buffer.from(expectedHmac, "utf8");
  if (suppliedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
    throw new Error("Binary backup HMAC verification failed.");
  }
  const iv = Buffer.from(String(envelope.ivB64 || ""), "base64");
  const authTag = Buffer.from(String(envelope.authTagB64 || ""), "base64");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid AES-256-GCM IV or authentication tag length.");
  }
  const ciphertext = Buffer.from(String(envelope.ciphertextB64 || ""), "base64");
  const decipher = crypto.createDecipheriv(ENCRYPTION_ALG, encKey, iv);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const actualSha = crypto.createHash("sha256").update(plain).digest("hex");
  if (actualSha !== envelope.bundleSha256) {
    throw new Error("Decrypted archive SHA-256 mismatch.");
  }
  return plain;
}

export function enforceRetention(vaultDir, { keepFull = 8, keepIncremental = 14 } = {}) {
  if (!fs.existsSync(vaultDir)) return { removed: [] };
  const files = fs.readdirSync(vaultDir).filter((f) => f.endsWith(".mbk.enc")).sort();
  const fulls = files.filter((f) => f.startsWith("menuburger-full-"));
  const incs = files.filter((f) => f.startsWith("menuburger-incremental-"));
  const removed = [];

  if (fulls.length > keepFull) {
    for (const oldFile of fulls.slice(0, fulls.length - keepFull)) {
      fs.unlinkSync(path.join(vaultDir, oldFile));
      removed.push(oldFile);
    }
  }
  if (incs.length > keepIncremental) {
    for (const oldFile of incs.slice(0, incs.length - keepIncremental)) {
      fs.unlinkSync(path.join(vaultDir, oldFile));
      removed.push(oldFile);
    }
  }
  return { removed };
}

export function resolveAdminCreds(argv = process.argv) {
  let email = (process.env.BACKUP_ADMIN_EMAIL || "").trim();
  let password = (process.env.BACKUP_ADMIN_PASSWORD || "").trim();
  if (email && password) return { email, password };

  const accArg = argv.find((a) => a.startsWith("--accounts="));
  const accFile = accArg ? accArg.slice(11) : (process.env.BACKUP_ACCOUNTS_FILE || "").trim();
  if (accFile && fs.existsSync(accFile)) {
    const raw = fs.readFileSync(accFile, "utf8");
    const blocks = raw.split(/\n(?=\d+\.\s+)/);
    for (const block of blocks) {
      if (!/\/staff\/admin\b/i.test(block)) continue;
      const emailMatch = block.match(/Email:\s*(\S+)/i);
      const passMatch = block.match(/Password:\s*(\S+)/i);
      if (emailMatch && passMatch) {
        email = emailMatch[1].trim();
        password = passMatch[1].trim();
        break;
      }
    }
  }
  return { email, password };
}

export function findLatestBackupFile(vaultDir, mode = "full") {
  if (!fs.existsSync(vaultDir)) {
    throw new Error(`No backup vault found at ${vaultDir}`);
  }
  const prefix = mode ? `menuburger-${mode}-` : "menuburger-";
  const files = fs
    .readdirSync(vaultDir)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".mbk.enc"))
    .sort();
  if (!files.length) {
    throw new Error(`No ${mode || "encrypted"} backup files found in ${vaultDir}`);
  }
  return path.join(vaultDir, files[files.length - 1]);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cmd = process.argv[2];
  if (cmd === "encrypt-file") {
    const inFile = process.argv[3];
    const outFile = process.argv[4];
    if (!inFile || !outFile) {
      console.error("Usage: node backup-crypto.mjs encrypt-file <inFile> <outFile>");
      process.exit(1);
    }
    const masterKey = loadOrCreateMasterKey({ allowCreate: true });
    const raw = fs.readFileSync(inFile);
    const envelope = encryptBinaryBuffer(raw, { mode: "pg_dump", createdAt: new Date().toISOString() }, masterKey);
    fs.mkdirSync(path.dirname(outFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(outFile, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(outFile, 0o600);
    } catch {}
    console.log(JSON.stringify({ ok: true, outFile, bundleSha256: envelope.bundleSha256, manifestHmacSha256: envelope.manifestHmacSha256 }));
  } else if (cmd === "decrypt-file") {
    const inFile = process.argv[3];
    const outFile = process.argv[4];
    if (!inFile || !outFile) {
      console.error("Usage: node backup-crypto.mjs decrypt-file <inFile> <outFile>");
      process.exit(1);
    }
    const masterKey = loadOrCreateMasterKey({ allowCreate: false });
    const envelope = JSON.parse(fs.readFileSync(inFile, "utf8"));
    const plain = decryptBinaryEnvelope(envelope, masterKey);
    fs.writeFileSync(outFile, plain, { mode: 0o600 });
    console.log(JSON.stringify({ ok: true, outFile, bytes: plain.length }));
  }
}
