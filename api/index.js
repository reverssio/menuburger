import { requestHandler } from "../server/app.js";

export default async function handler(req, res) {
  const rawUrl = String(req.url || "/");
  if (rawUrl === "/api/index.js" || rawUrl === "/api/index" || rawUrl.startsWith("/api/index.js?")) {
    const orig = req.headers["x-vercel-original-url"] || req.headers["x-invoke-path"];
    if (typeof orig === "string" && orig.startsWith("/")) {
      req.url = orig;
    }
  }
  return requestHandler(req, res);
}
