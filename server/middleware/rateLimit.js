import crypto from "node:crypto";
import net from "node:net";
import { IS_VERCEL, SESSION_SECRET } from "../config/env.js";
import { rpc } from "../db/supabase.js";

const localBuckets = new Map();

const GROUPS = {
  login: { ipMax: 15, ipWinSec: 300, acctMax: 8, acctWinSec: 900, failClosed: true },
  signup: { ipMax: 6, ipWinSec: 900, acctMax: 3, acctWinSec: 3600, failClosed: true },
  passwordReset: { ipMax: 6, ipWinSec: 900, acctMax: 3, acctWinSec: 1800, failClosed: true },
  passwordChange: { ipMax: 10, ipWinSec: 900, acctMax: 5, acctWinSec: 900, failClosed: true },
  verifyCallback: { ipMax: 12, ipWinSec: 900, acctMax: 0, acctWinSec: 0, failClosed: true },
  mfaSend: { ipMax: 6, ipWinSec: 900, acctMax: 4, acctWinSec: 900, failClosed: true },
  mfaVerify: { ipMax: 12, ipWinSec: 900, acctMax: 8, acctWinSec: 900, failClosed: true },
  orders: { ipMax: 12, ipWinSec: 300, acctMax: 8, acctWinSec: 300, failClosed: true },
  feedback: { ipMax: 15, ipWinSec: 600, acctMax: 10, acctWinSec: 600, failClosed: true },
  promo: { ipMax: 15, ipWinSec: 300, acctMax: 10, acctWinSec: 300, failClosed: false },
  track: { ipMax: 20, ipWinSec: 300, acctMax: 0, acctWinSec: 0, failClosed: false },
  api: { ipMax: 160, ipWinSec: 60, acctMax: 0, acctWinSec: 0, failClosed: false }
};

function normalizeIp(raw) {
  if (typeof raw !== "string") return "";
  let candidate = raw.trim();
  if (!candidate) return "";
  if (candidate.startsWith("::ffff:")) {
    candidate = candidate.slice(7);
  }
  const bracketMatch = candidate.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketMatch) candidate = bracketMatch[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(candidate)) {
    candidate = candidate.split(":")[0];
  }
  return net.isIP(candidate) ? candidate : "";
}

export function getClientIp(req) {
  if (IS_VERCEL) {
    const vff = String(req?.headers?.["x-vercel-forwarded-for"] || "").split(",")[0];
    const normVff = normalizeIp(vff);
    if (normVff) return normVff;

    const realIp = normalizeIp(String(req?.headers?.["x-real-ip"] || ""));
    if (realIp) return realIp;

    const xffParts = String(req?.headers?.["x-forwarded-for"] || "")
      .split(",")
      .map((s) => normalizeIp(s))
      .filter(Boolean);
    if (xffParts.length > 0) return xffParts[xffParts.length - 1];
  }
  const sock = normalizeIp(String(req?.socket?.remoteAddress || ""));
  return sock || "127.0.0.1";
}

export function hashRateKey(value) {
  return crypto
    .createHash("sha256")
    .update(String(value || "").trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);
}

function consumeLocalBucket(key, max, windowMs, cost = 1) {
  const now = Date.now();
  const windowStart = now - windowMs;
  let hits = localBuckets.get(key);
  if (!hits) {
    hits = [];
    localBuckets.set(key, hits);
  }
  while (hits.length > 0 && hits[0] <= windowStart) {
    hits.shift();
  }
  if (hits.length + cost > max) {
    const retryAfterSec = Math.max(1, Math.ceil(((hits[0] || now) + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  const addCount = Math.min(cost, 50);
  for (let i = 0; i < addCount; i += 1) hits.push(now);

  if (localBuckets.size > 4000) {
    for (const [k, arr] of localBuckets.entries()) {
      if (arr.length === 0 || arr[arr.length - 1] <= windowStart) {
        localBuckets.delete(k);
      }
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function checkRateLimit(req, group = "api", { cost = 1 } = {}) {
  const cfg = GROUPS[group] || GROUPS.api;
  const ip = getClientIp(req);
  return consumeLocalBucket(`${group}:ip:${ip}`, cfg.ipMax, cfg.ipWinSec * 1000, cost);
}

export async function consumeRateLimit(req, group = "api", { accountKey = "", cost = 1 } = {}) {
  const cfg = GROUPS[group] || GROUPS.api;
  const ip = getClientIp(req);
  const safeCost = Math.max(1, Math.min(50, Math.trunc(Number(cost) || 1)));

  const localIp = consumeLocalBucket(`local:${group}:ip:${ip}`, cfg.ipMax, cfg.ipWinSec * 1000, safeCost);
  if (!localIp.allowed) {
    return { allowed: false, status: 429, retryAfterSec: localIp.retryAfterSec };
  }

  const checks = [
    { key: `${group}:ip:${ip}`, max: cfg.ipMax, windowSec: cfg.ipWinSec, cost: safeCost }
  ];
  if (accountKey && cfg.acctMax > 0 && cfg.acctWinSec > 0) {
    const acctHash = hashRateKey(accountKey);
    const localAcct = consumeLocalBucket(`local:${group}:acct:${acctHash}`, cfg.acctMax, cfg.acctWinSec * 1000, safeCost);
    if (!localAcct.allowed) {
      return { allowed: false, status: 429, retryAfterSec: localAcct.retryAfterSec };
    }
    checks.push({
      key: `${group}:acct:${acctHash}`,
      max: cfg.acctMax,
      windowSec: cfg.acctWinSec,
      cost: safeCost
    });
  }

  try {
    const res = await rpc("server_rate_limit_consume", {
      p_server_secret: SESSION_SECRET,
      p_checks: checks
    });
    if (res.ok && res.data?.ok) {
      return {
        allowed: Boolean(res.data.allowed),
        status: res.data.allowed ? 200 : 429,
        retryAfterSec: Number(res.data.retryAfterSec) || 0
      };
    }
  } catch {}

  if (cfg.failClosed) {
    return { allowed: false, status: 503, retryAfterSec: 30 };
  }
  return { allowed: true, status: 200, retryAfterSec: 0 };
}
