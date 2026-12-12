import { applySecurityHeaders } from "../middleware/securityHeaders.js";

const MAX_BODY_BYTES = 65536;

export function sendJson(res, status, payload, extraHeaders = {}, req = null) {
  const activeReq = req || res._mbReq || null;
  applySecurityHeaders(res, { isHtml: false, isApi: true, req: activeReq });
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (activeReq?.requestId) {
    res.setHeader("X-Request-Id", activeReq.requestId);
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  const bodyObj = status >= 500 && activeReq?.requestId && payload && typeof payload === "object"
    ? { ...payload, requestId: activeReq.requestId }
    : payload;
  res.statusCode = status;
  res.end(JSON.stringify(bodyObj));
}

export function logServerEvent(level, event, details = {}, req = null) {
  const safe = {};
  for (const [k, v] of Object.entries(details || {})) {
    if (/pass|token|secret|cookie|auth|email|mobile|phone|address/i.test(k)) continue;
    safe[k] = v;
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    requestId: req?.requestId || null,
    method: req?.method || null,
    path: req?._mbPath || null,
    ...safe
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else console.warn(line);
}

export async function readJsonBody(req, { requireJsonContentType = true } = {}) {
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (requireJsonContentType && req.method !== "GET" && req.method !== "HEAD") {
    const hasLength = Number(req.headers["content-length"] || 0) > 0 || Boolean(req.headers["transfer-encoding"]);
    if (ct && !ct.includes("application/json")) {
      const err = new Error("Content-Type must be application/json.");
      err.statusCode = 415;
      throw err;
    }
    if (!ct && hasLength) {
      const err = new Error("Content-Type must be application/json.");
      err.statusCode = 415;
      throw err;
    }
  }

  if (req.readableEnded && req.body !== undefined) {
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body, "utf8") > MAX_BODY_BYTES) {
        const err = new Error("Payload too large.");
        err.statusCode = 413;
        throw err;
      }
      if (!req.body.trim()) return {};
      let parsed;
      try {
        parsed = JSON.parse(req.body);
      } catch {
        const parseErr = new Error("Invalid JSON body.");
        parseErr.statusCode = 400;
        throw parseErr;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        const err = new Error("JSON body must be an object.");
        err.statusCode = 400;
        throw err;
      }
      return parsed;
    }
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body) && !Buffer.isBuffer(req.body)) {
      const serialized = JSON.stringify(req.body);
      if (Buffer.byteLength(serialized, "utf8") > MAX_BODY_BYTES) {
        const err = new Error("Payload too large.");
        err.statusCode = 413;
        throw err;
      }
      return req.body;
    }
    const err = new Error("JSON body must be an object.");
    err.statusCode = 400;
    throw err;
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error("Payload too large.");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const err = new Error("JSON body must be an object.");
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.statusCode) throw err;
    const parseErr = new Error("Invalid JSON body.");
    parseErr.statusCode = 400;
    throw parseErr;
  }
}

export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^\s*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function parsePositiveInt32(raw) {
  const str = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d{1,10}$/.test(str)) return null;
  const num = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(num) || num < 1 || num > 2147483647) return null;
  return num;
}

export function isValidSlugId(raw, maxLen = 40) {
  return typeof raw === "string" && new RegExp(`^[a-z0-9_-]{1,${maxLen}}$`).test(raw.trim());
}

export async function enforceMinDelay(startedAtMs, minMs = 240) {
  const elapsed = Date.now() - startedAtMs;
  if (elapsed < minMs) {
    await new Promise((resolve) => setTimeout(resolve, minMs - elapsed));
  }
}
