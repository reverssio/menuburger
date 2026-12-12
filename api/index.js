import { requestHandler } from "../server/app.js";
import { IS_VERCEL } from "../server/config/env.js";
import { sendJson } from "../server/utils/http.js";

export const config = {
  api: {
    bodyParser: false
  }
};

function isSafeRewritePath(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/")) return false;
  if (raw.startsWith("//")) return false;
  if (/[\\\r\n\0]/.test(raw)) return false;
  return true;
}

export default async function handler(req, res) {
  const rawUrl = String(req.url || "/");
  if (
    rawUrl === "/api/index.js" ||
    rawUrl === "/api/index" ||
    rawUrl.startsWith("/api/index.js?") ||
    rawUrl.startsWith("/api/index?")
  ) {
    if (!IS_VERCEL) {
      return sendJson(res, 404, { ok: false, error: "Not found." }, {}, req);
    }
    const orig = req.headers["x-vercel-original-url"] || req.headers["x-invoke-path"];
    if (!isSafeRewritePath(orig) || orig.startsWith("/api/index")) {
      return sendJson(res, 404, { ok: false, error: "Not found." }, {}, req);
    }
    const qIdx = rawUrl.indexOf("?");
    const rawQuery = qIdx >= 0 ? rawUrl.slice(qIdx) : "";
    req.url = orig.includes("?") || !rawQuery ? orig : `${orig}${rawQuery}`;
  }
  return requestHandler(req, res);
}
