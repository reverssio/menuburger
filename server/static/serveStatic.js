import fs from "node:fs";
import path from "node:path";
import { CLIENT_DIR, IS_VERCEL, SHARED_DIR } from "../config/env.js";
import { getActiveStaffSession, parseCookies } from "../middleware/auth.js";
import { getActiveCustomerSession } from "../middleware/customerAuth.js";
import { applySecurityHeaders } from "../middleware/securityHeaders.js";
import { STAFF_ROLES } from "../../shared/config.js";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m4v": "video/mp4",
  ".txt": "text/plain; charset=utf-8"
};

const CUSTOMER_ROUTES = {
  "/": "pages/index.html",
  "/index.html": "pages/index.html",
  "/branches": "pages/branches.html",
  "/order": "pages/order.html",
  "/cart": "pages/cart.html",
  "/checkout": "pages/checkout.html",
  "/order-status": "pages/order-status.html",
  "/orders": "pages/orders.html",
  "/account": "pages/account.html",
  "/login": "pages/login.html",
  "/signup": "pages/signup.html",
  "/settings": "pages/settings.html",
  "/404": "pages/404.html"
};

const STAFF_PORTAL_ROUTES = {
  "/staff/admin": { file: "pages/staff/admin.html", role: "administrator" },
  "/staff/manager": { file: "pages/staff/manager.html", role: "branch_manager" },
  "/staff/cashier": { file: "pages/staff/cashier.html", role: "cashier" },
  "/staff/kitchen": { file: "pages/staff/kitchen.html", role: "kitchen_staff" },
  "/staff/inventory": { file: "pages/staff/inventory.html", role: "inventory_staff" },
  "/staff/procurement": { file: "pages/staff/procurement.html", role: "procurement_officer" },
  "/staff/accountant": { file: "pages/staff/accountant.html", role: "accountant" }
};

const ALLOWED_CLIENT_PREFIXES = [
  "/assets/",
  "/media/",
  "/models/",
  "/draco/",
  "/vendor/",
  "/utils/",
  "/styles/",
  "/scripts/"
];

function isSafeSubpath(baseDir, candidatePath) {
  let realBase;
  let realCandidate;
  try {
    realBase = fs.realpathSync(baseDir);
    realCandidate = fs.realpathSync(candidatePath);
  } catch {
    return false;
  }
  const rel = path.relative(realBase, realCandidate);
  return Boolean(rel && !rel.startsWith("..") && !path.isAbsolute(rel));
}

function pipeStream(stream, res) {
  return new Promise((resolve) => {
    const done = () => resolve();
    res.once("finish", done);
    res.once("close", done);
    stream.once("error", () => {
      if (!res.headersSent) {
        res.statusCode = 500;
      }
      if (!res.writableEnded) {
        res.end();
      }
      resolve();
    });
    stream.pipe(res);
  });
}

const VALID_THEMES = new Set(["default", "liquid-glass", "dark"]);
const VALID_MOTIONS = new Set(["system", "reduce", "no-preference"]);

function readUiPrefsFromRequest(req) {
  let theme = "default";
  let motion = "system";
  try {
    const cookies = parseCookies(req);
    const raw = cookies.mb_ui_prefs;
    if (raw && raw.length <= 1024) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const t = typeof parsed.t === "string" ? parsed.t : parsed.themePref;
        const m = typeof parsed.m === "string" ? parsed.m : parsed.motionPref;
        if (VALID_THEMES.has(t)) theme = t;
        if (VALID_MOTIONS.has(m)) motion = m;
      }
    }
  } catch {}
  return { theme, motion };
}

function upsertHtmlMeta(html, name, content) {
  const re = new RegExp(`<meta\\s+name=["']${name}["'][^>]*>`, "i");
  const tag = `<meta name="${name}" content="${content}">`;
  if (re.test(html)) {
    return html.replace(re, tag);
  }
  return html.replace(/<head([^>]*)>/i, `<head$1>\n  ${tag}`);
}

function stampHtmlUiPrefs(rawHtml, req, { isStaff = false, isLanding = false } = {}) {
  const { theme, motion } = readUiPrefsFromRequest(req);
  const isDark = theme === "dark";
  const colorScheme = isDark ? "dark" : "light";
  const themeColor = isDark
    ? (isStaff ? "#1c0c04" : "#170c06")
    : (isLanding ? "#e8971c" : "#f6e6c8");

  let html = rawHtml.replace(/<html\b([^>]*)>/i, (full, attrs) => {
    let cleaned = String(attrs || "")
      .replace(/\s+data-theme=(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s+data-motion-pref=(?:"[^"]*"|'[^']*')/gi, "");
    return `<html${cleaned} data-theme="${theme}" data-motion-pref="${motion}">`;
  });

  html = upsertHtmlMeta(html, "color-scheme", colorScheme);
  html = upsertHtmlMeta(html, "theme-color", themeColor);
  return html;
}

async function streamFile(req, res, filePath, statusCode = 200, { isStaff = false, noReferrer = false, isLanding = false } = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const isHtml = ext === ".html";
  const isSvg = ext === ".svg";

  applySecurityHeaders(res, { isHtml, isStaff, isSvg, noReferrer, req });
  res.setHeader("Content-Type", mime);
  res.setHeader("Accept-Ranges", "bytes");

  const hasVersionQuery = /[?&]v=[a-z0-9_-]+/i.test(String(req.url || ""));
  if (isHtml) {
    res.setHeader("Cache-Control", "no-store");
  } else if (
    ext === ".woff2" ||
    ext === ".glb" ||
    ext === ".wasm" ||
    ext === ".webp" ||
    ext === ".jpg" ||
    ext === ".jpeg" ||
    ext === ".png" ||
    ext === ".svg" ||
    ext === ".ico" ||
    ext === ".mp4" ||
    ext === ".webm" ||
    ext === ".m4v"
  ) {
    if (!IS_VERCEL && ext === ".webp") {
      res.setHeader("Cache-Control", "no-cache");
    } else if (hasVersionQuery) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800");
    }
  } else if (IS_VERCEL) {
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");
  } else {
    res.setHeader("Cache-Control", "no-cache");
  }

  const rangeHeader = req.headers.range;
  if (isHtml) {
    let rawHtml;
    try {
      rawHtml = fs.readFileSync(filePath, "utf8");
    } catch {
      return false;
    }
    const stamped = stampHtmlUiPrefs(rawHtml, req, { isStaff, isLanding });
    const buf = Buffer.from(stamped, "utf8");
    res.statusCode = statusCode;
    res.setHeader("Vary", "Cookie");
    res.setHeader("Content-Length", String(buf.length));
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    res.end(buf);
    return true;
  }

  if (rangeHeader && statusCode === 200) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.statusCode = 416;
      res.end();
      return true;
    }
    let start = match[1] ? Number.parseInt(match[1], 10) : Math.max(0, stat.size - Number.parseInt(match[2], 10));
    let end = match[2] && match[1] ? Number.parseInt(match[2], 10) : stat.size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || end < start) {
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.statusCode = 416;
      res.end();
      return true;
    }
    end = Math.min(end, stat.size - 1);
    const chunkLength = end - start + 1;
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    res.setHeader("Content-Length", String(chunkLength));
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    await pipeStream(fs.createReadStream(filePath, { start, end }), res);
    return true;
  }

  res.statusCode = statusCode;
  res.setHeader("Content-Length", String(stat.size));
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  await pipeStream(fs.createReadStream(filePath), res);
  return true;
}

async function send404(req, res) {
  const notFoundFile = path.join(CLIENT_DIR, "pages", "404.html");
  if (await streamFile(req, res, notFoundFile, 404)) return;
  applySecurityHeaders(res, { isHtml: true, req });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.statusCode = 404;
  res.end("<!doctype html><html><head><meta charset=utf-8><title>404 - MenuBurger</title></head><body><h1>404 - Page not found</h1><p><a href=/>Return home</a></p></body></html>");
}

function redirect(req, res, location) {
  applySecurityHeaders(res, { isHtml: false, req });
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

export async function serveStaticOrPage(req, res, rawPathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    applySecurityHeaders(res, { isHtml: false, req });
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end();
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    applySecurityHeaders(res, { isHtml: false, req });
    res.statusCode = 400;
    res.end("Bad Request");
    return;
  }

  if (decoded.includes("\0") || decoded.includes("\\")) {
    applySecurityHeaders(res, { isHtml: false, req });
    res.statusCode = 400;
    res.end("Bad Request");
    return;
  }

  const normalized = decoded.length > 1 && decoded.endsWith("/") ? decoded.slice(0, -1) : decoded;

  if (
    normalized.split("/").some((seg) => seg.startsWith(".")) ||
    normalized.startsWith("/server") ||
    normalized.startsWith("/database") ||
    normalized.startsWith("/docs") ||
    normalized.startsWith("/api") ||
    normalized.endsWith(".txt") ||
    normalized === "/package.json" ||
    normalized === "/vercel.json"
  ) {
    return await send404(req, res);
  }

  if (normalized === "/staff" || normalized === "/staff/login") {
    const loginPath = path.join(CLIENT_DIR, "pages", "staff", "login.html");
    if (!(await streamFile(req, res, loginPath, 200, { isStaff: true, noReferrer: true }))) await send404(req, res);
    return;
  }

  if (STAFF_PORTAL_ROUTES[normalized]) {
    const portal = STAFF_PORTAL_ROUTES[normalized];
    const ctx = await getActiveStaffSession(req);
    if (!ctx) {
      return redirect(req, res, "/staff/login");
    }
    if (ctx.user.roleCode !== portal.role) {
      const target = STAFF_ROLES[ctx.user.roleCode]?.homePath || "/staff/login";
      return redirect(req, res, target);
    }
    const targetFile = path.join(CLIENT_DIR, portal.file);
    if (!(await streamFile(req, res, targetFile, 200, { isStaff: true, noReferrer: true }))) await send404(req, res);
    return;
  }

  if (CUSTOMER_ROUTES[normalized]) {
    if (normalized === "/checkout") {
      const customerCtx = await getActiveCustomerSession(req);
      if (!customerCtx) {
        return redirect(req, res, "/login?next=/checkout");
      }
    }
    const pagePath = path.join(CLIENT_DIR, CUSTOMER_ROUTES[normalized]);
    const status = normalized === "/404" ? 404 : 200;
    const isLanding = normalized === "/" || normalized === "/index.html";
    const noReferrer = normalized === "/login" || normalized === "/signup" || normalized === "/order-status" || normalized === "/account";
    if (!(await streamFile(req, res, pagePath, status, { noReferrer, isLanding }))) await send404(req, res);
    return;
  }

  if (normalized.startsWith("/shared/")) {
    const candidate = path.resolve(SHARED_DIR, normalized.slice("/shared/".length));
    if (candidate.endsWith(".js") && isSafeSubpath(SHARED_DIR, candidate) && (await streamFile(req, res, candidate, 200))) {
      return;
    }
    return await send404(req, res);
  }

  if (ALLOWED_CLIENT_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    const candidate = path.resolve(CLIENT_DIR, normalized.slice(1));
    if (isSafeSubpath(CLIENT_DIR, candidate) && (await streamFile(req, res, candidate, 200))) {
      return;
    }
    return await send404(req, res);
  }

  await send404(req, res);
}
