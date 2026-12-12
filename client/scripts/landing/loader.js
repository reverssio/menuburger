import { LAYERS, PIECE_ORDER } from './content.js';

function mulberry32(seed) {
  let s = seed >>> 0;
  return function() {
    let t = s = (s + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    return (((t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (rng, y, r, wave = 0) => {
  let i = rng() * Math.PI * 2;
  return [Math.cos(i) * r, y + wave * Math.sin(7 * i), Math.sin(i) * r];
};

const r5 = (rng, y, r) => {
  let n = rng() * Math.PI * 2;
  let i = r * Math.sqrt(rng());
  return [Math.cos(n) * i, y, Math.sin(n) * i];
};

const shapeBuilders = {
  BunBottom: rng => {
    let t = rng();
    if (t < 0.55) return r2(rng, -0.6, 0.6);
    if (t < 0.8) return r5(rng, -0.6, 0.6);
    let r = r2(rng, -0.6, 0.6);
    return [r[0], -0.6 - 0.14 * rng(), r[2]];
  },
  Lettuce: rng => rng() < 0.7 ? r2(rng, -0.36, 0.72, 0.05) : r5(rng, -0.38, 0.66),
  Patty: rng => {
    let t = rng();
    if (t < 0.4) return r2(rng, -0.1, 0.62);
    if (t < 0.6) return r2(rng, -0.26, 0.62);
    if (t < 0.85) {
      let r = r2(rng, -0.1, 0.62);
      return [r[0], -0.1 - 0.16 * rng(), r[2]];
    }
    return r5(rng, -0.1, 0.62);
  },
  Cheese: rng => {
    let t, r;
    if (rng() < 0.6) {
      let n = 4 * rng();
      let i = Math.floor(n);
      let o = (n - i) * 1.2 - 0.6;
      [t, r] = [[o, -0.6], [0.6, o], [-o, 0.6], [-0.6, -o]][i];
    } else {
      t = (rng() - 0.5) * 1.2;
      r = (rng() - 0.5) * 1.2;
    }
    let n = (t - r) * 0.7071;
    let i = (t + r) * 0.7071;
    return [n, 0.06 - 0.75 * Math.max(0, Math.hypot(n, i) - 0.56), i];
  },
  Tomato: rng => {
    let t = Math.floor(3 * rng());
    let r = 2.094 * t + 0.5;
    let n = rng() * Math.PI * 2;
    let i = 0.26 * (rng() < 0.7 ? 1 : Math.sqrt(rng()));
    return [0.3 * Math.cos(r) + Math.cos(n) * i, 0.2 + 0.012 * t, 0.3 * Math.sin(r) + Math.sin(n) * i];
  },
  BunTop: rng => {
    if (rng() < 0.2) return r2(rng, 0.34, 0.66);
    let t = 0.97 * Math.sqrt(rng());
    let r = rng() * Math.PI * 2;
    let n = 0.66 * Math.cos(t * Math.PI / 2);
    return [Math.cos(r) * n, 0.34 + 0.44 * Math.pow(Math.sin(t * Math.PI / 2), 0.85), Math.sin(r) * n];
  }
};

export const layerDefs = PIECE_ORDER.map(pieceName => {
  const info = LAYERS.find(item => item.piece === pieceName);
  return {
    name: info.loaderName,
    color: info.color,
    n: info.particles,
    shape: shapeBuilders[pieceName]
  };
});

const rng = mulberry32(404);
const particles = [];
layerDefs.forEach((layer, layerIdx) => {
  for (let i = 0; i < layer.n; i++) {
    particles.push({
      g: [0, 0, 0],
      b: layer.shape(rng),
      layer: layerIdx,
      delay: 0.35 * rng(),
      phase: 6.283 * rng()
    });
  }
});

const shuffledIndices = particles.map((_, idx) => idx).sort(() => rng() - 0.5);
const totalParticles = particles.length;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
shuffledIndices.forEach((particleIdx, i) => {
  let yNorm = 1 - 2 * (i + 0.5) / totalParticles;
  let radiusAtY = Math.sqrt(1 - yNorm * yNorm);
  let theta = i * goldenAngle;
  particles[particleIdx].g = [
    Math.cos(theta) * radiusAtY * 0.66,
    0.66 * yNorm,
    Math.sin(theta) * radiusAtY * 0.66
  ];
});

const defaultCream = [255, 242, 220];
const layerColors = layerDefs.map(layer => {
  return [1, 3, 5].map(offset => parseInt(layer.color.slice(offset, offset + 2), 16));
});

const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function initLoader({ root, onReady }) {
  const scope = root || document;
  const canvas = scope.querySelector(".loader__figure");
  const countEl = scope.querySelector(".loader__count span");
  const barEl = scope.querySelector(".loader__bar");
  const captionEl = scope.querySelector(".loader__caption");

  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let targetProgress = 0;
  const onBurgerReady = () => { targetProgress = 1; };
  window.addEventListener("burger:ready", onBurgerReady);
  if (window.__burgerReady) targetProgress = 1;

  let size = 0;
  let dpr = 1;
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = canvas.clientWidth || 220;
    canvas.width = canvas.height = Math.round(size * dpr);
  };
  resize();
  window.addEventListener("resize", resize);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seenSession = false;
  try {
    seenSession = sessionStorage.getItem("menuburger_seen") === "1";
  } catch {
    seenSession = false;
  }
  const minDuration = reducedMotion ? (seenSession ? 120 : 500) : (seenSession ? 350 : 2200);
  const settleDelay = seenSession ? 120 : 450;

  let startTime = performance.now();
  let lastTime = startTime;
  let currentProgress = 0;
  let lastDisplayedCount = -1;
  let lastDisplayedLayer = -1;
  let finishedTimestamp = 0;
  let animId = null;

  const renderFrame = now => {
    let dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    let elapsed = (now - startTime) / 1000;
    let timeTarget = Math.min(targetProgress, (now - startTime) / minDuration);

    currentProgress += (timeTarget - currentProgress) * Math.min(1, 5 * dt);
    if (timeTarget >= 1 && currentProgress > 0.998) {
      currentProgress = 1;
    }

    let pct = Math.round(100 * currentProgress);
    if (pct !== lastDisplayedCount) {
      lastDisplayedCount = pct;
      if (countEl) countEl.textContent = String(pct).padStart(3, "0");
      if (barEl) barEl.style.transform = `scaleX(${currentProgress})`;
    }

    let activeLayerIdx = Math.min(5, Math.floor(6 * currentProgress));
    let displayIdx = currentProgress >= 1 ? 6 : activeLayerIdx;
    if (displayIdx !== lastDisplayedLayer && captionEl) {
      lastDisplayedLayer = displayIdx;
      captionEl.textContent = "";
      if (displayIdx === 6) {
        captionEl.appendChild(document.createTextNode("Ready to serve "));
        const bold = document.createElement("b");
        bold.textContent = "06/06";
        captionEl.appendChild(bold);
      } else {
        captionEl.appendChild(document.createTextNode("Stacking "));
        const bold = document.createElement("b");
        bold.textContent = `${String(displayIdx + 1).padStart(2, "0")}/06`;
        captionEl.appendChild(bold);
        captionEl.appendChild(document.createTextNode(` ${layerDefs[activeLayerIdx].name}`));
      }
    }

    let pixelSize = size * dpr;
    let halfSize = pixelSize / 2;
    ctx.clearRect(0, 0, pixelSize, pixelSize);

    let rotY = 0.45 * elapsed;
    let cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    let rotX = 0.55 * elapsed;
    let cosX = Math.cos(rotX), sinX = Math.sin(rotX);
    let radiusScale = 0.5 * pixelSize;

    for (let i = 0; i < particles.length; i++) {
      let p = particles[i];
      let layerProgress = Math.min(Math.max((currentProgress - p.layer / 6) * 6, 0), 1);
      let r = easeInOutCubic(Math.min(Math.max(1.35 * layerProgress - p.delay, 0), 1));
      let breathe = (1 + 0.035 * Math.sin(2.2 * elapsed + p.phase)) * (1 + 0.45 * currentProgress) * (1 - r) + r;

      let gx = (p.g[0] * cosX + p.g[2] * sinX) * breathe;
      let gz = (-p.g[0] * sinX + p.g[2] * cosX) * breathe;
      let gy = p.g[1] * breathe;

      let lift = 0.32 * Math.sin(Math.PI * r);
      let spread = 1 + 0.6 * lift;

      let bx = (gx + (p.b[0] - gx) * r) * spread;
      let by = gy + (p.b[1] - gy) * r + lift;
      let bz = (gz + (p.b[2] - gz) * r) * spread;

      let rx = bx * cosY + bz * sinY;
      let rz = -bx * sinY + bz * cosY;
      let ry = 0.9713379748520297 * by - 0.23770262642713458 * rz;
      let rw = 0.23770262642713458 * by + 0.9713379748520297 * rz;

      let pers = 3 / (3 - rw);
      let depth = (rw + 0.9) / 1.8;
      let colorRgb = r < 0.55 ? defaultCream : layerColors[p.layer];
      let alpha = (0.28 + 0.72 * Math.min(Math.max(depth, 0), 1)) * (r < 0.55 ? 0.8 * (1 - 0.55 * currentProgress) : 1);

      ctx.fillStyle = `rgba(${colorRgb[0]}, ${colorRgb[1]}, ${colorRgb[2]}, ${alpha.toFixed(2)})`;
      let dotRadius = (0.9 + 1.4 * depth) * dpr * (r > 0.55 ? 1.25 : 1);

      ctx.beginPath();
      ctx.arc(halfSize + rx * radiusScale * pers, halfSize - ry * radiusScale * pers, dotRadius, 0, 6.2832);
      ctx.fill();
    }

    if (currentProgress >= 1) {
      if (!finishedTimestamp) finishedTimestamp = now;
      if (now - finishedTimestamp > settleDelay && !window.__loaderReady) {
        window.__loaderReady = true;
        window.dispatchEvent(new Event("loader:ready"));
        if (onReady) onReady();
      }
      if (now - finishedTimestamp > 3200) {
        cancelAnimationFrame(animId);
        return;
      }
    }

    animId = requestAnimationFrame(renderFrame);
  };

  animId = requestAnimationFrame(renderFrame);

  return () => {
    cancelAnimationFrame(animId);
    window.removeEventListener("resize", resize);
    window.removeEventListener("burger:ready", onBurgerReady);
  };
}
