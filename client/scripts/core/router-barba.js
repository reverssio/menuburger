import { createIcon } from "./icons.js";
import { isReducedMotion } from "./motion.js";

const PAGE_STYLESHEETS = {
  landing: ["/styles/landing.css"],
  branches: ["/styles/customer.css", "/styles/branches.css"],
  order: ["/styles/customer.css", "/styles/order.css"],
  cart: ["/styles/customer.css", "/styles/cart.css"],
  checkout: ["/styles/customer.css", "/styles/checkout.css"],
  "order-status": ["/styles/customer.css", "/styles/post-order.css"],
  orders: ["/styles/customer.css", "/styles/post-order.css"],
  "not-found": ["/styles/customer.css"]
};

const PAGE_MODULES = {
  landing: "/scripts/landing/main.js",
  branches: "/scripts/customer/branches-page.js",
  order: "/scripts/customer/order-page.js",
  cart: "/scripts/customer/cart-page.js",
  checkout: "/scripts/customer/checkout-page.js",
  "order-status": "/scripts/customer/order-status-page.js",
  orders: "/scripts/customer/orders-page.js",
  "not-found": "/scripts/customer/branches-page.js"
};

const controllers = new Map();
let activeNamespace = null;
let activeCleanup = null;
let initialized = false;

export function registerPageController(namespace, controller) {
  controllers.set(namespace, controller);
}

function ensureCurtain() {
  let curtain = document.getElementById("mb-barba-curtain");
  if (!curtain) {
    curtain = document.createElement("div");
    curtain.id = "mb-barba-curtain";
    curtain.className = "mb-curtain";
    curtain.setAttribute("aria-hidden", "true");
    const mark = document.createElement("div");
    mark.className = "mb-curtain__mark";
    mark.appendChild(createIcon("icon-mb-symbol-amber", { size: 34 }));
    const label = document.createElement("span");
    label.textContent = "MenuBurger";
    mark.appendChild(label);
    curtain.appendChild(mark);
    document.body.appendChild(curtain);
  }
  return curtain;
}

function syncStylesheets(namespace) {
  const wanted = PAGE_STYLESHEETS[namespace] || ["/styles/customer.css"];
  const existingHrefs = new Set(
    Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((l) => new URL(l.href, location.origin).pathname)
  );
  const promises = [];
  for (const href of wanted) {
    if (existingHrefs.has(href)) continue;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset.mbRouteStyle = namespace;
    promises.push(
      new Promise((resolve) => {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
        setTimeout(resolve, 1200);
      })
    );
    document.head.appendChild(link);
  }
  return Promise.all(promises);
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

async function mountNamespace(namespace, container) {
  if (activeCleanup) {
    try {
      activeCleanup();
    } catch {}
    activeCleanup = null;
  }
  activeNamespace = namespace;
  document.documentElement.classList.remove("theme-dark", "is-scrolled");
  document.body.style.overflow = "";
  await syncStylesheets(namespace);
  const ctrl = await resolveController(namespace);
  if (ctrl && typeof ctrl.mount === "function") {
    const cleanup = await ctrl.mount(container);
    activeCleanup = typeof cleanup === "function" ? cleanup : (typeof ctrl.unmount === "function" ? () => ctrl.unmount() : null);
  }
}

export function navigateTo(url) {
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

  const currentContainer = document.querySelector('[data-barba="container"]');
  const initialNs = currentContainer?.dataset?.barbaNamespace || null;
  if (initialNs && currentContainer) {
    mountNamespace(initialNs, currentContainer);
  }

  if (!window.barba) return;
  const curtain = ensureCurtain();
  const mark = curtain.querySelector(".mb-curtain__mark");

  window.barba.init({
    prevent: ({ el, href }) => {
      if (!href) return true;
      if (el && el.hasAttribute("data-barba-prevent")) return true;
      try {
        const parsed = new URL(href, window.location.origin);
        if (parsed.origin !== window.location.origin) return true;
        if (parsed.pathname.startsWith("/staff") || parsed.pathname.startsWith("/api")) return true;
        if (parsed.pathname === window.location.pathname && parsed.hash && parsed.search === window.location.search) return true;
        return false;
      } catch {
        return true;
      }
    },
    transitions: [
      {
        name: "mb-curtain-wipe",
        async leave(data) {
          const reduced = isReducedMotion() || !window.gsap;
          if (!reduced) {
            curtain.style.transformOrigin = "bottom";
            await window.gsap.to(curtain, { scaleY: 1, duration: 0.34, ease: "expo.inOut" });
            if (mark) window.gsap.to(mark, { opacity: 1, duration: 0.16 });
          }
          if (activeCleanup) {
            try {
              activeCleanup();
            } catch {}
            activeCleanup = null;
          }
          const leavingNs = data.current?.namespace;
          const prevCtrl = controllers.get(leavingNs);
          if (prevCtrl && typeof prevCtrl.unmount === "function") {
            try {
              prevCtrl.unmount();
            } catch {}
          }
        },
        async enter(data) {
          const nextNs = data.next?.namespace;
          window.scrollTo(0, 0);
          await mountNamespace(nextNs, data.next?.container);
          const reduced = isReducedMotion() || !window.gsap;
          if (!reduced) {
            if (mark) window.gsap.set(mark, { opacity: 0 });
            curtain.style.transformOrigin = "top";
            await window.gsap.to(curtain, { scaleY: 0, duration: 0.42, ease: "expo.inOut" });
          }
        }
      }
    ]
  });

  window.addEventListener("pageshow", (ev) => {
    if (ev.persisted && activeNamespace) {
      const container = document.querySelector('[data-barba="container"]');
      if (container) mountNamespace(activeNamespace, container);
    }
  });
}
