const buckets = new Map();

const LIMITS = {
  login: { max: 20, windowMs: 5 * 60 * 1000 },
  orders: { max: 30, windowMs: 5 * 60 * 1000 },
  api: { max: 300, windowMs: 60 * 1000 }
};

export function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "127.0.0.1";
}

export function checkRateLimit(req, group = "api") {
  const cfg = LIMITS[group] || LIMITS.api;
  const ip = getClientIp(req);
  const key = `${group}:${ip}`;
  const now = Date.now();
  const windowStart = now - cfg.windowMs;

  let hits = buckets.get(key);
  if (!hits) {
    hits = [];
    buckets.set(key, hits);
  }
  while (hits.length > 0 && hits[0] <= windowStart) {
    hits.shift();
  }
  if (hits.length >= cfg.max) {
    const retryAfterSec = Math.max(1, Math.ceil((hits[0] + cfg.windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  hits.push(now);

  if (buckets.size > 4000) {
    for (const [k, arr] of buckets.entries()) {
      if (arr.length === 0 || arr[arr.length - 1] <= windowStart) {
        buckets.delete(k);
      }
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}
