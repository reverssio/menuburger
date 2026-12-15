const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE"]);
const svgImageCache = new WeakMap();
let svgTainted = false;

function isTransparentColor(css) {
  if (!css || css === "transparent") return true;
  if (/rgba\([^)]*,\s*0(?:\.0+)?\s*\)/.test(css)) return true;
  if (/\/\s*0(?:\.0+)?\s*\)/.test(css)) return true;
  return false;
}

function parseRadiusValue(raw, w, h) {
  if (!raw) return 0;
  const token = String(raw).trim().split(/\s+/)[0];
  const val = parseFloat(token);
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (token.endsWith("%")) return (Math.min(w, h) * val) / 100;
  return Math.min(val, w * 0.5, h * 0.5);
}

function getRadii(st, w, h) {
  return [
    parseRadiusValue(st.borderTopLeftRadius, w, h),
    parseRadiusValue(st.borderTopRightRadius, w, h),
    parseRadiusValue(st.borderBottomRightRadius, w, h),
    parseRadiusValue(st.borderBottomLeftRadius, w, h)
  ];
}

function hasRoundedCorner(radii) {
  return radii[0] > 0.5 || radii[1] > 0.5 || radii[2] > 0.5 || radii[3] > 0.5;
}

function resolveObjectPosition(posStr, freeW, freeH) {
  const parts = String(posStr || "50% 50%").trim().split(/\s+/);
  const parsePart = (tok, free) => {
    if (!tok || tok === "center") return free * 0.5;
    if (tok === "left" || tok === "top") return 0;
    if (tok === "right" || tok === "bottom") return free;
    const n = parseFloat(tok);
    if (!Number.isFinite(n)) return free * 0.5;
    return tok.endsWith("%") ? (free * n) / 100 : n;
  };
  return [parsePart(parts[0], freeW), parsePart(parts[1] || parts[0], freeH)];
}

function drawFittedMedia(ctx, source, sw, sh, x, y, w, h, radii, st) {
  if (sw <= 0 || sh <= 0 || w <= 0 || h <= 0) return;
  const fit = st.objectFit || "fill";
  let dw = w;
  let dh = h;
  if (fit !== "fill") {
    const contain = Math.min(w / sw, h / sh);
    const k =
      fit === "cover"
        ? Math.max(w / sw, h / sh)
        : fit === "none"
          ? 1
          : fit === "scale-down"
            ? Math.min(1, contain)
            : contain;
    dw = sw * k;
    dh = sh * k;
  }
  const [ox, oy] = resolveObjectPosition(st.objectPosition, w - dw, h - dh);
  const needsClip = hasRoundedCorner(radii) || dw > w + 0.5 || dh > h + 0.5;
  if (needsClip) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radii);
    ctx.clip();
  }
  try {
    ctx.drawImage(source, x + ox, y + oy, dw, dh);
  } catch {}
  if (needsClip) ctx.restore();
}

function getCachedSvgImage(svg, color, w, h, onAssetLoaded) {
  if (svgTainted) return null;
  const key = `${color}|${Math.round(w)}x${Math.round(h)}`;
  let entry = svgImageCache.get(svg);
  if (!entry || entry.key !== key) {
    try {
      const clone = svg.cloneNode(true);
      const origNodes = [svg, ...svg.querySelectorAll("*")];
      const cloneNodes = [clone, ...clone.querySelectorAll("*")];
      for (let i = 0; i < origNodes.length; i += 1) {
        const os = window.getComputedStyle(origNodes[i]);
        const target = cloneNodes[i];
        if (!target || !target.style) continue;
        target.removeAttribute("class");
        if (os.fill) target.style.fill = os.fill;
        if (os.stroke) target.style.stroke = os.stroke;
        if (os.strokeWidth) target.style.strokeWidth = os.strokeWidth;
        target.style.animation = "none";
      }
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(Math.max(1, Math.round(w))));
      clone.setAttribute("height", String(Math.max(1, Math.round(h))));
      clone.style.color = color;
      const serialized = new XMLSerializer().serializeToString(clone);
      const img = new Image();
      img.decoding = "async";
      if (typeof onAssetLoaded === "function") {
        img.addEventListener("load", () => onAssetLoaded(), { once: true });
      }
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
      entry = { key, img };
      svgImageCache.set(svg, entry);
    } catch {
      return null;
    }
  }
  if (!entry.img.complete || !entry.img.naturalWidth) return null;
  return entry.img;
}

function drawSvgElement(ctx, svg, color, x, y, w, h, onAssetLoaded) {
  const img = getCachedSvgImage(svg, color, w, h, onAssetLoaded);
  if (!img) return;
  try {
    ctx.drawImage(img, x, y, w, h);
  } catch {
    svgTainted = true;
  }
}

function resolvePageGroundColor() {
  const isLanding =
    document.documentElement?.dataset?.mbNamespace === "landing" ||
    document.body?.dataset?.mbPage === "landing";
  if (isLanding) {
    const fade = document.querySelector(".backdrop__fade");
    if (fade) {
      const fs = window.getComputedStyle(fade);
      if (parseFloat(fs.opacity) > 0.5 && !isTransparentColor(fs.backgroundColor)) {
        return fs.backgroundColor;
      }
    }
    const bd = document.querySelector(".backdrop");
    if (bd) {
      const bs = window.getComputedStyle(bd);
      if (!isTransparentColor(bs.backgroundColor)) return bs.backgroundColor;
    }
  }
  if (document.body) {
    const bs = window.getComputedStyle(document.body);
    if (!isTransparentColor(bs.backgroundColor)) return bs.backgroundColor;
  }
  const hs = window.getComputedStyle(document.documentElement);
  if (!isTransparentColor(hs.backgroundColor)) return hs.backgroundColor;
  return document.documentElement?.dataset?.theme === "dark" ? "#170c06" : "#f6e6c8";
}

function drawArchitecturalGrid(ctx, hostRect) {
  const isLanding =
    document.documentElement?.dataset?.mbNamespace === "landing" ||
    document.body?.dataset?.mbPage === "landing";
  const vw = window.innerWidth || 390;
  const colW = vw / 12;
  if (colW < 8) return;
  const isDark =
    document.documentElement?.dataset?.theme === "dark" ||
    (isLanding && document.documentElement?.classList?.contains("theme-dark"));
  const gutter = isLanding ? 0 : 16;
  ctx.save();
  ctx.strokeStyle = isDark ? "rgba(223, 208, 186, 0.085)" : "rgba(42, 18, 5, 0.075)";
  ctx.lineWidth = 1;
  const startCol = Math.floor((hostRect.left - gutter) / colW) - 1;
  const endCol = Math.ceil((hostRect.right - gutter) / colW) + 1;
  for (let i = startCol; i <= endCol; i += 1) {
    const gx = gutter + i * colW - hostRect.left + 0.5;
    if (gx < -2 || gx > hostRect.width + 2) continue;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, hostRect.height);
    ctx.stroke();
  }
  ctx.restore();
}

function resolveZIndex(el) {
  const z = parseInt(window.getComputedStyle(el).zIndex, 10);
  return Number.isFinite(z) ? z : 0;
}

function isFixedOverlayAbove(el, hostZ) {
  const st = window.getComputedStyle(el);
  if (st.position !== "fixed" && st.position !== "sticky") return false;
  if (el.classList.contains("mb-toast-region") || el.classList.contains("mb-sheet-backdrop") || el.classList.contains("mb-bottom-nav")) {
    return resolveZIndex(el) >= hostZ;
  }
  return resolveZIndex(el) > hostZ;
}

function transformText(raw, textTransform) {
  if (textTransform === "uppercase") return raw.toUpperCase();
  if (textTransform === "lowercase") return raw.toLowerCase();
  return raw;
}

function drawTextNodes(ctx, el, st, hostRect, expandRect) {
  if (isTransparentColor(st.color)) return;
  const fontStr = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
  for (const child of el.childNodes) {
    if (child.nodeType !== 3) continue;
    const raw = child.textContent;
    if (!raw || !raw.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(child);
    const rects = range.getClientRects();
    if (!rects || rects.length === 0) continue;
    const first = rects[0];
    if (
      first.right < expandRect.left ||
      first.left > expandRect.right ||
      first.bottom < expandRect.top ||
      first.top > expandRect.bottom
    ) {
      continue;
    }
    const text = transformText(raw.trim().replace(/\s+/g, " "), st.textTransform);
    if (!text) continue;
    ctx.font = fontStr;
    ctx.fillStyle = st.color;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const metrics = ctx.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent || parseFloat(st.fontSize) * 0.8 || 12;
    const descent = metrics.fontBoundingBoxDescent || parseFloat(st.fontSize) * 0.2 || 3;
    const baseY = first.top - hostRect.top + (first.height - ascent - descent) * 0.5 + ascent;
    ctx.fillText(text, first.left - hostRect.left, baseY);
  }
}

export function captureBackdropBehind(hostEl, outCanvas, opts = {}) {
  if (!hostEl || !outCanvas) return false;
  const hostRect = hostEl.getBoundingClientRect();
  if (hostRect.width < 2 || hostRect.height < 2) return false;

  const scale = opts.scale || 0.5;
  const cw = Math.max(2, Math.round(hostRect.width * scale));
  const ch = Math.max(2, Math.round(hostRect.height * scale));
  if (outCanvas.width !== cw || outCanvas.height !== ch) {
    outCanvas.width = cw;
    outCanvas.height = ch;
  }

  const ctx = outCanvas.getContext("2d", { alpha: true });
  if (!ctx) return false;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, hostRect.width, hostRect.height);

  const ground = resolvePageGroundColor();
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, hostRect.width, hostRect.height);
  drawArchitecturalGrid(ctx, hostRect);

  const expand = 24;
  const expandRect = {
    left: hostRect.left - expand,
    right: hostRect.right + expand,
    top: hostRect.top - expand,
    bottom: hostRect.bottom + expand
  };

  const skipElements = opts.skipElements || null;
  const onAssetLoaded = opts.onAssetLoaded || null;
  const hostZ = resolveZIndex(hostEl);
  const root = document.querySelector('[data-barba="container"]') || document.body;
  let paintedNodes = 0;
  const MAX_NODES = 180;

  const walk = (el, inheritedAlpha) => {
    if (paintedNodes >= MAX_NODES) return;
    if (!(el instanceof Element)) return;
    if (el === hostEl || hostEl.contains(el)) return;
    if (skipElements && skipElements.has(el)) return;
    if (SKIP_TAGS.has(el.tagName)) return;
    if (
      el.classList.contains("mb-glass-canvas") ||
      el.classList.contains("mb-glass-lens-canvas") ||
      el.classList.contains("mb-theme-wave-canvas") ||
      el.classList.contains("svg-defs") ||
      el.classList.contains("backdrop") ||
      el.classList.contains("backdrop__fade") ||
      el.classList.contains("backdrop__grid")
    ) {
      return;
    }

    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return;
    const op = parseFloat(st.opacity);
    const alpha = inheritedAlpha * (Number.isFinite(op) ? op : 1);
    if (alpha <= 0.01) return;

    if (el !== root && isFixedOverlayAbove(el, hostZ)) return;

    const r = el.getBoundingClientRect();
    const clipsOverflow =
      st.overflow === "hidden" ||
      st.overflow === "clip" ||
      st.overflowX === "hidden" ||
      st.overflowY === "hidden" ||
      st.overflowX === "clip" ||
      st.overflowY === "clip";

    if (r.width > 0 && r.height > 0) {
      const disjoint =
        r.right < expandRect.left ||
        r.left > expandRect.right ||
        r.bottom < expandRect.top ||
        r.top > expandRect.bottom;
      if (disjoint && clipsOverflow) return;
      if (!disjoint) {
        const x = r.left - hostRect.left;
        const y = r.top - hostRect.top;
        const radii = getRadii(st, r.width, r.height);
        ctx.save();
        ctx.globalAlpha = alpha;

        if (el instanceof SVGSVGElement) {
          if (r.width >= 2 && r.height >= 2) {
            drawSvgElement(ctx, el, st.color || "#2a1205", x, y, r.width, r.height, onAssetLoaded);
            paintedNodes += 1;
          }
          ctx.restore();
          return;
        }

        if (!isTransparentColor(st.backgroundColor)) {
          ctx.beginPath();
          ctx.roundRect(x, y, r.width, r.height, radii);
          ctx.fillStyle = st.backgroundColor;
          ctx.fill();
          paintedNodes += 1;
        }

        const bw = parseFloat(st.borderTopWidth) || 0;
        if (bw > 0 && st.borderTopStyle !== "none" && !isTransparentColor(st.borderTopColor)) {
          ctx.beginPath();
          ctx.roundRect(
            x + bw * 0.5,
            y + bw * 0.5,
            Math.max(0, r.width - bw),
            Math.max(0, r.height - bw),
            radii.map((rad) => Math.max(0, rad - bw * 0.5))
          );
          ctx.lineWidth = bw;
          ctx.strokeStyle = st.borderTopColor;
          ctx.stroke();
        }

        if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
          drawFittedMedia(ctx, el, el.naturalWidth, el.naturalHeight, x, y, r.width, r.height, radii, st);
          paintedNodes += 1;
        } else if (el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth > 0) {
          drawFittedMedia(ctx, el, el.videoWidth, el.videoHeight, x, y, r.width, r.height, radii, st);
          paintedNodes += 1;
        }

        drawTextNodes(ctx, el, st, hostRect, expandRect);
        ctx.restore();
      }
    }

    if (clipsOverflow && r.width > 0 && r.height > 0) {
      ctx.save();
      const x = r.left - hostRect.left;
      const y = r.top - hostRect.top;
      ctx.beginPath();
      ctx.roundRect(x, y, r.width, r.height, getRadii(st, r.width, r.height));
      ctx.clip();
      for (const child of el.children) {
        walk(child, alpha);
        if (paintedNodes >= MAX_NODES) break;
      }
      ctx.restore();
    } else {
      for (const child of el.children) {
        walk(child, alpha);
        if (paintedNodes >= MAX_NODES) break;
      }
    }
  };

  if (root) {
    walk(root, 1);
  }

  const landingCanvas = opts.landingWebglCanvas;
  if (landingCanvas instanceof HTMLCanvasElement && landingCanvas.width > 0 && landingCanvas.height > 0) {
    const lr = landingCanvas.getBoundingClientRect();
    if (lr.width > 0 && lr.height > 0) {
      const ix1 = Math.max(hostRect.left, lr.left);
      const iy1 = Math.max(hostRect.top, lr.top);
      const ix2 = Math.min(hostRect.right, lr.right);
      const iy2 = Math.min(hostRect.bottom, lr.bottom);
      if (ix2 > ix1 && iy2 > iy1) {
        const scaleX = landingCanvas.width / lr.width;
        const scaleY = landingCanvas.height / lr.height;
        const sx = (ix1 - lr.left) * scaleX;
        const sy = (iy1 - lr.top) * scaleY;
        const sw = (ix2 - ix1) * scaleX;
        const sh = (iy2 - iy1) * scaleY;
        const dx = ix1 - hostRect.left;
        const dy = iy1 - hostRect.top;
        const dw = ix2 - ix1;
        const dh = iy2 - iy1;
        try {
          ctx.drawImage(landingCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
        } catch {}
      }
    }
  }

  return true;
}

export function paintLensTrack(trackEl, backCanvas, frontCanvas, opts = {}) {
  if (!trackEl || !backCanvas || !frontCanvas) return false;
  const o = trackEl.getBoundingClientRect();
  if (o.width < 4 || o.height < 4) return false;

  const scale = opts.scale || 1;
  const cw = Math.max(2, Math.round(o.width * scale));
  const ch = Math.max(2, Math.round(o.height * scale));
  if (backCanvas.width !== cw || backCanvas.height !== ch) {
    backCanvas.width = cw;
    backCanvas.height = ch;
  }
  if (frontCanvas.width !== cw || frontCanvas.height !== ch) {
    frontCanvas.width = cw;
    frontCanvas.height = ch;
  }

  const backCtx = backCanvas.getContext("2d", { alpha: true });
  const frontCtx = frontCanvas.getContext("2d", { alpha: true });
  if (!backCtx || !frontCtx) return false;

  backCtx.setTransform(scale, 0, 0, scale, 0, 0);
  frontCtx.setTransform(scale, 0, 0, scale, 0, 0);
  backCtx.clearRect(0, 0, o.width, o.height);
  frontCtx.clearRect(0, 0, o.width, o.height);

  const idleColor = opts.idleColor || "#f4e6d0";
  const activeColor = opts.activeColor || "#2a1205";
  const onAssetLoaded = opts.onAssetLoaded || null;

  const walk = (el) => {
    if (!(el instanceof Element)) return;
    if (el instanceof HTMLCanvasElement || el.hasAttribute("data-glass-highlight")) return;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    const x = r.left - o.left;
    const y = r.top - o.top;

    if (el instanceof SVGSVGElement) {
      if (r.width >= 1 && r.height >= 1) {
        drawSvgElement(backCtx, el, idleColor, x, y, r.width, r.height, onAssetLoaded);
        drawSvgElement(frontCtx, el, activeColor, x, y, r.width, r.height, onAssetLoaded);
      }
      return;
    }

    for (const child of el.childNodes) {
      if (child instanceof Element) {
        walk(child);
      } else if (child.nodeType === 3 && child.textContent && child.textContent.trim()) {
        const range = document.createRange();
        range.selectNodeContents(child);
        const m = range.getBoundingClientRect();
        if (m.width < 1) continue;
        const raw = child.textContent.trim();
        const text = transformText(raw, st.textTransform);
        const fontStr = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
        for (const [ctx, color] of [
          [backCtx, idleColor],
          [frontCtx, activeColor]
        ]) {
          ctx.font = fontStr;
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          const mt = ctx.measureText(text);
          const ascent = mt.fontBoundingBoxAscent || parseFloat(st.fontSize) * 0.8 || 10;
          const descent = mt.fontBoundingBoxDescent || parseFloat(st.fontSize) * 0.2 || 2;
          ctx.fillStyle = color;
          ctx.fillText(text, m.left - o.left, m.top - o.top + (m.height - ascent - descent) * 0.5 + ascent);
        }
      }
    }
  };

  walk(trackEl);
  return true;
}
