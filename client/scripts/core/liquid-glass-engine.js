const SURFACE_SELECTOR = [
  "[data-glass-lens]",
  ".mb-header",
  ".mb-bottom-nav",
  ".order-toolbar",
  ".auth-card",
  ".set-panel",
  ".set-rail",
  ".acct-panel",
  ".branch-card",
  ".cart-summary",
  ".co-card",
  ".co-summary",
  ".co-mobile-bar",
  ".po-panel",
  ".po-order-card",
  ".po-lookup-card",
  ".mb-sheet",
  ".mb-toast",
  ".mb-btn--glass",
  ".mb-btn--primary",
  ".mb-btn--accent",
  ".mb-btn--secondary",
  ".mb-branch-pill",
  ".mb-util-tile--cart",
  ".mb-settings-btn"
].join(", ");

const CANVAS_CLASS = "mb-glass-rim-canvas";

const SPRINGS = {
  press: { omega: 16, zeta: 0.6 },
  hoverX: { omega: 17, zeta: 0.42 },
  hoverY: { omega: 12, zeta: 0.34 },
  glowRise: { omega: 48, zeta: 1 },
  glowFade: { omega: 6.5, zeta: 1 },
  spread: { omega: 5.5, zeta: 1 }
};

const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec2 uSize;
uniform vec2 uHalf;
uniform vec4 uCorners;
uniform vec2 uLightDir;
uniform vec4 uGlow;
uniform float uBevel;
uniform float uDevicePx;
uniform float uUnit;
uniform float uLightMix;
uniform float uHover;
uniform float uPress;
uniform float uIsDark;
uniform vec3 uTint;

out vec4 outColor;

float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float bodyRect(vec2 p, vec4 r) {
  float rad = p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z);
  return roundRect(p, uHalf, rad);
}

float heightField(vec2 p, float bevel) {
  float d = bodyRect(p, uCorners);
  float t = pow(clamp(-d / max(bevel, 1e-3), 1e-5, 1.0), 1.0 / 1.4);
  return sqrt(max(0.0, 1.0 - (1.0 - t) * (1.0 - t)));
}

vec4 over(vec4 top, vec4 bottom) {
  return top + bottom * (1.0 - top.a);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 center = uSize * 0.5;
  vec2 local = (px - center) / uUnit;
  float dist = bodyRect(local, uCorners);
  float aa = max(fwidth(dist), uDevicePx);
  float mask = 1.0 - smoothstep(-aa, aa, dist);
  if (mask <= 0.001) {
    outColor = vec4(0.0);
    return;
  }

  float bevel = max(uBevel, 2.0);
  float e = 1.25;
  float h = heightField(local, bevel);
  float hx = heightField(local + vec2(e, 0.0), bevel);
  float hy = heightField(local + vec2(0.0, e), bevel);
  vec2 grad = vec2(hx - h, hy - h) / e;
  vec3 normal = normalize(vec3(-grad * 42.0, 1.0));
  float depth = clamp(1.0 - h, 0.0, 1.0);

  float dx = bodyRect(local + vec2(e, 0.0), uCorners) - dist;
  float dy = bodyRect(local + vec2(0.0, e), uCorners) - dist;
  vec2 dir = normalize(vec2(dx, dy) + vec2(1e-6, 0.0));

  float edgeBand = bevel * 0.38;
  float edge = clamp(1.0 - smoothstep(0.0, edgeBand, -dist), 1e-5, 1.0);
  float rimW = max(uDevicePx * 1.1, 1.0);
  float rimLine = 1.0 - smoothstep(0.0, rimW * 1.6, abs(dist + rimW * 1.65));
  float outerHair = 1.0 - smoothstep(0.0, rimW * 1.15, abs(dist + rimW * 0.55));

  float up = clamp(-dir.y, 0.0, 1.0);
  float down = clamp(dir.y, 0.0, 1.0);
  float left = clamp(-dir.x, 0.0, 1.0);
  float right = clamp(dir.x, 0.0, 1.0);

  float ly = local.y;
  float ny = local.y / max(uHalf.y, 1.0);
  float nx = local.x / max(uHalf.x, 1.0);
  float fall = exp(-(ly / 30.0) * (ly / 30.0));
  float studio = right * right * fall * 0.9 + down * down * 0.22 + left * left * 0.55 + up * up * 0.62;
  float lightCos = dot(dir, uLightDir);
  float facing = clamp(lightCos, 0.0, 1.0);
  float away = clamp(-lightCos, 0.0, 1.0);
  float aimed = facing * facing * 0.92 + away * away * 0.55;
  float lean = uLightMix * 0.42;
  float rimDir = mix(studio, aimed, lean);
  float front = mix(max(right, up * 0.8), facing, lean);

  float fresnel = pow(clamp(1.0 - normal.z, 1e-5, 1.0), 6.0);
  float bevelSheen = pow(edge, 1.65) * (0.32 + 0.68 * rimDir);
  float dispBand = pow(edge, 2.05);
  float prismPhase = dot(dir, uLightDir) * 0.5 + 0.5;
  vec3 prism = mix(vec3(1.0, 0.86, 0.58), vec3(0.72, 0.90, 1.0), prismPhase);
  vec3 baseWhite = mix(vec3(1.0, 0.99, 0.97), vec3(1.0, 0.97, 0.91), uIsDark);

  float pressBoost = 1.0 + 0.28 * uHover + 0.42 * uPress;
  float bevelA = clamp(bevelSheen * mix(0.11, 0.16, uIsDark) * pressBoost, 0.0, 0.45);
  vec3 bevelCol = mix(prism, uTint, 0.22);

  float topSheen = (1.0 - smoothstep(-0.08, 0.72, ny)) * (1.0 - nx * 0.12) * pow(edge, 1.3);
  float topA = clamp(topSheen * mix(0.08, 0.13, uIsDark), 0.0, 0.35);

  float causticA = clamp(smoothstep(0.72, 0.98, depth) * down * 0.16 * pressBoost, 0.0, 0.42);
  vec3 causticCol = vec3(1.0, 0.92, 0.84);

  float fresnelA = clamp(fresnel * (0.14 + 0.34 * front) * (1.0 + 0.30 * uHover), 0.0, 0.60);
  float rimA = clamp(rimLine * (0.24 + 0.48 * rimDir) * pressBoost, 0.0, 0.82);
  vec3 rimCol = mix(baseWhite, prism, 0.32 * dispBand);
  float hairA = clamp(outerHair * mix(0.20, 0.30, uIsDark), 0.0, 0.55);

  vec4 col = vec4(bevelCol * bevelA, bevelA);
  col = over(vec4(baseWhite * topA, topA), col);
  col = over(vec4(causticCol * causticA, causticA), col);
  col = over(vec4(baseWhite * fresnelA, fresnelA), col);
  col = over(vec4(rimCol * rimA, rimA), col);
  col = over(vec4(baseWhite * hairA, hairA), col);

  if (uGlow.w > 0.001) {
    vec2 gd = (local - uGlow.xy) / max(uGlow.z, 1.0);
    float glowAt = uGlow.w * exp(-dot(gd, gd));
    float glowA = clamp(glowAt * (0.12 + 0.24 * edge), 0.0, 0.55);
    col = over(vec4(vec3(1.0, 0.98, 0.94) * glowA, glowA), col);
  }

  outColor = col * mask;
}
`;

const UNIFORM_NAMES = [
  "uSize",
  "uHalf",
  "uCorners",
  "uLightDir",
  "uGlow",
  "uBevel",
  "uDevicePx",
  "uUnit",
  "uLightMix",
  "uHover",
  "uPress",
  "uIsDark",
  "uTint"
];

let active = false;
let engineGen = 0;
let glState = null;
let glLost = false;
const surfaces = new Map();
let io = null;
let ro = null;
let mo = null;
let attrMo = null;
let rafId = 0;
let scanRafId = 0;
let lastFrameTime = 0;
let listenersAttached = false;
let hadLiquidTheme = false;
const internalRemovals = new WeakSet();
const mediaCleanup = [];

const pointer = {
  x: 0,
  y: 0,
  active: false,
  moved: false,
  mix: 0
};

function clamp(v, a = 0, b = 1) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function stepSpring(s, target, spec, dt) {
  const omega = spec.omega;
  const zeta = spec.zeta;
  const d = s.x - target;
  if (zeta > 0.9995) {
    const b = s.v + omega * d;
    const e = Math.exp(-omega * dt);
    s.x = target + (d + b * dt) * e;
    s.v = (s.v - omega * b * dt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (s.v + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);
    const x = (d * cos + b * sin) * e;
    s.x = target + x;
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }
  const scale = Math.max(1, Math.abs(target));
  const settled = Math.abs(s.x - target) < 5e-4 * scale && Math.abs(s.v) < 0.005 * scale;
  if (settled) {
    s.x = target;
    s.v = 0;
  }
  return !settled;
}

function matchesMedia(query) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return Boolean(window.matchMedia(query).matches);
  } catch {
    return false;
  }
}

function isLandingRoute() {
  if (typeof window === "undefined" || typeof document === "undefined") return true;
  const path = window.location.pathname;
  if (path === "/" || path === "/index.html") return true;
  if (document.documentElement?.dataset?.mbNamespace === "landing") return true;
  if (document.querySelector(".webgl canvas")) return true;
  return false;
}

function isThemeBlocked() {
  if (typeof document === "undefined") return true;
  const theme = document.documentElement?.dataset?.theme;
  if (theme !== undefined && theme !== "" && theme !== "liquid-glass") return true;
  if (hadLiquidTheme && theme !== "liquid-glass") return true;
  return false;
}

function canRunEngine() {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (glLost) return false;
  if (isThemeBlocked()) return false;
  if (isLandingRoute()) return false;
  if (document.documentElement?.dataset?.motionPref === "reduce") return false;
  if (matchesMedia("(prefers-reduced-motion: reduce)")) return false;
  if (matchesMedia("(prefers-reduced-transparency: reduce)")) return false;
  if (matchesMedia("(forced-colors: active)")) return false;
  return true;
}

function parseCornerRadius(val, w, h) {
  if (!val) return 0;
  const token = String(val).trim().split(/\s+/)[0];
  const num = parseFloat(token);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (token.endsWith("%")) return (Math.min(w, h) * num) / 100;
  return num;
}

function resolveColorRgba(css, probeCtx) {
  if (!probeCtx || !css || css === "transparent") return [0.96, 0.92, 0.86, 0];
  try {
    probeCtx.clearRect(0, 0, 1, 1);
    probeCtx.fillStyle = "rgba(0, 0, 0, 0)";
    probeCtx.fillStyle = css;
    probeCtx.fillRect(0, 0, 1, 1);
    const data = probeCtx.getImageData(0, 0, 1, 1).data;
    return [data[0] / 255, data[1] / 255, data[2] / 255, data[3] / 255];
  } catch {
    return [0.96, 0.92, 0.86, 0];
  }
}

function initSharedWebGL2() {
  if (glState) return glState;
  if (glLost) return null;
  const glCanvas = document.createElement("canvas");
  let gl = null;
  try {
    gl = glCanvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power"
    });
  } catch {
    gl = null;
  }
  if (!gl) return null;

  const compile = (type, source) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };

  const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    return null;
  }

  const vbo = gl.createBuffer();
  if (!vbo) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    return null;
  }

  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  const uniforms = new Map();
  for (const name of UNIFORM_NAMES) {
    uniforms.set(name, gl.getUniformLocation(program, name));
  }

  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext("2d", { willReadFrequently: true });

  const onContextLost = (ev) => {
    if (ev && typeof ev.preventDefault === "function") {
      ev.preventDefault();
    }
    glLost = true;
    destroyLiquidGlassEngine({ preserveLostFlag: true });
  };

  glCanvas.addEventListener("webglcontextlost", onContextLost, false);

  glState = {
    glCanvas,
    gl,
    vs,
    fs,
    program,
    vbo,
    uniforms,
    held: new Map(),
    probeCanvas,
    probeCtx,
    onContextLost
  };
  return glState;
}

function disposeSharedWebGL2() {
  if (!glState) return;
  const { glCanvas, gl, vs, fs, program, vbo, probeCanvas, onContextLost } = glState;
  glCanvas.removeEventListener("webglcontextlost", onContextLost, false);
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(null);
    gl.deleteBuffer(vbo);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    const loseExt = gl.getExtension("WEBGL_lose_context");
    if (loseExt && typeof loseExt.loseContext === "function") {
      loseExt.loseContext();
    }
  } catch {}
  glCanvas.width = 0;
  glCanvas.height = 0;
  probeCanvas.width = 0;
  probeCanvas.height = 0;
  glState = null;
}

function wake() {
  if (!active || rafId || !glState) return;
  if (typeof document !== "undefined" && document.hidden) return;
  rafId = window.requestAnimationFrame(tick);
}

function setUniform(state, name, a, b, c, d) {
  const h = state.held.get(name);
  const vb = b === undefined ? 0 : b;
  const vc = c === undefined ? 0 : c;
  const vd = d === undefined ? 0 : d;
  if (h && h[0] === a && h[1] === vb && h[2] === vc && h[3] === vd) return;
  if (!h) state.held.set(name, [a, vb, vc, vd]);
  else {
    h[0] = a;
    h[1] = vb;
    h[2] = vc;
    h[3] = vd;
  }
  const loc = state.uniforms.get(name);
  if (!loc) return;
  if (b === undefined) state.gl.uniform1f(loc, a);
  else if (c === undefined) state.gl.uniform2f(loc, a, b);
  else if (d === undefined) state.gl.uniform3f(loc, a, b, c);
  else state.gl.uniform4f(loc, a, b, c, d);
}

function measureSurface(surface) {
  const host = surface.host;
  const rect = host.getBoundingClientRect();
  const w = host.clientWidth || rect.width;
  const h = host.clientHeight || rect.height;
  surface.w = w;
  surface.h = h;
  surface.screenX = rect.left + rect.width * 0.5;
  surface.screenY = rect.top + rect.height * 0.5;
  surface.needsRect = false;

  if (!surface.needsStyle) return;
  surface.needsStyle = false;

  const st = window.getComputedStyle(host);
  const bt = parseFloat(st.borderTopWidth) || 0;
  const br = parseFloat(st.borderRightWidth) || 0;
  const bb = parseFloat(st.borderBottomWidth) || 0;
  const bl = parseFloat(st.borderLeftWidth) || 0;
  const maxR = Math.max(0, Math.min(w, h) * 0.5 - 0.5);
  const rTL = clamp(parseCornerRadius(st.borderTopLeftRadius, w, h) - Math.max(bt, bl) * 0.5, 0, maxR);
  const rTR = clamp(parseCornerRadius(st.borderTopRightRadius, w, h) - Math.max(bt, br) * 0.5, 0, maxR);
  const rBR = clamp(parseCornerRadius(st.borderBottomRightRadius, w, h) - Math.max(bb, br) * 0.5, 0, maxR);
  const rBL = clamp(parseCornerRadius(st.borderBottomLeftRadius, w, h) - Math.max(bb, bl) * 0.5, 0, maxR);
  surface.corners = [rTL, rTR, rBR, rBL];

  const bg = resolveColorRgba(st.backgroundColor, glState?.probeCtx || null);
  let r = bg[0];
  let g = bg[1];
  let b = bg[2];
  if (bg[3] < 0.35) {
    let anc = host.parentElement;
    while (anc) {
      const ast = window.getComputedStyle(anc);
      const abg = resolveColorRgba(ast.backgroundColor, glState?.probeCtx || null);
      if (abg[3] >= 0.35) {
        r = lerp(abg[0], bg[0], bg[3]);
        g = lerp(abg[1], bg[1], bg[3]);
        b = lerp(abg[2], bg[2], bg[3]);
        break;
      }
      anc = anc.parentElement;
    }
  }
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  surface.isDark = lum < 0.45 ? 1 : 0;
  surface.tint = surface.isDark ? [1, 0.96, 0.88] : [1, 0.99, 0.96];
}

function drawSurface(surface) {
  if (!glState || !surface.visible) return;
  if (surface.needsRect || surface.needsStyle) {
    measureSurface(surface);
  }
  const w = surface.w;
  const h = surface.h;
  if (w < 4 || h < 4) {
    if (surface.canvas.width > 0 && surface.canvas.height > 0) {
      surface.ctx.clearRect(0, 0, surface.canvas.width, surface.canvas.height);
    }
    surface.lastSig = "";
    return;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const devW = Math.max(2, Math.round(w * dpr));
  const devH = Math.max(2, Math.round(h * dpr));
  if (surface.canvas.width !== devW || surface.canvas.height !== devH) {
    surface.canvas.width = devW;
    surface.canvas.height = devH;
    surface.lastSig = "";
  }

  const sh = clamp(Math.min(w, h), 32, 108);
  const designUnit = sh / 120;
  const uUnit = designUnit * dpr;
  const halfX = Math.max((devW * 0.5) / uUnit, 0.5);
  const halfY = Math.max((devH * 0.5) / uUnit, 0.5);

  const c = surface.corners;
  const c0 = c[0] / designUnit;
  const c1 = c[1] / designUnit;
  const c2 = c[2] / designUnit;
  const c3 = c[3] / designUnit;
  const hasCorners = c0 > 0.5 || c1 > 0.5 || c2 > 0.5 || c3 > 0.5;

  const hoverAvg = clamp(0.5 * (surface.hoverX.x + surface.hoverY.x), 0, 1.4);
  const pressAmt = clamp(surface.press.x, 0, 1.2);
  const baseBevel = hasCorners ? lerp(38, 52, pressAmt) : lerp(22, 32, pressAmt);
  const bevel = baseBevel * (1 + 0.08 * hoverAvg);

  const dx = pointer.x - surface.screenX;
  const dy = pointer.y - surface.screenY;
  const distPtr = Math.hypot(dx, dy);
  const lightMix = pointer.mix;
  const aim = lightMix > 0.002 && distPtr > 0.5
    ? (Math.round(Math.atan2(dy, dx) * (360 / Math.PI)) * Math.PI) / 360
    : -Math.PI * 0.5;
  const lx = Math.cos(aim);
  const ly = Math.sin(aim);

  const glowLevel = clamp(surface.glow.x, 0, 1.4);
  const glowReach = sh * (1.2 + 1.8 * clamp(surface.spread.x, 0, 1)) / designUnit;
  const glowX = surface.glowX / designUnit;
  const glowY = surface.glowY / designUnit;

  const sig = [
    devW,
    devH,
    uUnit.toFixed(4),
    c0.toFixed(2),
    c1.toFixed(2),
    c2.toFixed(2),
    c3.toFixed(2),
    lx.toFixed(4),
    ly.toFixed(4),
    lightMix.toFixed(3),
    hoverAvg.toFixed(3),
    pressAmt.toFixed(3),
    glowLevel.toFixed(3),
    glowReach.toFixed(1),
    glowX.toFixed(1),
    glowY.toFixed(1),
    surface.isDark
  ].join("|");

  if (!surface.dirty && sig === surface.lastSig) return;
  surface.lastSig = sig;
  surface.dirty = false;

  const { glCanvas, gl } = glState;
  if (glCanvas.width < devW || glCanvas.height < devH) {
    glCanvas.width = Math.max(glCanvas.width, devW);
    glCanvas.height = Math.max(glCanvas.height, devH);
  }

  gl.viewport(0, 0, devW, devH);
  setUniform(glState, "uSize", devW, devH);
  setUniform(glState, "uHalf", halfX, halfY);
  setUniform(glState, "uCorners", c0, c1, c2, c3);
  setUniform(glState, "uLightDir", lx, ly);
  setUniform(glState, "uGlow", glowX, glowY, glowReach, glowLevel);
  setUniform(glState, "uBevel", bevel);
  setUniform(glState, "uDevicePx", 1 / uUnit);
  setUniform(glState, "uUnit", uUnit);
  setUniform(glState, "uLightMix", lightMix);
  setUniform(glState, "uHover", hoverAvg);
  setUniform(glState, "uPress", pressAmt);
  setUniform(glState, "uIsDark", surface.isDark);
  setUniform(glState, "uTint", surface.tint[0], surface.tint[1], surface.tint[2]);

  gl.drawArrays(gl.TRIANGLES, 0, 3);

  surface.ctx.clearRect(0, 0, devW, devH);
  surface.ctx.drawImage(glCanvas, 0, glCanvas.height - devH, devW, devH, 0, 0, devW, devH);
}

function tick(now) {
  rafId = 0;
  if (!active || !glState) return;
  if (!canRunEngine()) {
    destroyLiquidGlassEngine();
    return;
  }

  const dt = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 1 / 30) : 1 / 60;
  lastFrameTime = now;

  const targetMix = pointer.active ? 1 : 0;
  const prevMix = pointer.mix;
  pointer.mix += (targetMix - pointer.mix) * Math.min(1, dt * 6);
  if (Math.abs(pointer.mix - targetMix) < 0.002) pointer.mix = targetMix;
  const pointerChanged = pointer.moved || pointer.mix !== prevMix;
  pointer.moved = false;

  let running = pointer.mix !== targetMix;

  for (const surface of surfaces.values()) {
    if (!surface.host.isConnected) continue;
    const hTarget = surface.hovered ? 1 : 0;
    const pTarget = surface.pressed ? 1 : 0;
    const mHX = stepSpring(surface.hoverX, hTarget, SPRINGS.hoverX, dt);
    const mHY = stepSpring(surface.hoverY, hTarget, SPRINGS.hoverY, dt);
    const mP = stepSpring(surface.press, pTarget, SPRINGS.press, dt);

    const glowActive = surface.pressed || surface.glowHold > 0;
    if (surface.glowHold > 0) {
      surface.glowHold = Math.max(0, surface.glowHold - dt);
      running = true;
    }
    const gTarget = glowActive ? 1 : 0;
    const mG = stepSpring(
      surface.glow,
      gTarget,
      glowActive ? SPRINGS.glowRise : SPRINGS.glowFade,
      dt
    );
    const sTarget = glowActive || surface.glow.x > 0.004 ? 1 : 0;
    const mS = stepSpring(surface.spread, sTarget, SPRINGS.spread, dt);

    const moving = mHX || mHY || mP || mG || (mS && surface.glow.x > 0.004);
    if (moving) running = true;

    if (!surface.visible) continue;
    if (moving || pointerChanged || surface.dirty) {
      if (moving) surface.dirty = true;
      drawSurface(surface);
    }
  }

  if (running) {
    wake();
  } else {
    lastFrameTime = 0;
  }
}

function attachSurface(host) {
  if (!(host instanceof HTMLElement)) return false;
  if (host.classList.contains(CANVAS_CLASS)) return false;
  if (surfaces.has(host)) {
    const existing = surfaces.get(host);
    if (existing.canvas.parentElement === host) return false;
    detachSurface(host);
  }

  const st = window.getComputedStyle(host);
  let setPos = false;
  if (st.position === "static") {
    host.style.position = "relative";
    host.dataset.mbGlassPos = "1";
    setPos = true;
  }

  const canvas = document.createElement("canvas");
  canvas.className = CANVAS_CLASS;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.zIndex = "0";
  canvas.style.pointerEvents = "none";
  canvas.style.borderRadius = "inherit";
  canvas.style.display = "block";

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    if (setPos) {
      host.style.position = "";
      delete host.dataset.mbGlassPos;
    }
    return false;
  }

  host.prepend(canvas);
  host.dataset.mbGlassActive = "1";

  const surface = {
    host,
    canvas,
    ctx,
    visible: false,
    dirty: true,
    needsRect: true,
    needsStyle: true,
    hovered: false,
    pressed: false,
    hoverX: { x: 0, v: 0 },
    hoverY: { x: 0, v: 0 },
    press: { x: 0, v: 0 },
    glow: { x: 0, v: 0 },
    spread: { x: 0, v: 0 },
    glowHold: 0,
    glowX: 0,
    glowY: 0,
    w: 0,
    h: 0,
    screenX: 0,
    screenY: 0,
    corners: [0, 0, 0, 0],
    isDark: 0,
    tint: [1, 0.99, 0.96],
    lastSig: "",
    cleanupListeners: null
  };

  const onEnter = (e) => {
    if (e.pointerType !== "mouse") return;
    surface.hovered = true;
    surface.dirty = true;
    wake();
  };

  const onLeave = () => {
    surface.hovered = false;
    surface.pressed = false;
    surface.dirty = true;
    wake();
  };

  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const rect = host.getBoundingClientRect();
    surface.glowX = clamp(e.clientX - (rect.left + rect.width * 0.5), -rect.width * 0.5, rect.width * 0.5);
    surface.glowY = clamp(e.clientY - (rect.top + rect.height * 0.5), -rect.height * 0.5, rect.height * 0.5);
    surface.glow.x = 0.08;
    surface.spread.x = 0;
    surface.spread.v = 0;
    surface.glowHold = 0.18;
    surface.pressed = true;
    surface.dirty = true;
    wake();
  };

  const onUp = () => {
    if (!surface.pressed) return;
    surface.pressed = false;
    surface.dirty = true;
    wake();
  };

  const onKeyDown = (e) => {
    if ((e.key !== " " && e.key !== "Enter") || e.repeat) return;
    surface.glowX = 0;
    surface.glowY = 0;
    surface.glow.x = 0.08;
    surface.spread.x = 0;
    surface.spread.v = 0;
    surface.glowHold = 0.16;
    surface.pressed = true;
    surface.dirty = true;
    wake();
  };

  const onKeyUp = (e) => {
    if (e.key !== " " && e.key !== "Enter") return;
    onUp();
  };

  host.addEventListener("pointerenter", onEnter, { passive: true });
  host.addEventListener("pointerleave", onLeave, { passive: true });
  host.addEventListener("pointerdown", onDown, { passive: true });
  host.addEventListener("pointerup", onUp, { passive: true });
  host.addEventListener("pointercancel", onUp, { passive: true });
  host.addEventListener("keydown", onKeyDown, { passive: true });
  host.addEventListener("keyup", onKeyUp, { passive: true });
  host.addEventListener("blur", onUp, { passive: true });

  surface.cleanupListeners = () => {
    host.removeEventListener("pointerenter", onEnter);
    host.removeEventListener("pointerleave", onLeave);
    host.removeEventListener("pointerdown", onDown);
    host.removeEventListener("pointerup", onUp);
    host.removeEventListener("pointercancel", onUp);
    host.removeEventListener("keydown", onKeyDown);
    host.removeEventListener("keyup", onKeyUp);
    host.removeEventListener("blur", onUp);
  };

  surfaces.set(host, surface);
  if (io) io.observe(host);
  if (ro) ro.observe(host);

  const rect = host.getBoundingClientRect();
  if (
    rect.width >= 4 &&
    rect.height >= 4 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  ) {
    surface.visible = true;
    surface.dirty = true;
  }

  return true;
}

function detachSurface(host) {
  const surface = surfaces.get(host);
  if (!surface) return;
  surfaces.delete(host);
  if (io) {
    try {
      io.unobserve(host);
    } catch {}
  }
  if (ro) {
    try {
      ro.unobserve(host);
    } catch {}
  }
  if (surface.cleanupListeners) {
    surface.cleanupListeners();
  }
  internalRemovals.add(surface.canvas);
  surface.canvas.width = 0;
  surface.canvas.height = 0;
  if (surface.canvas.parentElement) {
    surface.canvas.remove();
  }
  if (host.dataset.mbGlassPos === "1") {
    host.style.position = "";
    delete host.dataset.mbGlassPos;
  }
  delete host.dataset.mbGlassActive;
}

function pruneDisconnected() {
  for (const [host, surface] of surfaces.entries()) {
    if (!host.isConnected || surface.canvas.parentElement !== host) {
      detachSurface(host);
    }
  }
}

function collectTargets(rootEl) {
  const fallbackRoot = typeof document !== "undefined" ? document : null;
  const targetRoot = rootEl && typeof rootEl.querySelectorAll === "function" ? rootEl : fallbackRoot;
  if (!targetRoot) return [];
  const list = [];
  if (typeof Element !== "undefined" && targetRoot instanceof Element && targetRoot.matches(SURFACE_SELECTOR)) {
    list.push(targetRoot);
  }
  for (const el of targetRoot.querySelectorAll(SURFACE_SELECTOR)) {
    list.push(el);
  }
  return list;
}

function scheduleScan() {
  if (!active || scanRafId) return;
  const myGen = engineGen;
  scanRafId = window.requestAnimationFrame(() => {
    scanRafId = 0;
    if (!active || myGen !== engineGen) return;
    refreshLiquidGlassSurfaces(document);
  });
}

function onPointerMoveWindow(e) {
  if (!active || e.pointerType !== "mouse") return;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  pointer.active = true;
  pointer.moved = true;
  wake();
}

function onPointerLeaveDoc() {
  if (!active) return;
  pointer.active = false;
  pointer.moved = true;
  wake();
}

function onWindowScroll() {
  if (!active || !pointer.active || pointer.mix <= 0.002) return;
  let anyVisible = false;
  for (const surface of surfaces.values()) {
    if (!surface.visible) continue;
    surface.needsRect = true;
    surface.dirty = true;
    anyVisible = true;
  }
  if (anyVisible) wake();
}

function onWindowResize() {
  if (!active) return;
  for (const surface of surfaces.values()) {
    surface.needsRect = true;
    surface.needsStyle = true;
    surface.dirty = true;
  }
  wake();
}

function onVisibilityChange() {
  if (!active) return;
  if (document.hidden) {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameTime = 0;
  } else {
    for (const surface of surfaces.values()) {
      if (surface.visible) surface.dirty = true;
    }
    wake();
  }
}

function attachGlobalObservers() {
  if (!io) {
    io = new IntersectionObserver((entries) => {
      let any = false;
      for (const entry of entries) {
        const surface = surfaces.get(entry.target);
        if (!surface) continue;
        surface.visible = entry.isIntersecting;
        if (entry.isIntersecting) {
          surface.needsRect = true;
          surface.dirty = true;
          any = true;
        }
      }
      if (any) wake();
    });
  }

  if (!ro) {
    ro = new ResizeObserver((entries) => {
      let any = false;
      for (const entry of entries) {
        const surface = surfaces.get(entry.target);
        if (!surface) continue;
        surface.needsRect = true;
        surface.needsStyle = true;
        surface.dirty = true;
        any = true;
      }
      if (any) wake();
    });
  }

  if (!mo && document.body) {
    mo = new MutationObserver((mutations) => {
      let needsScan = false;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof Element && !node.classList.contains(CANVAS_CLASS)) {
            needsScan = true;
            break;
          }
        }
        if (needsScan) break;
        for (const node of m.removedNodes) {
          if (node instanceof Element && !internalRemovals.has(node)) {
            needsScan = true;
            break;
          }
        }
        if (needsScan) break;
      }
      if (needsScan) scheduleScan();
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (!attrMo && document.documentElement) {
    attrMo = new MutationObserver(() => {
      if (!canRunEngine()) {
        destroyLiquidGlassEngine();
      } else {
        for (const surface of surfaces.values()) {
          surface.needsStyle = true;
          surface.dirty = true;
        }
        wake();
      }
    });
    attrMo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-motion-pref", "data-mb-namespace", "class"]
    });
  }

  if (!listenersAttached) {
    listenersAttached = true;
    window.addEventListener("pointermove", onPointerMoveWindow, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeaveDoc, { passive: true });
    window.addEventListener("scroll", onWindowScroll, { passive: true, capture: true });
    window.addEventListener("resize", onWindowResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange, { passive: true });

    const guardQueries = [
      "(prefers-reduced-motion: reduce)",
      "(prefers-reduced-transparency: reduce)",
      "(forced-colors: active)"
    ];
    for (const q of guardQueries) {
      if (typeof window.matchMedia !== "function") continue;
      const mq = window.matchMedia(q);
      const handler = () => {
        if (!canRunEngine()) {
          destroyLiquidGlassEngine();
        }
      };
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", handler);
        mediaCleanup.push(() => mq.removeEventListener("change", handler));
      } else if (typeof mq.addListener === "function") {
        mq.addListener(handler);
        mediaCleanup.push(() => mq.removeListener(handler));
      }
    }
  }
}

export function initLiquidGlassEngine(rootEl = typeof document !== "undefined" ? document : null) {
  if (typeof document !== "undefined" && document.documentElement?.dataset?.theme === "liquid-glass") {
    hadLiquidTheme = true;
  }

  if (!canRunEngine()) {
    if (active) destroyLiquidGlassEngine();
    return false;
  }

  if (!active) {
    const state = initSharedWebGL2();
    if (!state) return false;
    active = true;
    engineGen += 1;
    attachGlobalObservers();
  }

  refreshLiquidGlassSurfaces(rootEl);
  return true;
}

export function refreshLiquidGlassSurfaces(rootEl = typeof document !== "undefined" ? document : null) {
  if (!canRunEngine()) {
    if (active) destroyLiquidGlassEngine();
    return 0;
  }

  if (!active) {
    if (!initLiquidGlassEngine(rootEl)) return 0;
  }

  pruneDisconnected();
  let added = 0;
  const targets = collectTargets(rootEl);
  for (const el of targets) {
    if (attachSurface(el)) added += 1;
  }

  if (typeof document !== "undefined" && rootEl !== document) {
    for (const el of collectTargets(document)) {
      if (attachSurface(el)) added += 1;
    }
  }

  if (added > 0 || surfaces.size > 0) {
    for (const surface of surfaces.values()) {
      surface.needsRect = true;
      surface.needsStyle = true;
      surface.dirty = true;
    }
    wake();
  }

  return surfaces.size;
}

export function destroyLiquidGlassEngine(options = {}) {
  const preserveLostFlag = Boolean(options && options.preserveLostFlag);
  active = false;
  hadLiquidTheme = false;
  engineGen += 1;

  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (scanRafId) {
    window.cancelAnimationFrame(scanRafId);
    scanRafId = 0;
  }
  lastFrameTime = 0;

  for (const host of Array.from(surfaces.keys())) {
    detachSurface(host);
  }
  surfaces.clear();

  if (io) {
    io.disconnect();
    io = null;
  }
  if (ro) {
    ro.disconnect();
    ro = null;
  }
  if (mo) {
    mo.disconnect();
    mo = null;
  }
  if (attrMo) {
    attrMo.disconnect();
    attrMo = null;
  }

  if (listenersAttached) {
    listenersAttached = false;
    window.removeEventListener("pointermove", onPointerMoveWindow);
    document.documentElement.removeEventListener("pointerleave", onPointerLeaveDoc);
    window.removeEventListener("scroll", onWindowScroll, { capture: true });
    window.removeEventListener("resize", onWindowResize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  while (mediaCleanup.length > 0) {
    const fn = mediaCleanup.pop();
    try {
      fn();
    } catch {}
  }

  pointer.active = false;
  pointer.moved = false;
  pointer.mix = 0;

  disposeSharedWebGL2();
  if (!preserveLostFlag) {
    glLost = false;
  }
}
