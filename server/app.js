import crypto from "node:crypto";
import { assertConfig } from "./config/env.js";
import { verifySameOrigin } from "./middleware/auth.js";
import { checkRateLimit } from "./middleware/rateLimit.js";
import { applySecurityHeaders } from "./middleware/securityHeaders.js";
import { handleAuthRoutes } from "./routes/auth.js";
import { handleCustomerAuthRoutes } from "./routes/customerAuth.js";
import { handleCustomerFeedbackRoutes } from "./routes/customerFeedback.js";
import { handlePublicRoutes } from "./routes/public.js";
import { handleStaffAdminRoutes } from "./routes/staffAdmin.js";
import { handleStaffFeedbackRoutes } from "./routes/staffFeedback.js";
import { handleStaffInventoryRoutes } from "./routes/staffInventory.js";
import { handleStaffMenuRoutes } from "./routes/staffMenu.js";
import { handleStaffOrderRoutes } from "./routes/staffOrders.js";
import { handleStaffProcurementRoutes } from "./routes/staffProcurement.js";
import { handleStaffReportRoutes } from "./routes/staffReports.js";
import { serveStaticOrPage } from "./static/serveStatic.js";
import { logServerEvent, sendJson } from "./utils/http.js";

assertConfig();

const ALLOWED_API_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export async function requestHandler(req, res) {
  req.requestId = crypto.randomUUID();
  res._mbReq = req;
  res.setHeader("X-Request-Id", req.requestId);

  let urlObj;
  try {
    const rawHost = String(req.headers.host || "127.0.0.1").split(",")[0].trim();
    urlObj = new URL(req.url || "/", `http://${rawHost}`);
  } catch {
    return sendJson(res, 400, { ok: false, error: "Malformed URL." });
  }
  req._mbPath = urlObj.pathname;

  if (urlObj.pathname.startsWith("/api/")) {
    if (!ALLOWED_API_METHODS.has(req.method)) {
      return sendJson(
        res,
        405,
        { ok: false, error: "Method not allowed." },
        { Allow: "GET, POST, PUT, PATCH, DELETE" }
      );
    }

    if (req.method !== "GET" && !verifySameOrigin(req)) {
      return sendJson(res, 403, { ok: false, error: "Cross-origin request rejected." });
    }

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
        handleCustomerAuthRoutes,
        handleCustomerFeedbackRoutes,
        handlePublicRoutes,
        handleAuthRoutes,
        handleStaffOrderRoutes,
        handleStaffFeedbackRoutes,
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
        logServerEvent("error", "api_unhandled_error", { status, code: err?.code || "ERR" }, req);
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
    logServerEvent("error", "static_unhandled_error", { status: 500, code: err?.code || "ERR" }, req);
    if (!res.headersSent) {
      applySecurityHeaders(res, { isHtml: false, req });
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  }
}
