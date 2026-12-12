import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..", "..");
export const CLIENT_DIR = path.join(ROOT_DIR, "client");
export const SHARED_DIR = path.join(ROOT_DIR, "shared");

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export const PORT = Number.parseInt(process.env.PORT || "3000", 10) || 3000;
export const NODE_ENV = process.env.NODE_ENV || "development";
export const IS_VERCEL = process.env.VERCEL === "1";
export const IS_PROD = NODE_ENV === "production" || IS_VERCEL;
export const HOST = process.env.HOST || (IS_PROD ? "0.0.0.0" : "127.0.0.1");
export const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
export const SESSION_SECRET = process.env.SESSION_SECRET || "";
export const TOKEN_ENCRYPTION_KEY_RAW = process.env.TOKEN_ENCRYPTION_KEY || "";

const RAW_ALLOWED_ORIGINS = String(process.env.APP_ORIGIN || process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

if (process.env.VERCEL_URL) {
  const vOrigin = `https://${String(process.env.VERCEL_URL).trim().replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  if (!RAW_ALLOWED_ORIGINS.includes(vOrigin)) RAW_ALLOWED_ORIGINS.push(vOrigin);
}

if (!IS_PROD) {
  for (const devOrigin of [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]) {
    if (!RAW_ALLOWED_ORIGINS.includes(devOrigin)) RAW_ALLOWED_ORIGINS.push(devOrigin);
  }
}

export const ALLOWED_ORIGINS = RAW_ALLOWED_ORIGINS;

export function isRequestHttps(req) {
  if (IS_PROD || IS_VERCEL) return true;
  const proto = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

export function getTrustedOrigin(req) {
  if (ALLOWED_ORIGINS.length > 0) {
    const reqOrigin = String(req?.headers?.origin || "").trim().replace(/\/+$/, "");
    if (reqOrigin && ALLOWED_ORIGINS.includes(reqOrigin)) {
      return reqOrigin;
    }
    const rawHost = String(req?.headers?.host || "").split(",")[0].trim();
    if (rawHost) {
      const candidate = `${isRequestHttps(req) ? "https" : "http"}://${rawHost}`;
      if (ALLOWED_ORIGINS.includes(candidate)) {
        return candidate;
      }
    }
    return ALLOWED_ORIGINS[0];
  }
  return `http://127.0.0.1:${PORT}`;
}

let cachedCipherKey = null;

export function getTokenCipherKey() {
  if (cachedCipherKey) return cachedCipherKey;
  const seed = TOKEN_ENCRYPTION_KEY_RAW || SESSION_SECRET;
  cachedCipherKey = Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(seed, "utf8"), Buffer.from("menuburger-session-v1", "utf8"), Buffer.from("token-aes-256-gcm", "utf8"), 32)
  );
  return cachedCipherKey;
}

export function assertConfig() {
  const missing = [];
  if (!SUPABASE_URL) missing.push("SUPABASE_URL");
  if (!SUPABASE_PUBLISHABLE_KEY) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) missing.push("SESSION_SECRET");
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(SUPABASE_URL);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
  if (IS_PROD && parsedUrl.protocol !== "https:") {
    throw new Error("SUPABASE_URL must use https in production.");
  }
  if (/replace_me|your-project-ref/i.test(SUPABASE_URL) || /replace_me/i.test(SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error("Environment variables contain placeholder values.");
  }
  if (SUPABASE_PUBLISHABLE_KEY.startsWith("sb_secret_")) {
    throw new Error("SUPABASE_PUBLISHABLE_KEY must never hold a secret or service_role key.");
  }
  if (SUPABASE_PUBLISHABLE_KEY.split(".").length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(SUPABASE_PUBLISHABLE_KEY.split(".")[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") {
        throw new Error("SUPABASE_PUBLISHABLE_KEY must never hold a service_role JWT.");
      }
    } catch (err) {
      if (err?.message?.includes("service_role")) throw err;
    }
  }
}
