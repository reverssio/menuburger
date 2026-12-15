import { createIcon } from "./icons.js";
import { isReducedMotion } from "./motion.js";

const LIVE_ANNOUNCER_ID = "mb-form-live-announcer";
const SHAKE_DURATION_MS = 240;
const COLLAPSE_FALLBACK_MS = 230;

let liveAnnouncerTimer = 0;
let errorIdCounter = 0;

const shakeCleanupMap = new WeakMap();
const fieldDismissMap = new WeakMap();
const summaryDismissMap = new WeakMap();
const bannerDismissMap = new WeakMap();

function addDescribedBy(inputEl, id) {
  if (!inputEl || !id) return;
  const raw = inputEl.getAttribute("aria-describedby") || "";
  const tokens = [];
  const seen = new Set();
  for (const part of raw.split(/\s+/)) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    tokens.push(part);
  }
  if (!seen.has(id)) tokens.push(id);
  inputEl.setAttribute("aria-describedby", tokens.join(" "));
}

function removeDescribedBy(inputEl, id) {
  if (!inputEl || !id) return;
  const raw = inputEl.getAttribute("aria-describedby") || "";
  if (!raw) return;
  const tokens = [];
  const seen = new Set();
  for (const part of raw.split(/\s+/)) {
    if (!part || part === id || seen.has(part)) continue;
    seen.add(part);
    tokens.push(part);
  }
  if (tokens.length) {
    inputEl.setAttribute("aria-describedby", tokens.join(" "));
  } else {
    inputEl.removeAttribute("aria-describedby");
  }
}

function ensureErrorElementId(errorEl, inputEl) {
  if (!errorEl) return "";
  if (errorEl.id) return errorEl.id;
  if (inputEl?.id) {
    const candidate = `${inputEl.id}-error`;
    const existing = typeof document !== "undefined" ? document.getElementById(candidate) : null;
    if (!existing || existing === errorEl) {
      errorEl.id = candidate;
      return candidate;
    }
  }
  let generated = "";
  do {
    errorIdCounter += 1;
    generated = `mb-field-error-${errorIdCounter}`;
  } while (typeof document !== "undefined" && document.getElementById(generated));
  errorEl.id = generated;
  return generated;
}

function cancelPendingCleanup(map, el) {
  if (!el) return;
  const cleanup = map.get(el);
  if (typeof cleanup === "function") {
    cleanup();
    map.delete(el);
  }
}

function triggerInputShake(inputEl) {
  if (!inputEl) return;
  cancelPendingCleanup(shakeCleanupMap, inputEl);
  if (isReducedMotion()) {
    inputEl.classList.remove("is-shaking");
    return;
  }
  inputEl.classList.remove("is-shaking");
  void inputEl.offsetWidth;
  inputEl.classList.add("is-shaking");

  const finish = () => {
    clearTimeout(timer);
    inputEl.removeEventListener("animationend", onEnd);
    inputEl.classList.remove("is-shaking");
    shakeCleanupMap.delete(inputEl);
  };
  const onEnd = (ev) => {
    if (ev.target === inputEl && ev.animationName === "mb-field-shake") finish();
  };
  const timer = setTimeout(finish, SHAKE_DURATION_MS + 30);
  inputEl.addEventListener("animationend", onEnd);
  shakeCleanupMap.set(inputEl, () => {
    clearTimeout(timer);
    inputEl.removeEventListener("animationend", onEnd);
  });
}

function resolveValidationMessage(result) {
  if (!result) return "";
  if (typeof result === "string") return result.trim();
  if (typeof result === "object") {
    if (result.valid === true) return "";
    if (typeof result.error === "string") return result.error.trim();
    if (typeof result.message === "string") return result.message.trim();
    return result.valid === false ? "Check this field." : "";
  }
  return "";
}

function focusElement(el, preventScroll = false) {
  if (!el || typeof el.focus !== "function") return;
  if (preventScroll) {
    try {
      el.focus({ preventScroll: true });
      return;
    } catch {}
  }
  el.focus();
}

export function ensureLiveAnnouncer() {
  if (typeof document === "undefined") return null;
  let el = document.getElementById(LIVE_ANNOUNCER_ID);
  if (el) return el;
  el = document.createElement("div");
  el.id = LIVE_ANNOUNCER_ID;
  el.className = "sr-only";
  el.setAttribute("aria-live", "polite");
  el.setAttribute("aria-atomic", "true");
  const mount = document.body || document.documentElement;
  if (mount) mount.appendChild(el);
  return el;
}

export function announceFormMessage(msg, delayMs = 500) {
  if (typeof document === "undefined") return;
  const announcer = ensureLiveAnnouncer();
  if (!announcer) return;
  if (liveAnnouncerTimer) {
    clearTimeout(liveAnnouncerTimer);
    liveAnnouncerTimer = 0;
  }
  const text = msg === undefined || msg === null ? "" : String(msg).trim();
  announcer.textContent = "";
  if (!text) return;
  const wait = Math.max(0, Number.isFinite(Number(delayMs)) ? Number(delayMs) : 500);
  liveAnnouncerTimer = setTimeout(() => {
    liveAnnouncerTimer = 0;
    const target = ensureLiveAnnouncer();
    if (target) target.textContent = text;
  }, wait);
}

export function setFieldError(inputEl, errorEl, message, { shake = true } = {}) {
  const text = message === undefined || message === null ? "" : String(message).trim();
  const hasError = Boolean(text);

  if (hasError) {
    if (errorEl) {
      cancelPendingCleanup(fieldDismissMap, errorEl);
      errorEl.classList.add("mb-field-error");
      errorEl.dataset.mbFeedback = "true";
      const errorId = ensureErrorElementId(errorEl, inputEl);
      if (inputEl && errorId) addDescribedBy(inputEl, errorId);

      const existingText = errorEl.querySelector(".mb-field-error__text")?.textContent?.trim() || "";
      const alreadyVisible = errorEl.classList.contains("is-visible") && !errorEl.hidden;

      if (!alreadyVisible || existingText !== text || !errorEl.querySelector("svg")) {
        const inner = document.createElement("span");
        inner.className = "mb-field-error__inner";
        inner.appendChild(createIcon("ico-alert", { size: 15, className: "mb-icon mb-field-error__icon" }));
        const textSpan = document.createElement("span");
        textSpan.className = "mb-field-error__text";
        textSpan.textContent = text;
        inner.appendChild(textSpan);
        errorEl.textContent = "";
        errorEl.appendChild(inner);
      }

      errorEl.hidden = false;
      errorEl.classList.add("is-visible");
    }

    if (inputEl) {
      inputEl.setAttribute("aria-invalid", "true");
      inputEl.classList.add("mb-input-error");
      if (shake) {
        triggerInputShake(inputEl);
      } else {
        cancelPendingCleanup(shakeCleanupMap, inputEl);
        inputEl.classList.remove("is-shaking");
      }
    }
    return true;
  }

  if (inputEl) {
    inputEl.setAttribute("aria-invalid", "false");
    inputEl.classList.remove("mb-input-error", "is-shaking");
    cancelPendingCleanup(shakeCleanupMap, inputEl);
    if (errorEl?.id) removeDescribedBy(inputEl, errorEl.id);
  }

  if (errorEl) {
    cancelPendingCleanup(fieldDismissMap, errorEl);
    errorEl.classList.add("mb-field-error");
    errorEl.dataset.mbFeedback = "true";
    const wasVisible = errorEl.classList.contains("is-visible") && !errorEl.hidden;
    errorEl.classList.remove("is-visible");

    if (!wasVisible || isReducedMotion()) {
      errorEl.textContent = "";
      errorEl.hidden = true;
      return false;
    }

    const finalize = () => {
      clearTimeout(timer);
      errorEl.removeEventListener("transitionend", onEnd);
      fieldDismissMap.delete(errorEl);
      if (!errorEl.classList.contains("is-visible")) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
    };
    const onEnd = (ev) => {
      if (ev.target === errorEl && (ev.propertyName === "grid-template-rows" || ev.propertyName === "opacity")) {
        finalize();
      }
    };
    const timer = setTimeout(finalize, COLLAPSE_FALLBACK_MS);
    errorEl.addEventListener("transitionend", onEnd);
    fieldDismissMap.set(errorEl, () => {
      clearTimeout(timer);
      errorEl.removeEventListener("transitionend", onEnd);
    });
  }

  return false;
}

export function clearFieldError(inputEl, errorEl) {
  return setFieldError(inputEl, errorEl, "");
}

export function bindAccessibleFieldValidation(inputEl, errorEl, validateFn) {
  if (!inputEl || typeof validateFn !== "function") return () => {};

  inputEl.setAttribute("aria-invalid", "false");
  if (errorEl) {
    errorEl.classList.add("mb-field-error");
    errorEl.dataset.mbFeedback = "true";
    if (!errorEl.classList.contains("is-visible")) {
      errorEl.hidden = true;
    }
  }

  const initialValue = inputEl.value ?? "";
  let hasEdited = false;
  let hasValidated = false;

  const isMarkedInvalid = () =>
    inputEl.getAttribute("aria-invalid") === "true" || inputEl.classList.contains("mb-input-error");

  const getCurrentErrorText = () => {
    if (!errorEl || errorEl.hidden || !errorEl.classList.contains("is-visible")) return "";
    return (errorEl.querySelector(".mb-field-error__text")?.textContent || errorEl.textContent || "").trim();
  };

  const runValidation = ({ shake = false, announce = false } = {}) => {
    const msg = resolveValidationMessage(validateFn(inputEl.value, inputEl));
    const prevMsg = getCurrentErrorText();
    setFieldError(inputEl, errorEl, msg, { shake: Boolean(msg) && shake && msg !== prevMsg });
    if (announce && msg && msg !== prevMsg) {
      announceFormMessage(msg);
    }
    return !msg;
  };

  const onInput = () => {
    hasEdited = true;
    if (hasValidated || isMarkedInvalid()) {
      runValidation({ shake: false, announce: false });
    }
  };

  const onChange = () => {
    hasEdited = true;
    if (hasValidated || isMarkedInvalid() || inputEl.tagName === "SELECT") {
      hasValidated = true;
      runValidation({ shake: false, announce: false });
    }
  };

  const onBlur = () => {
    if (!hasEdited && (inputEl.value ?? "") === initialValue && !isMarkedInvalid()) {
      return;
    }
    hasValidated = true;
    runValidation({ shake: true, announce: true });
  };

  inputEl.addEventListener("input", onInput);
  inputEl.addEventListener("change", onChange);
  inputEl.addEventListener("blur", onBlur);

  return () => {
    inputEl.removeEventListener("input", onInput);
    inputEl.removeEventListener("change", onChange);
    inputEl.removeEventListener("blur", onBlur);
  };
}

export function clearFormErrorSummary(containerEl) {
  if (!containerEl) return;
  const summary = containerEl.classList?.contains("mb-error-summary")
    ? containerEl
    : containerEl.querySelector?.(".mb-error-summary");

  if (!summary) {
    if (containerEl.dataset?.mbWasHidden === "1" && containerEl.children.length === 0) {
      containerEl.hidden = true;
    }
    return;
  }

  cancelPendingCleanup(summaryDismissMap, summary);
  const wasVisible = summary.classList.contains("is-visible") && !summary.hidden;
  summary.classList.remove("is-visible");

  let timer = 0;
  const finalize = () => {
    clearTimeout(timer);
    summary.removeEventListener("transitionend", onEnd);
    summaryDismissMap.delete(summary);
    if (summary.classList.contains("is-visible")) return;
    summary.classList.remove("is-collapsing");
    if (summary === containerEl) {
      summary.textContent = "";
      summary.hidden = true;
    } else {
      summary.remove();
      if (containerEl.dataset?.mbWasHidden === "1" && containerEl.children.length === 0) {
        containerEl.hidden = true;
      }
    }
  };

  if (!wasVisible || isReducedMotion()) {
    summary.classList.remove("is-collapsing");
    if (summary === containerEl) {
      summary.textContent = "";
      summary.hidden = true;
    } else {
      summary.remove();
      if (containerEl.dataset?.mbWasHidden === "1" && containerEl.children.length === 0) {
        containerEl.hidden = true;
      }
    }
    return;
  }

  summary.classList.add("is-collapsing");
  const onEnd = (ev) => {
    if (ev.target === summary && ev.propertyName === "opacity") finalize();
  };
  timer = setTimeout(finalize, COLLAPSE_FALLBACK_MS);
  summary.addEventListener("transitionend", onEnd);
  summaryDismissMap.set(summary, () => {
    clearTimeout(timer);
    summary.removeEventListener("transitionend", onEnd);
  });
}

export function showFormErrorSummary(containerEl, errorsList, options = {}) {
  if (!containerEl) return null;
  const {
    firstInputEl = null,
    title = "Check the highlighted fields"
  } = options || {};
  const hasExplicitFocusTarget = Boolean(options) && Object.prototype.hasOwnProperty.call(options, "firstInputEl");

  const normalized = [];
  for (const entry of Array.isArray(errorsList) ? errorsList : []) {
    if (!entry) continue;
    if (typeof entry === "string") {
      const msg = entry.trim();
      if (msg) normalized.push({ inputEl: null, message: msg, label: "" });
      continue;
    }
    const msg = String(entry.message ?? entry.error ?? "").trim();
    if (!msg) continue;
    const inputEl =
      entry.inputEl ||
      entry.el ||
      entry.fieldEl ||
      (typeof entry.id === "string" && typeof document !== "undefined" ? document.getElementById(entry.id) : null) ||
      null;
    const label = typeof entry.label === "string" ? entry.label.trim() : "";
    normalized.push({ inputEl, message: msg, label });
  }

  if (!normalized.length) {
    clearFormErrorSummary(containerEl);
    return null;
  }

  if (containerEl.hidden) {
    containerEl.dataset.mbWasHidden = "1";
    containerEl.hidden = false;
  }

  const prevSummary = containerEl.classList?.contains("mb-error-summary")
    ? containerEl
    : containerEl.querySelector?.(".mb-error-summary");
  if (prevSummary && prevSummary !== containerEl) {
    cancelPendingCleanup(summaryDismissMap, prevSummary);
    prevSummary.remove();
  }

  const summary = containerEl.classList?.contains("mb-error-summary")
    ? containerEl
    : document.createElement("div");

  cancelPendingCleanup(summaryDismissMap, summary);
  summary.className = "mb-error-summary";
  summary.setAttribute("role", "alert");
  summary.tabIndex = -1;
  summary.hidden = false;
  summary.textContent = "";

  const head = document.createElement("div");
  head.className = "mb-error-summary__head";
  head.appendChild(createIcon("ico-alert", { size: 18, className: "mb-icon mb-error-summary__icon" }));

  const titleEl = document.createElement("p");
  titleEl.className = "mb-error-summary__title";
  titleEl.textContent = title;
  head.appendChild(titleEl);
  summary.appendChild(head);

  const list = document.createElement("ul");
  list.className = "mb-error-summary__list";

  for (const item of normalized) {
    const li = document.createElement("li");
    li.className = "mb-error-summary__item";
    const text = item.label ? `${item.label}: ${item.message}` : item.message;

    if (item.inputEl) {
      let linkEl;
      if (item.inputEl.id) {
        linkEl = document.createElement("a");
        linkEl.href = `#${item.inputEl.id}`;
        linkEl.setAttribute("data-barba-prevent", "");
      } else {
        linkEl = document.createElement("button");
        linkEl.type = "button";
      }
      linkEl.className = "mb-error-summary__link";
      linkEl.textContent = text;
      linkEl.addEventListener("click", (ev) => {
        ev.preventDefault();
        const reduced = isReducedMotion();
        if (typeof item.inputEl.scrollIntoView === "function") {
          item.inputEl.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
        }
        focusElement(item.inputEl, true);
      });
      li.appendChild(linkEl);
    } else {
      const span = document.createElement("span");
      span.className = "mb-error-summary__text";
      span.textContent = text;
      li.appendChild(span);
    }
    list.appendChild(li);
  }
  summary.appendChild(list);

  if (summary !== containerEl) {
    containerEl.prepend(summary);
  }

  summary.classList.add("is-visible");

  const targetEl = hasExplicitFocusTarget
    ? firstInputEl
    : (normalized.find((item) => item.inputEl)?.inputEl || null);

  const scrollBehavior = isReducedMotion() ? "auto" : "smooth";
  if (targetEl) {
    const sumRect = typeof summary.getBoundingClientRect === "function" ? summary.getBoundingClientRect() : null;
    const tgtRect = typeof targetEl.getBoundingClientRect === "function" ? targetEl.getBoundingClientRect() : null;
    const vh = typeof window !== "undefined" ? (window.innerHeight || 800) : 800;
    const fitsTogether = sumRect && tgtRect && Math.abs(tgtRect.bottom - sumRect.top) < vh * 0.85;
    const scrollTarget = fitsTogether ? summary : targetEl;
    if (typeof scrollTarget.scrollIntoView === "function") {
      scrollTarget.scrollIntoView({ behavior: scrollBehavior, block: fitsTogether ? "nearest" : "center" });
    }
    focusElement(targetEl, true);
  } else {
    if (typeof summary.scrollIntoView === "function") {
      summary.scrollIntoView({ behavior: scrollBehavior, block: "nearest" });
    }
    focusElement(summary, true);
  }

  return summary;
}

export function animateBannerReveal(bannerEl) {
  if (!bannerEl) return;
  cancelPendingCleanup(bannerDismissMap, bannerEl);
  bannerEl.hidden = false;
  bannerEl.classList.remove("is-dismissing");

  const isError =
    bannerEl.classList.contains("auth-banner--error") ||
    bannerEl.getAttribute("role") === "alert";

  if (!bannerEl.getAttribute("role")) {
    bannerEl.setAttribute("role", isError ? "alert" : "status");
  }

  if (!bannerEl.querySelector("svg, .auth-banner__icon")) {
    const icon = createIcon(isError ? "ico-alert" : "ico-info", {
      size: 18,
      className: "mb-icon auth-banner__icon"
    });
    const existingRow = bannerEl.querySelector(".auth-banner__row");
    if (existingRow) {
      existingRow.prepend(icon);
    } else {
      const row = document.createElement("div");
      row.className = "auth-banner__row";
      row.appendChild(icon);

      const contentNodes = [];
      for (const node of Array.from(bannerEl.childNodes)) {
        if (node.nodeType === 1 && (node.tagName === "BUTTON" || node.classList.contains("mb-btn"))) {
          continue;
        }
        contentNodes.push(node);
      }

      if (contentNodes.length === 1 && contentNodes[0].nodeType === 1 && contentNodes[0].tagName === "SPAN") {
        contentNodes[0].classList.add("auth-banner__text");
        row.appendChild(contentNodes[0]);
      } else if (contentNodes.length > 0) {
        const textWrap = document.createElement("span");
        textWrap.className = "auth-banner__text";
        for (const node of contentNodes) textWrap.appendChild(node);
        row.appendChild(textWrap);
      }
      bannerEl.prepend(row);
    }
  }

  if (isReducedMotion()) {
    bannerEl.classList.add("is-visible");
    return;
  }

  if (bannerEl.classList.contains("is-visible")) {
    bannerEl.classList.remove("is-visible");
    void bannerEl.offsetHeight;
  }
  bannerEl.classList.add("is-visible");
}

export function dismissBanner(bannerEl, { remove = false } = {}) {
  if (!bannerEl) return Promise.resolve();
  cancelPendingCleanup(bannerDismissMap, bannerEl);

  if (isReducedMotion() || bannerEl.hidden) {
    bannerEl.classList.remove("is-visible", "is-dismissing");
    if (remove) bannerEl.remove();
    else bannerEl.hidden = true;
    return Promise.resolve();
  }

  bannerEl.classList.remove("is-visible");
  void bannerEl.offsetHeight;
  bannerEl.classList.add("is-dismissing");

  return new Promise((resolve) => {
    const finalize = () => {
      clearTimeout(timer);
      bannerEl.removeEventListener("transitionend", onEnd);
      bannerDismissMap.delete(bannerEl);
      if (bannerEl.classList.contains("is-dismissing")) {
        bannerEl.classList.remove("is-dismissing");
        if (remove) bannerEl.remove();
        else bannerEl.hidden = true;
      }
      resolve();
    };
    const onEnd = (ev) => {
      if (ev.target === bannerEl && ev.propertyName === "opacity") finalize();
    };
    const timer = setTimeout(finalize, COLLAPSE_FALLBACK_MS);
    bannerEl.addEventListener("transitionend", onEnd);
    bannerDismissMap.set(bannerEl, () => {
      clearTimeout(timer);
      bannerEl.removeEventListener("transitionend", onEnd);
      resolve();
    });
  });
}
