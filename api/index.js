import { requestHandler } from "../server/app.js";

export const config = {
  api: {
    bodyParser: false
  }
};

export default async function handler(req, res) {
  const rawUrl = String(req.url || "/");
  if (
    rawUrl === "/api/index.js" ||
    rawUrl === "/api/index" ||
    rawUrl.startsWith("/api/index.js?") ||
    rawUrl.startsWith("/api/index?")
  ) {
    const orig = req.headers["x-vercel-original-url"] || req.headers["x-invoke-path"];
    if (typeof orig === "string" && orig.startsWith("/")) {
      const qIdx = rawUrl.indexOf("?");
      const rawQuery = qIdx >= 0 ? rawUrl.slice(qIdx) : "";
      req.url = orig.includes("?") || !rawQuery ? orig : `${orig}${rawQuery}`;
    }
  }
  return requestHandler(req, res);
}
