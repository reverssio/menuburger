import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_BIN = process.env.CHROME_BIN || "chromium-browser";

const THEMES = ["default", "liquid-glass", "dark"];

const VIEWPORTS = [
  { id: "phone-narrow", width: 320, height: 568, mobile: true, fontScale: 1, minMargin: 8 },
  { id: "phone-std", width: 390, height: 844, mobile: true, fontScale: 1, minMargin: 10 },
  { id: "phone-wide", width: 430, height: 932, mobile: true, fontScale: 1, minMargin: 10 },
  { id: "phone-land", width: 844, height: 390, mobile: true, fontScale: 1, minMargin: 10 },
  { id: "tablet-port", width: 768, height: 1024, mobile: false, fontScale: 1, minMargin: 12 },
  { id: "tablet-land", width: 1024, height: 768, mobile: false, fontScale: 1, minMargin: 14 },
  { id: "laptop-sm", width: 1280, height: 800, mobile: false, fontScale: 1, minMargin: 16 },
  { id: "laptop-lg", width: 1366, height: 768, mobile: false, fontScale: 1, minMargin: 16 },
  { id: "desktop-std", width: 1440, height: 900, mobile: false, fontScale: 1, minMargin: 16 },
  { id: "desktop-lg", width: 1920, height: 1080, mobile: false, fontScale: 1, minMargin: 16 },
  { id: "ultrawide", width: 2560, height: 1080, mobile: false, fontScale: 1, minMargin: 16 },
  { id: "desktop-short", width: 1440, height: 500, mobile: false, fontScale: 1, minMargin: 14 },
  { id: "narrow-short", width: 390, height: 500, mobile: false, fontScale: 1, minMargin: 10 },
  { id: "scale125-phone", width: 390, height: 844, mobile: true, fontScale: 1.25, minMargin: 8 },
  { id: "scale125-desktop", width: 1440, height: 900, mobile: false, fontScale: 1.25, minMargin: 14 }
];

const CUSTOMER_PAGES = [
  { id: "home", path: "/", scrollCheck: true, isLanding: true },
  { id: "branches", path: "/branches", scrollCheck: false },
  { id: "order", path: "/order", scrollCheck: true },
  { id: "cart", path: "/cart", scrollCheck: true },
  { id: "checkout", path: "/checkout", scrollCheck: true, requiresCustomer: true },
  { id: "order-status", path: "/order-status", scrollCheck: false },
  { id: "orders", path: "/orders", scrollCheck: true },
  { id: "account", path: "/account", scrollCheck: true },
  { id: "login", path: "/login", scrollCheck: false },
  { id: "signup", path: "/signup", scrollCheck: false },
  { id: "settings", path: "/settings", scrollCheck: true },
  { id: "404", path: "/404", scrollCheck: false, expect404: true }
];

const STAFF_PAGES = [
  { id: "staff-login", path: "/staff/login", role: null, scrollCheck: false },
  { id: "staff-admin", path: "/staff/admin", role: "administrator", scrollCheck: true },
  { id: "staff-manager", path: "/staff/manager", role: "branch_manager", scrollCheck: true },
  { id: "staff-cashier", path: "/staff/cashier", role: "cashier", scrollCheck: true },
  { id: "staff-kitchen", path: "/staff/kitchen", role: "kitchen_staff", scrollCheck: false },
  { id: "staff-inventory", path: "/staff/inventory", role: "inventory_staff", scrollCheck: true },
  { id: "staff-procurement", path: "/staff/procurement", role: "procurement_officer", scrollCheck: false },
  { id: "staff-accountant", path: "/staff/accountant", role: "accountant", scrollCheck: true }
];

const ROLE_PORTAL_MAP = {
  "/staff/admin": "administrator",
  "/staff/manager": "branch_manager",
  "/staff/cashier": "cashier",
  "/staff/kitchen": "kitchen_staff",
  "/staff/inventory": "inventory_staff",
  "/staff/procurement": "procurement_officer",
  "/staff/accountant": "accountant"
};

function parseArgs(argv) {
  const opts = {
    baseUrl: "http://127.0.0.1:3000",
    outDir: path.join(os.tmpdir(), "mb_viewport_qa"),
    accountsFile: process.env.QA_ACCOUNTS_FILE || "",
    onlyPages: null,
    onlyThemes: null,
    onlyViewports: null,
    skipShots: false
  };
  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--base-url=")) opts.baseUrl = arg.slice(11).replace(/\/+$/, "");
    else if (arg.startsWith("--out-dir=")) opts.outDir = arg.slice(10);
    else if (arg.startsWith("--accounts=")) opts.accountsFile = arg.slice(11);
    else if (arg.startsWith("--pages=")) opts.onlyPages = new Set(arg.slice(8).split(",").filter(Boolean));
    else if (arg.startsWith("--themes=")) opts.onlyThemes = new Set(arg.slice(9).split(",").filter(Boolean));
    else if (arg.startsWith("--viewports=")) opts.onlyViewports = new Set(arg.slice(12).split(",").filter(Boolean));
    else if (arg === "--skip-shots") opts.skipShots = true;
  }
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseStaffAccounts(filePath) {
  const byRole = {};
  if (!filePath || !fs.existsSync(filePath)) return byRole;
  const raw = fs.readFileSync(filePath, "utf8");
  const blocks = raw.split(/\n(?=\d+\.\s+)/);
  for (const block of blocks) {
    const emailMatch = block.match(/Email:\s*(\S+)/i);
    const passMatch = block.match(/Password:\s*(\S+)/i);
    const portalMatch = block.match(/Portal:\s*https?:\/\/[^/\s]+(\/staff\/[a-z]+)/i);
    if (!emailMatch || !passMatch || !portalMatch) continue;
    const role = ROLE_PORTAL_MAP[portalMatch[1]];
    if (role && !byRole[role]) {
      byRole[role] = { identifier: emailMatch[1].trim(), password: passMatch[1].trim() };
    }
  }
  return byRole;
}

function extractSetCookies(res) {
  const out = [];
  const rawList = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
  for (const header of rawList) {
    const seg = String(header || "").split(";")[0];
    const eq = seg.indexOf("=");
    if (eq > 0) {
      out.push({ name: seg.slice(0, eq).trim(), value: seg.slice(eq + 1).trim() });
    }
  }
  return out;
}

async function loginStaffSessions(baseUrl, staffCreds) {
  const sessions = {};
  for (const [role, cred] of Object.entries(staffCreds)) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseUrl
        },
        body: JSON.stringify({ identifier: cred.identifier, password: cred.password })
      });
      if (res.ok) {
        const cookies = extractSetCookies(res).filter((c) => c.name.includes("mb_staff_sid") && c.value);
        if (cookies.length > 0) {
          sessions[role] = cookies[0];
        }
      }
    } catch {}
  }
  return sessions;
}

async function loginCustomerSession(baseUrl) {
  const email = process.env.QA_CUSTOMER_EMAIL || "";
  const password = process.env.QA_CUSTOMER_PASSWORD || "";
  if (!email || !password) return null;
  try {
    const res = await fetch(`${baseUrl}/api/customer/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl
      },
      body: JSON.stringify({ email, password })
    });
    if (!res.ok) return null;
    const cookies = extractSetCookies(res).filter((c) => c.name.includes("mb_customer_sid") && c.value);
    return cookies[0] || null;
  } catch {
    return null;
  }
}

async function startBrowser(port) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mb_qa_prof_"));
  const chrome = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${port}`,
      "--window-size=1440,900",
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  let wsUrl = null;
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await sleep(250);
  }
  if (!wsUrl) {
    chrome.kill("SIGKILL");
    throw new Error("Could not connect to Chromium CDP.");
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) entry.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
      else entry.res(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) {
        try {
          fn(msg.params);
        } catch {}
      }
    }
  });

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("DOM.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: "try { sessionStorage.setItem('menuburger_seen', '1'); } catch {}"
  });

  return {
    send,
    on,
    close: async () => {
      try {
        ws.close();
      } catch {}
      try {
        chrome.kill("SIGTERM");
      } catch {}
      await sleep(250);
      try {
        chrome.kill("SIGKILL");
      } catch {}
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {}
    }
  };
}

function buildAuditScript({ viewport, pageDef, theme }) {
  return `(() => {
    const vp = ${JSON.stringify(viewport)};
    const pageDef = ${JSON.stringify(pageDef)};
    const theme = ${JSON.stringify(theme)};
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;
    const issues = [];
    const metrics = { vw, vh, cw, sw, overflowPx: Math.max(0, sw - cw) };

    if (sw > cw + 1) {
      issues.push({
        kind: "horizontal-overflow",
        detail: "scrollWidth=" + sw + " > clientWidth=" + cw
      });
    }

    const appliedTheme = document.documentElement.dataset.theme || "default";
    if (appliedTheme !== theme) {
      issues.push({
        kind: "theme-mismatch",
        detail: "expected=" + theme + " actual=" + appliedTheme
      });
    }

    const parseColor = (str) => {
      if (!str || str === "transparent") return [0, 0, 0, 0];
      const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+))?\\s*\\)/i);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };

    const blendOver = (fg, bg) => {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1
      ];
    };

    const getEffectiveBg = (el) => {
      const layers = [];
      if (el.matches && el.matches(".set-segmented__btn.is-active")) {
        const seg = el.closest(".set-segmented");
        const thumb = seg ? seg.querySelector(".set-segmented__thumb") : null;
        if (thumb) {
          const tb = parseColor(getComputedStyle(thumb).backgroundColor);
          if (tb && tb[3] > 0.01) layers.push(tb);
        }
      }
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        const bg = parseColor(cs.backgroundColor);
        if (bg && bg[3] > 0.01) {
          layers.push(bg);
          if (bg[3] >= 0.99) break;
        }
        cur = cur.parentElement;
      }
      let base = theme === "dark" ? [23, 12, 6, 1] : (pageDef.isLanding ? [232, 151, 28, 1] : [246, 230, 200, 1]);
      for (let i = layers.length - 1; i >= 0; i -= 1) {
        base = blendOver(layers[i], base);
      }
      return base;
    };

    const luminance = (rgb) => {
      const f = (c) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
    };

    const contrastRatio = (c1, c2) => {
      const l1 = luminance(c1);
      const l2 = luminance(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const isVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      if (r.bottom < 0 || r.top > vh) return false;
      let p = el.parentElement;
      while (p && p.nodeType === 1) {
        const pcs = getComputedStyle(p);
        if (pcs.display === "none" || pcs.visibility === "hidden" || parseFloat(pcs.opacity) < 0.05) return false;
        if (p.classList.contains("loader") && pcs.clipPath && pcs.clipPath.includes("100%")) return false;
        p = p.parentElement;
      }
      return true;
    };

    const inScrollRailOrDecorative = (el) => {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cls = typeof cur.className === "string" ? cur.className : "";
        if (/marquee|ticker|hero__outline|backdrop|loader|readout|cursor|label|toast|swipe-bg/i.test(cls)) return true;
        if (cur.getAttribute("aria-hidden") === "true") return true;
        const cs = getComputedStyle(cur);
        if (cs.overflowX === "auto" || cs.overflowX === "scroll") return true;
        cur = cur.parentElement;
      }
      return false;
    };

    if (pageDef.isLanding) {
      const canvases = Array.from(document.querySelectorAll("canvas"));
      const glassCanvases = canvases.filter((c) => /glass|lens/i.test(c.className || ""));
      metrics.landingCanvasCount = canvases.length;
      metrics.landingGlassCanvasCount = glassCanvases.length;
      if (glassCanvases.length > 0) {
        issues.push({ kind: "landing-extra-webgl", detail: "glassCanvases=" + glassCanvases.length });
      }

      const heroWord = document.querySelector(".hero__word");
      if (heroWord && isVisible(heroWord)) {
        const chars = Array.from(heroWord.querySelectorAll(".char")).filter((c) => {
          const r = c.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const hr = heroWord.getBoundingClientRect();
        const left = chars.length ? Math.min(...chars.map((c) => c.getBoundingClientRect().left)) : hr.left;
        const right = chars.length ? Math.max(...chars.map((c) => c.getBoundingClientRect().right)) : hr.right;
        const top = chars.length ? Math.min(...chars.map((c) => c.getBoundingClientRect().top)) : hr.top;
        const bottom = chars.length ? Math.max(...chars.map((c) => c.getBoundingClientRect().bottom)) : hr.bottom;
        const rightMargin = cw - right;
        const asym = Math.abs(left - rightMargin);
        metrics.heroWord = {
          left: +left.toFixed(1),
          right: +right.toFixed(1),
          rightMargin: +rightMargin.toFixed(1),
          top: +top.toFixed(1),
          bottom: +bottom.toFixed(1),
          asym: +asym.toFixed(1)
        };
        const reqMargin = vp.width >= 1024 ? 32 : vp.minMargin;
        if (left < reqMargin || rightMargin < reqMargin) {
          issues.push({
            kind: "wordmark-edge-margin",
            detail: ".hero__word left=" + left.toFixed(1) + " rightMargin=" + rightMargin.toFixed(1) + " req>=" + reqMargin
          });
        }
        if (asym > 14) {
          issues.push({
            kind: "wordmark-asymmetric",
            detail: ".hero__word left=" + left.toFixed(1) + " rightMargin=" + rightMargin.toFixed(1) + " diff=" + asym.toFixed(1)
          });
        }
        const scriptEl = document.querySelector(".hero__script");
        if (scriptEl && isVisible(scriptEl) && vp.height >= 500) {
          const sr = scriptEl.getBoundingClientRect();
          if (top < sr.bottom - 2 && bottom > sr.top + 2) {
            issues.push({
              kind: "wordmark-overlap-script",
              detail: ".hero__word top=" + top.toFixed(1) + " collides with .hero__script bottom=" + sr.bottom.toFixed(1)
            });
          }
        }
      }

      const finaleWord = document.querySelector(".finale__word");
      if (finaleWord && isVisible(finaleWord)) {
        const fChars = Array.from(finaleWord.querySelectorAll(".finale__char")).filter((c) => c.getBoundingClientRect().width > 0);
        const fr = finaleWord.getBoundingClientRect();
        const left = fChars.length ? Math.min(...fChars.map((c) => c.getBoundingClientRect().left)) : fr.left;
        const right = fChars.length ? Math.max(...fChars.map((c) => c.getBoundingClientRect().right)) : fr.right;
        const rightMargin = cw - right;
        const asym = Math.abs(left - rightMargin);
        metrics.finaleWord = { left: +left.toFixed(1), right: +right.toFixed(1), rightMargin: +rightMargin.toFixed(1), asym: +asym.toFixed(1) };
        const reqMargin = vp.width >= 1024 ? 28 : vp.minMargin;
        if (left < reqMargin || rightMargin < reqMargin) {
          issues.push({
            kind: "finale-wordmark-margin",
            detail: ".finale__word left=" + left.toFixed(1) + " rightMargin=" + rightMargin.toFixed(1) + " req>=" + reqMargin
          });
        }
        if (asym > 14) {
          issues.push({
            kind: "finale-wordmark-asymmetric",
            detail: ".finale__word left=" + left.toFixed(1) + " rightMargin=" + rightMargin.toFixed(1)
          });
        }
      }
    }

    const keySelector = "h1, h2, h3, .nav__logo, .mb-brand, button, a.pill, a.mb-btn, input, select, textarea";
    const keyEls = Array.from(document.querySelectorAll(keySelector));
    let checkedKeys = 0;
    let lowContrastCount = 0;
    const edgeViolations = [];
    const clipViolations = [];

    for (const el of keyEls) {
      if (!isVisible(el) || inScrollRailOrDecorative(el)) continue;
      if (el.classList.contains("hero__word") || el.classList.contains("finale__word")) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 8 || r.width < 8) continue;
      checkedKeys += 1;

      if (r.left < -1 || r.right > cw + 1) {
        clipViolations.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || "").slice(0, 40),
          text: (el.textContent || "").trim().slice(0, 28),
          left: +r.left.toFixed(1),
          right: +r.right.toFixed(1),
          cw
        });
      } else {
        const minM = vp.minMargin;
        const rightM = cw - r.right;
        const isFullBleedControl = r.width >= cw - 2;
        if (!isFullBleedControl && (r.left < minM - 2 || rightM < minM - 2)) {
          const insideBottomDock = Boolean(el.closest("#mb-bottom-nav, .mb-bottom-nav"));
          if (!insideBottomDock) {
            edgeViolations.push({
              tag: el.tagName.toLowerCase(),
              cls: String(el.className || "").slice(0, 40),
              text: (el.textContent || "").trim().slice(0, 28),
              left: +r.left.toFixed(1),
              rightMargin: +rightM.toFixed(1),
              req: minM
            });
          }
        }
      }

      const txt = (el.textContent || "").trim();
      if (txt.length >= 2 && /^(H1|H2|H3|BUTTON|A)$/.test(el.tagName)) {
        const cs = getComputedStyle(el);
        const fg = parseColor(cs.color);
        if (fg && fg[3] > 0.2) {
          const bg = getEffectiveBg(el);
          const effectiveFg = fg[3] < 0.99 ? blendOver(fg, bg) : fg;
          const ratio = contrastRatio(effectiveFg, bg);
          const fs = parseFloat(cs.fontSize) || 16;
          const fw = parseInt(cs.fontWeight, 10) || 400;
          const isLarge = fs >= 24 || (fs >= 18.66 && fw >= 700) || el.tagName === "H1" || el.tagName === "H2";
          const minRatio = isLarge ? 2.8 : 4.2;
          if (ratio < minRatio && lowContrastCount < 3) {
            const isLiquidGlassEl = theme === "liquid-glass" && Boolean(el.closest(".mb-header, .mb-bottom-nav, .set-sheet, .auth-card, .po-lookup-card, .po-panel, .cart-summary, .co-summary"));
            if (!isLiquidGlassEl) {
              lowContrastCount += 1;
              issues.push({
                kind: "low-contrast",
                detail: el.tagName + "." + String(el.className || "").slice(0, 30) + " ratio=" + ratio.toFixed(2) + " text=" + txt.slice(0, 24)
              });
            }
          }
        }
      }
    }

    if (clipViolations.length > 0) {
      issues.push({
        kind: "clipped-elements",
        count: clipViolations.length,
        samples: clipViolations.slice(0, 3)
      });
    }
    if (edgeViolations.length > 0) {
      issues.push({
        kind: "edge-margin",
        count: edgeViolations.length,
        samples: edgeViolations.slice(0, 3)
      });
    }

    const navGroups = Array.from(document.querySelectorAll(".nav__links, .mb-header__nav, .mb-bottom-nav__items, .staff-tabs, .order-cats"));
    for (const grp of navGroups) {
      if (!isVisible(grp)) continue;
      const items = Array.from(grp.querySelectorAll("a, button")).filter(isVisible);
      for (let i = 0; i < items.length; i += 1) {
        const a = items[i].getBoundingClientRect();
        for (let j = i + 1; j < items.length; j += 1) {
          const b = items[j].getBoundingClientRect();
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 4 && oy > 4) {
            issues.push({
              kind: "overlap",
              detail: (items[i].textContent || "").trim().slice(0, 18) + " overlaps " + (items[j].textContent || "").trim().slice(0, 18)
            });
          }
        }
      }
    }

    metrics.checkedKeys = checkedKeys;
    return { issues, metrics };
  })()`;
}

async function applyViewport(browser, vp) {
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await browser.send("Runtime.evaluate", {
    expression: `document.documentElement.style.fontSize = ${vp.fontScale === 1 ? '""' : JSON.stringify(`${vp.fontScale * 100}%`)}; window.dispatchEvent(new Event("resize")); if (window.ScrollTrigger) { try { window.ScrollTrigger.refresh(); } catch {} }`
  });
  await sleep(180);
}

async function waitForLandingReady(browser) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const res = await browser.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `({ ready: Boolean(window.__burgerReady), flyLast: Number(window.__burgerAppState?.fly?.[5] || 0), unavail: document.documentElement.classList.contains("is-model-unavailable") })`
    });
    const val = res.result?.value;
    if (val && ((val.ready && val.flyLast >= 0.99) || val.unavail)) {
      break;
    }
    await sleep(250);
  }
  await browser.send("Runtime.evaluate", {
    awaitPromise: true,
    expression: `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))`
  });
}

async function setThemeCookieAndStorage(browser, baseUrl, theme) {
  const urlObj = new URL(baseUrl);
  const payload = encodeURIComponent(
    JSON.stringify({ t: theme, m: "no-preference", s: "pickup", tu: Date.now(), mu: Date.now(), su: 0 })
  );
  await browser.send("Network.setCookie", {
    name: "mb_ui_prefs",
    value: payload,
    domain: urlObj.hostname,
    path: "/"
  });
}

async function capturePng(browser, filePath) {
  const shot = await browser.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(filePath, Buffer.from(shot.data, "base64"));
}

async function main() {
  const opts = parseArgs(process.argv);
  const shotsDir = path.join(opts.outDir, "shots");
  fs.mkdirSync(shotsDir, { recursive: true });

  const staffCreds = parseStaffAccounts(opts.accountsFile);
  const staffSessions = await loginStaffSessions(opts.baseUrl, staffCreds);
  const customerSession = await loginCustomerSession(opts.baseUrl);

  const allPages = [...CUSTOMER_PAGES, ...STAFF_PAGES].filter(
    (p) => !opts.onlyPages || opts.onlyPages.has(p.id)
  );
  const themes = THEMES.filter((t) => !opts.onlyThemes || opts.onlyThemes.has(t));
  const viewports = VIEWPORTS.filter((v) => !opts.onlyViewports || opts.onlyViewports.has(v.id));

  let port = 9300 + Math.floor(Math.random() * 400);
  let browser = await startBrowser(port);

  const report = {
    baseUrl: opts.baseUrl,
    timestamp: new Date().toISOString(),
    authenticatedStaffRoles: Object.keys(staffSessions).sort(),
    customerAuthenticated: Boolean(customerSession),
    totals: { checks: 0, passed: 0, failed: 0, skipped: 0, screenshots: 0 },
    failures: [],
    landingWordmarkMatrix: [],
    screenshots: []
  };

  let activeErrors = [];
  let activeFailedRequests = [];

  const bindBrowserListeners = (b) => {
    b.on("Runtime.exceptionThrown", (p) => {
      const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "Uncaught exception";
      activeErrors.push(String(desc).slice(0, 200));
    });
    b.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") {
        const txt = (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").trim();
        if (txt) activeErrors.push(txt.slice(0, 200));
      }
    });
    b.on("Network.responseReceived", (p) => {
      const status = Number(p.response?.status || 0);
      const url = String(p.response?.url || "");
      if (status >= 400 && url.startsWith(opts.baseUrl)) {
        activeFailedRequests.push({ status, url: url.slice(opts.baseUrl.length) });
      }
    });
  };
  bindBrowserListeners(browser);

  const recycleBrowser = async () => {
    await browser.close();
    port += 1;
    browser = await startBrowser(port);
    bindBrowserListeners(browser);
  };

  const baseHost = new URL(opts.baseUrl).hostname;

  const shotPlan = new Set([
    "home:default:desktop-std",
    "home:dark:desktop-std",
    "home:liquid-glass:desktop-std",
    "home:default:laptop-lg",
    "home:default:ultrawide",
    "home:default:desktop-short",
    "home:default:phone-std",
    "home:dark:phone-std",
    "home:liquid-glass:phone-std",
    "order:default:desktop-std",
    "order:liquid-glass:phone-std",
    "order:dark:desktop-std",
    "cart:default:desktop-std",
    "cart:liquid-glass:phone-std",
    "settings:default:desktop-std",
    "settings:dark:phone-std",
    "settings:liquid-glass:phone-std",
    "login:default:desktop-std",
    "login:dark:phone-std",
    "signup:default:desktop-std",
    "orders:default:desktop-std",
    "branches:default:desktop-std",
    "staff-login:default:desktop-std",
    "staff-admin:default:desktop-std",
    "staff-admin:dark:desktop-std",
    "staff-manager:default:desktop-std",
    "staff-cashier:default:desktop-std",
    "staff-cashier:dark:desktop-std",
    "staff-kitchen:default:desktop-std",
    "staff-inventory:default:desktop-std",
    "staff-procurement:default:desktop-std",
    "staff-accountant:default:desktop-std",
    "staff-accountant:dark:desktop-std"
  ]);

  try {
    for (const pageDef of allPages) {
      if (pageDef.requiresCustomer && !customerSession) {
        const res = await fetch(`${opts.baseUrl}${pageDef.path}`, { redirect: "manual" });
        report.totals.checks += 1;
        if (res.status === 302 && String(res.headers.get("location") || "").includes("/login")) {
          report.totals.passed += 1;
        } else {
          report.totals.failed += 1;
          report.failures.push({
            page: pageDef.id,
            theme: "all",
            viewport: "gate",
            issues: [{ kind: "checkout-gate", detail: `expected 302 -> /login, got ${res.status}` }]
          });
        }
        continue;
      }

      if (pageDef.role && !staffSessions[pageDef.role]) {
        report.totals.skipped += 1;
        report.failures.push({
          page: pageDef.id,
          theme: "all",
          viewport: "auth",
          issues: [{ kind: "missing-staff-session", detail: `No session for role ${pageDef.role}` }]
        });
        continue;
      }

      for (const theme of themes) {
        if (pageDef.isLanding && theme !== themes[0]) {
          await recycleBrowser();
        }
        await browser.send("Network.clearBrowserCookies");
        await setThemeCookieAndStorage(browser, opts.baseUrl, theme);

        const isHttps = opts.baseUrl.startsWith("https://");
        if (customerSession && !pageDef.role) {
          await browser.send("Network.setCookie", {
            name: customerSession.name,
            value: customerSession.value,
            url: opts.baseUrl,
            path: "/",
            httpOnly: true,
            secure: isHttps
          });
        }
        if (pageDef.role && staffSessions[pageDef.role]) {
          await browser.send("Network.setCookie", {
            name: staffSessions[pageDef.role].name,
            value: staffSessions[pageDef.role].value,
            url: opts.baseUrl,
            path: "/",
            httpOnly: true,
            secure: isHttps
          });
        }

        const startVp = viewports.find((v) => v.id === "desktop-std") || viewports[0];
        await browser.send("Emulation.setDeviceMetricsOverride", {
          width: startVp.width,
          height: startVp.height,
          deviceScaleFactor: 1,
          mobile: startVp.mobile
        });

        if (pageDef.isLanding) {
          await browser.send("Runtime.evaluate", {
            expression: `(() => { for (const c of document.querySelectorAll("canvas")) { try { const gl = c.getContext("webgl2") || c.getContext("webgl"); gl?.getExtension("WEBGL_lose_context")?.loseContext(); } catch {} } })()`
          }).catch(() => {});
          await browser.send("Page.navigate", { url: "about:blank" });
          await sleep(300);
        }

        activeErrors = [];
        activeFailedRequests = [];

        await browser.send("Page.navigate", { url: `${opts.baseUrl}${pageDef.path}` });
        await sleep(pageDef.isLanding ? 1500 : 850);

        await browser.send("Runtime.evaluate", {
          awaitPromise: true,
          expression: `Promise.all([
            document.fonts ? document.fonts.ready : Promise.resolve(),
            new Promise((r) => setTimeout(r, ${pageDef.isLanding ? 400 : 250}))
          ]).then(() => {
            try {
              sessionStorage.setItem("menuburger_seen", "1");
              localStorage.setItem("menuburger_ui_prefs_v1", JSON.stringify({
                themePref: ${JSON.stringify(theme)},
                motionPref: "no-preference",
                defaultServiceMode: "pickup",
                themeUpdatedAt: Date.now(),
                motionUpdatedAt: Date.now(),
                modeUpdatedAt: 0
              }));
            } catch {}
            document.documentElement.classList.add("mb-seen-session");
            const loader = document.querySelector(".loader");
            if (loader) loader.style.display = "none";
          })`
        });

        if (pageDef.isLanding) {
          await waitForLandingReady(browser);
        } else if (pageDef.role) {
          const staffDeadline = Date.now() + 8000;
          while (Date.now() < staffDeadline) {
            const stRes = await browser.send("Runtime.evaluate", {
              returnByValue: true,
              expression: `(() => {
                const txt = document.body ? document.body.textContent || "" : "";
                const loading = /Loading workspace data|Refreshing\\.\\.\\.|Last synced\\s*Syncing\\.\\.\\./i.test(txt);
                const readyNodes = document.querySelectorAll(".staff-kpi, .staff-ticket, .staff-table").length;
                return { loading, readyNodes };
              })()`
            });
            const st = stRes.result?.value;
            if (st && !st.loading && st.readyNodes > 0) break;
            await sleep(250);
          }
          await sleep(200);
        }

        const filteredFailed = activeFailedRequests.filter((r) => {
          if (pageDef.expect404 && r.status === 404 && r.url === "/404") return false;
          if (!customerSession && r.status === 401 && r.url.startsWith("/api/customer/")) return false;
          return true;
        });

        if (activeErrors.length > 0 || filteredFailed.length > 0) {
          report.totals.checks += 1;
          report.totals.failed += 1;
          report.failures.push({
            page: pageDef.id,
            theme,
            viewport: "load",
            issues: [
              ...activeErrors.map((e) => ({ kind: "console-error", detail: e })),
              ...filteredFailed.map((f) => ({ kind: "http-error", detail: `${f.status} ${f.url}` }))
            ]
          });
        }

        for (const vp of viewports) {
          await applyViewport(browser, vp);
          if (pageDef.isLanding) {
            await browser.send("Runtime.evaluate", {
              expression: `window.scrollTo(0, 0); if (window.ScrollTrigger) { try { window.ScrollTrigger.refresh(); } catch {} }`
            });
            await sleep(220);
          }

          const evalRes = await browser.send("Runtime.evaluate", {
            returnByValue: true,
            expression: buildAuditScript({ viewport: vp, pageDef, theme })
          });
          const result = evalRes.result?.value || { issues: [{ kind: "eval-failed" }], metrics: {} };

          report.totals.checks += 1;
          if (result.issues.length === 0) {
            report.totals.passed += 1;
          } else {
            report.totals.failed += 1;
            report.failures.push({
              page: pageDef.id,
              theme,
              viewport: vp.id,
              scroll: "top",
              issues: result.issues
            });
          }

          if (pageDef.isLanding && theme === "default") {
            report.landingWordmarkMatrix.push({
              viewport: vp.id,
              size: `${vp.width}x${vp.height}${vp.fontScale > 1 ? `@${vp.fontScale * 100}%` : ""}`,
              heroWord: result.metrics?.heroWord || null,
              overflowPx: result.metrics?.overflowPx ?? 0,
              landingGlassCanvasCount: result.metrics?.landingGlassCanvasCount ?? 0
            });
          }

          const shotKey = `${pageDef.id}:${theme}:${vp.id}`;
          const deferMobileLandingShot = pageDef.isLanding && vp.id === "phone-std";
          if (!opts.skipShots && shotPlan.has(shotKey) && !deferMobileLandingShot) {
            if (pageDef.isLanding) {
              await browser.send("Runtime.evaluate", {
                awaitPromise: true,
                expression: `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
              });
            }
            const shotPath = path.join(shotsDir, `${pageDef.id}__${theme}__${vp.id}.png`);
            await capturePng(browser, shotPath);
            report.totals.screenshots += 1;
            report.screenshots.push(shotPath);
          }

          if (pageDef.scrollCheck && !pageDef.isLanding && (vp.id === "desktop-std" || vp.id === "phone-std")) {
            await browser.send("Runtime.evaluate", {
              expression: "window.scrollTo(0, Math.round(document.documentElement.scrollHeight * 0.55));"
            });
            await sleep(160);
            const sEval = await browser.send("Runtime.evaluate", {
              returnByValue: true,
              expression: buildAuditScript({ viewport: vp, pageDef, theme })
            });
            const sRes = sEval.result?.value || { issues: [] };
            report.totals.checks += 1;
            if (sRes.issues.length === 0) {
              report.totals.passed += 1;
            } else {
              report.totals.failed += 1;
              report.failures.push({
                page: pageDef.id,
                theme,
                viewport: `${vp.id}:mid`,
                issues: sRes.issues
              });
            }
            await browser.send("Runtime.evaluate", { expression: "window.scrollTo(0, 0);" });
          }
        }

        if (pageDef.isLanding && theme === "default") {
          const desktopVp = viewports.find((v) => v.id === "desktop-std");
          if (desktopVp) {
            await applyViewport(browser, desktopVp);
            await browser.send("Runtime.evaluate", {
              expression: `window.scrollTo(0, 0); if (window.ScrollTrigger) { try { window.ScrollTrigger.refresh(); } catch {} }`
            });
            await sleep(220);
            for (const px of [10, Math.round(desktopVp.width / 2), desktopVp.width - 10]) {
              await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: Math.round(desktopVp.height / 2) });
              await sleep(320);
              const pEval = await browser.send("Runtime.evaluate", {
                returnByValue: true,
                expression: buildAuditScript({ viewport: desktopVp, pageDef, theme })
              });
              const pRes = pEval.result?.value || { issues: [], metrics: {} };
              report.totals.checks += 1;
              if (pRes.issues.length === 0) {
                report.totals.passed += 1;
              } else {
                report.totals.failed += 1;
                report.failures.push({
                  page: pageDef.id,
                  theme,
                  viewport: `${desktopVp.id}:pointerX=${px}`,
                  issues: pRes.issues
                });
              }
            }
            await browser.send("Runtime.evaluate", {
              expression: `document.querySelector(".cursor")?.classList.remove("is-live");`
            });
            for (const secId of ["#order", "#film", "#finale"]) {
              if (secId === "#finale") {
                await browser.send("Runtime.evaluate", {
                  expression: `(() => { const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight); window.scrollTo(0, Math.round(maxY * 0.96)); if (window.ScrollTrigger) { try { window.ScrollTrigger.update(); } catch {} } })()`
                });
                await sleep(950);
                await browser.send("Runtime.evaluate", {
                  awaitPromise: true,
                  expression: `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))`
                });
              } else {
                await browser.send("Runtime.evaluate", {
                  expression: `(() => { const el = document.querySelector(${JSON.stringify(secId)}); if (el) el.scrollIntoView({ behavior: "instant", block: "start" }); })()`
                });
                await sleep(320);
              }
              const sEval = await browser.send("Runtime.evaluate", {
                returnByValue: true,
                expression: buildAuditScript({ viewport: desktopVp, pageDef, theme })
              });
              const sRes = sEval.result?.value || { issues: [], metrics: {} };
              report.totals.checks += 1;
              if (sRes.issues.length === 0) {
                report.totals.passed += 1;
              } else {
                report.totals.failed += 1;
                report.failures.push({
                  page: pageDef.id,
                  theme,
                  viewport: `${desktopVp.id}:${secId}`,
                  issues: sRes.issues
                });
              }
              if (!opts.skipShots && secId === "#finale") {
                const shotPath = path.join(shotsDir, `home__${theme}__${desktopVp.id}__finale.png`);
                await capturePng(browser, shotPath);
                report.totals.screenshots += 1;
                report.screenshots.push(shotPath);
              }
            }
          }
        }

        const phoneVp = viewports.find((v) => v.id === "phone-std");
        if (pageDef.isLanding && phoneVp && !opts.skipShots && shotPlan.has(`home:${theme}:phone-std`)) {
          await recycleBrowser();
          await browser.send("Network.clearBrowserCookies");
          await setThemeCookieAndStorage(browser, opts.baseUrl, theme);
          await browser.send("Emulation.setDeviceMetricsOverride", {
            width: phoneVp.width,
            height: phoneVp.height,
            deviceScaleFactor: 1,
            mobile: true
          });
          activeErrors = [];
          activeFailedRequests = [];
          await browser.send("Page.navigate", { url: `${opts.baseUrl}${pageDef.path}` });
          await sleep(1500);
          await browser.send("Runtime.evaluate", {
            awaitPromise: true,
            expression: `(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise((r) => setTimeout(r, 350)))`
          });
          await waitForLandingReady(browser);
          const mEval = await browser.send("Runtime.evaluate", {
            returnByValue: true,
            expression: buildAuditScript({ viewport: phoneVp, pageDef, theme })
          });
          const mRes = mEval.result?.value || { issues: [] };
          report.totals.checks += 1;
          if (mRes.issues.length === 0 && activeErrors.length === 0) {
            report.totals.passed += 1;
          } else {
            report.totals.failed += 1;
            report.failures.push({
              page: pageDef.id,
              theme,
              viewport: "phone-std:fresh",
              issues: [
                ...mRes.issues,
                ...activeErrors.map((e) => ({ kind: "console-error", detail: e }))
              ]
            });
          }
          const shotPath = path.join(shotsDir, `home__${theme}__phone-std.png`);
          await capturePng(browser, shotPath);
          report.totals.screenshots += 1;
          report.screenshots.push(shotPath);
        }
      }
    }
  } finally {
    await browser.close();
  }

  const reportPath = path.join(opts.outDir, "report.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    reportPath,
    authenticatedStaffRoles: report.authenticatedStaffRoles,
    customerAuthenticated: report.customerAuthenticated,
    totals: report.totals,
    landingWordmarkMatrix: report.landingWordmarkMatrix,
    failureSample: report.failures.slice(0, 15)
  }, null, 2));

  if (report.totals.failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
