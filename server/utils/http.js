import { applySecurityHeaders } from "../middleware/securityHeaders.js";

const MAX_BODY_BYTES = 65536;

export function sendJson(res, status, payload, extraHeaders = {}) {
  applySecurityHeaders(res, { isHtml: false });
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req) {
  if (req.readableEnded && req.body !== undefined) {
    if (typeof req.body === "string") {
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
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
