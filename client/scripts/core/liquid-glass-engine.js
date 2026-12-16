import { captureBackdropBehind } from "./dom-backdrop.js";

const SURFACE_SELECTOR = [
  "[data-glass-lens]",
  ".mb-header",
  ".mb-bottom-nav",
  ".order-toolbar",
  ".auth-card",
  ".set-sheet",
  ".set-jump",
  ".set-panel",
  ".set-rail",
  ".acct-panel",
  ".branch-card",
  ".cart-line",
  ".cart-summary",
  ".co-card",
  ".co-summary",
  ".co-mobile-bar",
  ".po-panel",
  ".po-order-card",
  ".po-lookup-card",
  ".mb-sheet"
].join(", ");

const CANVAS_CLASS = "mb-glass-canvas";
const LENS_CANVAS_CLASS = "mb-glass-lens-canvas";

const SPRINGS = {
  press: { omega: 18, zeta: 0.65 },
  hover: { omega: 16, zeta: 0.55 },
  glowRise: { omega: 42, zeta: 1 },
  glowFade: { omega: 7, zeta: 1 },
  lensX: { omega: 22, zeta: 0.72 },
  lensW: { omega: 24, zeta: 0.78 },
  lensSwell: { omega: 20, zeta: 0.68 },
  lensFrost: { omega: 14, zeta: 0.92 }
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
uniform vec2 uCenter;
uniform vec2 uHalf;
uniform vec4 uCorners;
uniform vec4 uFieldCorners;
uniform vec2 uLightDir;
uniform vec4 uGlow;
uniform vec4 uBezel;
uniform float uBezelShine;
uniform float uBevel;
uniform float uDevicePx;
uniform float uUnit;
uniform float uLightMix;
uniform float uHover;
uniform float uPress;
uniform float uIsDark;
uniform float uMode;
uniform float uFrost;
uniform float uFrostBlur;
uniform float uRefract;
uniform float uMag;
uniform float uDisp;
uniform float uBendCurve;
uniform float uSaturation;
uniform vec3 uTint;
uniform float uTintAlpha;
uniform vec3 uSurface;
uniform float uBackSkip;
uniform sampler2D uBack;

out vec4 outColor;

vec2 toUv(vec2 d) {
  vec2 q = d * uUnit;
  return clamp(vec2(q.x / uSize.x, 1.0 - q.y / uSize.y), vec2(0.001), vec2(0.999));
}

vec3 sampleBack(vec2 st, float lod) {
  vec4 c = textureLod(uBack, st, max(lod - uBackSkip, 0.0));
  return c.rgb + (1.0 - c.a) * uSurface;
}

vec3 frostedSample(vec2 p, float sigma) {
  float lod = max(log2(max(sigma * 0.75 * uUnit, 1.0)) - 0.35, 0.0);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 16; i++) {
    float f = float(i) + 0.5;
    float r = sqrt(f / 16.0) * 2.2 * sigma;
    float a = f * 2.39996323;
    float w = exp(-0.5 * r * r / max(sigma * sigma, 1e-3));
    sum += sampleBack(toUv(p + r * vec2(cos(a), sin(a))), lod) * w;
    total += w;
  }
  return sum / max(total, 1e-4);
}

vec3 bentSample(vec2 p, vec2 bend, float split, float lod) {
  return vec3(
    sampleBack(toUv(p + bend * (1.0 + split)), lod).r,
    sampleBack(toUv(p + bend), lod).g,
    sampleBack(toUv(p + bend * (1.0 - split)), lod).b
  );
}

float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float bodyRect(vec2 p, vec4 r) {
  float rad = p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z);
  return roundRect(p, uHalf, rad);
}

float fieldRect(vec2 p) {
  float rad = p.x < 0.0 ? (p.y < 0.0 ? uFieldCorners.x : uFieldCorners.w) : (p.y < 0.0 ? uFieldCorners.y : uFieldCorners.z);
  return roundRect(p, uHalf, rad);
}

float heightField(vec2 p, float bevel) {
  float d = bodyRect(p, uCorners);
  float t = pow(clamp(-d / max(bevel, 1e-3), 1e-5, 1.0), 1.0 / 1.4);
  return sqrt(max(0.0, 1.0 - (1.0 - t) * (1.0 - t)));
}

float dimFactor(float k) {
  return pow(clamp(k, 0.0, 1.0), 1.0 / 2.2);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 local = px / uUnit - uCenter;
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
  vec2 grad = vec2(
    heightField(local + vec2(e, 0.0), bevel) - h,
    heightField(local + vec2(0.0, e), bevel) - h
  ) / e;
  vec3 normal = normalize(vec3(-grad * 40.0, 1.0));
  float depth = clamp(1.0 - h, 0.0, 1.0);
  vec2 dir = normalize(vec2(
    bodyRect(local + vec2(e, 0.0), uCorners) - dist,
    bodyRect(local + vec2(0.0, e), uCorners) - dist
  ) + vec2(1e-6, 0.0));

  vec3 glass;
  if (uMode < 0.5) {
    float fd = fieldRect(local);
    vec2 way = normalize(vec2(
      fieldRect(local + vec2(e, 0.0)) - fd,
      fieldRect(local + vec2(0.0, e)) - fd
    ) + vec2(1e-6, 0.0));
    float x = clamp(-dist / max(uBezel.x, 1e-3), 0.0, 1.0);
    float pull = uBezel.y * (1.0 - sqrt(max(0.0, (2.0 - x) * x)));
    vec2 base = uCenter + local / max(uBezel.z, 0.5) - way * pull;
    vec2 spread = way * pull * uBezel.w;
    bool split = dot(spread, spread) * uUnit * uUnit >= 0.04;

    vec3 sharp;
    if (split) {
      float wide = max(log2(max(length(spread) * uUnit / 3.0, 1.0)), 0.0);
      vec3 a = sampleBack(toUv(base + spread), wide);
      vec3 b = sampleBack(toUv(base + spread * 0.6667), wide);
      vec3 c = sampleBack(toUv(base + spread * 0.3333), wide);
      vec3 d = sampleBack(toUv(base), wide);
      vec3 f = sampleBack(toUv(base - spread * 0.3333), wide);
      vec3 g = sampleBack(toUv(base - spread * 0.6667), wide);
      vec3 k = sampleBack(toUv(base - spread), wide);
      sharp = vec3(
        (a.r + b.r * 0.6667 + c.r * 0.3333) * 0.5,
        (b.g * 0.3333 + c.g * 0.6667 + d.g + f.g * 0.6667 + g.g * 0.3333) / 3.0,
        (f.b * 0.3333 + g.b * 0.6667 + k.b) * 0.5
      );
    } else {
      sharp = sampleBack(toUv(base), 0.0);
    }

    if (uFrostBlur > 0.2) {
      vec3 soft = frostedSample(base, uFrostBlur);
      float rimClear = smoothstep(0.0, uBezel.x * 1.15, -dist);
      glass = mix(sharp, soft, rimClear * 0.72);
    } else {
      glass = sharp;
    }

    if (uSaturation != 1.0) {
      float luma = dot(glass, vec3(0.2126, 0.7152, 0.0722));
      glass = max(mix(vec3(luma), glass, uSaturation), 0.0);
    }

    float rimClearTint = 1.0 - (1.0 - smoothstep(0.0, uBezel.x * 0.9, -dist)) * 0.45;
    glass = mix(glass, uTint, clamp(uTintAlpha * rimClearTint, 0.0, mix(0.86, 0.91, uIsDark)));
  } else {
    float edgeBand = clamp(1.0 - smoothstep(0.0, bevel * 0.55, -dist), 0.0, 1.0);
    vec2 magnified = local / (uMag * h + 1.0);
    vec2 bend = -dir * uRefract * pow(edgeBand, uBendCurve);
    float split = uDisp * 0.42;
    float lod = max(mix(0.0, 1.1, pow(edgeBand, 1.3)), 0.0);
    glass = bentSample(uCenter + magnified, bend, split, lod);
    if (uSaturation != 1.0) {
      float luma = dot(glass, vec3(0.2126, 0.7152, 0.0722));
      glass = max(mix(vec3(luma), glass, uSaturation), 0.0);
    }
    float lensTintMix = mix(uTintAlpha * 0.76, uTintAlpha, clamp(uFrost, 0.0, 1.0));
    float bevelClear = 1.0 - edgeBand * 0.26;
    glass = mix(glass, uTint, clamp(lensTintMix * bevelClear, 0.52, 0.92));
  }

  float up = clamp(-dir.y, 0.0, 1.0);
  float down = clamp(dir.y, 0.0, 1.0);
  float left = clamp(-dir.x, 0.0, 1.0);
  float right = clamp(dir.x, 0.0, 1.0);

  float innerBand = smoothstep(bevel * -0.18, bevel * -0.02, dist);
  float innerAmt = mix(0.032, 0.045, uIsDark);
  glass *= dimFactor(1.0 - innerBand * (up * 0.7 + left * 0.5 + right * 0.25 + down * 0.15) * innerAmt);

  float fresnel = pow(clamp(1.0 - normal.z, 1e-5, 1.0), 6.0);
  float lightCos = dot(dir, uLightDir);
  float facing = clamp(lightCos, 0.0, 1.0);
  float rimW = max(uDevicePx * 1.1, 1.0);
  float rimLine = 1.0 - smoothstep(0.0, rimW * 1.45, abs(dist + rimW * 1.25));
  float rimDir = mix(up * 0.58 + left * 0.42 + right * 0.36 + down * 0.18, facing * 0.85 + 0.15, uLightMix * 0.45);
  float pressBoost = 1.0 + 0.22 * uHover + 0.34 * uPress;

  vec3 specCol = mix(vec3(1.0, 0.99, 0.96), vec3(1.0, 0.95, 0.86), uIsDark);
  glass += specCol * (rimLine * rimDir * mix(0.22, 0.28, uIsDark) + fresnel * mix(0.10, 0.16, uIsDark)) * pressBoost;
  glass += vec3(1.0, 0.93, 0.82) * smoothstep(0.75, 0.98, depth) * down * mix(0.05, 0.09, uIsDark);

  if (uBezelShine > 0.0) {
    float toLight = abs(dir.x + dir.y);
    float along = max(-dist, 0.0) / max(1.22 * uDevicePx * sqrt(max(1.0, toLight)), 1e-4);
    if (along < 1.0) {
      glass = mix(glass, vec3(1.0), clamp(uBezelShine * pow(min(1.0, toLight), 1.5) * (1.0 - pow(along, 1.5)) * pressBoost, 0.0, 0.72));
    }
  }

  if (uGlow.w > 0.002) {
    vec2 gd = (local - uGlow.xy) / max(uGlow.z, 1.0);
    float glowAt = uGlow.w * exp(-dot(gd, gd));
    glass = mix(glass, vec3(1.0, 0.97, 0.90), clamp(glowAt * 0.22, 0.0, 0.32));
  }

  outColor = vec4(clamp(glass, 0.0, 1.0), 1.0) * mask;
}
`;

const UNIFORM_NAMES = [
  "uSize",
  "uCenter",
  "uHalf",
  "uCorners",
  "uFieldCorners",
  "uLightDir",
  "uGlow",
  "uBezel",
  "uBezelShine",
  "uBevel",
  "uDevicePx",
  "uUnit",
  "uLightMix",
  "uHover",
  "uPress",
  "uIsDark",
  "uMode",
  "uFrost",
  "uFrostBlur",
  "uRefract",
  "uMag",
  "uDisp",
  "uBendCurve",
  "uSaturation",
  "uTint",
  "uTintAlpha",
  "uSurface",
  "uBackSkip",
  "uBack"
];

let active = false;
let transitionPaused = false;
let glState = null;
let glLost = false;
let circuitBroken = false;
const contextLossTimestamps = [];
const surfaces = new Map();
let lensController = null;
let fallbackDockCanvas = null;
let io = null;
let ro = null;
let mo = null;
let attrMo = null;
let rafId = 0;
let scanRafId = 0;
let scrollDebounceId = 0;
let lastFrameTime = 0;
let lastBackdropTick = 0;
let listenersAttached = false;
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

function isReducedMotionPref() {
  if (document.documentElement?.dataset?.motionPref === "reduce") return true;
  return matchesMedia("(prefers-reduced-motion: reduce)");
}

function isLandingRoute() {
  if (typeof document !== "undefined" && document.documentElement?.dataset?.mbNamespace === "landing") {
    return true;
  }
  if (typeof window !== "undefined") {
    try {
      const p = window.location.pathname || "";
      if (p === "/" || p === "/index.html") return true;
    } catch {}
  }
  return false;
}

function canRunEngine({ allowTempLoss = false } = {}) {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (circuitBroken) return false;
  if (!allowTempLoss && glLost) return false;
  if (document.documentElement?.dataset?.theme !== "liquid-glass") return false;
  if (isLandingRoute()) return false;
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
  return Math.min(num, w * 0.5, h * 0.5);
}

function isSmokedGlassHost(host) {
  if (host.dataset.glassMaterial === "smoked") return true;
  return (
    host.classList.contains("mb-bottom-nav") ||
    host.classList.contains("cart-summary") ||
    host.classList.contains("co-summary") ||
    host.classList.contains("po-lookup-card") ||
    host.classList.contains("po-order-card--active")
  );
}

function getFallbackDockCanvas() {
  if (fallbackDockCanvas) return fallbackDockCanvas;
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#220f06";
    ctx.fillRect(0, 0, 4, 4);
  }
  fallbackDockCanvas = c;
  return c;
}

function buildGlProgramState(gl) {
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

  const backTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, backTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([246, 230, 200, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform1i(uniforms.get("uBack"), 0);

  return { vs, fs, program, vbo, uniforms, backTex };
}

function clearLensItemOverlap(ctrl) {
  if (!ctrl || !ctrl.trackEl) return;
  for (const el of ctrl.trackEl.querySelectorAll(".mb-bottom-nav__item")) {
    el.classList.remove("is-lens-under");
    el.style.removeProperty("--lens-hit");
  }
}

function degradeGlassVisually() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastFrameTime = 0;
  if (typeof document !== "undefined") {
    document.documentElement?.classList?.remove("mb-glass-webgl");
  }
  for (const surface of surfaces.values()) {
    delete surface.host.dataset.mbGlassActive;
    surface.canvas.style.display = "none";
    try {
      surface.ctx.clearRect(0, 0, surface.canvas.width, surface.canvas.height);
    } catch {}
    surface.canvas.width = 0;
    surface.canvas.height = 0;
  }
  if (lensController) {
    delete lensController.navEl.dataset.glassLensReady;
    lensController.canvas.style.display = "none";
    clearLensItemOverlap(lensController);
    try {
      lensController.ctx.clearRect(0, 0, lensController.canvas.width, lensController.canvas.height);
    } catch {}
    lensController.canvas.width = 0;
    lensController.canvas.height = 0;
  }
}

function initSharedWebGL2() {
  if (glState) return glState;
  if (circuitBroken || glLost) return null;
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

  const res = buildGlProgramState(gl);
  if (!res) return null;

  const onContextLost = (ev) => {
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    glLost = true;
    const now = Date.now();
    while (contextLossTimestamps.length && now - contextLossTimestamps[0] > 60000) {
      contextLossTimestamps.shift();
    }
    contextLossTimestamps.push(now);
    degradeGlassVisually();
    if (contextLossTimestamps.length >= 3) {
      circuitBroken = true;
      destroyLiquidGlassEngine({ preserveLostFlag: true });
    }
  };

  const onContextRestored = () => {
    if (circuitBroken || !active || !glState || !canRunEngine({ allowTempLoss: true })) return;
    const rebuilt = buildGlProgramState(glState.gl);
    if (!rebuilt) {
      circuitBroken = true;
      destroyLiquidGlassEngine({ preserveLostFlag: true });
      return;
    }
    glState.vs = rebuilt.vs;
    glState.fs = rebuilt.fs;
    glState.program = rebuilt.program;
    glState.vbo = rebuilt.vbo;
    glState.uniforms = rebuilt.uniforms;
    glState.backTex = rebuilt.backTex;
    glLost = false;
    document.documentElement?.classList?.add("mb-glass-webgl");
    for (const surface of surfaces.values()) {
      surface.needsRect = true;
      surface.needsStyle = true;
      surface.backdropDirty = true;
      surface.dirty = true;
    }
    if (lensController) {
      lensController.lensDirty = true;
    }
    wake();
  };

  glCanvas.addEventListener("webglcontextlost", onContextLost, false);
  glCanvas.addEventListener("webglcontextrestored", onContextRestored, false);

  glState = {
    glCanvas,
    gl,
    vs: res.vs,
    fs: res.fs,
    program: res.program,
    vbo: res.vbo,
    uniforms: res.uniforms,
    backTex: res.backTex,
    onContextLost,
    onContextRestored
  };
  return glState;
}

function disposeSharedWebGL2() {
  if (!glState) return;
  const { glCanvas, gl, vs, fs, program, vbo, backTex, onContextLost, onContextRestored } = glState;
  glCanvas.removeEventListener("webglcontextlost", onContextLost, false);
  glCanvas.removeEventListener("webglcontextrestored", onContextRestored, false);
  try {
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(null);
    if (backTex) gl.deleteTexture(backTex);
    if (vbo) gl.deleteBuffer(vbo);
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    const loseExt = gl.getExtension("WEBGL_lose_context");
    if (loseExt && typeof loseExt.loseContext === "function") loseExt.loseContext();
  } catch {}
  glCanvas.width = 0;
  glCanvas.height = 0;
  glState = null;
}

function uploadCanvasTexture(gl, unit, tex, srcCanvas, mipmapped) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
  if (mipmapped) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }
}

function wake() {
  if (!active || rafId || !glState || glLost || circuitBroken) return;
  if (typeof document !== "undefined" && document.hidden) return;
  rafId = window.requestAnimationFrame(tick);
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
  const maxR = Math.max(0, Math.min(w, h) * 0.5 - 0.5);
  surface.corners = [
    clamp(parseCornerRadius(st.borderTopLeftRadius, w, h), 0, maxR),
    clamp(parseCornerRadius(st.borderTopRightRadius, w, h), 0, maxR),
    clamp(parseCornerRadius(st.borderBottomRightRadius, w, h), 0, maxR),
    clamp(parseCornerRadius(st.borderBottomLeftRadius, w, h), 0, maxR)
  ];
  surface.isDark = isSmokedGlassHost(host) ? 1 : 0;
  surface.isNavBar = host.classList.contains("mb-bottom-nav");
  surface.isHeader = host.classList.contains("mb-header") || host.classList.contains("order-toolbar");
  surface.isSheet = host.classList.contains("mb-sheet");
  if (surface.isDark) {
    surface.tint = [0.072, 0.028, 0.011];
    surface.surfaceBg = [0.072, 0.028, 0.011];
    surface.tintAlpha = surface.isNavBar ? 0.8 : 0.86;
  } else {
    surface.tint = [1.0, 0.96, 0.9];
    surface.surfaceBg = [0.965, 0.902, 0.784];
    surface.tintAlpha = surface.isSheet ? 0.84 : surface.isHeader ? 0.44 : 0.56;
  }
}

function refreshSurfaceBackdrop(surface) {
  if (!surface || !surface.host.isConnected) return false;
  const scale = surface.isNavBar ? 0.5 : 0.35;
  const ok = captureBackdropBehind(surface.host, surface.backdropCanvas, {
    scale,
    onAssetLoaded: () => {
      surface.backdropDirty = true;
      surface.dirty = true;
      wake();
    }
  });
  surface.backdropScale = scale;
  surface.backdropDirty = false;
  return ok;
}

function drawSurface(surface) {
  if (!glState || glLost || !surface.visible) return;
  if (glState.gl.isContextLost()) {
    glLost = true;
    degradeGlassVisually();
    return;
  }
  if (surface.needsRect || surface.needsStyle) {
    measureSurface(surface);
  }
  const w = surface.w;
  const h = surface.h;
  if (w < 4 || h < 4) {
    surface.canvas.style.display = "none";
    delete surface.host.dataset.mbGlassActive;
    surface.ctx.clearRect(0, 0, surface.canvas.width, surface.canvas.height);
    return;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, surface.isNavBar ? 2 : 1.5);
  const devW = Math.max(2, Math.round(w * dpr));
  const devH = Math.max(2, Math.round(h * dpr));
  if (surface.canvas.width !== devW || surface.canvas.height !== devH) {
    surface.canvas.width = devW;
    surface.canvas.height = devH;
    surface.backdropDirty = true;
  }

  if (surface.backdropDirty || surface.backdropCanvas.width < 2) {
    refreshSurfaceBackdrop(surface);
  }

  const { glCanvas, gl, uniforms, backTex } = glState;
  if (glCanvas.width < devW || glCanvas.height < devH) {
    glCanvas.width = Math.max(glCanvas.width, devW);
    glCanvas.height = Math.max(glCanvas.height, devH);
  }

  const sh = clamp(Math.min(w, h), 34, 110);
  const designUnit = sh / 120;
  const uUnit = designUnit * dpr;
  const halfX = Math.max((devW * 0.5) / uUnit, 0.5);
  const halfY = Math.max((devH * 0.5) / uUnit, 0.5);

  const c = surface.corners;
  const c0 = c[0] / designUnit;
  const c1 = c[1] / designUnit;
  const c2 = c[2] / designUnit;
  const c3 = c[3] / designUnit;

  const hoverVal = clamp(surface.hover.x, 0, 1.2);
  const pressVal = clamp(surface.press.x, 0, 1.2);

  const bezelDepth = surface.isNavBar ? 34 : 26;
  const bezelPull = surface.isNavBar ? lerp(17, 23, pressVal) : lerp(12, 16, pressVal);
  const bezelZoom = surface.isNavBar ? 1.045 : 1.02;
  const bezelSplit = surface.isNavBar ? 0.24 : 0.16;

  const fc0 = Math.max(c0, bezelDepth);
  const fc1 = Math.max(c1, bezelDepth);
  const fc2 = Math.max(c2, bezelDepth);
  const fc3 = Math.max(c3, bezelDepth);

  const dx = pointer.x - surface.screenX;
  const dy = pointer.y - surface.screenY;
  const distPtr = Math.hypot(dx, dy);
  const lightMix = pointer.mix;
  const aim = lightMix > 0.002 && distPtr > 0.5 ? Math.atan2(dy, dx) : -Math.PI * 0.65;
  const lx = Math.cos(aim);
  const ly = Math.sin(aim);

  const glowLevel = clamp(surface.glow.x, 0, 1.2);
  const glowReach = (sh * 1.45) / designUnit;
  const glowX = surface.glowX / designUnit;
  const glowY = surface.glowY / designUnit;

  const frostBlur = surface.isNavBar ? 1.8 : surface.isHeader ? 2.8 : 3.8;
  const backSkip = Math.max(0, Math.log2(Math.max(1, dpr / (surface.backdropScale || 0.5))));

  uploadCanvasTexture(gl, 0, backTex, surface.backdropCanvas, true);

  gl.viewport(0, 0, devW, devH);
  gl.uniform2f(uniforms.get("uSize"), devW, devH);
  gl.uniform2f(uniforms.get("uCenter"), halfX, halfY);
  gl.uniform2f(uniforms.get("uHalf"), halfX, halfY);
  gl.uniform4f(uniforms.get("uCorners"), c0, c1, c2, c3);
  gl.uniform4f(uniforms.get("uFieldCorners"), fc0, fc1, fc2, fc3);
  gl.uniform2f(uniforms.get("uLightDir"), lx, ly);
  gl.uniform4f(uniforms.get("uGlow"), glowX, glowY, glowReach, glowLevel);
  gl.uniform4f(uniforms.get("uBezel"), bezelDepth, bezelPull, bezelZoom, bezelSplit);
  gl.uniform1f(uniforms.get("uBezelShine"), surface.isNavBar ? 0.56 : 0.42);
  gl.uniform1f(uniforms.get("uBevel"), surface.isNavBar ? 42 : 34);
  gl.uniform1f(uniforms.get("uDevicePx"), 1 / uUnit);
  gl.uniform1f(uniforms.get("uUnit"), uUnit);
  gl.uniform1f(uniforms.get("uLightMix"), lightMix);
  gl.uniform1f(uniforms.get("uHover"), hoverVal);
  gl.uniform1f(uniforms.get("uPress"), pressVal);
  gl.uniform1f(uniforms.get("uIsDark"), surface.isDark);
  gl.uniform1f(uniforms.get("uMode"), 0);
  gl.uniform1f(uniforms.get("uFrost"), 0);
  gl.uniform1f(uniforms.get("uFrostBlur"), frostBlur);
  gl.uniform1f(uniforms.get("uRefract"), 0);
  gl.uniform1f(uniforms.get("uMag"), 0);
  gl.uniform1f(uniforms.get("uDisp"), 0);
  gl.uniform1f(uniforms.get("uBendCurve"), 2.2);
  gl.uniform1f(uniforms.get("uSaturation"), surface.isDark ? 1.2 : 1.24);
  gl.uniform3f(uniforms.get("uTint"), surface.tint[0], surface.tint[1], surface.tint[2]);
  gl.uniform1f(uniforms.get("uTintAlpha"), surface.tintAlpha);
  gl.uniform3f(uniforms.get("uSurface"), surface.surfaceBg[0], surface.surfaceBg[1], surface.surfaceBg[2]);
  gl.uniform1f(uniforms.get("uBackSkip"), backSkip);

  gl.drawArrays(gl.TRIANGLES, 0, 3);

  if (gl.isContextLost()) {
    glLost = true;
    degradeGlassVisually();
    return;
  }

  surface.ctx.clearRect(0, 0, devW, devH);
  surface.ctx.drawImage(glCanvas, 0, glCanvas.height - devH, devW, devH, 0, 0, devW, devH);
  surface.canvas.style.display = "block";
  surface.host.dataset.mbGlassActive = "1";
  surface.dirty = false;
  if (surface.isNavBar && lensController && lensController.navEl === surface.host) {
    lensController.lensDirty = true;
  }
}

function updateLensItemOverlap(ctrl, lensCenterX, lensW, tr) {
  const items = ctrl.trackEl.querySelectorAll(".mb-bottom-nav__item");
  const lensLeft = lensCenterX - lensW * 0.5;
  const lensRight = lensCenterX + lensW * 0.5;
  for (const el of items) {
    const ir = el.getBoundingClientRect();
    const itemLeft = ir.left - tr.left;
    const itemRight = itemLeft + ir.width;
    const overlapPx = Math.max(0, Math.min(lensRight, itemRight) - Math.max(lensLeft, itemLeft));
    const frac = ir.width > 0 ? clamp(overlapPx / ir.width, 0, 1) : 0;
    el.classList.toggle("is-lens-under", frac >= 0.45);
    el.style.setProperty("--lens-hit", frac.toFixed(3));
  }
}

function attachBottomNavLens(navEl) {
  if (!navEl || lensController) return;
  const trackEl = navEl.querySelector("[data-glass-track]") || navEl.querySelector(".mb-bottom-nav__track");
  if (!trackEl) return;

  const canvas = document.createElement("canvas");
  canvas.className = LENS_CANVAS_CLASS;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.zIndex = "1";
  canvas.style.pointerEvents = "none";
  canvas.style.borderRadius = "inherit";
  canvas.style.display = "none";

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  trackEl.appendChild(canvas);

  const getItems = () => Array.from(trackEl.querySelectorAll(".mb-bottom-nav__item"));

  const getTabBox = (idx) => {
    const items = getItems();
    const el = items[idx];
    if (!el) return null;
    const tr = trackEl.getBoundingClientRect();
    const ir = el.getBoundingClientRect();
    if (tr.width < 4 || ir.width < 4) return null;
    return {
      cx: ir.left - tr.left + ir.width * 0.5,
      cy: ir.top - tr.top + ir.height * 0.5,
      w: ir.width,
      h: ir.height,
      trackW: tr.width,
      trackH: tr.height,
      tr
    };
  };

  const getActiveIdx = () => {
    const items = getItems();
    const idx = items.findIndex((el) => el.classList.contains("is-active"));
    return idx >= 0 ? idx : 0;
  };

  const ctrl = {
    navEl,
    trackEl,
    canvas,
    ctx,
    x: { x: 0, v: 0 },
    w: { x: 0, v: 0 },
    swell: { x: 0, v: 0 },
    frost: { x: 1, v: 0 },
    targetIdx: getActiveIdx(),
    initialized: false,
    hidden: false,
    pressed: false,
    dragPending: false,
    dragging: false,
    dragPointerId: -1,
    dragStartX: 0,
    dragMoved: false,
    dragX: 0,
    suppressClickUntil: 0,
    lensDirty: true,
    cleanup: null
  };

  const setTargetIdx = (idx, { animate = true, fromPrevIdx = -1 } = {}) => {
    const items = getItems();
    if (idx < 0 || !items[idx]) {
      ctrl.hidden = true;
      canvas.style.display = "none";
      delete navEl.dataset.glassLensReady;
      clearLensItemOverlap(ctrl);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    ctrl.hidden = false;
    const prevTarget = ctrl.targetIdx;
    ctrl.targetIdx = idx;
    const box = getTabBox(idx);
    if (!box) {
      ctrl.lensDirty = true;
      wake();
      return;
    }

    if (!ctrl.initialized) {
      const startBox =
        animate && !isReducedMotionPref() && fromPrevIdx >= 0 && fromPrevIdx !== idx
          ? getTabBox(fromPrevIdx)
          : null;
      if (startBox) {
        ctrl.x.x = startBox.cx;
        ctrl.x.v = 0;
        ctrl.w.x = startBox.w;
        ctrl.w.v = 0;
        ctrl.swell.x = 0.25;
        ctrl.swell.v = 0;
        ctrl.frost.x = 0.28;
        ctrl.frost.v = 0;
      } else {
        ctrl.x.x = box.cx;
        ctrl.x.v = 0;
        ctrl.w.x = box.w;
        ctrl.w.v = 0;
        ctrl.swell.x = 0;
        ctrl.swell.v = 0;
        ctrl.frost.x = 1;
        ctrl.frost.v = 0;
      }
      ctrl.initialized = true;
      ctrl.lensDirty = true;
      updateLensItemOverlap(ctrl, ctrl.x.x, ctrl.w.x, box.tr);
      wake();
      return;
    }

    if (!animate || isReducedMotionPref()) {
      ctrl.x.x = box.cx;
      ctrl.x.v = 0;
      ctrl.w.x = box.w;
      ctrl.w.v = 0;
      ctrl.swell.x = 0;
      ctrl.swell.v = 0;
      ctrl.frost.x = 1;
      ctrl.frost.v = 0;
      ctrl.lensDirty = true;
      updateLensItemOverlap(ctrl, ctrl.x.x, ctrl.w.x, box.tr);
      wake();
      return;
    }

    if (prevTarget !== idx) {
      ctrl.swell.x = Math.max(ctrl.swell.x, 0.34);
      ctrl.frost.x = Math.min(ctrl.frost.x, 0.24);
    }
    ctrl.lensDirty = true;
    wake();
  };

  const onTap = (ev) => {
    const idx = Number(ev?.detail?.idx);
    if (!Number.isInteger(idx) || idx < 0) return;
    const items = getItems();
    if (!items[idx]) return;
    ctrl.dragging = false;
    ctrl.dragPending = false;
    if (idx === ctrl.targetIdx && ctrl.initialized) {
      if (!isReducedMotionPref()) {
        ctrl.swell.v = Math.max(ctrl.swell.v, 4.8);
        ctrl.swell.x = Math.max(ctrl.swell.x, 0.22);
        ctrl.lensDirty = true;
        wake();
      }
      return;
    }
    setTargetIdx(idx, { animate: true });
  };

  const onSync = (ev) => {
    const rawIdx =
      typeof ev?.detail?.idx === "number"
        ? ev.detail.idx
        : typeof ev?.detail?.activeIdx === "number"
          ? ev.detail.activeIdx
          : getActiveIdx();
    const immediate = Boolean(ev?.detail?.immediate);
    if (rawIdx < 0) {
      setTargetIdx(-1, { animate: false });
      return;
    }
    if (ctrl.initialized && !ctrl.hidden && rawIdx === ctrl.targetIdx && !immediate) {
      ctrl.lensDirty = true;
      wake();
      return;
    }
    setTargetIdx(rawIdx, { animate: !immediate });
  };

  navEl.addEventListener("mb:bottom-nav-tap", onTap);
  navEl.addEventListener("mb:bottom-nav-sync", onSync);

  const onCaptureClick = (e) => {
    if (e.isTrusted && performance.now() < ctrl.suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  trackEl.addEventListener("click", onCaptureClick, true);

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (isReducedMotionPref()) return;
    const tr = trackEl.getBoundingClientRect();
    if (tr.width < 10) return;
    ctrl.dragPending = true;
    ctrl.dragging = false;
    ctrl.pressed = true;
    ctrl.dragPointerId = e.pointerId;
    ctrl.dragStartX = e.clientX;
    ctrl.dragMoved = false;
    ctrl.dragX = clamp(e.clientX - tr.left, 24, tr.width - 24);
    if (!ctrl.initialized) {
      const box = getTabBox(getActiveIdx());
      if (box) {
        ctrl.x.x = box.cx;
        ctrl.w.x = box.w;
        ctrl.initialized = true;
      }
    }
    ctrl.lensDirty = true;
    wake();
  };

  const onPointerMove = (e) => {
    if ((!ctrl.dragPending && !ctrl.dragging) || e.pointerId !== ctrl.dragPointerId) return;
    if (!ctrl.dragging) {
      if (Math.abs(e.clientX - ctrl.dragStartX) <= 8) return;
      ctrl.dragging = true;
      ctrl.dragPending = false;
      ctrl.dragMoved = true;
    }
    const tr = trackEl.getBoundingClientRect();
    if (tr.width < 10) return;
    ctrl.dragX = clamp(e.clientX - tr.left, 24, tr.width - 24);
    ctrl.lensDirty = true;
    wake();
  };

  const finishDrag = (e, cancelled) => {
    if ((!ctrl.dragPending && !ctrl.dragging) || (e && e.pointerId !== ctrl.dragPointerId)) return;
    const wasDragging = ctrl.dragging && ctrl.dragMoved;
    ctrl.pressed = false;
    ctrl.dragPending = false;
    ctrl.dragging = false;
    ctrl.dragPointerId = -1;
    ctrl.dragMoved = false;

    if (wasDragging && !cancelled) {
      const items = getItems();
      const tr = trackEl.getBoundingClientRect();
      let bestIdx = ctrl.targetIdx;
      let bestDist = Infinity;
      items.forEach((el, idx) => {
        const ir = el.getBoundingClientRect();
        const cx = ir.left - tr.left + ir.width * 0.5;
        const dist = Math.abs(cx - ctrl.dragX);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      ctrl.suppressClickUntil = performance.now() + 350;
      const activeNow = getActiveIdx();
      if (items[bestIdx]) {
        ctrl.targetIdx = bestIdx;
        if (typeof window !== "undefined") {
          window.__mbNavState = window.__mbNavState || { activeIdx: -1, prevIdx: -1 };
          window.__mbNavState.prevIdx = window.__mbNavState.activeIdx;
          window.__mbNavState.activeIdx = bestIdx;
        }
        if (bestIdx !== activeNow) {
          items[bestIdx].click();
        }
      }
    }
    ctrl.lensDirty = true;
    wake();
  };

  const onPointerUp = (e) => finishDrag(e, false);
  const onPointerCancel = (e) => finishDrag(e, true);

  trackEl.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerup", onPointerUp, { passive: true });
  window.addEventListener("pointercancel", onPointerCancel, { passive: true });

  ctrl.cleanup = () => {
    navEl.removeEventListener("mb:bottom-nav-tap", onTap);
    navEl.removeEventListener("mb:bottom-nav-sync", onSync);
    trackEl.removeEventListener("click", onCaptureClick, true);
    trackEl.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    delete navEl.dataset.glassLensReady;
    navEl.removeAttribute("data-glass-lens-moving");
    clearLensItemOverlap(ctrl);
    if (canvas.parentElement) {
      internalRemovals.add(canvas);
      canvas.remove();
    }
  };

  lensController = ctrl;
  const navMemory = typeof window !== "undefined" ? window.__mbNavState : null;
  const activeIdx = getActiveIdx();
  const prevIdx = navMemory && typeof navMemory.prevIdx === "number" ? navMemory.prevIdx : -1;
  setTargetIdx(activeIdx, { animate: prevIdx >= 0 && prevIdx !== activeIdx, fromPrevIdx: prevIdx });
}

function getTabBoxSafe(ctrl) {
  const items = Array.from(ctrl.trackEl.querySelectorAll(".mb-bottom-nav__item"));
  const el = items[ctrl.targetIdx] || items[0];
  if (!el) return null;
  const tr = ctrl.trackEl.getBoundingClientRect();
  const ir = el.getBoundingClientRect();
  if (tr.width < 4 || ir.width < 4) return null;
  return {
    cx: ir.left - tr.left + ir.width * 0.5,
    cy: ir.top - tr.top + ir.height * 0.5,
    w: ir.width,
    h: ir.height,
    trackW: tr.width,
    trackH: tr.height,
    tr
  };
}

function tickLens(dt) {
  const ctrl = lensController;
  if (!ctrl || !glState || glLost || !ctrl.navEl.isConnected) return false;
  if (glState.gl.isContextLost()) {
    glLost = true;
    degradeGlassVisually();
    return false;
  }
  if (ctrl.hidden || ctrl.navEl.offsetWidth < 10 || ctrl.navEl.classList.contains("is-route-hidden")) {
    ctrl.canvas.style.display = "none";
    ctrl.lensDirty = true;
    if (ctrl.navEl.dataset.glassLensReady === "1") {
      delete ctrl.navEl.dataset.glassLensReady;
      clearLensItemOverlap(ctrl);
      ctrl.ctx.clearRect(0, 0, ctrl.canvas.width, ctrl.canvas.height);
    }
    return false;
  }

  const box = getTabBoxSafe(ctrl);
  if (!box) return false;

  if (!ctrl.initialized) {
    ctrl.x.x = box.cx;
    ctrl.x.v = 0;
    ctrl.w.x = box.w;
    ctrl.w.v = 0;
    ctrl.swell.x = 0;
    ctrl.swell.v = 0;
    ctrl.frost.x = 1;
    ctrl.frost.v = 0;
    ctrl.initialized = true;
    ctrl.lensDirty = true;
  }

  const reduced = isReducedMotionPref();
  const targetX = ctrl.dragging ? ctrl.dragX : box.cx;
  const targetW = box.w;
  const targetSwell = ctrl.dragging ? 1 : ctrl.pressed ? 0.28 : 0;
  const targetFrost = ctrl.dragging ? 0.14 : 1;

  let stillMoving = false;
  if (reduced) {
    ctrl.x.x = targetX;
    ctrl.x.v = 0;
    ctrl.w.x = targetW;
    ctrl.w.v = 0;
    ctrl.swell.x = 0;
    ctrl.swell.v = 0;
    ctrl.frost.x = 1;
    ctrl.frost.v = 0;
  } else {
    const mx = stepSpring(ctrl.x, targetX, SPRINGS.lensX, dt);
    const mw = stepSpring(ctrl.w, targetW, SPRINGS.lensW, dt);
    const ms = stepSpring(ctrl.swell, targetSwell, SPRINGS.lensSwell, dt);
    const mf = stepSpring(ctrl.frost, targetFrost, SPRINGS.lensFrost, dt);
    stillMoving = ctrl.dragging || ctrl.pressed || mx || mw || ms || mf;
  }

  if (!stillMoving && !ctrl.lensDirty) {
    return false;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const devW = Math.max(2, Math.round(box.trackW * dpr));
  const devH = Math.max(2, Math.round(box.trackH * dpr));
  if (ctrl.canvas.width !== devW || ctrl.canvas.height !== devH) {
    ctrl.canvas.width = devW;
    ctrl.canvas.height = devH;
  }

  const { glCanvas, gl, uniforms, backTex } = glState;
  if (glCanvas.width < devW || glCanvas.height < devH) {
    glCanvas.width = Math.max(glCanvas.width, devW);
    glCanvas.height = Math.max(glCanvas.height, devH);
  }

  const velStretch = reduced ? 0 : clamp(Math.abs(ctrl.x.v) * 0.00025, 0, 0.14);
  const swellAmt = reduced ? 0 : clamp(ctrl.swell.x + (1 - ctrl.frost.x) * 0.45, 0, 1);
  const lensW = ctrl.w.x * (1 + 0.09 * swellAmt + velStretch);
  const lensH = Math.min(box.trackH, box.h * (1 + 0.12 * swellAmt));
  const clampedCenterX = clamp(ctrl.x.x, lensW * 0.5, Math.max(lensW * 0.5, box.trackW - lensW * 0.5));
  const designUnit = clamp(box.h, 36, 80) / 100;
  const uUnit = designUnit * dpr;

  const centerX = (clampedCenterX * dpr) / uUnit;
  const centerY = (box.cy * dpr) / uUnit;
  const halfX = (lensW * 0.5 * dpr) / uUnit;
  const halfY = (lensH * 0.5 * dpr) / uUnit;
  const pillR = Math.min(halfX, halfY);

  const navSurface = surfaces.get(ctrl.navEl);
  const dockTexSource =
    navSurface && navSurface.canvas && navSurface.canvas.width > 1 && navSurface.canvas.height > 1
      ? navSurface.canvas
      : navSurface && navSurface.backdropCanvas && navSurface.backdropCanvas.width > 1
        ? navSurface.backdropCanvas
        : getFallbackDockCanvas();

  uploadCanvasTexture(gl, 0, backTex, dockTexSource, true);

  gl.viewport(0, 0, devW, devH);
  gl.uniform2f(uniforms.get("uSize"), devW, devH);
  gl.uniform2f(uniforms.get("uCenter"), centerX, centerY);
  gl.uniform2f(uniforms.get("uHalf"), halfX, halfY);
  gl.uniform4f(uniforms.get("uCorners"), pillR, pillR, pillR, pillR);
  gl.uniform4f(uniforms.get("uFieldCorners"), pillR, pillR, pillR, pillR);
  gl.uniform2f(uniforms.get("uLightDir"), -0.5, -0.86);
  gl.uniform4f(uniforms.get("uGlow"), 0, 0, 60, 0.32 * swellAmt);
  gl.uniform4f(uniforms.get("uBezel"), 0, 0, 1, 0);
  gl.uniform1f(uniforms.get("uBezelShine"), 0.72);
  gl.uniform1f(uniforms.get("uBevel"), 36);
  gl.uniform1f(uniforms.get("uDevicePx"), 1 / uUnit);
  gl.uniform1f(uniforms.get("uUnit"), uUnit);
  gl.uniform1f(uniforms.get("uLightMix"), 0.4);
  gl.uniform1f(uniforms.get("uHover"), swellAmt);
  gl.uniform1f(uniforms.get("uPress"), ctrl.dragging ? 0.75 : ctrl.pressed ? 0.4 : 0.18);
  gl.uniform1f(uniforms.get("uIsDark"), 0);
  gl.uniform1f(uniforms.get("uMode"), 1);
  gl.uniform1f(uniforms.get("uFrost"), clamp(ctrl.frost.x, 0, 1));
  gl.uniform1f(uniforms.get("uFrostBlur"), 0);
  gl.uniform1f(uniforms.get("uRefract"), 16);
  gl.uniform1f(uniforms.get("uMag"), 0.16);
  gl.uniform1f(uniforms.get("uDisp"), 0.55);
  gl.uniform1f(uniforms.get("uBendCurve"), 2.1);
  gl.uniform1f(uniforms.get("uSaturation"), 1.25);
  gl.uniform3f(uniforms.get("uTint"), 1.0, 0.898, 0.22);
  gl.uniform1f(uniforms.get("uTintAlpha"), 0.9);
  gl.uniform3f(uniforms.get("uSurface"), 0.145, 0.062, 0.024);
  gl.uniform1f(uniforms.get("uBackSkip"), 0);

  gl.drawArrays(gl.TRIANGLES, 0, 3);

  if (gl.isContextLost()) {
    glLost = true;
    degradeGlassVisually();
    return false;
  }

  ctrl.ctx.clearRect(0, 0, devW, devH);
  ctrl.ctx.drawImage(glCanvas, 0, glCanvas.height - devH, devW, devH, 0, 0, devW, devH);
  ctrl.canvas.style.display = "block";
  ctrl.navEl.dataset.glassLensReady = "1";
  ctrl.lensDirty = false;
  updateLensItemOverlap(ctrl, clampedCenterX, lensW, box.tr);

  return stillMoving;
}

function tick(now) {
  rafId = 0;
  if (!active || !glState || glLost) return;
  if (!canRunEngine()) {
    destroyLiquidGlassEngine();
    return;
  }

  const dt = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 1 / 30) : 1 / 60;
  lastFrameTime = now;
  const reduced = isReducedMotionPref();

  let running = false;

  if (!transitionPaused) {
    const targetMix = pointer.active && !reduced ? 1 : 0;
    const prevMix = pointer.mix;
    pointer.mix = reduced ? 0 : pointer.mix + (targetMix - pointer.mix) * Math.min(1, dt * 6);
    if (Math.abs(pointer.mix - targetMix) < 0.002) pointer.mix = targetMix;
    const pointerChanged = !reduced && (pointer.moved || pointer.mix !== prevMix);
    pointer.moved = false;

    if (pointer.mix !== targetMix) running = true;

    for (const surface of surfaces.values()) {
      if (!surface.host.isConnected) continue;
      let moving = false;
      if (!reduced) {
        const mH = stepSpring(surface.hover, surface.hovered ? 1 : 0, SPRINGS.hover, dt);
        const mP = stepSpring(surface.press, surface.pressed ? 1 : 0, SPRINGS.press, dt);
        const glowActive = surface.pressed || surface.glowHold > 0;
        if (surface.glowHold > 0) {
          surface.glowHold = Math.max(0, surface.glowHold - dt);
          running = true;
        }
        const mG = stepSpring(surface.glow, glowActive ? 1 : 0, glowActive ? SPRINGS.glowRise : SPRINGS.glowFade, dt);
        moving = mH || mP || mG;
        if (moving) running = true;
      } else {
        surface.hover.x = 0;
        surface.press.x = 0;
        surface.glow.x = 0;
      }

      if (!surface.visible) continue;
      if (moving || pointerChanged || surface.dirty || surface.backdropDirty) {
        drawSurface(surface);
      }
    }
  }

  if (tickLens(dt)) {
    running = true;
  }

  if (running) {
    wake();
  } else {
    lastFrameTime = 0;
  }
}

function attachSurface(host) {
  if (!(host instanceof HTMLElement)) return false;
  if (host.classList.contains(CANVAS_CLASS) || host.classList.contains(LENS_CANVAS_CLASS)) return false;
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
  canvas.style.display = "none";

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    if (setPos) {
      host.style.position = "";
      delete host.dataset.mbGlassPos;
    }
    return false;
  }

  host.prepend(canvas);

  const initRect = host.getBoundingClientRect();
  const vw = window.innerWidth || 1200;
  const vh = window.innerHeight || 900;
  const initVisible =
    host.classList.contains("mb-bottom-nav") ||
    host.classList.contains("mb-header") ||
    (initRect.width > 0 &&
      initRect.height > 0 &&
      initRect.bottom >= -48 &&
      initRect.top <= vh + 48 &&
      initRect.right >= -48 &&
      initRect.left <= vw + 48);

  const surface = {
    host,
    canvas,
    ctx,
    backdropCanvas: document.createElement("canvas"),
    backdropScale: 0.5,
    backdropDirty: true,
    visible: initVisible,
    dirty: true,
    needsRect: true,
    needsStyle: true,
    hovered: false,
    pressed: false,
    hover: { x: 0, v: 0 },
    press: { x: 0, v: 0 },
    glow: { x: 0, v: 0 },
    glowHold: 0,
    glowX: 0,
    glowY: 0,
    w: 0,
    h: 0,
    screenX: 0,
    screenY: 0,
    corners: [0, 0, 0, 0],
    isDark: 0,
    isNavBar: false,
    isHeader: false,
    isSheet: false,
    tint: [1, 0.96, 0.9],
    surfaceBg: [0.965, 0.902, 0.784],
    tintAlpha: 0.42,
    cleanupListeners: null
  };

  const onEnter = (e) => {
    if (e.pointerType !== "mouse" || isReducedMotionPref()) return;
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
    if (isReducedMotionPref()) return;
    const rect = host.getBoundingClientRect();
    surface.glowX = clamp(e.clientX - (rect.left + rect.width * 0.5), -rect.width * 0.5, rect.width * 0.5);
    surface.glowY = clamp(e.clientY - (rect.top + rect.height * 0.5), -rect.height * 0.5, rect.height * 0.5);
    surface.glow.x = 0.1;
    surface.glowHold = 0.2;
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

  host.addEventListener("pointerenter", onEnter, { passive: true });
  host.addEventListener("pointerleave", onLeave, { passive: true });
  host.addEventListener("pointerdown", onDown, { passive: true });
  host.addEventListener("pointerup", onUp, { passive: true });
  host.addEventListener("pointercancel", onUp, { passive: true });

  surface.cleanupListeners = () => {
    host.removeEventListener("pointerenter", onEnter);
    host.removeEventListener("pointerleave", onLeave);
    host.removeEventListener("pointerdown", onDown);
    host.removeEventListener("pointerup", onUp);
    host.removeEventListener("pointercancel", onUp);
  };

  surfaces.set(host, surface);
  if (io) io.observe(host);
  if (ro) ro.observe(host);

  if (host.dataset.glassLensBar === "1") {
    attachBottomNavLens(host);
  }

  return true;
}

function detachSurface(host) {
  const surface = surfaces.get(host);
  if (!surface) return;
  surfaces.delete(host);
  if (surface.cleanupListeners) surface.cleanupListeners();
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
  if (lensController && lensController.navEl === host) {
    lensController.cleanup();
    lensController = null;
  }
  if (surface.canvas && surface.canvas.parentElement) {
    internalRemovals.add(surface.canvas);
    surface.canvas.remove();
  }
  surface.backdropCanvas.width = 0;
  surface.backdropCanvas.height = 0;
  if (host.dataset.mbGlassPos === "1") {
    host.style.position = "";
    delete host.dataset.mbGlassPos;
  }
  delete host.dataset.mbGlassActive;
}

function scanContainer(root) {
  if (!active || !glState || glLost || transitionPaused) return;
  if (!canRunEngine()) {
    destroyLiquidGlassEngine();
    return;
  }

  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  const found = new Set();
  if (scope instanceof HTMLElement && scope.matches(SURFACE_SELECTOR)) {
    found.add(scope);
  }
  for (const el of scope.querySelectorAll(SURFACE_SELECTOR)) {
    found.add(el);
  }
  const bottomNav = document.getElementById("mb-bottom-nav");
  if (bottomNav) found.add(bottomNav);

  for (const host of Array.from(surfaces.keys())) {
    if (!host.isConnected) detachSurface(host);
  }
  for (const host of found) {
    attachSurface(host);
  }
  for (const surface of surfaces.values()) {
    surface.needsRect = true;
    surface.needsStyle = true;
    surface.backdropDirty = true;
    surface.dirty = true;
  }
  if (lensController) {
    lensController.lensDirty = true;
  }
  wake();
}

function scheduleScan() {
  if (!active || transitionPaused || scanRafId) return;
  scanRafId = window.requestAnimationFrame(() => {
    scanRafId = 0;
    if (!active || transitionPaused) return;
    scanContainer(document);
  });
}

function markBackdropsDirty({ throttle = true } = {}) {
  if (transitionPaused) return;
  const now = performance.now();
  if (throttle && now - lastBackdropTick < 55) return;
  lastBackdropTick = now;
  for (const surface of surfaces.values()) {
    surface.needsRect = true;
    surface.backdropDirty = true;
    surface.dirty = true;
  }
  wake();
}

function onGlobalPointerMove(e) {
  if (e.pointerType !== "mouse" || isReducedMotionPref()) return;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  pointer.active = true;
  pointer.moved = true;
  wake();
}

function onGlobalPointerLeave() {
  pointer.active = false;
  wake();
}

function onGlobalScroll() {
  if (!active || transitionPaused) return;
  if (isReducedMotionPref()) {
    if (scrollDebounceId) clearTimeout(scrollDebounceId);
    scrollDebounceId = setTimeout(() => {
      scrollDebounceId = 0;
      markBackdropsDirty({ throttle: false });
    }, 120);
    return;
  }
  markBackdropsDirty({ throttle: true });
  if (scrollDebounceId) clearTimeout(scrollDebounceId);
  scrollDebounceId = setTimeout(() => {
    scrollDebounceId = 0;
    markBackdropsDirty({ throttle: false });
  }, 110);
}

function onGlobalResize() {
  if (!active) return;
  for (const surface of surfaces.values()) {
    surface.needsRect = true;
    surface.needsStyle = true;
    surface.backdropDirty = true;
    surface.dirty = true;
  }
  if (lensController) {
    lensController.initialized = false;
    lensController.lensDirty = true;
  }
  wake();
}

function onVisibilityChange() {
  if (document.hidden) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameTime = 0;
  } else if (active && !glLost) {
    markBackdropsDirty({ throttle: false });
    if (lensController) lensController.lensDirty = true;
    wake();
  }
}

function attachGlobalListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  window.addEventListener("pointermove", onGlobalPointerMove, { passive: true });
  document.addEventListener("pointerleave", onGlobalPointerLeave, { passive: true });
  window.addEventListener("scroll", onGlobalScroll, { passive: true });
  window.addEventListener("resize", onGlobalResize, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange, { passive: true });

  const queries = [
    "(prefers-reduced-transparency: reduce)",
    "(forced-colors: active)",
    "(prefers-reduced-motion: reduce)"
  ];
  for (const q of queries) {
    if (typeof window.matchMedia !== "function") continue;
    try {
      const mql = window.matchMedia(q);
      const handler = () => {
        if (!canRunEngine({ allowTempLoss: true })) {
          destroyLiquidGlassEngine();
        } else if (active && !glLost) {
          markBackdropsDirty({ throttle: false });
          if (lensController) lensController.lensDirty = true;
          wake();
        }
      };
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", handler);
        mediaCleanup.push(() => mql.removeEventListener("change", handler));
      }
    } catch {}
  }

  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        let woke = false;
        for (const entry of entries) {
          const surface = surfaces.get(entry.target);
          if (!surface) continue;
          surface.visible = entry.isIntersecting;
          if (entry.isIntersecting) {
            surface.needsRect = true;
            surface.backdropDirty = true;
            surface.dirty = true;
            woke = true;
          }
        }
        if (woke && !transitionPaused) wake();
      },
      { rootMargin: "48px 0px" }
    );
  }

  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver((entries) => {
      let woke = false;
      for (const entry of entries) {
        const surface = surfaces.get(entry.target);
        if (!surface) continue;
        surface.needsRect = true;
        surface.needsStyle = true;
        surface.backdropDirty = true;
        surface.dirty = true;
        if (surface.isNavBar && lensController) {
          lensController.initialized = false;
          lensController.lensDirty = true;
        }
        woke = true;
      }
      if (woke && !transitionPaused) wake();
    });
  }

  if (typeof MutationObserver !== "undefined" && document.body) {
    mo = new MutationObserver((records) => {
      if (transitionPaused) return;
      let needsScan = false;
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node instanceof Element && !node.classList.contains(CANVAS_CLASS) && !node.classList.contains(LENS_CANVAS_CLASS)) {
            needsScan = true;
            break;
          }
        }
        if (!needsScan) {
          for (const node of rec.removedNodes) {
            if (node instanceof Element && !internalRemovals.has(node) && !node.classList.contains(CANVAS_CLASS)) {
              needsScan = true;
              break;
            }
          }
        }
        if (needsScan) break;
      }
      if (needsScan) scheduleScan();
    });
    mo.observe(document.body, { childList: true, subtree: true });

    attrMo = new MutationObserver(() => {
      if (!canRunEngine({ allowTempLoss: true })) {
        destroyLiquidGlassEngine();
      } else if (active && !glLost && !transitionPaused) {
        markBackdropsDirty({ throttle: false });
      }
    });
    attrMo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-motion-pref", "data-mb-namespace", "class"]
    });
  }
}

function detachGlobalListeners() {
  if (!listenersAttached) return;
  listenersAttached = false;
  window.removeEventListener("pointermove", onGlobalPointerMove);
  document.removeEventListener("pointerleave", onGlobalPointerLeave);
  window.removeEventListener("scroll", onGlobalScroll);
  window.removeEventListener("resize", onGlobalResize);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  while (mediaCleanup.length) {
    const fn = mediaCleanup.pop();
    try {
      fn();
    } catch {}
  }
  if (io) {
    try {
      io.disconnect();
    } catch {}
    io = null;
  }
  if (ro) {
    try {
      ro.disconnect();
    } catch {}
    ro = null;
  }
  if (mo) {
    try {
      mo.disconnect();
    } catch {}
    mo = null;
  }
  if (attrMo) {
    try {
      attrMo.disconnect();
    } catch {}
    attrMo = null;
  }
}

export function setGlassTransitionPaused(paused) {
  transitionPaused = Boolean(paused);
  if (!active || glLost) return;
  if (!transitionPaused) {
    scanContainer(document);
    markBackdropsDirty({ throttle: false });
    if (lensController) lensController.lensDirty = true;
    wake();
  }
}

if (typeof window !== "undefined") {
  window.__mbSetGlassTransitionPaused = setGlassTransitionPaused;
}

export function initLiquidGlassEngine(container = document) {
  if (!canRunEngine()) {
    destroyLiquidGlassEngine({ preserveLostFlag: circuitBroken });
    return false;
  }
  const state = initSharedWebGL2();
  if (!state) {
    document.documentElement?.classList?.remove("mb-glass-webgl");
    return false;
  }
  active = true;
  document.documentElement?.classList?.add("mb-glass-webgl");
  attachGlobalListeners();
  scanContainer(container || document);
  return true;
}

export function notifyGlassLensSync(barEl = null) {
  if (!active || !lensController) return;
  const target = barEl || lensController.navEl;
  if (target) {
    target.dispatchEvent(new CustomEvent("mb:bottom-nav-sync"));
  }
}

export function refreshGlassBackdrops() {
  if (!active || glLost) return;
  markBackdropsDirty({ throttle: false });
}

export function destroyLiquidGlassEngine({ preserveLostFlag = false } = {}) {
  active = false;
  transitionPaused = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (scanRafId) {
    cancelAnimationFrame(scanRafId);
    scanRafId = 0;
  }
  if (scrollDebounceId) {
    clearTimeout(scrollDebounceId);
    scrollDebounceId = 0;
  }
  lastFrameTime = 0;
  detachGlobalListeners();
  for (const host of Array.from(surfaces.keys())) {
    detachSurface(host);
  }
  if (lensController) {
    lensController.cleanup();
    lensController = null;
  }
  if (typeof document !== "undefined") {
    document.documentElement?.classList?.remove("mb-glass-webgl");
    for (const stale of document.querySelectorAll(`.${CANVAS_CLASS}, .${LENS_CANVAS_CLASS}`)) {
      stale.remove();
    }
  }
  disposeSharedWebGL2();
  if (!preserveLostFlag) {
    glLost = false;
  }
}
