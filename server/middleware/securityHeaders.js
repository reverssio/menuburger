import { IS_PROD, isRequestHttps } from "../config/env.js";

const CUSTOMER_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-KWcuoEeR1ZrjbQShI1N6CVrBvP7PlrE72/Ld3IYV2Wo='",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' blob: data:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'"
];

const STAFF_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'"
];

const API_CSP = "default-src 'none'; frame-ancestors 'none'";
const SVG_CSP = "default-src 'none'; sandbox";

function formatCsp(directives, isHttps) {
  return isHttps ? [...directives, "upgrade-insecure-requests"].join("; ") : directives.join("; ");
}

export function applySecurityHeaders(
  res,
  { isHtml = false, isStaff = false, isApi = false, isSvg = false, noReferrer = false, req = null } = {}
) {
  const https = req ? isRequestHttps(req) : IS_PROD;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", noReferrer || isStaff ? "no-referrer" : "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (https) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (isHtml) {
    res.setHeader("Content-Security-Policy", formatCsp(isStaff ? STAFF_CSP : CUSTOMER_CSP, https));
  } else if (isApi) {
    res.setHeader("Content-Security-Policy", API_CSP);
  } else if (isSvg) {
    res.setHeader("Content-Security-Policy", SVG_CSP);
  }
}
