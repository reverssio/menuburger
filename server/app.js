import { assertConfig } from "./config/env.js";
import { checkRateLimit } from "./middleware/rateLimit.js";
import { handleAuthRoutes } from "./routes/auth.js";
import { handlePublicRoutes } from "./routes/public.js";
import { handleStaffAdminRoutes } from "./routes/staffAdmin.js";
import { handleStaffInventoryRoutes } from "./routes/staffInventory.js";
import { handleStaffMenuRoutes } from "./routes/staffMenu.js";
import { handleStaffOrderRoutes } from "./routes/staffOrders.js";
import { handleStaffProcurementRoutes } from "./routes/staffProcurement.js";
import { handleStaffReportRoutes } from "./routes/staffReports.js";
import { serveStaticOrPage } from "./static/serveStatic.js";
import { sendJson } from "./utils/http.js";

assertConfig();

export async function requestHandler(req, res) {
  let urlObj;
  try {
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1").split(",")[0].trim();
    urlObj = new URL(req.url || "/", `http://${rawHost}`);
  } catch {
    return sendJson(res, 400, { ok: false, error: "Malformed URL." });
  }

  if (urlObj.pathname.startsWith("/api/")) {
    const limit = checkRateLimit(req, "api");
    if (!limit.allowed) {
      return sendJson(
        res,
        429,
        { ok: false, error: "Too many requests. Slow down and retry." },
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    try {
      const handlers = [
        handlePublicRoutes,
        handleAuthRoutes,
        handleStaffOrderRoutes,
        handleStaffMenuRoutes,
        handleStaffInventoryRoutes,
        handleStaffProcurementRoutes,
        handleStaffAdminRoutes,
        handleStaffReportRoutes
      ];
      for (const handler of handlers) {
        const handled = await handler(req, res, urlObj);
        if (handled !== false) return;
      }
      return sendJson(res, 404, { ok: false, error: "API route not found." });
    } catch (err) {
      const status = Number(err?.statusCode) || 500;
      const message = status < 500 ? err.message : "Internal server error.";
      if (status >= 500) {
        console.error("[MenuBurger API Error]", err?.message || err);
      }
      if (!res.headersSent) {
        return sendJson(res, status, { ok: false, error: message });
      }
      res.end();
      return;
    }
  }

  try {
    await serveStaticOrPage(req, res, urlObj.pathname);
  } catch (err) {
    console.error("[MenuBurger Static Error]", err?.message || err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  }
}
