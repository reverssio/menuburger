import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { LAYERS, PIECE_ORDER, TOTAL_CALORIES } from './content.js';

function mulberry32(seed) {
  let s = seed >>> 0;
  return function() {
    let t = s = (s + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    return (((t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sV = PIECE_ORDER;
export const sL = LAYERS;
export const totalCalories = TOTAL_CALORIES;

export const appState = {
  p: {
    hero: 0,
    anatomy: 0,
    layers: 0,
    spin: 0,
    order: 0,
    finaleIn: 0,
    finale: 0
  },
  fly: sV.map(() => 0),
  seeds: 0,
  burger: { x: 0, y: 0, s: 1, spread: 0, finale: 0, screenX: -1 },
  click: 0,
  clickOn: false,
  pointer: { x: 0, y: 0 },
  hovered: -1,
  vel: 0,
  labelEls: [],
  labelMetrics: [],
  navReserveTop: 76,
  navReserveBottom: 24,
  rotEl: null,
  finaleChars: []
};

window.__burgerAppState = appState;

const afterRenderListeners = new Set();
export function registerAfterRender(fn) {
  if (typeof fn !== "function") return () => {};
  afterRenderListeners.add(fn);
  return () => afterRenderListeners.delete(fn);
}
window.__mbRegister3DAfterRender = registerAfterRender;

export function getLayerIndex(progress) {
  let e = Math.min(Math.max(6 * Math.min(Math.max((progress - 0.1) / 0.8, 0), 1) - 0.5, 0), 5);
  let i = Math.min(Math.floor(e), 4);
  let s = Math.min(Math.max((e - i - 0.3) / 0.4, 0), 1);
  return { lin: e, value: i + s * s * (3 - 2 * s) };
}

const hoverListeners = new Set();
export function onHoverChange(fn) {
  hoverListeners.add(fn);
  return () => hoverListeners.delete(fn);
}
export function setHovered(idx) {
  if (appState.hovered !== idx) {
    appState.hovered = idx;
    hoverListeners.forEach(fn => fn(idx));
  }
}

export function resetState() {
  if (window.gsap) {
    window.gsap.killTweensOf(appState);
    window.gsap.killTweensOf(appState.fly);
  }
  for (let k of Object.keys(appState.p)) appState.p[k] = 0;
  appState.fly.fill(0);
  appState.seeds = 0;
  Object.assign(appState.burger, { x: 0, y: 0, s: 1, spread: 0, finale: 0, screenX: -1 });
  appState.click = 0;
  appState.clickOn = false;
  appState.hovered = -1;
  appState.vel = 0;
}

function smoothstep(min, max, val) {
  let s = Math.min(Math.max((val - min) / (max - min), 0), 1);
  return s * s * (3 - 2 * s);
}

const rng1967 = mulberry32(1967);
const ul = sV.map((_, t) => ({
  pos: new THREE.Vector3(
    (t % 2 ? 1 : -1) * (2 + 2.5 * rng1967()),
    3.5 + 0.6 * t + 0.4 * rng1967(),
    -1.5 + 3 * rng1967()
  ),
  rot: new THREE.Euler(
    (rng1967() - 0.5) * 4,
    (rng1967() - 0.5) * 6,
    (rng1967() - 0.5) * 4
  )
}));
const us = [0, 0, 0, 0.015, 0, 0];
const uu = sV.map(() => new THREE.Vector3(
  (rng1967() - 0.5) * 0.36,
  (rng1967() - 0.5) * 1.4,
  (rng1967() - 0.5) * 0.26
));
const uc = sL.map(item => sV.indexOf(item.piece));

const easeCubic3d = e => e < 0.5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2;
const easeBack3d = (e, t = 1.7) => 1 + (t + 1) * Math.pow(e - 1, 3) + t * Math.pow(e - 1, 2);

function getTargetDpr(mult = 1, w = window.innerWidth, h = window.innerHeight) {
  let maxPixels = Math.sqrt(2400000 / Math.max(1, w * h));
  return Math.max(1, Math.min(window.devicePixelRatio || 1, 1.5, maxPixels) * mult);
}

export function init3DExperience(container) {
  const scene = new THREE.Scene();

  let webglContainer = container ? container.querySelector(".webgl") : document.querySelector(".webgl");
  if (!webglContainer) {
    webglContainer = document.createElement("div");
    webglContainer.className = "webgl";
    container.appendChild(webglContainer);
  }

  const getContainerSize = () => ({
    w: Math.max(1, webglContainer.clientWidth || window.innerWidth),
    h: Math.max(1, webglContainer.clientHeight || window.innerHeight)
  });

  let { w: canvasW, h: canvasH } = getContainerSize();
  let currentDpr = getTargetDpr(1, canvasW, canvasH);

  const camera = new THREE.PerspectiveCamera(30, canvasW / canvasH, 0.1, 40);
  camera.position.set(0, 0.55, 9);
  camera.lookAt(0, 0, 0);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: canvasW * canvasH * currentDpr * currentDpr <= 1600000,
      alpha: true,
      stencil: false,
      powerPreference: "high-performance"
    });
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(canvasW, canvasH, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;

    webglContainer.innerHTML = "";
    webglContainer.appendChild(renderer.domElement);
  } catch (err) {
    console.warn("WebGL not available in this environment. Falling back gracefully:", err);
    window.__burgerLoadError = true;
    document.documentElement.classList.add("is-model-unavailable");
    setTimeout(() => {
      window.__burgerReady = true;
      window.dispatchEvent(new Event("burger:ready"));
    }, 100);
    return {
      scene,
      camera,
      renderer: null,
      cleanup: () => {}
    };
  }

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambientLight);

  const dirLight1 = new THREE.DirectionalLight("#fff4e6", 1.9);
  dirLight1.position.set(3, 5, 5);
  scene.add(dirLight1);

  const dirLight2 = new THREE.DirectionalLight("#ffd29a", 1.6);
  dirLight2.position.set(-5, 1.5, -3);
  scene.add(dirLight2);

  const burgerGroup = new THREE.Group();
  scene.add(burgerGroup);

  let pieces = [];
  let pieceInfo = [];
  const upQuat = new THREE.Quaternion();
  const uhVec = new THREE.Vector3();
  const centerProj = new THREE.Vector3();
  const edgeProj = new THREE.Vector3();
  const rightAxis = new THREE.Vector3();

  const mState = {
    x: 0,
    y: 0,
    s: 0.8,
    rx: 0.1,
    ry: 0,
    rz: 0,
    idle: 0,
    rot: "",
    hover: sV.map(() => 0),
    spin: sV.map(() => 0)
  };

  const isCoarse = window.matchMedia("(pointer: coarse)").matches;
  const seedCount = isCoarse ? 14 : 22;
  const rngSeeds = mulberry32(67);
  const seedData = Array.from({ length: seedCount }, (_, t) => ({
    angle: (t / seedCount) * Math.PI * 2 + 0.4 * rngSeeds(),
    radius: 1.75 + 1.1 * rngSeeds(),
    z: -1.2 + 1.4 * rngSeeds(),
    speed: 0.05 + 0.07 * rngSeeds(),
    bob: rngSeeds() * Math.PI * 2,
    spin: new THREE.Vector3(rngSeeds() - 0.5, rngSeeds() - 0.5, rngSeeds() - 0.5).multiplyScalar(2),
    rot: new THREE.Euler(6 * rngSeeds(), 6 * rngSeeds(), 6 * rngSeeds()),
    size: 0.7 + 0.6 * rngSeeds(),
    ox: 0,
    oy: 0
  }));

  const seedGeo = new THREE.SphereGeometry(1, 8, 6);
  const seedMat = new THREE.MeshStandardMaterial({
    color: "#f4e3c1",
    roughness: 0.55
  });
  const seedMesh = new THREE.InstancedMesh(seedGeo, seedMat, seedCount);
  seedMesh.frustumCulled = false;
  scene.add(seedMesh);

  const dummySeed = new THREE.Object3D();

  const raycaster = new THREE.Raycaster();
  const mouseNdc = new THREE.Vector2(-10, -10);

  const onPointerMoveRay = e => {
    const rect = webglContainer.getBoundingClientRect();
    const rw = rect.width || window.innerWidth;
    const rh = rect.height || window.innerHeight;
    mouseNdc.x = ((e.clientX - rect.left) / rw) * 2 - 1;
    mouseNdc.y = -((e.clientY - rect.top) / rh) * 2 + 1;
    raycaster.setFromCamera(mouseNdc, camera);
    const intersects = raycaster.intersectObjects(pieces, false);
    const visibleHit = intersects.find(hit => hit.object.visible);
    if (visibleHit) {
      setHovered(sV.indexOf(visibleHit.object.name));
    } else {
      setHovered(-1);
    }
  };

  window.addEventListener("pointermove", onPointerMoveRay);

  let disposed = false;
  let loadSettled = false;
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath("/draco/");

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const loadTimeoutId = setTimeout(() => {
    if (disposed || loadSettled) return;
    loadSettled = true;
    console.warn("Timed out loading burger.glb; releasing loader gracefully.");
    dracoLoader.dispose();
    window.__burgerLoadError = true;
    document.documentElement.classList.add("is-model-unavailable");
    window.__burgerReady = true;
    window.dispatchEvent(new Event("burger:ready"));
  }, 12000);

  gltfLoader.load(
    "/models/burger.glb",
    gltf => {
      clearTimeout(loadTimeoutId);
      if (disposed) {
        dracoLoader.dispose();
        return;
      }
      loadSettled = true;
      const model = gltf.scene;
      pieces = sV.map(name => model.getObjectByName(name) || model);

      pieceInfo = pieces.map(piece => {
        piece.geometry.computeBoundingBox();
        const bbox = piece.geometry.boundingBox;
        const radius = bbox ? (bbox.max.x - bbox.min.x) / 2 : 0.6;
        const mat = piece.material;
        const baseColor = mat && mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
        const baseEmissive = mat && mat.emissive ? mat.emissive.clone() : new THREE.Color(0, 0, 0);
        if (mat) {
          mat.transparent = false;
          mat.depthWrite = true;
          mat.depthTest = true;
          mat.opacity = 1;
        }
        return {
          base: piece.position.clone(),
          radius: radius,
          mat: mat,
          baseColor: baseColor,
          baseEmissive: baseEmissive
        };
      });

      burgerGroup.add(model);

      const precompileDualVariants = () => {
        try {
          pieceInfo.forEach(info => {
            if (!info.mat) return;
            info.mat.transparent = true;
            info.mat.depthWrite = false;
            info.mat.needsUpdate = true;
          });
          renderer.compile(scene, camera);

          pieceInfo.forEach(info => {
            if (!info.mat) return;
            info.mat.transparent = false;
            info.mat.depthWrite = true;
            info.mat.opacity = 1;
            info.mat.needsUpdate = true;
          });
          renderer.compile(scene, camera);
        } catch {}
      };
      precompileDualVariants();
      recompileShaders = precompileDualVariants;

      dracoLoader.dispose();
      window.__burgerLoadError = false;
      window.__burgerReady = true;
      window.dispatchEvent(new Event("burger:ready"));
    },
    undefined,
    err => {
      clearTimeout(loadTimeoutId);
      if (disposed || loadSettled) {
        dracoLoader.dispose();
        return;
      }
      loadSettled = true;
      console.error("Error loading burger.glb:", err);
      dracoLoader.dispose();
      window.__burgerLoadError = true;
      document.documentElement.classList.add("is-model-unavailable");
      window.__burgerReady = true;
      window.dispatchEvent(new Event("burger:ready"));
    }
  );

  const onResize = () => {
    const { w, h } = getContainerSize();
    const nextDpr = getTargetDpr(1, w, h);
    if (w === canvasW && h === canvasH && nextDpr === currentDpr) {
      return;
    }
    canvasW = w;
    canvasH = h;
    currentDpr = nextDpr;
    camera.aspect = canvasW / canvasH;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(canvasW, canvasH, false);
  };
  window.addEventListener("resize", onResize);
  const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
  if (resizeObserver) resizeObserver.observe(webglContainer);

  let recompileShaders = () => {};
  let contextLost = false;
  let contextBroken = false;
  let contextRestoreTimer = 0;
  const contextLossTimestamps = [];

  const enterVisualUnavailable = () => {
    contextBroken = true;
    contextLost = true;
    if (contextRestoreTimer) {
      clearTimeout(contextRestoreTimer);
      contextRestoreTimer = 0;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (webglContainer) webglContainer.classList.add("is-model-unavailable");
    document.documentElement.classList.add("is-model-unavailable");
  };

  const onContextLost = e => {
    e.preventDefault();
    if (disposed) return;
    contextLost = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    const now = Date.now();
    while (contextLossTimestamps.length && now - contextLossTimestamps[0] > 60000) {
      contextLossTimestamps.shift();
    }
    contextLossTimestamps.push(now);
    if (contextLossTimestamps.length >= 3) {
      enterVisualUnavailable();
      return;
    }
    if (contextRestoreTimer) clearTimeout(contextRestoreTimer);
    contextRestoreTimer = setTimeout(() => {
      contextRestoreTimer = 0;
      if (!disposed && contextLost) {
        enterVisualUnavailable();
      }
    }, 4000);
  };

  const onContextRestored = () => {
    if (contextRestoreTimer) {
      clearTimeout(contextRestoreTimer);
      contextRestoreTimer = 0;
    }
    if (disposed || contextBroken) return;
    contextLost = false;
    if (webglContainer) webglContainer.classList.remove("is-model-unavailable");
    document.documentElement.classList.remove("is-model-unavailable");
    onResize();
    recompileShaders();
    try {
      renderer.render(scene, camera);
    } catch {}
    if (!rafId) {
      clock.getDelta();
      animate();
    }
  };
  renderer.domElement.addEventListener("webglcontextlost", onContextLost, false);
  renderer.domElement.addEventListener("webglcontextrestored", onContextRestored, false);

  const clock = new THREE.Clock();
  let hasInitializedState = false;
  let rafId = 0;
  const projectedSlots = sL.map(item => ({ idx: 0, side: item.side, x: 0, y: 0, h: 40, visible: false }));

  function animate() {
    if (disposed || contextLost || contextBroken) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(animate);

    const dt = Math.min(clock.getDelta(), 1 / 30);
    const elapsedTime = clock.getElapsedTime();
    const g = appState.p;

    const vHeight = 2 * Math.tan(THREE.MathUtils.degToRad(15)) * 9;
    const vWidth = vHeight * camera.aspect;
    const isMobile = vWidth < 0.85 * vHeight;
    const A = Math.min(Math.max(vWidth / 3.4, 0.55), 1.05);
    const toolbarOffset = Math.max(0, canvasH - window.innerHeight) * (vHeight / canvasH);

    const S = smoothstep(0.04, 0.42, g.anatomy) * (1 - smoothstep(0.05, 0.4, g.spin));
    const b = smoothstep(0.02, 0.1, g.layers) * (1 - smoothstep(0.9, 0.98, g.layers));
    const M = 5 - getLayerIndex(g.layers).value;
    const x = smoothstep(0, 0.25, g.spin) * (1 - smoothstep(0, 0.6, g.order));
    const C = smoothstep(0.1, 1, g.order);
    const T = smoothstep(0, 1, g.finaleIn);
    const y = smoothstep(0, 1, g.finale);
    const orderVacate = smoothstep(0.05, 0.42, g.order) * (1 - smoothstep(0.58, 0.94, g.finaleIn));
    const orderVisibility = 1 - orderVacate;

    const R = Math.max(S, appState.click) * (1 - T) + 0.75 * Math.sin(Math.PI * T);
    const anatomyWindow = smoothstep(0.18, 0.34, g.anatomy) * (1 - smoothstep(0.84, 0.96, g.anatomy)) * (1 - smoothstep(0, 0.02, g.layers));
    const w = Math.max(anatomyWindow, Math.min(appState.click, 1)) * (1 - b) * (1 - x) * (1 - T) * (appState.fly[5] || 0);

    const B = A * (1 - 0.28 * S) * (1 + 0.14 * x) * (1 - 0.1 * C) * (isMobile ? (1 - 0.15 * b) : 1);
    const P = B * (1 - 0.2 * (isMobile ? (1 - smoothstep(0.15, 0.9, g.hero)) : 0));

    const I = (isMobile ? 0 : 0.2 * vWidth) * (b + C);

    let interp = 0;
    if (pieceInfo.length === 6) {
      let o = Math.min(Math.floor(M), 5);
      let l = Math.min(o + 1, 5);
      let sVal = pieceInfo[o].base.y + (o - 2.5) * 0.5 * R;
      let nextS = pieceInfo[l].base.y + (l - 2.5) * 0.5 * R;
      interp = sVal + (nextS - sVal) * (M - o);
    }

    const L = toolbarOffset / 2 - 0.2 * A * (1 - b) * (1 - x) - (interp * B * 0.85 * b) + (isMobile ? (0.2 * vHeight * (b + C)) : 0);

    mState.idle += dt * (0.18 * (1 - R) * (1 - x) + 0.3 * C) * (1 - T);

    const U = smoothstep(0.12, 0.88, g.spin) * Math.PI * 2 + mState.idle;
    const F = Math.round(U / (2 * Math.PI)) * Math.PI * 2;
    const N = U + 0.35 * appState.pointer.x * (1 - T) + (F - U) * T;
    const O = (0.1 + 0.12 * appState.pointer.y + 0.12 * b) * (1 - T) + 0.04 * T;

    const G = A * (isMobile ? 0.62 : 0.72);
    const H = vWidth * (isMobile ? 0.42 : 0.43);

    const k = -H + 2 * H * y;
    const z = -vHeight / 2 + toolbarOffset + 1.25 * G + 0.08 * vHeight + 0.05 * Math.abs(Math.sin(y * Math.PI * 2)) * G;
    const V = -y * Math.PI * 2 * T;

    const targetX = I + (k - I) * T;
    const targetY = L + (z - L) * T;
    const targetS = P + (G - P) * T;

    if (!hasInitializedState) {
      mState.x = targetX;
      mState.y = targetY;
      mState.s = targetS;
      mState.rx = O;
      mState.ry = N;
      mState.rz = V;
      hasInitializedState = true;
    } else {
      mState.x = THREE.MathUtils.damp(mState.x, targetX, 4, dt);
      mState.y = THREE.MathUtils.damp(mState.y, targetY, 4, dt);
      mState.s = THREE.MathUtils.damp(mState.s, targetS, 4, dt);
    }

    const W = k - I;
    const X = z - L;
    const jSign = W < 0 ? 1 : -1;
    const J = T > 0.0005 && T < 0.9995;

    mState.ry = THREE.MathUtils.damp(mState.ry, N, 5, dt);
    mState.rx = THREE.MathUtils.damp(mState.rx, O, 5, dt);
    mState.rz = THREE.MathUtils.damp(mState.rz, V, 6, dt);

    burgerGroup.position.set(mState.x, mState.y, 0);
    burgerGroup.scale.setScalar(mState.s);
    burgerGroup.rotation.set(mState.rx, mState.ry, mState.rz);

    upQuat.copy(burgerGroup.quaternion).invert();

    appState.burger.x = mState.x;
    appState.burger.y = mState.y;
    appState.burger.s = mState.s;
    appState.burger.spread = R;
    appState.burger.finale = T;

    centerProj.set(mState.x, mState.y, 0).project(camera);
    const screenX = (0.5 * centerProj.x + 0.5) * canvasW;
    appState.burger.screenX = screenX;

    const finaleRolling = T > 0.98 && y > 0.001;
    for (let charItem of appState.finaleChars) {
      let isPast = finaleRolling && screenX > charItem.cx;
      if (isPast !== charItem.el.classList.contains("is-in")) {
        charItem.el.classList.toggle("is-in", isPast);
      }
    }

    const deg = String(Math.round(((mState.ry - mState.rz) * 180 / Math.PI % 360 + 360) % 360)).padStart(3, "0");
    if (deg !== mState.rot) {
      mState.rot = deg;
      if (appState.rotEl) appState.rotEl.textContent = deg;
    }

    for (let e = 0; e < pieces.length; e++) {
      let piece = pieces[e];
      let pInfo = pieceInfo[e];
      if (!pInfo) continue;
      let rPos = ul[e];
      let rU = uu[e];
      let aVal = 1 - (appState.fly[e] || 0);
      let oVal = aVal * aVal;
      let lVal = oVal * aVal;
      let sActive = b * Math.max(0, 1 - Math.abs(e - M));

      mState.hover[e] = THREE.MathUtils.damp(mState.hover[e], appState.hovered === e ? 1 : 0, 10, dt);
      let hoverVal = mState.hover[e] * (1 - T);

      let uVal = 0.45 * b * Math.min(Math.max(e - M, -1), 1);
      mState.spin[e] += 0.9 * dt * sActive;

      piece.position.set(
        pInfo.base.x + rPos.pos.x * oVal,
        pInfo.base.y + us[e] + (e - 2.5) * 0.5 * R + 0.035 * Math.sin(1.1 * elapsedTime + 1.7 * e) * R + 0.14 * hoverVal + uVal + rPos.pos.y * aVal,
        pInfo.base.z + rPos.pos.z * oVal + 0.5 * sActive
      );

      piece.rotation.set(
        rPos.rot.x * lVal + rU.x * appState.click + 0.5 * sActive + 0.05 * Math.sin(0.6 * elapsedTime + e) * R,
        rPos.rot.y * lVal + rU.y * appState.click + mState.spin[e] + 0.18 * Math.sin(0.5 * elapsedTime + 2 * e) * R,
        rPos.rot.z * lVal + rU.z * appState.click + 0.05 * Math.sin(0.7 * elapsedTime + 1.3 * e) * R
      );

      piece.scale.setScalar(1 + 0.3 * sActive);

      if (J) {
        let nFrac = Math.min(Math.max((T - 0.1 * e) / 0.5, 0), 1);
        let rFrac = easeCubic3d(nFrac);
        let iFrac = nFrac <= 0 ? 0 : easeBack3d(nFrac, 1.6);
        uhVec.set(W * (iFrac - T), X * (rFrac - T), 0).divideScalar(mState.s).applyQuaternion(upQuat);
        piece.position.add(uhVec);
        let aSin = Math.sin(Math.PI * nFrac);
        piece.rotation.z += 0.3 * jSign * aSin;
        piece.rotation.y += (e % 2 ? 1 : -1) * 0.9 * aSin;
        let oScale = B + (G - B) * T;
        piece.scale.multiplyScalar((B + (G - B) * rFrac) / oScale);
      }

      let targetOpacity = orderVisibility;
      if (pInfo.mat) {
        const fadeOut = Math.max(0, b - sActive);
        targetOpacity = (1 - 0.82 * fadeOut) * orderVisibility;
        const shouldBeTransparent = targetOpacity < 0.995;
        const nextOpacity = shouldBeTransparent ? targetOpacity : 1;

        pInfo.mat.color.copy(pInfo.baseColor);
        if (pInfo.mat.emissive) {
          pInfo.mat.emissive.copy(pInfo.baseEmissive);
        }
        if (pInfo.mat.transparent !== shouldBeTransparent) {
          pInfo.mat.transparent = shouldBeTransparent;
          pInfo.mat.depthWrite = !shouldBeTransparent;
          pInfo.mat.needsUpdate = true;
        }
        if (Math.abs(pInfo.mat.opacity - nextOpacity) > 0.0005) {
          pInfo.mat.opacity = nextOpacity;
        }
        piece.renderOrder = 0;
      }
      piece.visible = (appState.fly[e] || 0) > 0.001 && targetOpacity > 0.01;
    }

    rightAxis.setFromMatrixColumn(camera.matrixWorld, 0);
    const winW = canvasW;
    const winH = canvasH;
    const edgePad = 10;
    const topReserve = Math.max(56, appState.navReserveTop || 76);
    const bottomReserve = Math.max(20, appState.navReserveBottom || 24);
    const opVal = w.toFixed(2);

    if (w < 0.004) {
      for (let t = 0; t < sL.length; t++) {
        let labelEl = appState.labelEls[t];
        if (labelEl && labelEl.style.opacity !== "0") {
          labelEl.style.opacity = "0";
          labelEl.style.setProperty("--reveal", "0");
        }
      }
    } else {
      for (let t = 0; t < sL.length; t++) {
        const slot = projectedSlots[t];
        slot.idx = t;
        slot.visible = false;
        let labelEl = appState.labelEls[t];
        if (!labelEl) continue;
        let meshIdx = uc[t];
        let pieceMesh = pieces[meshIdx];
        let pInfo = pieceInfo[meshIdx];
        if (!pieceMesh || !pInfo) continue;

        pieceMesh.getWorldPosition(centerProj);
        edgeProj.copy(centerProj).addScaledVector(rightAxis, pInfo.radius * mState.s);
        centerProj.project(camera);
        edgeProj.project(camera);

        let iX = (0.5 * centerProj.x + 0.5) * winW;
        let aY = (-0.5 * centerProj.y + 0.5) * winH;
        let oRad = 0.5 * Math.abs(edgeProj.x - centerProj.x) * winW;
        let isLeft = sL[t].side === "left";
        let lSign = isLeft ? -1 : 1;
        let metric = appState.labelMetrics[t];
        let lw = metric ? metric.w : Math.min(168, winW * 0.44);
        let lh = metric ? metric.h : 44;

        let rawX = iX + lSign * oRad * 0.5;
        let clampedX;
        if (isLeft) {
          let minLeftAnchor = Math.min(winW - edgePad, edgePad + lw);
          clampedX = Math.min(winW - edgePad, Math.max(minLeftAnchor, rawX));
        } else {
          let maxRightAnchor = Math.max(edgePad, winW - edgePad - lw);
          clampedX = Math.max(edgePad, Math.min(maxRightAnchor, rawX));
        }

        let minY = topReserve + lh * 0.5;
        let maxY = Math.max(minY, winH - bottomReserve - lh * 0.5);
        let clampedY = Math.max(minY, Math.min(maxY, aY));

        slot.x = clampedX;
        slot.y = clampedY;
        slot.h = lh;
        slot.visible = true;
      }

      for (const side of ["left", "right"]) {
        const group = projectedSlots.filter(s => s.visible && s.side === side);
        if (group.length > 1) {
          group.sort((a, b) => a.y - b.y);
          for (let k = 1; k < group.length; k++) {
            const prev = group[k - 1];
            const curr = group[k];
            const minGap = prev.h * 0.5 + curr.h * 0.5 + 6;
            if (curr.y - prev.y < minGap) {
              curr.y = prev.y + minGap;
            }
          }
          const last = group[group.length - 1];
          const maxBottom = Math.max(topReserve + last.h * 0.5, winH - bottomReserve - last.h * 0.5);
          if (last.y > maxBottom) {
            const shift = last.y - maxBottom;
            for (let k = 0; k < group.length; k++) {
              const minTop = topReserve + group[k].h * 0.5;
              group[k].y = Math.max(minTop, group[k].y - shift);
            }
          }
        }
      }

      for (let t = 0; t < sL.length; t++) {
        const slot = projectedSlots[t];
        let labelEl = appState.labelEls[t];
        if (!labelEl || !slot.visible) continue;
        let trans = `translate3d(${slot.x.toFixed(0)}px, ${slot.y.toFixed(0)}px, 0)`;
        if (labelEl.style.transform !== trans) labelEl.style.transform = trans;
        if (labelEl.style.opacity !== opVal) {
          labelEl.style.opacity = opVal;
          labelEl.style.setProperty("--reveal", opVal);
        }
      }
    }

    const seedVelFactor = Math.min(0.02 * Math.abs(appState.vel), 1.5);
    const seedScale = appState.seeds * (1 - y) * orderVisibility;
    seedMesh.visible = seedScale > 0.002;
    const ptrX = (appState.pointer.x * vWidth) / 2;
    const ptrY = (appState.pointer.y * vHeight) / 2;
    const spreadFactor = 0.85 + 1.15 * Math.min(R, 1);

    for (let e = 0; e < seedCount; e++) {
      let sd = seedData[e];
      sd.angle += (sd.speed + 0.3 * seedVelFactor) * dt;
      sd.rot.x += sd.spin.x * dt * (1 + seedVelFactor);
      sd.rot.y += sd.spin.y * dt;
      sd.rot.z += sd.spin.z * dt;

      let rVal = sd.radius * mState.s;
      let zNorm = (sd.z + 1.2) / 1.4;
      let dX = mState.x + Math.cos(sd.angle) * rVal * 1.15 + 0.3 * appState.pointer.x * zNorm;
      let dY = mState.y + Math.sin(sd.angle) * rVal * spreadFactor + 0.06 * Math.sin(0.8 * elapsedTime + sd.bob) - 0.2 * appState.pointer.y * zNorm;

      let vDiff = dX + sd.ox - ptrX;
      let uDiff = dY + sd.oy - ptrY;
      let dist = Math.hypot(vDiff, uDiff) || 1;
      let repel = Math.max(0, 0.9 - dist) / 0.9;

      sd.ox = THREE.MathUtils.damp(sd.ox, sd.ox + (vDiff / dist) * repel * 0.6, 12, dt);
      sd.oy = THREE.MathUtils.damp(sd.oy, sd.oy + (uDiff / dist) * repel * 0.6, 12, dt);
      sd.ox = THREE.MathUtils.damp(sd.ox, 0, 1.6, dt);
      sd.oy = THREE.MathUtils.damp(sd.oy, 0, 1.6, dt);

      dummySeed.position.set(dX + sd.ox, dY + sd.oy, sd.z);
      dummySeed.rotation.copy(sd.rot);
      let sScale = sd.size * seedScale;
      dummySeed.scale.set(0.075 * sScale, 0.04 * sScale, 0.022 * sScale);
      dummySeed.updateMatrix();
      seedMesh.setMatrixAt(e, dummySeed.matrix);
    }
    seedMesh.instanceMatrix.needsUpdate = true;

    renderer.render(scene, camera);

    if (afterRenderListeners.size > 0) {
      for (const fn of afterRenderListeners) {
        try {
          fn(renderer.domElement);
        } catch {}
      }
    }
  }

  animate();

  return {
    scene,
    camera,
    renderer,
    cleanup: () => {
      disposed = true;
      afterRenderListeners.clear();
      clearTimeout(loadTimeoutId);
      if (contextRestoreTimer) {
        clearTimeout(contextRestoreTimer);
        contextRestoreTimer = 0;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost, false);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored, false);
      window.removeEventListener("resize", onResize);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener("pointermove", onPointerMoveRay);
      dracoLoader.dispose();
      seedGeo.dispose();
      seedMat.dispose();
      scene.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            for (const key of Object.keys(m)) {
              const val = m[key];
              if (val && typeof val.dispose === "function") val.dispose();
            }
            m.dispose();
          }
        }
      });
      if (renderer.renderLists && typeof renderer.renderLists.dispose === "function") {
        renderer.renderLists.dispose();
      }
      renderer.dispose();
      if (typeof renderer.forceContextLoss === "function") {
        try {
          renderer.forceContextLoss();
        } catch {}
      }
      if (webglContainer) webglContainer.innerHTML = "";
      window.__burgerReady = false;
      window.__loaderReady = false;
    }
  };
}
