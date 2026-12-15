import { CUSTOMER_PROFILE_CACHE_KEY } from "/shared/config.js";
import { formatCustomerName } from "/shared/validation.js";
import {
  fetchCustomerFeedbackStatus,
  getCustomerAuthState,
  initCustomerAuth,
  subscribeCustomerAuth
} from "../core/customer-auth.js";
import { hasUnseenBranchReply, isFeedbackSnoozed } from "../core/feedback-ui.js";
import { setOrdersNavDot } from "../core/ui-shell.js";
import { createIcon, ensureIconSprite } from "../core/icons.js";
import { isReducedMotion } from "../core/motion.js";

const PENDING_KEY = "menuburger_greeting_pending";
const DISMISSED_KEY = "menuburger_greeting_dismissed";
const SESSION_SHOWN_KEY = "menuburger_greeting_shown_session_v1";
const SEEN_KEY = "menuburger_greeting_seen_v1";
const MAX_SEEN_ENTRIES = 20;
const MAX_FIRST_NAME_CHARS = 22;
const SCROLL_TUCK_PX = 110;

function safeSessionGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key, value) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {}
}

function safeSessionRemove(key) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {}
}

function safeLocalGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

function readCachedCustomer() {
  const raw = safeLocalGet(CUSTOMER_PROFILE_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && (parsed.id || parsed.email || parsed.fullName)) {
      return parsed;
    }
  } catch {}
  return null;
}

function readSeenMap() {
  const raw = safeLocalGet(SEEN_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getCustomerKey(customer) {
  if (!customer || typeof customer !== "object") return "";
  if (customer.id) return String(customer.id);
  if (customer.email) return String(customer.email).trim().toLowerCase();
  return "";
}

function hasSeenGreeting(customerKey) {
  if (!customerKey) return false;
  const map = readSeenMap();
  return Boolean(map[customerKey]);
}

function markGreetingSeen(customerKey) {
  if (!customerKey) return;
  const map = readSeenMap();
  map[customerKey] = Date.now();
  const entries = Object.entries(map)
    .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
    .slice(0, MAX_SEEN_ENTRIES);
  safeLocalSet(SEEN_KEY, JSON.stringify(Object.fromEntries(entries)));
}

function clampGraphemes(text, maxLen) {
  const chars = Array.from(String(text || ""));
  if (chars.length <= maxLen) return chars.join("");
  return `${chars.slice(0, Math.max(1, maxLen - 1)).join("")}…`;
}

export function extractGreetingFirstName(customer) {
  const formattedFull = formatCustomerName(customer?.fullName || "");
  if (formattedFull) {
    const parts = formattedFull.split(" ").filter(Boolean);
    if (parts.length > 0) {
      let chosen = parts[0];
      if (/^[\p{L}]{1,3}\.$/u.test(chosen) && parts.length > 1) {
        const pair = `${chosen} ${parts[1]}`;
        if (Array.from(pair).length <= MAX_FIRST_NAME_CHARS) {
          chosen = pair;
        }
      }
      return clampGraphemes(chosen, MAX_FIRST_NAME_CHARS);
    }
  }
  const email = typeof customer?.email === "string" ? customer.email.trim() : "";
  if (email.includes("@")) {
    const local = email.split("@")[0].replace(/[._+-]+/g, " ").trim();
    const fallback = formatCustomerName(local).split(" ")[0] || "";
    if (fallback) return clampGraphemes(fallback, MAX_FIRST_NAME_CHARS);
  }
  return "";
}

function getDaypart(hour) {
  if (hour >= 5 && hour <= 11) return { salute: "Good morning", question: false };
  if (hour >= 12 && hour <= 17) return { salute: "Good afternoon", question: false };
  if (hour >= 18 && hour <= 21) return { salute: "Good evening", question: false };
  return { salute: "Late-night craving", question: true };
}

function buildGreetingCopy(customer, isFirstVisit) {
  const firstName = extractGreetingFirstName(customer);
  const daypart = getDaypart(new Date().getHours());
  const punct = daypart.question ? "?" : firstName.endsWith("…") ? "" : ".";
  const firstPunct = firstName.endsWith("…") ? "" : ".";

  if (isFirstVisit) {
    return {
      firstName,
      seal: "MEMBER · FRESH",
      salute: firstName ? "Welcome to the grill," : "Welcome to",
      nameLine: firstName ? `${firstName}${firstPunct}` : "MenuBurger.",
      body: "Pick a branch when you're ready — your tray stays synced to your account.",
      compactText: firstName ? `Welcome, ${firstName}` : "Welcome to MenuBurger"
    };
  }

  return {
    firstName,
    seal: "MEMBER · BACK",
    salute: firstName ? `${daypart.salute},` : `${daypart.salute}${daypart.question ? "?" : "."}`,
    nameLine: firstName ? `${firstName}${punct}` : "MenuBurger.",
    body: "Your saved tray and recent orders are ready whenever you are.",
    compactText: firstName ? `${daypart.salute}, ${firstName}` : daypart.salute
  };
}

function appendMaskedWords(headingEl, text) {
  headingEl.textContent = "";
  const tokens = String(text || "").split(" ").filter(Boolean);
  const innerWords = [];
  tokens.forEach((word, idx) => {
    const mask = document.createElement("span");
    mask.className = "mb-greeting__word-mask";
    const span = document.createElement("span");
    span.className = "mb-greeting__word";
    span.textContent = word;
    mask.appendChild(span);
    headingEl.appendChild(mask);
    if (idx < tokens.length - 1) {
      headingEl.appendChild(document.createTextNode(" "));
    }
    innerWords.push(span);
  });
  return innerWords;
}

function setGreetingOpenAttr(open) {
  if (typeof document === "undefined" || !document.documentElement) return;
  if (open) {
    document.documentElement.dataset.mbGreetingOpen = "1";
  } else {
    delete document.documentElement.dataset.mbGreetingOpen;
  }
}

export function mountLandingGreeting(container) {
  const root = container || document;
  const hostParent = root instanceof Element && root.querySelector(".site") ? root : document.body;
  const accountNavLink = root.querySelector('.nav__links a[href="/account"]');
  const originalAccountAria = accountNavLink ? accountNavLink.getAttribute("aria-label") : null;
  const originalAccountTitle = accountNavLink ? accountNavLink.getAttribute("title") : null;

  let disposed = false;
  let greetingEl = null;
  let currentMode = null;
  let activeCustomerKey = "";
  let activeDisplayName = "";
  let activeTimeline = null;
  let loaderObserver = null;
  let loaderTimeoutId = 0;
  let entranceDelayId = 0;
  let keydownAttached = false;
  let scrollAttached = false;

  const stopTimersAndObservers = () => {
    if (loaderObserver) {
      try {
        loaderObserver.disconnect();
      } catch {}
      loaderObserver = null;
    }
    if (loaderTimeoutId) {
      clearTimeout(loaderTimeoutId);
      loaderTimeoutId = 0;
    }
    if (entranceDelayId) {
      clearTimeout(entranceDelayId);
      entranceDelayId = 0;
    }
  };

  const killMotion = () => {
    if (activeTimeline) {
      try {
        activeTimeline.kill();
      } catch {}
      activeTimeline = null;
    }
  };

  const detachListeners = () => {
    if (keydownAttached) {
      keydownAttached = false;
      window.removeEventListener("keydown", onKeyDown);
    }
    if (scrollAttached) {
      scrollAttached = false;
      window.removeEventListener("scroll", onScrollTuck);
    }
  };

  const removeGreetingImmediate = () => {
    stopTimersAndObservers();
    killMotion();
    detachListeners();
    if (greetingEl && greetingEl.parentNode) {
      greetingEl.remove();
    }
    greetingEl = null;
    currentMode = null;
    activeCustomerKey = "";
    activeDisplayName = "";
    setGreetingOpenAttr(false);
  };

  const syncAccountNavLink = (customer) => {
    if (!accountNavLink) return;
    if (customer) {
      const firstName = extractGreetingFirstName(customer);
      const fullName = formatCustomerName(customer.fullName || "") || firstName;
      accountNavLink.classList.add("is-signed-in");
      accountNavLink.dataset.signedIn = "1";
      accountNavLink.setAttribute(
        "aria-label",
        firstName ? `Account, signed in as ${firstName}` : "Account, signed in"
      );
      if (fullName) {
        accountNavLink.setAttribute("title", `Signed in as ${fullName}`);
      }
    } else {
      accountNavLink.classList.remove("is-signed-in");
      delete accountNavLink.dataset.signedIn;
      if (originalAccountAria === null) {
        accountNavLink.removeAttribute("aria-label");
      } else {
        accountNavLink.setAttribute("aria-label", originalAccountAria);
      }
      if (originalAccountTitle === null) {
        accountNavLink.removeAttribute("title");
      } else {
        accountNavLink.setAttribute("title", originalAccountTitle);
      }
    }
  };

  const dismissGreeting = ({ markDismissed = true } = {}) => {
    if (markDismissed) {
      safeSessionSet(DISMISSED_KEY, "1");
    }
    safeSessionRemove(PENDING_KEY);
    if (!greetingEl) {
      removeGreetingImmediate();
      return;
    }
    const target = greetingEl;
    stopTimersAndObservers();
    killMotion();
    detachListeners();
    greetingEl = null;
    currentMode = null;
    setGreetingOpenAttr(false);

    const reduced = isReducedMotion() || !window.gsap;
    if (reduced) {
      target.remove();
      return;
    }

    activeTimeline = window.gsap.to(target, {
      y: -14,
      scale: 0.96,
      autoAlpha: 0,
      duration: 0.32,
      ease: "power3.inOut",
      onComplete: () => {
        target.remove();
        activeTimeline = null;
      }
    });
  };

  const onKeyDown = (ev) => {
    if (ev.key === "Escape" && greetingEl) {
      dismissGreeting({ markDismissed: true });
    }
  };

  const onScrollTuck = () => {
    if (!greetingEl) return;
    if ((window.scrollY || window.pageYOffset || 0) > SCROLL_TUCK_PX) {
      dismissGreeting({ markDismissed: true });
    }
  };

  const attachListeners = () => {
    if (!keydownAttached) {
      keydownAttached = true;
      window.addEventListener("keydown", onKeyDown);
    }
    if (!scrollAttached) {
      scrollAttached = true;
      window.addEventListener("scroll", onScrollTuck, { passive: true });
    }
  };

  const buildStageCard = (copy) => {
    ensureIconSprite();
    const aside = document.createElement("aside");
    aside.className = "mb-greeting mb-greeting--stage";
    aside.setAttribute("role", "region");
    aside.setAttribute("aria-label", "Personalized welcome");

    const top = document.createElement("div");
    top.className = "mb-greeting__top";

    const seal = document.createElement("span");
    seal.className = "mb-greeting__seal";
    const dot = document.createElement("span");
    dot.className = "mb-greeting__dot";
    dot.setAttribute("aria-hidden", "true");
    const sealText = document.createElement("span");
    sealText.textContent = copy.seal;
    seal.appendChild(dot);
    seal.appendChild(sealText);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mb-greeting__close";
    closeBtn.setAttribute("aria-label", "Dismiss welcome message");
    closeBtn.appendChild(createIcon("ico-close", { size: 16 }));
    closeBtn.addEventListener("click", () => dismissGreeting({ markDismissed: true }));

    top.appendChild(seal);
    top.appendChild(closeBtn);
    aside.appendChild(top);

    const heading = document.createElement("h2");
    heading.className = "mb-greeting__headline";
    const salute = document.createElement("span");
    salute.className = "mb-greeting__salute";
    salute.textContent = copy.salute;
    const nameEl = document.createElement("span");
    nameEl.className = "mb-greeting__name";
    const words = appendMaskedWords(nameEl, copy.nameLine);
    heading.appendChild(salute);
    heading.appendChild(nameEl);
    aside.appendChild(heading);

    const rule = document.createElement("div");
    rule.className = "mb-greeting__rule";
    rule.setAttribute("aria-hidden", "true");
    aside.appendChild(rule);

    const body = document.createElement("p");
    body.className = "mb-greeting__body";
    body.textContent = copy.body;
    aside.appendChild(body);

    fetchCustomerFeedbackStatus()
      .then((fbStatus) => {
        if (disposed || !fbStatus?.ok) return;
        const showDot =
          Number(fbStatus.unratedRecentCount) > 0 ||
          hasUnseenBranchReply(fbStatus.orders);
        setOrdersNavDot(showDot);
        const latest = fbStatus.latestUnratedOrder;
        if (latest?.orderNumber && !isFeedbackSnoozed(latest.orderNumber) && aside.isConnected && !aside.querySelector(".mb-greeting__fb-link")) {
          const fbLink = document.createElement("a");
          fbLink.className = "mb-greeting__fb-link";
          fbLink.href = `/order-status?order=${encodeURIComponent(latest.orderNumber)}&rate=1`;
          fbLink.textContent = `How was order ${latest.orderNumber}? Share a quick rating`;
          body.insertAdjacentElement("afterend", fbLink);
        }
      })
      .catch(() => {});

    const actions = document.createElement("div");
    actions.className = "mb-greeting__actions";

    const menuLink = document.createElement("a");
    menuLink.className = "mb-greeting__cta";
    menuLink.href = "/order";
    const menuLabel = document.createElement("span");
    menuLabel.textContent = "Browse menu";
    menuLink.appendChild(menuLabel);
    menuLink.appendChild(createIcon("ico-arrow-right", { size: 15 }));

    const ordersLink = document.createElement("a");
    ordersLink.className = "mb-greeting__link";
    ordersLink.href = "/orders";
    ordersLink.textContent = "My orders";

    actions.appendChild(menuLink);
    actions.appendChild(ordersLink);
    aside.appendChild(actions);

    return { aside, seal, salute, words, rule, body, actions };
  };

  const buildCompactChip = (copy) => {
    ensureIconSprite();
    const aside = document.createElement("aside");
    aside.className = "mb-greeting mb-greeting--compact";
    aside.setAttribute("role", "region");
    aside.setAttribute("aria-label", "Personalized welcome");

    const dot = document.createElement("span");
    dot.className = "mb-greeting__dot";
    dot.setAttribute("aria-hidden", "true");

    const text = document.createElement("p");
    text.className = "mb-greeting__compact-text";
    text.textContent = copy.compactText;

    const menuLink = document.createElement("a");
    menuLink.className = "mb-greeting__compact-cta";
    menuLink.href = "/order";
    menuLink.textContent = "Menu";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mb-greeting__close mb-greeting__close--compact";
    closeBtn.setAttribute("aria-label", "Dismiss welcome message");
    closeBtn.appendChild(createIcon("ico-close", { size: 15 }));
    closeBtn.addEventListener("click", () => dismissGreeting({ markDismissed: true }));

    aside.appendChild(dot);
    aside.appendChild(text);
    aside.appendChild(menuLink);
    aside.appendChild(closeBtn);

    return { aside, text };
  };

  const renderForCustomer = (customer) => {
    if (disposed || !customer) return;

    const customerKey = getCustomerKey(customer);
    const displayName = extractGreetingFirstName(customer);
    const isPendingFresh = safeSessionGet(PENDING_KEY) === "1";
    const isDismissed = safeSessionGet(DISMISSED_KEY) === "1";
    const alreadyShownThisSession = Boolean(customerKey && safeSessionGet(SESSION_SHOWN_KEY) === customerKey);

    if ((isDismissed || alreadyShownThisSession) && !isPendingFresh) {
      if (greetingEl && activeCustomerKey === customerKey) {
        if (activeDisplayName !== displayName) {
          activeDisplayName = displayName;
          const copy = buildGreetingCopy(customer, false);
          if (currentMode === "compact") {
            const textEl = greetingEl.querySelector(".mb-greeting__compact-text");
            if (textEl) textEl.textContent = copy.compactText;
          } else {
            const nameEl = greetingEl.querySelector(".mb-greeting__name");
            if (nameEl) appendMaskedWords(nameEl, copy.nameLine);
          }
        }
        return;
      }
      removeGreetingImmediate();
      return;
    }

    if ((window.scrollY || window.pageYOffset || 0) > SCROLL_TUCK_PX && !isPendingFresh) {
      return;
    }

    removeGreetingImmediate();

    const firstVisit = !hasSeenGreeting(customerKey);
    const copy = buildGreetingCopy(customer, firstVisit);
    const reduced = isReducedMotion() || !window.gsap;

    activeCustomerKey = customerKey;
    activeDisplayName = displayName;
    if (customerKey) {
      safeSessionSet(SESSION_SHOWN_KEY, customerKey);
    }

    if (isPendingFresh) {
      safeSessionRemove(PENDING_KEY);
      safeSessionRemove(DISMISSED_KEY);
      markGreetingSeen(customerKey);
      currentMode = "stage";

      const { aside, seal, salute, words, rule, body, actions } = buildStageCard(copy);
      greetingEl = aside;
      hostParent.appendChild(aside);
      setGreetingOpenAttr(true);
      attachListeners();

      if (reduced) {
        aside.classList.add("is-visible");
        return;
      }

      window.gsap.set(aside, { y: -18, scale: 0.92, rotate: -1.4, autoAlpha: 0 });
      window.gsap.set(seal, { scale: 0.56, rotate: -14, autoAlpha: 0 });
      window.gsap.set(salute, { y: 10, autoAlpha: 0 });
      window.gsap.set(words, { yPercent: 112 });
      window.gsap.set(rule, { scaleX: 0, transformOrigin: "0% 50%" });
      window.gsap.set([body, actions], { y: 10, autoAlpha: 0 });

      const tl = window.gsap.timeline({
        onComplete: () => {
          if (disposed || greetingEl !== aside) return;
          window.gsap.set(aside, { clearProps: "transform" });
          aside.classList.add("is-visible");
          activeTimeline = null;
        }
      });

      tl.to(aside, {
        y: 0,
        scale: 1,
        rotate: 0,
        autoAlpha: 1,
        duration: 0.62,
        ease: "back.out(1.65)"
      })
        .to(
          seal,
          {
            scale: 1,
            rotate: -3.5,
            autoAlpha: 1,
            duration: 0.52,
            ease: "back.out(2.1)"
          },
          "-=0.46"
        )
        .to(
          salute,
          {
            y: 0,
            autoAlpha: 1,
            duration: 0.36,
            ease: "power3.out"
          },
          "-=0.38"
        )
        .to(
          words,
          {
            yPercent: 0,
            duration: 0.54,
            stagger: 0.045,
            ease: "expo.out"
          },
          "-=0.28"
        )
        .to(
          rule,
          {
            scaleX: 1,
            duration: 0.4,
            ease: "power3.out"
          },
          "-=0.32"
        )
        .to(
          [body, actions],
          {
            y: 0,
            autoAlpha: 1,
            duration: 0.4,
            stagger: 0.06,
            ease: "power3.out",
            clearProps: "transform"
          },
          "-=0.26"
        );

      activeTimeline = tl;
      return;
    }

    if (firstVisit) {
      markGreetingSeen(customerKey);
    }
    currentMode = "compact";
    const { aside } = buildCompactChip(copy);
    greetingEl = aside;
    hostParent.appendChild(aside);
    setGreetingOpenAttr(true);
    attachListeners();

    if (reduced) {
      aside.classList.add("is-visible");
      return;
    }

    window.gsap.set(aside, { y: -10, scale: 0.94, autoAlpha: 0 });
    activeTimeline = window.gsap.to(aside, {
      y: 0,
      scale: 1,
      autoAlpha: 1,
      duration: 0.44,
      ease: "back.out(1.55)",
      clearProps: "transform",
      onComplete: () => {
        if (disposed || greetingEl !== aside) return;
        aside.classList.add("is-visible");
        activeTimeline = null;
      }
    });
  };

  const scheduleAfterLoader = (customer) => {
    stopTimersAndObservers();
    if (disposed || !customer) return;

    const triggerRender = (delayMs) => {
      if (disposed) return;
      if (delayMs <= 0 || isReducedMotion()) {
        renderForCustomer(customer);
        return;
      }
      entranceDelayId = setTimeout(() => {
        entranceDelayId = 0;
        if (!disposed) renderForCustomer(customer);
      }, delayMs);
    };

    const htmlEl = document.documentElement;
    if (!htmlEl.classList.contains("mb-loader-active")) {
      triggerRender(80);
      return;
    }

    const checkLoaderCleared = () => {
      if (!htmlEl.classList.contains("mb-loader-active")) {
        stopTimersAndObservers();
        triggerRender(220);
      }
    };

    loaderObserver = new MutationObserver(checkLoaderCleared);
    loaderObserver.observe(htmlEl, { attributes: true, attributeFilter: ["class"] });

    loaderTimeoutId = setTimeout(() => {
      if (!disposed && !htmlEl.classList.contains("mb-loader-active")) {
        stopTimersAndObservers();
        triggerRender(80);
      }
    }, 6000);
  };

  const applyCustomerPresence = (customer) => {
    if (disposed) return;
    syncAccountNavLink(customer);
    if (!customer) {
      removeGreetingImmediate();
      return;
    }
    if (greetingEl && activeCustomerKey === getCustomerKey(customer) && safeSessionGet(PENDING_KEY) !== "1") {
      renderForCustomer(customer);
      return;
    }
    scheduleAfterLoader(customer);
  };

  const initialAuth = getCustomerAuthState();
  const initialCustomer = initialAuth.initialized
    ? (initialAuth.authenticated ? initialAuth.customer : null)
    : (initialAuth.customer || readCachedCustomer());

  applyCustomerPresence(initialCustomer);

  const unsubAuth = subscribeCustomerAuth((nextAuth) => {
    if (disposed) return;
    if (nextAuth.authenticated && nextAuth.customer) {
      applyCustomerPresence(nextAuth.customer);
    } else if (nextAuth.initialized) {
      applyCustomerPresence(null);
    }
  });

  const onStorage = (ev) => {
    if (disposed) return;
    if (ev.key === CUSTOMER_PROFILE_CACHE_KEY || ev.key === null) {
      const cached = readCachedCustomer();
      if (!cached) {
        applyCustomerPresence(null);
      }
    }
  };
  window.addEventListener("storage", onStorage);

  initCustomerAuth().catch(() => {});

  return () => {
    disposed = true;
    unsubAuth();
    window.removeEventListener("storage", onStorage);
    removeGreetingImmediate();
    syncAccountNavLink(null);
  };
}
