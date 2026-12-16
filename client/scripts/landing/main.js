import { formatPeso } from "/shared/config.js";
import { fetchBootstrap } from "../core/api.js";
import { getCartStore } from "../core/cart-store.js";
import { attachStageParallax, isReducedMotion } from "../core/motion.js";
import { initCustomerRouter, registerPageController } from "../core/router-barba.js";
import { registerLenis } from "../core/scroll-lock.js";
import { createProductStage, disposeStageCleanups, mountOfflineBanner } from "../core/ui-shell.js";
import SplitText from "../../vendor/SplitText.js";
import {
  appState,
  getLayerIndex,
  init3DExperience,
  onHoverChange,
  resetState
} from "./burger3d.js";
import { BRAND, LAYERS, PIECE_ORDER, TOTAL_CALORIES } from "./content.js";
import { mountLandingGreeting } from "./greeting.js";
import { initLoader } from "./loader.js";

const themes = {
  intro: { bg: "#e8971c", ink: "#2a1205" },
  layers: { bg: "#f6e6c8", ink: "#2a1205" },
  recipe: { bg: "#b81f14", ink: "#fff2dc" },
  finale: { bg: "#2a1205", ink: "#fff2dc" }
};

function switchTheme(root, theme, sectionTag) {
  const backdrop = root.querySelector(".backdrop");
  const fade = root.querySelector(".backdrop__fade");

  if (backdrop && fade && backdrop.dataset.bg !== theme.bg) {
    if (window.gsap) {
      window.gsap.killTweensOf(fade);
      if (Number(window.gsap.getProperty(fade, "opacity")) > 0.5) {
        backdrop.style.backgroundColor = fade.style.backgroundColor;
      }
      backdrop.dataset.bg = theme.bg;
      fade.style.backgroundColor = theme.bg;
      window.gsap.fromTo(
        fade,
        { opacity: 0 },
        {
          opacity: 1,
          duration: 0.8,
          ease: "power2.out",
          onComplete: () => {
            backdrop.style.backgroundColor = theme.bg;
            window.gsap.set(fade, { opacity: 0 });
          }
        }
      );
    } else {
      backdrop.style.backgroundColor = theme.bg;
    }
  }

  document.documentElement.style.setProperty("--nav-bg", theme.bg);
  document.documentElement.classList.toggle("theme-dark", theme.ink !== themes.intro.ink);

  const secEl = root.querySelector(".readout__sec");
  if (secEl) secEl.textContent = sectionTag;
}

function hydrateContent(root) {
  const labelsRoot = root.querySelector(".labels");
  if (labelsRoot) {
    const labelNodes = labelsRoot.querySelectorAll(".label");
    LAYERS.forEach((layer, idx) => {
      const node = labelNodes[idx];
      if (!node) return;
      node.className = `label label--${layer.side}`;
      const strong = node.querySelector(".label__text strong");
      const span = node.querySelector(".label__text span");
      if (strong) strong.textContent = layer.label;
      if (span) span.textContent = `${layer.kcal} kcal · ${layer.spec}`;
    });
  }

  const layerArticles = root.querySelectorAll(".layers__stack .layer-copy");
  LAYERS.forEach((layer, idx) => {
    const article = layerArticles[idx];
    if (!article) return;
    const numEl = article.querySelector(".layer-copy__num");
    const titleEl = article.querySelector(".layer-copy__title");
    const bodyEl = article.querySelector(".layer-copy__body");
    const detailEl = article.querySelector(".layer-copy__specs span");
    const kcalEl = article.querySelector(".layer-copy__specs strong");
    if (numEl) numEl.textContent = String(idx + 1).padStart(2, "0");
    if (titleEl) titleEl.textContent = layer.title;
    if (bodyEl) bodyEl.textContent = layer.copy;
    if (detailEl) detailEl.textContent = layer.chip;
    if (kcalEl) kcalEl.textContent = `${layer.kcal} kcal`;
  });
}

const DEFAULT_FEATURED_ITEM = {
  id: "mb-b04",
  code: "N°04",
  name: "Quadruple Monster Burger",
  tagline: "Four layers of beef for the ultimate burger lover!",
  price: 249,
  stageKind: "burger",
  isNew: true,
  image: {
    sm: "/assets/products/quadruple-monster-sm.webp?v=7f5b8e53",
    lg: "/assets/products/quadruple-monster-lg.webp?v=f2c28d36",
    smWidth: 300,
    smHeight: 225,
    lgWidth: 560,
    lgHeight: 420,
    alt: "Quadruple Monster Burger"
  }
};

function renderFeaturedItem(root, featured) {
  if (!featured) return () => {};

  const titleEl = root.querySelector("#featured-title");
  const taglineEl = root.querySelector("#featured-tagline");
  const priceEl = root.querySelector("#featured-price");
  const ctaEl = root.querySelector("#featured-order-cta");
  const stageSlot = root.querySelector("#featured-stage-slot");
  const orderSection = root.querySelector("#order");

  if (titleEl) titleEl.textContent = featured.name;
  if (taglineEl) taglineEl.textContent = featured.tagline;
  if (priceEl) priceEl.textContent = formatPeso(featured.price);
  if (ctaEl) {
    ctaEl.setAttribute("href", `/order?item=${encodeURIComponent(featured.id)}`);
    ctaEl.setAttribute("aria-label", `Order ${featured.name}`);
  }
  if (stageSlot) {
    disposeStageCleanups(stageSlot);
    stageSlot.textContent = "";
    const stage = createProductStage(featured, {
      host: "canvas",
      size: "featured",
      showNewSticker: true,
      lazy: false
    });
    stageSlot.appendChild(stage);
  }
  return orderSection ? attachStageParallax(orderSection) : () => {};
}

async function hydrateFeaturedShowcase(root, onUpdated) {
  let featured = null;
  try {
    const boot = await fetchBootstrap();
    featured = boot.featuredItem || null;
  } catch {
    featured = null;
  }
  if (!featured) return null;
  if (typeof onUpdated === "function") onUpdated(featured);
  return featured;
}

let activeTeardown = null;

export function unmountLanding() {
  if (activeTeardown) {
    const fn = activeTeardown;
    activeTeardown = null;
    fn();
  }
}

export function mountLanding(container) {
  unmountLanding();
  const root = container || document;
  const siteContainer = root.querySelector(".site");
  if (!siteContainer) return () => {};

  const cleanups = [];
  const addListener = (target, ev, fn, opts) => {
    target.addEventListener(ev, fn, opts);
    cleanups.push(() => target.removeEventListener(ev, fn, opts));
  };

  resetState();
  window.__burgerReady = false;
  window.__loaderReady = false;
  let seenSession = false;
  try {
    seenSession = sessionStorage.getItem("menuburger_seen") === "1";
  } catch {
    seenSession = false;
  }
  document.documentElement.classList.remove("theme-dark", "is-scrolled", "is-model-unavailable");
  if (!seenSession) {
    document.documentElement.classList.add("mb-loader-active");
  } else {
    document.documentElement.classList.remove("mb-loader-active");
    const loaderEl = root.querySelector(".loader");
    if (loaderEl) loaderEl.style.display = "none";
  }
  document.documentElement.style.setProperty("--nav-bg", themes.intro.bg);

  cleanups.push(mountOfflineBanner());
  cleanups.push(mountLandingGreeting(root));
  hydrateContent(root);

  let disposed = false;
  let introTl = null;
  let introRevealed = false;
  let parallaxCleanup = renderFeaturedItem(root, DEFAULT_FEATURED_ITEM);
  hydrateFeaturedShowcase(root, (serverFeatured) => {
    if (disposed || !serverFeatured) return;
    parallaxCleanup();
    parallaxCleanup = renderFeaturedItem(root, serverFeatured);
    if (window.ScrollTrigger) {
      window.ScrollTrigger.refresh();
    }
  });

  history.scrollRestoration = "manual";
  window.scrollTo(0, 0);

  const scene3d = init3DExperience(siteContainer);
  const isReduced = isReducedMotion();

  const lenis = new window.Lenis({
    lerp: isReduced ? 1 : 0.085,
    wheelMultiplier: 0.9,
    smoothTouch: false
  });
  const unregisterLenis = registerLenis(lenis);
  lenis.stop();

  const syncScrolled = () => {
    document.documentElement.classList.toggle("is-scrolled", window.scrollY > 12);
  };
  syncScrolled();
  addListener(window, "scroll", syncScrolled, { passive: true });

  const scrollPctEl = root.querySelector(".readout__pct");
  let lastPct = "";
  lenis.on("scroll", (e) => {
    appState.vel = e.velocity;
    syncScrolled();
    window.ScrollTrigger.update();
    const pct = String(Math.round(100 * e.progress)).padStart(2, "0");
    if (scrollPctEl && pct !== lastPct) {
      scrollPctEl.textContent = lastPct = pct;
    }
  });

  const { gsap, ScrollTrigger } = window;
  gsap.registerPlugin(ScrollTrigger, SplitText);
  ScrollTrigger.config({ ignoreMobileResize: true });

  const tickerCallback = (time) => lenis.raf(time * 1000);
  gsap.ticker.add(tickerCallback);
  gsap.ticker.lagSmoothing(0);

  appState.rotEl = root.querySelector(".readout b");
  appState.labelEls = LAYERS.map((_, i) => root.querySelectorAll(".label")[i]);

  let labelMeasureTimer = 0;
  function measureLabelMetrics() {
    if (disposed) return;
    const navEl = root.querySelector(".nav");
    const bottomDock = document.getElementById("mb-bottom-nav");
    const dockVisible =
      bottomDock &&
      bottomDock.offsetHeight > 0 &&
      !bottomDock.classList.contains("is-route-hidden") &&
      window.getComputedStyle(bottomDock).display !== "none";
    appState.navReserveTop = (navEl ? Math.ceil(navEl.getBoundingClientRect().height) : 68) + 12;
    appState.navReserveBottom = dockVisible ? Math.ceil(bottomDock.getBoundingClientRect().height) + 28 : 24;
    appState.labelMetrics = appState.labelEls.map((el) => {
      if (!el) return { w: 148, h: 44 };
      const rect = el.getBoundingClientRect();
      return {
        w: Math.max(48, Math.ceil(rect.width || el.offsetWidth || 148)),
        h: Math.max(24, Math.ceil(rect.height || el.offsetHeight || 44))
      };
    });
  }
  const scheduleLabelMeasure = () => {
    if (labelMeasureTimer) clearTimeout(labelMeasureTimer);
    labelMeasureTimer = setTimeout(() => {
      labelMeasureTimer = 0;
      measureLabelMetrics();
    }, 90);
  };
  measureLabelMetrics();
  addListener(window, "resize", scheduleLabelMeasure, { passive: true });
  cleanups.push(() => {
    if (labelMeasureTimer) {
      clearTimeout(labelMeasureTimer);
      labelMeasureTimer = 0;
    }
  });

  function updateFinaleChars() {
    appState.finaleChars = Array.from(root.querySelectorAll(".finale__char")).map((el) => {
      const rect = el.getBoundingClientRect();
      return { el, cx: rect.left + rect.width / 2, w: rect.width };
    });
  }
  addListener(window, "resize", updateFinaleChars);

  const cursor = root.querySelector(".cursor");
  const cursorLabel = cursor?.querySelector(".cursor__label");
  const cursorCoords = cursor?.querySelector(".cursor__coords");
  const quickCursorX = cursor ? gsap.quickTo(cursor, "x", { duration: 0.35, ease: "power3" }) : null;
  const quickCursorY = cursor ? gsap.quickTo(cursor, "y", { duration: 0.35, ease: "power3" }) : null;

  addListener(window, "pointermove", (e) => {
    appState.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    appState.pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    quickCursorX?.(e.clientX);
    quickCursorY?.(e.clientY);
    cursor?.classList.add("is-live");
    if (cursorCoords) {
      cursorCoords.textContent = `X${String(Math.round(e.clientX)).padStart(4, "0")} Y${String(Math.round(e.clientY)).padStart(4, "0")}`;
    }
  });

  cleanups.push(
    onHoverChange((hoverIdx) => {
      if (!cursor || !cursorLabel) return;
      const isHovered = hoverIdx >= 0;
      cursor.classList.toggle("is-active", isHovered);
      document.body.style.cursor = isHovered ? "pointer" : "";
      if (isHovered) {
        const pieceData = LAYERS.find((item) => item.piece === PIECE_ORDER[hoverIdx]);
        if (pieceData) {
          cursorLabel.textContent = `${pieceData.label} · ${pieceData.kcal} cal`;
        }
      } else {
        cursorLabel.textContent = "Inspect";
      }
    })
  );

  let heroChars = [];
  let heroRaf = 0;
  let mouseX = -1e4;
  let mouseY = -1e4;
  let heroCharCoords = null;

  const updateHeroFont = () => {
    heroRaf = 0;
    if (!heroChars.length || appState.p.hero > 0.6) return;
    if (!heroCharCoords) {
      heroCharCoords = heroChars.map((el) => {
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
    }
    const radius = 0.17 * window.innerWidth;
    heroChars.forEach((el, idx) => {
      const o = Math.max(
        0,
        1 - Math.hypot(mouseX - heroCharCoords[idx].x, (mouseY - heroCharCoords[idx].y) * 1.3) / radius
      );
      el.style.fontVariationSettings = `"wdth" ${(75 + 25 * o * o).toFixed(1)}, "opsz" 96`;
    });
  };

  addListener(window, "pointermove", (e) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (!heroRaf) heroRaf = requestAnimationFrame(updateHeroFont);
  });
  addListener(window, "resize", () => {
    heroCharCoords = null;
  });

  gsap.set(root.querySelectorAll(".hero [data-reveal]"), { autoAlpha: 0, y: 24 });

  const heroWordEl = root.querySelector(".hero__word");
  if (heroWordEl) {
    gsap.killTweensOf(heroWordEl);
    gsap.set(heroWordEl, { clearProps: "transform,translate" });
  }
  const heroSplit = SplitText.create(heroWordEl, { type: "chars", mask: "chars", charsClass: "char" });
  heroChars = heroSplit.chars;
  gsap.killTweensOf(heroSplit.chars);
  gsap.set(heroSplit.chars, { yPercent: 115, clearProps: "opacity" });

  const runIntroLanding = () => {
    if (disposed) return;
    try {
      sessionStorage.setItem("menuburger_seen", "1");
    } catch {}
    document.documentElement.classList.add("mb-seen-session");
    const tl = gsap.timeline({
      defaults: { ease: "expo.out" },
      onComplete: () => {
        if (disposed) return;
        lenis.start();
        const initialHash = window.location.hash;
        if (initialHash && /^#[a-zA-Z0-9_-]+$/.test(initialHash)) {
          const targetEl = root.querySelector(initialHash);
          if (targetEl) {
            lenis.scrollTo(targetEl, { immediate: isReduced, duration: isReduced ? 0 : 0.9 });
          }
        }
      }
    });
    introTl = tl;

    tl.to(root.querySelector(".loader__count span"), { yPercent: -110, duration: isReduced ? 0.01 : 0.5, ease: "power3.in" })
      .to(root.querySelector(".loader"), { clipPath: "inset(0% 0% 100% 0%)", duration: isReduced ? 0.01 : 1.1, ease: "expo.inOut" }, "<0.15")
      .add("land", "<0.35")
      .call(() => {
        if (!disposed) {
          document.documentElement.classList.remove("mb-loader-active");
        }
      }, null, "land+=0.15");

    [0, 1, 2, 3, 4, 5].forEach((_, idx) => {
      tl.to(
        appState.fly,
        {
          [idx]: 1,
          duration: isReduced ? 0.01 : 1.5,
          ease: "power3.out"
        },
        `land+=${isReduced ? 0 : 0.13 * idx}`
      );
    });

    tl.to(heroSplit.chars, { yPercent: 0, duration: isReduced ? 0.01 : 1.2, stagger: isReduced ? 0 : 0.045 }, "land+=0.35")
      .to(root.querySelectorAll(".hero [data-reveal]"), { autoAlpha: 1, y: 0, duration: isReduced ? 0.01 : 1, stagger: isReduced ? 0 : 0.08 }, "land+=0.8")
      .call(() => {
        introRevealed = true;
      }, null, "land+=0.85")
      .to(appState, { seeds: 1, duration: isReduced ? 0.01 : 2, ease: "power2.out" }, "land+=0.6");
  };

  let loaderCleanup = () => {};
  if (seenSession) {
    window.__loaderReady = true;
    runIntroLanding();
  } else {
    loaderCleanup = initLoader({
      root,
      onReady: () => {
        runIntroLanding();
      }
    });
  }

  ScrollTrigger.create({
    trigger: root.querySelector("#hero"),
    start: "top top",
    end: "bottom top",
    onUpdate: (e) => {
      appState.p.hero = e.progress;
    },
    onToggle: (e) => e.isActive && switchTheme(root, themes.intro, "N°00 Welcome")
  });

  gsap.fromTo(
    heroWordEl,
    { x: 0, xPercent: 0, yPercent: 0 },
    {
      x: 0,
      xPercent: 0,
      yPercent: -30,
      ease: "none",
      scrollTrigger: {
        trigger: root.querySelector("#hero"),
        start: "top top",
        end: "bottom top",
        scrub: true
      }
    }
  );

  gsap.to(root.querySelector(".hero__outline"), {
    yPercent: 40,
    rotate: -6,
    ease: "none",
    scrollTrigger: {
      trigger: root.querySelector("#hero"),
      start: "top top",
      end: "bottom top",
      scrub: true
    }
  });

  const calorieNumEl = root.querySelector(".anatomy__count-num");
  ScrollTrigger.create({
    trigger: root.querySelector("#anatomy"),
    start: "top top",
    end: "+=200%",
    pin: true,
    onUpdate: (e) => {
      appState.p.anatomy = e.progress;
      const valStr = String(Math.round(TOTAL_CALORIES * gsap.utils.clamp(0, 1, (e.progress - 0.3) / 0.35)));
      if (calorieNumEl && calorieNumEl.textContent !== valStr) {
        calorieNumEl.textContent = valStr;
      }
    },
    onToggle: (e) => e.isActive && switchTheme(root, themes.intro, "N°01 Ingredients")
  });

  const anatomyTitleSplit = SplitText.create(root.querySelector(".anatomy__title"), { type: "words,chars", mask: "words" });
  gsap.from(anatomyTitleSplit.words, {
    yPercent: 110,
    duration: isReduced ? 0.01 : 1,
    stagger: isReduced ? 0 : 0.07,
    ease: "expo.out",
    scrollTrigger: {
      trigger: root.querySelector("#anatomy"),
      start: "top 60%",
      toggleActions: "play none none reverse"
    }
  });

  gsap.from(root.querySelectorAll(".anatomy [data-fade]"), {
    autoAlpha: 0,
    y: 20,
    duration: isReduced ? 0.01 : 0.8,
    stagger: isReduced ? 0 : 0.1,
    ease: "power3.out",
    scrollTrigger: {
      trigger: root.querySelector("#anatomy"),
      start: "top 40%",
      toggleActions: "play none none reverse"
    }
  });

  const layerArticles = gsap.utils.toArray(root.querySelectorAll(".layer-copy"));
  const layerTitleSplits = layerArticles.map((el) =>
    SplitText.create(el.querySelector(".layer-copy__title"), { type: "chars", mask: "chars" })
  );
  layerTitleSplits.forEach((sp) => gsap.set(sp.chars, { yPercent: 115 }));
  gsap.set(root.querySelectorAll(".layer-copy .fade"), { autoAlpha: 0, y: 18 });

  const layersNowEl = root.querySelector(".layers__now");
  const layerTickEls = gsap.utils.toArray(root.querySelectorAll(".layers__tick"));
  let activeLayerIndex = -1;

  function showLayer(idx) {
    if (idx === activeLayerIndex) return;
    const prev = activeLayerIndex;
    activeLayerIndex = idx;

    if (prev >= 0) {
      gsap.to(layerTitleSplits[prev].chars, {
        yPercent: -115,
        duration: isReduced ? 0.01 : 0.45,
        stagger: isReduced ? 0 : 0.01,
        ease: "power3.in",
        overwrite: true
      });
      gsap.to(layerArticles[prev].querySelectorAll(".fade"), {
        autoAlpha: 0,
        y: -14,
        duration: isReduced ? 0.01 : 0.35,
        overwrite: true
      });
    }

    gsap.fromTo(
      layerTitleSplits[idx].chars,
      { yPercent: 115 },
      {
        yPercent: 0,
        duration: isReduced ? 0.01 : 0.9,
        stagger: isReduced ? 0 : 0.022,
        ease: "expo.out",
        delay: isReduced ? 0 : 0.22 * (prev >= 0),
        overwrite: true
      }
    );

    gsap.fromTo(
      layerArticles[idx].querySelectorAll(".fade"),
      { autoAlpha: 0, y: 18 },
      {
        autoAlpha: 1,
        y: 0,
        duration: isReduced ? 0.01 : 0.8,
        stagger: isReduced ? 0 : 0.07,
        ease: "expo.out",
        delay: isReduced ? 0 : 0.3,
        overwrite: true
      }
    );

    if (layersNowEl) layersNowEl.textContent = String(idx + 1).padStart(2, "0");
    layerTickEls.forEach((tick, r) => tick.classList.toggle("is-on", r <= idx));
  }

  ScrollTrigger.create({
    trigger: root.querySelector("#layers"),
    start: "top top",
    end: "+=500%",
    pin: true,
    onUpdate: (e) => {
      appState.p.layers = e.progress;
      if (e.progress > 0.03) {
        showLayer(Math.round(getLayerIndex(e.progress).lin));
      }
    },
    onToggle: (e) => e.isActive && switchTheme(root, themes.layers, "N°02 Layers")
  });

  const spinStatementSplit = SplitText.create(root.querySelector(".spin__statement"), { type: "words,chars" });
  const isPointerCoarse = window.matchMedia("(pointer: coarse)").matches;

  gsap
    .timeline({
      scrollTrigger: {
        trigger: root.querySelector("#spin"),
        start: "top top",
        end: "+=220%",
        pin: true,
        scrub: isReduced ? true : 0.6,
        onUpdate: (e) => {
          appState.p.spin = e.progress;
        },
        onToggle: (e) => e.isActive && switchTheme(root, themes.recipe, "N°03 Standard")
      }
    })
    .fromTo(root.querySelector(".marquee--a .marquee__track"), { xPercent: 0 }, { xPercent: -50, ease: "none", duration: 1 }, 0)
    .fromTo(root.querySelector(".marquee--b .marquee__track"), { xPercent: -50 }, { xPercent: 0, ease: "none", duration: 1 }, 0)
    .fromTo(
      isPointerCoarse ? spinStatementSplit.words : spinStatementSplit.chars,
      { opacity: 0.14 },
      {
        opacity: 1,
        stagger: isPointerCoarse ? 0.06 : 0.012,
        ease: "none",
        duration: 0.2
      },
      0.25
    )
    .from(root.querySelector(".spin__eyebrow"), { autoAlpha: 0, y: 20, duration: 0.15 }, 0.1);

  ScrollTrigger.create({
    trigger: root.querySelector("#order"),
    start: "top bottom",
    end: "top top",
    onUpdate: (e) => {
      appState.p.order = e.progress;
    }
  });

  ScrollTrigger.create({
    trigger: root.querySelector("#order"),
    start: "top 60%",
    end: "bottom top",
    onToggle: (e) => e.isActive && switchTheme(root, themes.intro, "N°04 Order")
  });

  const orderTitleSplit = SplitText.create(root.querySelector(".order__title"), { type: "words", mask: "words" });
  gsap.from(orderTitleSplit.words, {
    yPercent: 112,
    duration: isReduced ? 0.01 : 1,
    stagger: isReduced ? 0 : 0.06,
    ease: "expo.out",
    scrollTrigger: {
      trigger: root.querySelector("#order"),
      start: "top 65%",
      toggleActions: "play none none reverse"
    }
  });

  gsap.from(root.querySelectorAll(".order [data-fade]"), {
    autoAlpha: 0,
    y: 22,
    duration: isReduced ? 0.01 : 0.75,
    stagger: isReduced ? 0 : 0.07,
    ease: "expo.out",
    scrollTrigger: {
      trigger: root.querySelector("#order"),
      start: "top 88%",
      once: true
    }
  });

  const cartStore = getCartStore();
  const navCartLink = root.querySelector("#nav-cart-link");
  const navCartCount = root.querySelector("#nav-cart-count");
  let lastNavCount = null;

  function syncCartUI(state) {
    const count = state.totals.itemCount;
    if (navCartCount) {
      navCartCount.textContent = String(count);
      if (lastNavCount !== null && lastNavCount !== count && !isReduced) {
        navCartCount.classList.remove("is-tick-up", "is-tick-down");
        void navCartCount.offsetWidth;
        navCartCount.classList.add(count > lastNavCount ? "is-tick-up" : "is-tick-down");
      }
      lastNavCount = count;
    }
    if (navCartLink) {
      navCartLink.setAttribute("aria-label", count === 1 ? "View cart, 1 item" : `View cart, ${count} items`);
    }
  }

  cleanups.push(cartStore.subscribe(syncCartUI));
  syncCartUI(cartStore.getState());

  const filmSection = root.querySelector("#film");
  const filmTitleEl = filmSection?.querySelector(".film__title");
  const filmTitleSplit = filmTitleEl ? SplitText.create(filmTitleEl, { type: "words", mask: "words" }) : null;

  if (filmSection) {
    ScrollTrigger.create({
      trigger: filmSection,
      start: "top 65%",
      end: "bottom 35%",
      onToggle: (e) => {
        if (e.isActive) {
          appState.p.order = 1;
          switchTheme(root, themes.intro, "N°04 · Reel");
        }
      },
      onLeaveBack: () => switchTheme(root, themes.intro, "N°04 Order")
    });

    if (filmTitleSplit) {
      gsap.from(filmTitleSplit.words, {
        yPercent: 112,
        duration: isReduced ? 0.01 : 0.9,
        stagger: isReduced ? 0 : 0.05,
        ease: "expo.out",
        scrollTrigger: {
          trigger: filmSection,
          start: "top 75%",
          once: true
        }
      });
    }

    gsap.from(filmSection.querySelectorAll("[data-fade]"), {
      autoAlpha: 0,
      y: 22,
      duration: isReduced ? 0.01 : 0.75,
      stagger: isReduced ? 0 : 0.07,
      ease: "expo.out",
      scrollTrigger: {
        trigger: filmSection,
        start: "top 86%",
        once: true
      }
    });

    const videoEl = filmSection.querySelector("#mb-launch-video");
    const toggleBtn = filmSection.querySelector("#mb-film-toggle");
    const muteBtn = filmSection.querySelector("#mb-film-mute");
    const progressFill = filmSection.querySelector("#mb-film-progress");
    const statusEl = filmSection.querySelector("#mb-film-status");
    const isSaveData = Boolean(navigator.connection && navigator.connection.saveData);
    const shouldBlockAutoplay = () => isReducedMotion() || isSaveData;
    const isOverlayBlocking = () =>
      document.documentElement.classList.contains("mb-loader-active") ||
      document.documentElement.dataset.mbGreetingOpen === "1" ||
      document.hidden;

    const syncStatusNote = () => {
      if (!statusEl) return;
      if (isSaveData) {
        statusEl.textContent = "Data saver is on. Press Play when you are ready to watch.";
        statusEl.hidden = false;
      } else if (isReducedMotion()) {
        statusEl.textContent = "Reduced motion is on. Press Play when you are ready to watch.";
        statusEl.hidden = false;
      } else {
        statusEl.textContent = "";
        statusEl.hidden = true;
      }
    };

    if (videoEl) {
      let userGestureSeen = false;
      let userPausedManually = false;
      let userMutedPref = null;
      let autoAttempted = false;
      let filmDisposed = false;

      videoEl.preload = shouldBlockAutoplay() ? "none" : "metadata";
      syncStatusNote();

      const syncControls = () => {
        const isPlaying = !videoEl.paused && !videoEl.ended;
        const isMuted = Boolean(videoEl.muted);
        if (toggleBtn) {
          const toggleLabel = isPlaying ? "Pause" : videoEl.currentTime > 0 ? "Resume" : "Play";
          toggleBtn.setAttribute("aria-pressed", isPlaying ? "true" : "false");
          toggleBtn.setAttribute("aria-label", `${toggleLabel} launch film`);
          const labelSpan = toggleBtn.querySelector(".film__ctrl-label");
          if (labelSpan) labelSpan.textContent = toggleLabel;
        }
        if (muteBtn) {
          const muteLabel = isMuted ? "Unmute" : "Mute";
          muteBtn.setAttribute("aria-pressed", isMuted ? "true" : "false");
          muteBtn.setAttribute("aria-label", `${muteLabel} launch film`);
          const labelSpan = muteBtn.querySelector(".film__ctrl-label");
          if (labelSpan) labelSpan.textContent = muteLabel;
        }
      };

      const syncProgress = () => {
        if (!progressFill) return;
        const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 0;
        const ratio = dur > 0 ? Math.max(0, Math.min(1, videoEl.currentTime / dur)) : 0;
        progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      };

      const startPlaybackSafely = async (allowMutedFallback) => {
        if (filmDisposed) return;
        videoEl.muted = userMutedPref === true;
        try {
          await videoEl.play();
        } catch {
          if (filmDisposed) return;
          if (allowMutedFallback && !videoEl.muted) {
            videoEl.muted = true;
            try {
              await videoEl.play();
            } catch {
              autoAttempted = false;
            }
          } else {
            autoAttempted = false;
          }
        }
        syncControls();
      };

      const maybeAutoplay = () => {
        if (filmDisposed || autoAttempted || userPausedManually || !userGestureSeen) return;
        if (shouldBlockAutoplay() || isOverlayBlocking()) return;
        autoAttempted = true;
        void startPlaybackSafely(true);
      };

      const gestureEvents = ["pointerdown", "keydown", "touchstart", "click", "wheel"];
      const detachGestureListeners = () => {
        for (const evName of gestureEvents) {
          window.removeEventListener(evName, onFirstGesture, { capture: true });
        }
      };
      const onFirstGesture = (ev) => {
        if (ev?.target && ((toggleBtn && toggleBtn.contains(ev.target)) || (muteBtn && muteBtn.contains(ev.target)))) {
          return;
        }
        userGestureSeen = true;
        detachGestureListeners();
        maybeAutoplay();
      };
      for (const evName of gestureEvents) {
        window.addEventListener(evName, onFirstGesture, { capture: true, passive: true });
      }

      const attrObserver = new MutationObserver(() => {
        syncStatusNote();
        if (shouldBlockAutoplay()) {
          videoEl.preload = "none";
          return;
        }
        maybeAutoplay();
      });
      attrObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-mb-greeting-open", "data-motion-pref"]
      });

      const onVisibilityChange = () => {
        if (filmDisposed) return;
        if (document.hidden) {
          if (!videoEl.paused) {
            try {
              videoEl.pause();
            } catch {}
            syncControls();
          }
          return;
        }
        if (!userPausedManually && userGestureSeen && !shouldBlockAutoplay() && !isOverlayBlocking() && videoEl.paused) {
          void startPlaybackSafely(true);
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);

      addListener(videoEl, "play", syncControls);
      addListener(videoEl, "playing", syncControls);
      addListener(videoEl, "pause", syncControls);
      addListener(videoEl, "ended", syncControls);
      addListener(videoEl, "volumechange", syncControls);
      addListener(videoEl, "timeupdate", syncProgress);
      addListener(videoEl, "loadedmetadata", syncProgress);

      if (toggleBtn) {
        addListener(toggleBtn, "click", () => {
          userGestureSeen = true;
          detachGestureListeners();
          if (videoEl.paused || videoEl.ended) {
            userPausedManually = false;
            autoAttempted = true;
            void startPlaybackSafely(true);
          } else {
            userPausedManually = true;
            try {
              videoEl.pause();
            } catch {}
            syncControls();
          }
        });
      }

      if (muteBtn) {
        addListener(muteBtn, "click", () => {
          userGestureSeen = true;
          detachGestureListeners();
          videoEl.muted = !videoEl.muted;
          userMutedPref = videoEl.muted;
          syncControls();
        });
      }

      syncControls();
      syncProgress();

      cleanups.push(() => {
        filmDisposed = true;
        detachGestureListeners();
        attrObserver.disconnect();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        try {
          videoEl.pause();
          videoEl.currentTime = 0;
        } catch {}
      });
    }
  }

  ScrollTrigger.create({
    trigger: root.querySelector("#finale"),
    start: "top bottom",
    end: "top top",
    onUpdate: (e) => {
      appState.p.finaleIn = e.progress;
    }
  });

  ScrollTrigger.create({
    trigger: root.querySelector("#finale"),
    start: "top 70%",
    end: "+=999999",
    onToggle: (e) =>
      e.isActive
        ? switchTheme(root, themes.finale, `N°05 ${BRAND.name}`)
        : switchTheme(root, themes.intro, filmSection ? "N°04 · Reel" : "N°04 Order")
  });

  ScrollTrigger.create({
    trigger: root.querySelector("#finale"),
    start: "top top",
    end: "+=160%",
    pin: true,
    onUpdate: (e) => {
      appState.p.finale = e.progress;
    }
  });

  const onScrollTriggerRefresh = () => {
    heroCharCoords = null;
    updateFinaleChars();
  };
  ScrollTrigger.addEventListener("refresh", onScrollTriggerRefresh);
  ScrollTrigger.refresh();
  updateFinaleChars();

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (disposed) return;
      heroCharCoords = null;
      ScrollTrigger.refresh();
      updateFinaleChars();
      measureLabelMetrics();
    });
  }

  const heroFootEl = root.querySelector(".hero__foot");
  const heroCtaEl = root.querySelector(".hero__cta");
  const heroScrollAnchor = root.querySelector(".hero__scroll");
  const mobileCtaMql = window.matchMedia("(max-width: 767px) and (min-height: 501px)");
  let detachHeroCtaListeners = () => {};

  const bindMagnetic = (el, registerCleanup) => {
    const qX = gsap.quickTo(el, "x", { duration: isReduced ? 0.01 : 0.6, ease: "elastic.out(1, 0.4)" });
    const qY = gsap.quickTo(el, "y", { duration: isReduced ? 0.01 : 0.6, ease: "elastic.out(1, 0.4)" });
    const onMove = (n) => {
      const i = el.getBoundingClientRect();
      qX((n.clientX - (i.left + i.width / 2)) * 0.35);
      qY((n.clientY - (i.top + i.height / 2)) * 0.35);
    };
    const onLeave = () => {
      qX(0);
      qY(0);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    registerCleanup(() => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      gsap.set(el, { clearProps: "x,y" });
    });
  };

  const bindAnchorScroll = (anchor, registerCleanup) => {
    const onClick = (e) => {
      e.preventDefault();
      const target = anchor.getAttribute("href");
      if (target && lenis) {
        lenis.scrollTo(target, { duration: isReduced ? 0 : 1.6 });
      }
    };
    anchor.addEventListener("click", onClick);
    registerCleanup(() => anchor.removeEventListener("click", onClick));
  };

  const syncHeroCta = () => {
    if (!heroCtaEl || !heroFootEl) return;
    detachHeroCtaListeners();
    detachHeroCtaListeners = () => {};

    if (mobileCtaMql.matches) {
      if (heroCtaEl.isConnected) {
        heroCtaEl.remove();
      }
      heroFootEl.classList.add("is-cta-removed");
      return;
    }

    heroFootEl.classList.remove("is-cta-removed");
    if (!heroCtaEl.isConnected) {
      if (heroScrollAnchor && heroScrollAnchor.parentNode === heroFootEl) {
        heroFootEl.insertBefore(heroCtaEl, heroScrollAnchor);
      } else {
        heroFootEl.appendChild(heroCtaEl);
      }
    }
    if (introRevealed) {
      gsap.set(heroCtaEl, { autoAlpha: 1, y: 0 });
    }
    const localCleanups = [];
    const reg = (fn) => localCleanups.push(fn);
    const ctaLink = heroCtaEl.querySelector("a");
    if (ctaLink) {
      if (ctaLink.classList.contains("magnetic")) bindMagnetic(ctaLink, reg);
      if (ctaLink.getAttribute("href")?.startsWith("#")) bindAnchorScroll(ctaLink, reg);
    }
    detachHeroCtaListeners = () => {
      while (localCleanups.length) {
        try {
          localCleanups.pop()();
        } catch {}
      }
    };
  };

  syncHeroCta();
  mobileCtaMql.addEventListener("change", syncHeroCta);
  cleanups.push(() => {
    mobileCtaMql.removeEventListener("change", syncHeroCta);
    detachHeroCtaListeners();
    detachHeroCtaListeners = () => {};
  });

  gsap.utils.toArray(root.querySelectorAll(".magnetic")).forEach((el) => {
    if (heroCtaEl && heroCtaEl.contains(el)) return;
    bindMagnetic(el, (fn) => cleanups.push(fn));
  });

  root.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    if (heroCtaEl && heroCtaEl.contains(anchor)) return;
    bindAnchorScroll(anchor, (fn) => cleanups.push(fn));
  });

  activeTeardown = () => {
    disposed = true;
    if (heroRaf) cancelAnimationFrame(heroRaf);
    if (introTl) {
      try {
        introTl.kill();
      } catch {}
      introTl = null;
    }
    try {
      gsap.killTweensOf(appState);
      gsap.killTweensOf(appState.fly);
      if (heroSplit?.chars) gsap.killTweensOf(heroSplit.chars);
      if (heroWordEl) gsap.killTweensOf(heroWordEl);
      gsap.killTweensOf(root.querySelectorAll(".hero [data-reveal]"));
    } catch {}
    if (typeof loaderCleanup === "function") loaderCleanup();
    parallaxCleanup();
    disposeStageCleanups(root);
    unregisterLenis();
    gsap.ticker.remove(tickerCallback);
    ScrollTrigger.removeEventListener("refresh", onScrollTriggerRefresh);
    ScrollTrigger.getAll().forEach((t) => t.kill());
    const splits = [heroSplit, anatomyTitleSplit, ...layerTitleSplits, spinStatementSplit, orderTitleSplit, filmTitleSplit];
    for (const sp of splits) {
      if (sp && typeof sp.revert === "function") {
        try {
          sp.revert();
        } catch {}
      }
    }
    try {
      lenis.destroy();
    } catch {}
    if (scene3d && typeof scene3d.cleanup === "function") scene3d.cleanup();
    for (const fn of cleanups) {
      try {
        fn();
      } catch {}
    }
    document.body.style.cursor = "";
    document.documentElement.classList.remove("theme-dark", "is-scrolled", "mb-loader-active");
  };

  return unmountLanding;
}

registerPageController("landing", { mount: mountLanding, unmount: unmountLanding });
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => initCustomerRouter(), { once: true });
} else {
  initCustomerRouter();
}
