import { getCartStore } from "./cart-store.js";
import { initCustomerAuth, syncLiquidGlassForContainer } from "./customer-auth.js";
import { isReducedMotion } from "./motion.js";
import { closeAllOverlays, forceReleaseAllScrollLocks } from "./scroll-lock.js";
import { cancelThemeTransition } from "./theme-transition.js";
import { clearToasts, mountFloatingBottomNav, syncFloatingBottomNav } from "./ui-shell.js";

const PAGE_STYLESHEETS = {
  landing: ["/styles/landing.css"],
  branches: ["/styles/customer.css", "/styles/branches.css"],
  order: ["/styles/customer.css", "/styles/order.css"],
  cart: ["/styles/customer.css", "/styles/cart.css"],
  checkout: ["/styles/customer.css", "/styles/checkout.css"],
  "order-status": ["/styles/customer.css", "/styles/post-order.css", "/styles/feedback.css"],
  orders: ["/styles/customer.css", "/styles/post-order.css", "/styles/feedback.css"],
  account: ["/styles/customer.css", "/styles/account.css"],
  login: ["/styles/customer.css", "/styles/auth.css"],
  signup: ["/styles/customer.css", "/styles/auth.css"],
  settings: ["/styles/customer.css", "/styles/settings.css"],
  "not-found": ["/styles/customer.css", "/styles/branches.css"]
};

const ALL_ROUTE_STYLE_PATHS = new Set(
  Object.values(PAGE_STYLESHEETS)
    .flat()
    .filter((href) => href !== "/styles/customer.css")
);

const ROUTE_RANK = {
  landing: 0,
  branches: 1,
  order: 1,
  cart: 2,
  checkout: 2,
  orders: 3,
  "order-status": 3,
  account: 4,
  login: 4,
  signup: 4,
  settings: 5,
  "not-found": 5
};

const PAGE_MODULES = {
  landing: "/scripts/landing/main.js",
  branches: "/scripts/customer/branches-page.js",
  order: "/scripts/customer/order-page.js",
  cart: "/scripts/customer/cart-page.js",
  checkout: "/scripts/customer/checkout-page.js",
  "order-status": "/scripts/customer/order-status-page.js",
  orders: "/scripts/customer/orders-page.js",
  account: "/scripts/customer/account-page.js",
  login: "/scripts/customer/auth-page.js",
  signup: "/scripts/customer/auth-page.js",
  settings: "/scripts/customer/settings-page.js",
  "not-found": "/scripts/customer/branches-page.js"
};

const controllers = new Map();
let activeNamespace = null;
let activeCleanup = null;
let initialized = false;
let navGen = 0;

export function registerPageController(namespace, controller) {
  controllers.set(namespace, controller);
}

function getTransitionDirection(fromNs, toNs) {
  const fromRank = Object.prototype.hasOwnProperty.call(ROUTE_RANK, fromNs) ? ROUTE_RANK[fromNs] : 0;
  const toRank = Object.prototype.hasOwnProperty.call(ROUTE_RANK, toNs) ? ROUTE_RANK[toNs] : 0;
  return toRank >= fromRank ? 1 : -1;
}

function getExistingStylesheetMap() {
  const existingLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]'));
  const byPath = new Map();
  for (const link of existingLinks) {
    let pathname = "";
    try {
      pathname = new URL(link.href, window.location.origin).pathname;
    } catch {
      continue;
    }
    if (byPath.has(pathname)) {
      link.remove();
      continue;
    }
    byPath.set(pathname, link);
  }
  return byPath;
}

function preloadStylesheets(namespace) {
  const wanted = PAGE_STYLESHEETS[namespace] || ["/styles/customer.css"];
  const existingByPath = getExistingStylesheetMap();
  const promises = [];
  for (const href of wanted) {
    if (existingByPath.has(href)) continue;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset.mbRouteStyle = namespace;
    promises.push(
      new Promise((resolve) => {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
        setTimeout(resolve, 900);
      })
    );
    document.head.appendChild(link);
  }
  return Promise.all(promises);
}

function pruneStaleStylesheets(activeNs) {
  const wanted = new Set(PAGE_STYLESHEETS[activeNs] || ["/styles/customer.css"]);
  const existingByPath = getExistingStylesheetMap();
  for (const [pathname, link] of existingByPath.entries()) {
    if (ALL_ROUTE_STYLE_PATHS.has(pathname) && !wanted.has(pathname)) {
      link.remove();
    }
  }
}

async function resolveController(namespace) {
  if (controllers.has(namespace)) return controllers.get(namespace);
  const modPath = PAGE_MODULES[namespace];
  if (!modPath) return null;
  try {
    await import(modPath);
  } catch (err) {
    console.error("Failed loading page module:", modPath, err);
  }
  return controllers.get(namespace) || null;
}

function teardownActiveController() {
  closeAllOverlays({ restoreScroll: false });
  forceReleaseAllScrollLocks({ restoreScroll: false });
  if (activeCleanup) {
    const fn = activeCleanup;
    activeCleanup = null;
    try {
      fn();
    } catch {}
  }
}

function setGlassPaused(paused) {
  if (typeof window !== "undefined" && typeof window.__mbSetGlassTransitionPaused === "function") {
    try {
      window.__mbSetGlassTransitionPaused(Boolean(paused));
    } catch {}
  }
}

function markSeenSessionForLanding(container = null) {
  try {
    sessionStorage.setItem("menuburger_seen", "1");
  } catch {}
  document.documentElement.classList.add("mb-seen-session");
  document.documentElement.classList.remove("mb-loader-active");
  const loaderEl = container ? container.querySelector(".loader") : document.querySelector(".loader");
  if (loaderEl) {
    loaderEl.style.display = "none";
  }
}

function resolveNamespaceFromPath(pathname) {
  const p = String(pathname || "/").replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/index.html") return "landing";
  if (p === "/order") return "order";
  if (p === "/branches") return "branches";
  if (p === "/cart") return "cart";
  if (p === "/checkout") return "checkout";
  if (p === "/orders") return "orders";
  if (p === "/order-status") return "order-status";
  if (p === "/account") return "account";
  if (p === "/settings") return "settings";
  if (p === "/login") return "login";
  if (p === "/signup") return "signup";
  return "";
}

async function mountNamespace(namespace, container, { deferPrune = false, immediateNav = false } = {}) {
  const myGen = ++navGen;
  teardownActiveController();

  activeNamespace = namespace;
  document.documentElement.classList.remove("theme-dark", "is-scrolled", "is-model-unavailable", "mb-loader-active");
  document.documentElement.dataset.mbNamespace = namespace || "";
  document.body.style.overflow = "";
  document.body.style.cursor = "";
  syncFloatingBottomNav(namespace, { immediate: immediateNav });

  await preloadStylesheets(namespace);
  if (myGen !== navGen) return;
  if (!deferPrune) {
    pruneStaleStylesheets(namespace);
  }

  const ctrl = await resolveController(namespace);
  if (myGen !== navGen) return;

  if (ctrl && typeof ctrl.mount === "function") {
    const cleanup = await ctrl.mount(container);
    if (myGen !== navGen) {
      if (typeof cleanup === "function") {
        try {
          cleanup();
        } catch {}
      }
      return;
    }
    activeCleanup =
      typeof cleanup === "function"
        ? cleanup
        : typeof ctrl.unmount === "function"
          ? () => ctrl.unmount()
          : null;
  }
  syncLiquidGlassForContainer(container);
}

export function navigateTo(url) {
  closeAllOverlays({ restoreScroll: false });
  if (window.barba && typeof window.barba.go === "function" && !String(url).startsWith("/staff")) {
    try {
      const targetHref = new URL(url, window.location.origin).href;
      window.barba.go(targetHref);
      return;
    } catch {}
  }
  window.location.href = url;
}

export function initCustomerRouter() {
  if (initialized) return;
  initialized = true;

  try {
    if (sessionStorage.getItem("menuburger_seen") === "1") {
      document.documentElement.classList.add("mb-seen-session");
    }
  } catch {}

  const cartStore = getCartStore();
  initCustomerAuth();
  mountFloatingBottomNav(cartStore);

  const currentContainer = document.querySelector('[data-barba="container"]');
  const initialNs = currentContainer?.dataset?.barbaNamespace || null;
  if (initialNs && currentContainer) {
    mountNamespace(initialNs, currentContainer, { immediateNav: true });
  }

  window.addEventListener("popstate", () => {
    clearToasts({ immediate: true });
    closeAllOverlays({ restoreScroll: false });
    const guessedNs = resolveNamespaceFromPath(window.location.pathname);
    if (guessedNs) {
      syncFloatingBottomNav(guessedNs);
    }
  });

  if (!window.barba) return;

  let pendingNavUrl = "";

  document.addEventListener("click", (ev) => {
    if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
    const link = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!link || link.hasAttribute("data-barba-prevent") || (link.target && link.target !== "_self")) return;
    try {
      const parsed = new URL(link.href, window.location.origin);
      if (parsed.origin !== window.location.origin) return;
      if (parsed.pathname.startsWith("/staff") || parsed.pathname.startsWith("/api")) return;
      if (parsed.pathname === window.location.pathname && parsed.search === window.location.search && !parsed.hash) {
        ev.preventDefault();
        if (window.scrollY > 12) {
          window.scrollTo({ top: 0, behavior: isReducedMotion() ? "auto" : "smooth" });
        }
        return;
      }
      if (!window.barba?.transitions?.isRunning) return;
      ev.preventDefault();
      pendingNavUrl = parsed.href;
      const targetNs = resolveNamespaceFromPath(parsed.pathname);
      if (targetNs) syncFloatingBottomNav(targetNs);
    } catch {}
  }, true);

  window.barba.init({
    timeout: 8000,
    preventRunning: true,
    prevent: ({ el, href }) => {
      if (!href) return true;
      if (el && el.hasAttribute("data-barba-prevent")) return true;
      try {
        const parsed = new URL(href, window.location.origin);
        if (parsed.origin !== window.location.origin) return true;
        if (parsed.pathname.startsWith("/staff") || parsed.pathname.startsWith("/api")) return true;
        if (parsed.pathname === window.location.pathname && parsed.hash && parsed.search === window.location.search) return true;
        if (parsed.pathname === window.location.pathname && parsed.search === window.location.search && !parsed.hash) return true;
        return false;
      } catch {
        return true;
      }
    },
    transitions: [
      {
        name: "mb-directional-slide",
        sync: true,
        async beforeLeave(data) {
          cancelThemeTransition();
          clearToasts({ immediate: true });
          closeAllOverlays({ restoreScroll: false });
          setGlassPaused(true);
          const leavingNs = data.current?.namespace;
          const nextNs = data.next?.namespace;
          if (nextNs) {
            syncFloatingBottomNav(nextNs);
          }
          if (leavingNs === "landing" || nextNs === "landing") {
            markSeenSessionForLanding(nextNs === "landing" ? data.next?.container : null);
          }
          await Promise.all([
            preloadStylesheets(nextNs),
            resolveController(nextNs)
          ]);
          teardownActiveController();
          const prevCtrl = controllers.get(leavingNs);
          if (prevCtrl && typeof prevCtrl.unmount === "function") {
            try {
              prevCtrl.unmount();
            } catch {}
          }
        },
        async leave(data) {
          const leavingNs = data.current?.namespace;
          const nextNs = data.next?.namespace;
          const dir = getTransitionDirection(leavingNs, nextNs);
          const reduced = isReducedMotion() || !window.gsap;
          const curContainer = data.current?.container;
          if (!curContainer) return;

          const curScroll = window.scrollY || 0;
          curContainer.style.position = "fixed";
          curContainer.style.insetBlockStart = `${-curScroll}px`;
          curContainer.style.insetInline = "0";
          curContainer.style.inlineSize = "100%";
          curContainer.style.zIndex = "1";
          curContainer.style.pointerEvents = "none";

          if (!reduced) {
            await window.gsap.to(curContainer, {
              x: -16 * dir,
              opacity: 0,
              duration: 0.22,
              ease: "power2.out"
            });
          }
        },
        async enter(data) {
          const leavingNs = data.current?.namespace;
          const nextNs = data.next?.namespace;
          const dir = getTransitionDirection(leavingNs, nextNs);
          const reduced = isReducedMotion() || !window.gsap;
          const nextContainer = data.next?.container;

          if (nextNs === "landing") {
            markSeenSessionForLanding(nextContainer);
          }

          window.scrollTo(0, 0);

          if (nextContainer) {
            nextContainer.style.position = "relative";
            nextContainer.style.zIndex = "2";
            if (!reduced) {
              window.gsap.set(nextContainer, { opacity: 0.38, x: 22 * dir });
            }
          }

          try {
            await mountNamespace(nextNs, nextContainer, { deferPrune: true });
          } catch (err) {
            setGlassPaused(false);
            throw err;
          }

          if (!reduced && nextContainer) {
            await window.gsap.to(nextContainer, {
              x: 0,
              opacity: 1,
              duration: 0.24,
              ease: "expo.out",
              clearProps: "transform,opacity,position,zIndex"
            });
          } else if (nextContainer) {
            nextContainer.style.opacity = "";
            nextContainer.style.transform = "";
            nextContainer.style.position = "";
            nextContainer.style.zIndex = "";
          }
        },
        after(data) {
          if (data.current?.container && data.current.container.parentNode) {
            data.current.container.remove();
          }
          const nextNs = data.next?.namespace;
          if (nextNs) {
            pruneStaleStylesheets(nextNs);
            syncFloatingBottomNav(nextNs);
          }
          const nextContainer = data.next?.container;
          setGlassPaused(false);
          syncLiquidGlassForContainer(nextContainer);
          if (
            nextContainer &&
            (!document.activeElement || document.activeElement === document.body || !document.contains(document.activeElement))
          ) {
            const focusTarget = nextContainer.querySelector("h1, main") || nextContainer;
            if (focusTarget && typeof focusTarget.focus === "function") {
              if (!focusTarget.hasAttribute("tabindex")) {
                focusTarget.setAttribute("tabindex", "-1");
              }
              try {
                focusTarget.focus({ preventScroll: true });
              } catch {}
            }
          }
          const reduced = isReducedMotion() || !window.gsap;
          if (!reduced && nextContainer) {
            const enterNodes = nextContainer.querySelectorAll("[data-enter]");
            if (enterNodes.length > 0) {
              window.gsap.fromTo(
                enterNodes,
                { y: 10, opacity: 0.72 },
                {
                  y: 0,
                  opacity: 1,
                  duration: 0.28,
                  stagger: 0.03,
                  ease: "power3.out",
                  clearProps: "transform,opacity"
                }
              );
            }
          }
          if (pendingNavUrl) {
            const nextQueued = pendingNavUrl;
            pendingNavUrl = "";
            if (nextQueued !== window.location.href) {
              setTimeout(() => {
                if (window.barba && typeof window.barba.go === "function" && !window.barba.transitions?.isRunning) {
                  try {
                    window.barba.go(nextQueued);
                  } catch {}
                }
              }, 0);
            }
          }
        }
      }
    ]
  });

  window.addEventListener("pageshow", (ev) => {
    if (ev.persisted) {
      closeAllOverlays({ restoreScroll: false });
      setGlassPaused(false);
      const container = document.querySelector('[data-barba="container"]');
      const ns = container?.dataset?.barbaNamespace || activeNamespace;
      if (ns && container) {
        container.style.opacity = "";
        container.style.transform = "";
        mountNamespace(ns, container, { immediateNav: true });
      }
    }
  });
}
