import {
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_RESEND_COOLDOWN_SEC,
  EMAIL_OTP_TTL_MINUTES,
  MFA_RECOVERY_CODE_LENGTH,
  PASSWORD_MIN_LENGTH
} from "/shared/config.js";
import {
  attachAutoCapitalizeNameInput,
  attachEmailOtpInput,
  evaluatePasswordStrength,
  formatCustomerName,
  validateCustomerName,
  validateEmail,
  validateEmailOtp,
  validatePasswordPolicy,
  validatePhilippineMobile,
  validateRecoveryCode
} from "/shared/validation.js";
import { fetchBranches } from "/scripts/core/api.js";
import { getCartStore } from "/scripts/core/cart-store.js";
import {
  customerForgotPassword,
  customerResendTwoFactor,
  customerResendVerification,
  customerResetPassword,
  customerSignIn,
  customerSignUp,
  customerVerifyCallback,
  customerVerifyTwoFactor,
  fetchAuthProviders,
  initCustomerAuth
} from "/scripts/core/customer-auth.js";
import {
  animateBannerReveal,
  announceFormMessage,
  bindAccessibleFieldValidation,
  clearFieldError,
  clearFormErrorSummary,
  ensureLiveAnnouncer,
  setFieldError,
  showFormErrorSummary
} from "/scripts/core/form-feedback.js";
import { createIcon, ensureIconSprite } from "/scripts/core/icons.js";
import { createSubpageLenis, revealTextWithSplitType } from "/scripts/core/motion.js";
import { initCustomerRouter, navigateTo, registerPageController } from "/scripts/core/router-barba.js";
import { mountOfflineBanner, showToast, syncAccountDataAfterAuth } from "/scripts/core/ui-shell.js";

function resolveSafeNextUrl(fallback = "/") {
  const params = new URLSearchParams(window.location.search);
  const candidate = params.get("next");
  if (!candidate || typeof candidate !== "string") return fallback;
  const trimmed = candidate.trim();
  const doubleSlash = "/" + "/";
  if (!trimmed.startsWith("/") || trimmed.startsWith(doubleSlash) || trimmed.includes("\\")) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.origin !== window.location.origin) return fallback;
    if (parsed.pathname.startsWith("/staff") || parsed.pathname.startsWith("/api")) return fallback;
    if (parsed.pathname === "/login" || parsed.pathname === "/signup") return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

function buildPasswordChecklist(password) {
  const strength = evaluatePasswordStrength(password);
  const val = String(password || "");
  return [
    { label: `>= ${PASSWORD_MIN_LENGTH} characters`, met: strength.lengthOk },
    { label: "Uppercase letter", met: strength.hasUpper },
    { label: "Lowercase letter", met: strength.hasLower },
    { label: "Number", met: strength.hasDigit },
    { label: "Symbol", met: strength.hasSymbol },
    { label: "No spaces", met: val.length > 0 && !/\s/.test(val) }
  ];
}

function createPasswordField({ id, name = "password", errorKey = "password", labelText, autocomplete, placeholder = "", showChecklist = false }) {
  const wrap = document.createElement("div");
  wrap.className = "auth-field";

  const lbl = document.createElement("label");
  lbl.className = "auth-label";
  lbl.htmlFor = id;
  lbl.textContent = labelText;

  const inputWrap = document.createElement("div");
  inputWrap.className = "auth-input-wrap";

  const input = document.createElement("input");
  input.id = id;
  input.name = name;
  input.type = "password";
  input.className = "auth-input auth-input--with-eye";
  input.autocomplete = autocomplete;
  input.placeholder = placeholder;

  const eyeBtn = document.createElement("button");
  eyeBtn.type = "button";
  eyeBtn.className = "auth-eye";
  eyeBtn.setAttribute("aria-label", "Show password");
  eyeBtn.appendChild(createIcon("ico-eye", { size: 19 }));

  eyeBtn.addEventListener("click", () => {
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    eyeBtn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    eyeBtn.textContent = "";
    eyeBtn.appendChild(createIcon(showing ? "ico-eye" : "ico-eye-off", { size: 19 }));
  });

  inputWrap.appendChild(input);
  inputWrap.appendChild(eyeBtn);

  const errEl = document.createElement("div");
  errEl.id = `${id}-err`;
  errEl.className = "mb-field-error";
  errEl.dataset.error = errorKey;
  errEl.hidden = true;

  wrap.appendChild(lbl);
  wrap.appendChild(inputWrap);
  wrap.appendChild(errEl);

  let checklistEl = null;
  const syncChecklist = () => {
    if (!checklistEl) return;
    checklistEl.textContent = "";
    for (const rule of buildPasswordChecklist(input.value)) {
      const li = document.createElement("li");
      if (rule.met) li.className = "is-met";
      const dot = document.createElement("span");
      dot.className = "auth-checklist__dot";
      dot.setAttribute("aria-hidden", "true");
      const txt = document.createElement("span");
      txt.textContent = rule.label;
      li.appendChild(dot);
      li.appendChild(txt);
      checklistEl.appendChild(li);
    }
  };

  if (showChecklist) {
    checklistEl = document.createElement("ul");
    checklistEl.className = "auth-checklist";
    checklistEl.setAttribute("aria-label", "Password requirements");
    wrap.appendChild(checklistEl);
    syncChecklist();
    input.addEventListener("input", syncChecklist);
  }

  return { wrap, input, errEl };
}

function buildBrandRail() {
  const rail = document.createElement("aside");
  rail.className = "auth-rail";
  rail.setAttribute("aria-label", "MenuBurger account overview");

  const brand = document.createElement("div");
  brand.className = "auth-rail__brand";
  brand.appendChild(createIcon("icon-mb-symbol-amber", { size: 32 }));
  const brandTxt = document.createElement("span");
  brandTxt.textContent = "MenuBurger";
  brand.appendChild(brandTxt);

  const copy = document.createElement("div");
  copy.className = "auth-rail__copy";

  const kicker = document.createElement("p");
  kicker.className = "auth-rail__kicker";
  kicker.textContent = "Customer Account";

  const title = document.createElement("h2");
  title.className = "auth-rail__title";
  title.textContent = "Your tray, saved every time.";

  const script = document.createElement("p");
  script.className = "auth-rail__script";
  script.textContent = "Fresh off the flat-top across Tunasan and Biñan.";

  copy.appendChild(kicker);
  copy.appendChild(title);
  copy.appendChild(script);

  const list = document.createElement("ul");
  list.className = "auth-rail__list";
  const perks = [
    "Keep your cart and active orders synced across reloads and devices.",
    "Track live kitchen progress and open digital receipts anytime.",
    "Pre-fill your contact and delivery address for faster checkout."
  ];
  for (const text of perks) {
    const li = document.createElement("li");
    li.appendChild(createIcon("ico-check-circle", { size: 18 }));
    const span = document.createElement("span");
    span.textContent = text;
    li.appendChild(span);
    list.appendChild(li);
  }

  const band = document.createElement("div");
  band.className = "auth-rail__band";
  band.setAttribute("aria-hidden", "true");
  const topTier = document.createElement("div");
  topTier.className = "auth-rail__tier auth-rail__tier--top";
  const botTier = document.createElement("div");
  botTier.className = "auth-rail__tier auth-rail__tier--bottom";
  for (let i = 0; i < 10; i += 1) {
    topTier.appendChild(document.createElement("span"));
    botTier.appendChild(document.createElement("span"));
  }
  band.appendChild(topTier);
  band.appendChild(botTier);

  rail.appendChild(brand);
  rail.appendChild(copy);
  rail.appendChild(list);
  rail.appendChild(band);
  return rail;
}

async function mountAuthPage(container) {
  ensureIconSprite();
  ensureLiveAnnouncer();
  const root = container.querySelector("#auth-root");
  if (!root) return () => {};

  const detachOffline = mountOfflineBanner();
  const lenisCtrl = createSubpageLenis();
  const cartStore = getCartStore();

  let disposed = false;
  let formBusy = false;
  let revertSplit = () => {};
  let detachNameAutoCap = () => {};
  let detachFieldBindings = [];
  let providers = { email: true, google: false, facebook: false };
  let hasRecoverySession = false;
  let banner = null;
  let unverifiedEmail = "";
  let fieldErrors = {};
  let resendTimerId = 0;
  let resendReadyAtMs = 0;
  let activeResendBtn = null;
  let verifyResendTimerId = 0;
  let verifyResendReadyAtMs = 0;
  let activeVerifyResendBtn = null;
  let twoFactor = {
    maskedEmail: "",
    useRecovery: false,
    challengeDead: false,
    resendCooldownSec: EMAIL_OTP_RESEND_COOLDOWN_SEC
  };
  const draft = {
    fullName: "",
    email: "",
    contactNumber: ""
  };

  const clearFieldBindings = () => {
    for (const fn of detachFieldBindings) {
      try {
        fn();
      } catch {}
    }
    detachFieldBindings = [];
  };

  const stopResendTimer = () => {
    if (resendTimerId) {
      clearInterval(resendTimerId);
      resendTimerId = 0;
    }
    activeResendBtn = null;
  };

  const stopVerifyResendTimer = () => {
    if (verifyResendTimerId) {
      clearInterval(verifyResendTimerId);
      verifyResendTimerId = 0;
    }
    activeVerifyResendBtn = null;
  };

  const getVerifyResendRemainingSec = () => {
    if (!verifyResendReadyAtMs) return 0;
    return Math.max(0, Math.ceil((verifyResendReadyAtMs - Date.now()) / 1000));
  };

  const syncVerifyResendButton = () => {
    const rem = getVerifyResendRemainingSec();
    if (rem <= 0 && verifyResendTimerId) {
      clearInterval(verifyResendTimerId);
      verifyResendTimerId = 0;
    }
    if (!activeVerifyResendBtn) return;
    if (rem > 0) {
      activeVerifyResendBtn.disabled = true;
      activeVerifyResendBtn.textContent = `Resend verification email (${rem}s)`;
    } else {
      activeVerifyResendBtn.disabled = false;
      activeVerifyResendBtn.textContent = "Resend verification email";
    }
  };

  const startVerifyResendTimer = (seconds = EMAIL_OTP_RESEND_COOLDOWN_SEC) => {
    const sec = Math.max(1, Math.trunc(Number(seconds) || EMAIL_OTP_RESEND_COOLDOWN_SEC));
    verifyResendReadyAtMs = Date.now() + sec * 1000;
    if (verifyResendTimerId) clearInterval(verifyResendTimerId);
    verifyResendTimerId = setInterval(() => {
      if (disposed) {
        stopVerifyResendTimer();
        return;
      }
      syncVerifyResendButton();
    }, 1000);
    syncVerifyResendButton();
  };

  const getResendRemainingSec = () => {
    if (!resendReadyAtMs) return 0;
    return Math.max(0, Math.ceil((resendReadyAtMs - Date.now()) / 1000));
  };

  const syncResendButton = () => {
    const rem = getResendRemainingSec();
    if (rem <= 0 && resendTimerId) {
      clearInterval(resendTimerId);
      resendTimerId = 0;
    }
    if (!activeResendBtn) return;
    if (twoFactor.challengeDead) {
      activeResendBtn.disabled = true;
      activeResendBtn.textContent = "Resend code";
      return;
    }
    if (rem > 0) {
      activeResendBtn.disabled = true;
      activeResendBtn.textContent = `Resend code (${rem}s)`;
    } else {
      activeResendBtn.disabled = false;
      activeResendBtn.textContent = "Resend code";
    }
  };

  const startResendTimer = (seconds = EMAIL_OTP_RESEND_COOLDOWN_SEC) => {
    const sec = Math.max(1, Math.trunc(Number(seconds) || EMAIL_OTP_RESEND_COOLDOWN_SEC));
    resendReadyAtMs = Date.now() + sec * 1000;
    if (resendTimerId) clearInterval(resendTimerId);
    resendTimerId = setInterval(() => {
      if (disposed) {
        stopResendTimer();
        return;
      }
      syncResendButton();
    }, 1000);
    syncResendButton();
  };

  const params = new URLSearchParams(window.location.search);
  const initialModeAttr = root.dataset.initialMode === "signup" ? "signup" : "login";
  let mode = params.get("mode") === "forgot"
    ? "forgot"
    : params.get("mode") === "reset"
      ? "reset"
      : initialModeAttr;

  const safeNext = resolveSafeNextUrl("/");
  const closeDest = safeNext.startsWith("/checkout") ? "/cart" : safeNext === "/account" ? "/order" : safeNext;

  const markGreetingPending = () => {
    try {
      window.sessionStorage.setItem("menuburger_greeting_pending", "1");
      window.sessionStorage.removeItem("menuburger_greeting_dismissed");
    } catch {}
  };

  const completeSignedInNavigation = async ({ freshAuth = true } = {}) => {
    if (freshAuth) {
      markGreetingPending();
    }
    let branches = [];
    try {
      branches = await fetchBranches();
    } catch {}
    if (disposed) return;
    await syncAccountDataAfterAuth(cartStore, {
      preferLocal: safeNext.startsWith("/checkout"),
      branches
    });
    if (disposed) return;
    navigateTo(freshAuth ? "/" : safeNext);
  };

  const render = () => {
    if (disposed) return;
    revertSplit();
    detachNameAutoCap();
    detachNameAutoCap = () => {};
    clearFieldBindings();
    activeResendBtn = null;
    activeVerifyResendBtn = null;
    root.textContent = "";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "auth-close";
    closeBtn.setAttribute("aria-label", "Close and go back");
    closeBtn.appendChild(createIcon("ico-close", { size: 20 }));
    closeBtn.addEventListener("click", () => {
      navigateTo(closeDest);
    });
    root.appendChild(closeBtn);

    root.appendChild(buildBrandRail());

    const stage = document.createElement("div");
    stage.className = "auth-stage";

    const card = document.createElement("section");
    card.className = "auth-card";

    const mobileBrand = document.createElement("a");
    mobileBrand.className = "auth-card__brand";
    mobileBrand.href = "/";
    mobileBrand.appendChild(createIcon("icon-mb-symbol", { size: 26 }));
    const mSpan = document.createElement("span");
    mSpan.textContent = "MenuBurger";
    mobileBrand.appendChild(mSpan);
    card.appendChild(mobileBrand);

    const head = document.createElement("div");
    head.className = "auth-card__head";
    const title = document.createElement("h1");
    title.className = "auth-card__title";
    const sub = document.createElement("p");
    sub.className = "auth-card__sub";

    if (mode === "signup") {
      title.textContent = "Create your account";
      sub.textContent = safeNext.startsWith("/checkout")
        ? "Create an account to save your tray and track orders across devices."
        : "Order across Tunasan and Biñan and keep every receipt in one place.";
    } else if (mode === "twofactor") {
      title.textContent = twoFactor.useRecovery ? "Use a recovery code" : "Verify your sign-in";
      sub.textContent = twoFactor.useRecovery
        ? "Enter one of the backup codes saved when you turned on two-factor verification."
        : `We sent a ${EMAIL_OTP_LENGTH}-digit verification code to ${twoFactor.maskedEmail || "your email"}.`;
    } else if (mode === "forgot") {
      title.textContent = "Reset password";
      sub.textContent = "Enter your account email and we will send a password reset link.";
    } else if (mode === "reset") {
      title.textContent = "Set a new password";
      sub.textContent = "Choose a strong 12+ character password you have not used recently.";
    } else {
      title.textContent = "Welcome back";
      sub.textContent = safeNext.startsWith("/checkout")
        ? "Sign in to keep your saved tray and complete your order."
        : "Sign in to sync your cart, saved details, and live order tracking.";
    }

    head.appendChild(title);
    head.appendChild(sub);
    card.appendChild(head);

    if (mode === "login" || mode === "signup") {
      const tabs = document.createElement("div");
      tabs.className = "auth-tabs";
      tabs.setAttribute("role", "tablist");

      const loginTab = document.createElement("button");
      loginTab.type = "button";
      loginTab.className = `auth-tab${mode === "login" ? " is-active" : ""}`;
      loginTab.setAttribute("role", "tab");
      loginTab.setAttribute("aria-selected", String(mode === "login"));
      loginTab.textContent = "Sign in";
      loginTab.addEventListener("click", () => {
        if (mode === "login") return;
        mode = "login";
        banner = null;
        unverifiedEmail = "";
        fieldErrors = {};
        render();
      });

      const signupTab = document.createElement("button");
      signupTab.type = "button";
      signupTab.className = `auth-tab${mode === "signup" ? " is-active" : ""}`;
      signupTab.setAttribute("role", "tab");
      signupTab.setAttribute("aria-selected", String(mode === "signup"));
      signupTab.textContent = "Create account";
      signupTab.addEventListener("click", () => {
        if (mode === "signup") return;
        mode = "signup";
        banner = null;
        unverifiedEmail = "";
        fieldErrors = {};
        render();
      });

      tabs.appendChild(loginTab);
      tabs.appendChild(signupTab);
      card.appendChild(tabs);
    }

    if (banner) {
      const bEl = document.createElement("div");
      bEl.className = `auth-banner auth-banner--${banner.type || "info"}`;
      bEl.setAttribute("role", banner.type === "error" ? "alert" : "status");
      const bRow = document.createElement("div");
      bRow.className = "auth-banner__row";
      const msg = document.createElement("span");
      msg.className = "auth-banner__text";
      msg.textContent = banner.message;
      bRow.appendChild(msg);
      bEl.appendChild(bRow);

      const showResend = Boolean(unverifiedEmail) && banner.canResendVerification !== false;
      const showReset = Boolean(banner.canResetPassword && banner.conflictEmail);

      if (showResend || showReset) {
        const actionsEl = document.createElement("div");
        actionsEl.style.display = "flex";
        actionsEl.style.flexWrap = "wrap";
        actionsEl.style.gap = "8px";

        if (showResend) {
          const resendBtn = document.createElement("button");
          resendBtn.type = "button";
          resendBtn.className = "mb-btn mb-btn--secondary";
          activeVerifyResendBtn = resendBtn;
          syncVerifyResendButton();
          resendBtn.addEventListener("click", async () => {
            if (formBusy || getVerifyResendRemainingSec() > 0) return;
            formBusy = true;
            resendBtn.disabled = true;
            resendBtn.textContent = "Sending...";
            try {
              const res = await customerResendVerification(unverifiedEmail);
              if (disposed) return;
              startVerifyResendTimer(EMAIL_OTP_RESEND_COOLDOWN_SEC);
              banner = {
                type: "info",
                message: res?.message || "Verification link sent. Check your inbox.",
                canResendVerification: true
              };
              fieldErrors = {};
              render();
            } catch (err) {
              if (disposed) return;
              const retrySec = Number(err?.payload?.retryAfterSec) || 0;
              if (retrySec > 0) startVerifyResendTimer(retrySec);
              banner = {
                type: "error",
                message: err?.message || "Could not resend verification email right now.",
                conflictEmail: banner?.conflictEmail || unverifiedEmail,
                canResendVerification: true,
                canResetPassword: Boolean(banner?.canResetPassword)
              };
              render();
            } finally {
              formBusy = false;
            }
          });
          actionsEl.appendChild(resendBtn);
        }

        if (showReset) {
          const resetBtn = document.createElement("button");
          resetBtn.type = "button";
          resetBtn.className = "mb-btn mb-btn--secondary";
          resetBtn.textContent = showResend ? "Reset password" : "Reset your password";
          resetBtn.addEventListener("click", () => {
            draft.email = banner.conflictEmail || draft.email;
            mode = "forgot";
            banner = null;
            unverifiedEmail = "";
            fieldErrors = {};
            render();
          });
          actionsEl.appendChild(resetBtn);
        }

        bEl.appendChild(actionsEl);
      }

      card.appendChild(bEl);
      animateBannerReveal(bEl);
      if (banner.type === "error" && banner.message) {
        announceFormMessage(banner.message);
      }
    }

    const form = document.createElement("form");
    form.className = "auth-form";
    form.noValidate = true;
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target?.tagName !== "TEXTAREA" && (e.isComposing || e.keyCode === 229)) {
        e.preventDefault();
      }
    });

    const summaryHost = document.createElement("div");
    summaryHost.hidden = true;
    form.appendChild(summaryHost);

    const fieldRefsByKey = {};
    const applySummaryAndErrors = (entries, summaryTitle = "Check the highlighted fields") => {
      if (!entries.length) {
        clearFormErrorSummary(summaryHost);
        return false;
      }
      for (const item of entries) {
        if (item.inputEl && item.errEl) {
          setFieldError(item.inputEl, item.errEl, item.message, { shake: true });
        }
      }
      showFormErrorSummary(summaryHost, entries, {
        firstInputEl: entries[0]?.inputEl || null,
        title: summaryTitle
      });
      announceFormMessage(entries.map((e) => (e.label ? `${e.label}: ${e.message}` : e.message)).join(" "));
      return true;
    };

    if (mode === "login") {
      const emailField = document.createElement("div");
      emailField.className = "auth-field";
      const emailLbl = document.createElement("label");
      emailLbl.className = "auth-label";
      emailLbl.htmlFor = "auth-login-email";
      emailLbl.textContent = "Email address";
      const emailInput = document.createElement("input");
      emailInput.id = "auth-login-email";
      emailInput.name = "email";
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      emailInput.value = draft.email;
      const emailErr = document.createElement("div");
      emailErr.id = "auth-login-email-err";
      emailErr.className = "mb-field-error";
      emailErr.dataset.error = "email";
      emailErr.hidden = true;
      emailInput.addEventListener("input", () => {
        draft.email = emailInput.value;
        clearFieldError(emailInput, emailErr);
        delete fieldErrors.email;
      });
      emailField.appendChild(emailLbl);
      emailField.appendChild(emailInput);
      emailField.appendChild(emailErr);

      const pw = createPasswordField({
        id: "auth-login-password",
        name: "password",
        errorKey: "password",
        labelText: "Password",
        autocomplete: "current-password",
        placeholder: "Enter your password"
      });
      pw.input.addEventListener("input", () => {
        clearFieldError(pw.input, pw.errEl);
        delete fieldErrors.password;
      });

      detachFieldBindings.push(
        bindAccessibleFieldValidation(emailInput, emailErr, (val) => validateEmail(val)),
        bindAccessibleFieldValidation(pw.input, pw.errEl, (val) => (val ? { valid: true } : "Enter your password."))
      );
      fieldRefsByKey.email = { inputEl: emailInput, errEl: emailErr, label: "Email address" };
      fieldRefsByKey.password = { inputEl: pw.input, errEl: pw.errEl, label: "Password" };

      const forgotRow = document.createElement("div");
      forgotRow.style.display = "flex";
      forgotRow.style.justifyContent = "flex-end";
      const forgotBtn = document.createElement("button");
      forgotBtn.type = "button";
      forgotBtn.className = "auth-link-btn";
      forgotBtn.textContent = "Forgot password?";
      forgotBtn.addEventListener("click", () => {
        mode = "forgot";
        banner = null;
        unverifiedEmail = "";
        fieldErrors = {};
        render();
      });
      forgotRow.appendChild(forgotBtn);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Sign in";

      form.appendChild(emailField);
      form.appendChild(pw.wrap);
      form.appendChild(forgotRow);
      form.appendChild(submitBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (formBusy) return;
        clearFieldError(emailInput, emailErr);
        clearFieldError(pw.input, pw.errEl);
        clearFormErrorSummary(summaryHost);
        banner = null;
        unverifiedEmail = "";
        fieldErrors = {};
        draft.email = emailInput.value;

        const errs = [];
        const eCheck = validateEmail(emailInput.value);
        if (!eCheck.valid) {
          errs.push({ inputEl: emailInput, errEl: emailErr, label: "Email address", message: eCheck.error });
        }
        if (!pw.input.value) {
          errs.push({ inputEl: pw.input, errEl: pw.errEl, label: "Password", message: "Enter your password." });
        }
        if (applySummaryAndErrors(errs, "Check your sign-in details")) return;

        formBusy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in...";
        try {
          const res = await customerSignIn({ email: eCheck.value, password: pw.input.value });
          if (disposed) return;
          if (res?.requiresTwoFactor) {
            twoFactor = {
              maskedEmail: res.maskedEmail || "your email",
              useRecovery: false,
              challengeDead: false,
              resendCooldownSec: Number(res.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC
            };
            mode = "twofactor";
            banner = null;
            fieldErrors = {};
            startResendTimer(twoFactor.resendCooldownSec);
            render();
            announceFormMessage(`Enter the ${EMAIL_OTP_LENGTH}-digit code sent to ${twoFactor.maskedEmail}.`);
            return;
          }
          showToast("Signed in to MenuBurger.");
          await completeSignedInNavigation();
        } catch (err) {
          if (disposed) return;
          draft.email = eCheck.value;
          if (err?.payload?.reason === "email-not-verified") {
            unverifiedEmail = err.payload.email || eCheck.value;
          }
          banner = { type: "error", message: err?.message || "Invalid email or password." };
          render();
        } finally {
          formBusy = false;
        }
      });
    } else if (mode === "twofactor") {
      const codeField = document.createElement("div");
      codeField.className = "auth-field";

      const hintEl = document.createElement("p");
      hintEl.className = "auth-otp-hint";
      hintEl.textContent = twoFactor.useRecovery
        ? `Format: XXXX-XXXX (${MFA_RECOVERY_CODE_LENGTH} characters). Each code works once.`
        : `Works once and expires in ${EMAIL_OTP_TTL_MINUTES} minutes. Spaces and dashes are removed automatically.`;

      const codeLbl = document.createElement("label");
      codeLbl.className = "auth-label";
      codeLbl.htmlFor = twoFactor.useRecovery ? "auth-2fa-recovery" : "auth-2fa-code";
      codeLbl.textContent = twoFactor.useRecovery ? "Recovery code" : `${EMAIL_OTP_LENGTH}-digit verification code`;

      const codeInput = document.createElement("input");
      if (twoFactor.useRecovery) {
        codeInput.id = "auth-2fa-recovery";
        codeInput.name = "recoveryCode";
        codeInput.type = "text";
        codeInput.inputMode = "text";
        codeInput.autocomplete = "off";
        codeInput.maxLength = MFA_RECOVERY_CODE_LENGTH + 1;
        codeInput.spellcheck = false;
        codeInput.placeholder = "ABCD-2345";
        codeInput.className = "auth-input auth-input--recovery";
      } else {
        codeInput.id = "auth-2fa-code";
        codeInput.name = "code";
        codeInput.className = "auth-input auth-input--otp";
      }
      codeInput.disabled = twoFactor.challengeDead;

      const codeErr = document.createElement("div");
      codeErr.id = `${codeInput.id}-err`;
      codeErr.className = "mb-field-error";
      codeErr.dataset.error = twoFactor.useRecovery ? "recoveryCode" : "code";
      codeErr.hidden = true;

      if (twoFactor.useRecovery) {
        codeInput.addEventListener("input", () => {
          codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, MFA_RECOVERY_CODE_LENGTH + 1);
          clearFieldError(codeInput, codeErr);
          delete fieldErrors[codeErr.dataset.error];
        });
      } else {
        detachFieldBindings.push(
          attachEmailOtpInput(codeInput, () => {
            clearFieldError(codeInput, codeErr);
            delete fieldErrors[codeErr.dataset.error];
          })
        );
      }

      const validateTwoFactorValue = (val) => {
        if (twoFactor.useRecovery) {
          const rec = validateRecoveryCode(val);
          return rec.valid ? { valid: true } : rec.error;
        }
        const otp = validateEmailOtp(val);
        return otp.valid ? { valid: true } : otp.error;
      };

      detachFieldBindings.push(bindAccessibleFieldValidation(codeInput, codeErr, validateTwoFactorValue));
      fieldRefsByKey[codeErr.dataset.error] = {
        inputEl: codeInput,
        errEl: codeErr,
        label: twoFactor.useRecovery ? "Recovery code" : "Verification code"
      };

      codeField.appendChild(hintEl);
      codeField.appendChild(codeLbl);
      codeField.appendChild(codeInput);
      codeField.appendChild(codeErr);
      form.appendChild(codeField);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Verify and sign in";
      submitBtn.disabled = twoFactor.challengeDead;
      form.appendChild(submitBtn);

      if (!twoFactor.useRecovery) {
        const resendBtn = document.createElement("button");
        resendBtn.type = "button";
        resendBtn.className = "mb-btn mb-btn--secondary auth-resend-btn";
        activeResendBtn = resendBtn;
        syncResendButton();
        resendBtn.addEventListener("click", async () => {
          if (formBusy || twoFactor.challengeDead || getResendRemainingSec() > 0) return;
          formBusy = true;
          resendBtn.disabled = true;
          resendBtn.textContent = "Sending...";
          try {
            const res = await customerResendTwoFactor();
            if (disposed) return;
            twoFactor.challengeDead = false;
            banner = {
              type: "info",
              message: `Sent a fresh ${EMAIL_OTP_LENGTH}-digit code to ${twoFactor.maskedEmail || "your email"}.`
            };
            fieldErrors = {};
            startResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
            render();
            announceFormMessage(banner.message);
          } catch (err) {
            if (disposed) return;
            const reason = err?.payload?.reason || "";
            if ((reason === "cooldown" || reason === "rate-limited") && Number(err?.payload?.retryAfterSec) > 0) {
              startResendTimer(Number(err.payload.retryAfterSec));
              banner = { type: "error", message: err.message };
              render();
              return;
            }
            if (reason === "expired" || reason === "max-attempts" || reason === "max-resends" || reason === "mfa-required" || reason === "invalid") {
              twoFactor.challengeDead = true;
              stopResendTimer();
            } else {
              syncResendButton();
            }
            banner = { type: "error", message: err?.message || "Could not resend verification code." };
            render();
          } finally {
            formBusy = false;
          }
        });
        form.appendChild(resendBtn);
      }

      const linksRow = document.createElement("div");
      linksRow.className = "auth-twofactor-links";

      const toggleRecoveryBtn = document.createElement("button");
      toggleRecoveryBtn.type = "button";
      toggleRecoveryBtn.className = "auth-link-btn";
      toggleRecoveryBtn.textContent = twoFactor.useRecovery
        ? `Use a ${EMAIL_OTP_LENGTH}-digit email code instead`
        : "Use a recovery code instead";
      toggleRecoveryBtn.addEventListener("click", () => {
        twoFactor.useRecovery = !twoFactor.useRecovery;
        banner = null;
        fieldErrors = {};
        render();
      });

      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "auth-link-btn";
      backBtn.textContent = "Back to sign in";
      backBtn.addEventListener("click", () => {
        stopResendTimer();
        twoFactor = { maskedEmail: "", useRecovery: false, challengeDead: false, resendCooldownSec: EMAIL_OTP_RESEND_COOLDOWN_SEC };
        mode = "login";
        banner = null;
        fieldErrors = {};
        render();
      });

      linksRow.appendChild(toggleRecoveryBtn);
      linksRow.appendChild(backBtn);
      form.appendChild(linksRow);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (formBusy || twoFactor.challengeDead) return;
        clearFieldError(codeInput, codeErr);
        clearFormErrorSummary(summaryHost);
        banner = null;
        fieldErrors = {};

        const valCheck = validateTwoFactorValue(codeInput.value);
        if (valCheck !== true && valCheck?.valid !== true) {
          const msg = typeof valCheck === "string" ? valCheck : "Check this field.";
          applySummaryAndErrors(
            [
              {
                inputEl: codeInput,
                errEl: codeErr,
                label: twoFactor.useRecovery ? "Recovery code" : "Verification code",
                message: msg
              }
            ],
            "Check your verification code"
          );
          return;
        }

        formBusy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Verifying...";
        try {
          const res = await customerVerifyTwoFactor(
            twoFactor.useRecovery
              ? { useRecoveryCode: true, recoveryCode: codeInput.value.trim() }
              : { code: validateEmailOtp(codeInput.value).value }
          );
          if (disposed) return;
          stopResendTimer();
          if (twoFactor.useRecovery && typeof res?.recoveryCodesRemaining === "number") {
            showToast(`Signed in. ${res.recoveryCodesRemaining} recovery codes left.`);
          } else {
            showToast("Signed in to MenuBurger.");
          }
          await completeSignedInNavigation();
        } catch (err) {
          if (disposed) return;
          submitBtn.disabled = false;
          submitBtn.textContent = "Verify and sign in";
          const reason = err?.payload?.reason || "";
          const msg = err?.message || "Verification failed.";
          if (
            err?.payload?.locked ||
            reason === "expired" ||
            reason === "max-attempts" ||
            reason === "mfa-required" ||
            reason === "invalid"
          ) {
            twoFactor.challengeDead = true;
            stopResendTimer();
            fieldErrors = { [codeErr.dataset.error]: msg };
            banner = { type: "error", message: msg };
            render();
            return;
          }
          applySummaryAndErrors(
            [
              {
                inputEl: codeInput,
                errEl: codeErr,
                label: twoFactor.useRecovery ? "Recovery code" : "Verification code",
                message: msg
              }
            ],
            "Verification failed"
          );
        } finally {
          formBusy = false;
        }
      });
    } else if (mode === "signup") {
      const nameField = document.createElement("div");
      nameField.className = "auth-field";
      const nameLbl = document.createElement("label");
      nameLbl.className = "auth-label";
      nameLbl.htmlFor = "auth-signup-name";
      nameLbl.textContent = "Full name";
      const nameInput = document.createElement("input");
      nameInput.id = "auth-signup-name";
      nameInput.name = "fullName";
      nameInput.type = "text";
      nameInput.className = "auth-input";
      nameInput.autocomplete = "name";
      nameInput.maxLength = 40;
      nameInput.placeholder = "JAMES BOND";
      nameInput.value = formatCustomerName(draft.fullName, { preserveTrailingSpace: true });
      const nameErr = document.createElement("div");
      nameErr.id = "auth-signup-name-err";
      nameErr.className = "mb-field-error";
      nameErr.dataset.error = "fullName";
      nameErr.hidden = true;
      detachNameAutoCap = attachAutoCapitalizeNameInput(nameInput);
      nameInput.addEventListener("input", () => {
        draft.fullName = nameInput.value;
        clearFieldError(nameInput, nameErr);
        delete fieldErrors.fullName;
      });
      nameInput.addEventListener("blur", () => {
        draft.fullName = nameInput.value;
      });
      nameField.appendChild(nameLbl);
      nameField.appendChild(nameInput);
      nameField.appendChild(nameErr);

      const emailField = document.createElement("div");
      emailField.className = "auth-field";
      const emailLbl = document.createElement("label");
      emailLbl.className = "auth-label";
      emailLbl.htmlFor = "auth-signup-email";
      emailLbl.textContent = "Email address";
      const emailInput = document.createElement("input");
      emailInput.id = "auth-signup-email";
      emailInput.name = "email";
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      emailInput.value = draft.email;
      const emailErr = document.createElement("div");
      emailErr.id = "auth-signup-email-err";
      emailErr.className = "mb-field-error";
      emailErr.dataset.error = "email";
      emailErr.hidden = true;
      emailInput.addEventListener("input", () => {
        draft.email = emailInput.value;
        clearFieldError(emailInput, emailErr);
        delete fieldErrors.email;
      });
      emailField.appendChild(emailLbl);
      emailField.appendChild(emailInput);
      emailField.appendChild(emailErr);

      const phoneField = document.createElement("div");
      phoneField.className = "auth-field";
      const phoneRow = document.createElement("div");
      phoneRow.className = "auth-label-row";
      const phoneLbl = document.createElement("label");
      phoneLbl.className = "auth-label";
      phoneLbl.htmlFor = "auth-signup-phone";
      phoneLbl.textContent = "Philippine mobile number";
      const phoneOpt = document.createElement("span");
      phoneOpt.className = "auth-opt";
      phoneOpt.textContent = "Optional";
      phoneRow.appendChild(phoneLbl);
      phoneRow.appendChild(phoneOpt);
      const phoneInput = document.createElement("input");
      phoneInput.id = "auth-signup-phone";
      phoneInput.name = "contactNumber";
      phoneInput.type = "tel";
      phoneInput.inputMode = "tel";
      phoneInput.className = "auth-input";
      phoneInput.autocomplete = "tel";
      phoneInput.placeholder = "09171234567";
      phoneInput.value = draft.contactNumber;
      const phoneErr = document.createElement("div");
      phoneErr.id = "auth-signup-phone-err";
      phoneErr.className = "mb-field-error";
      phoneErr.dataset.error = "contactNumber";
      phoneErr.hidden = true;
      phoneInput.addEventListener("input", () => {
        draft.contactNumber = phoneInput.value;
        clearFieldError(phoneInput, phoneErr);
        delete fieldErrors.contactNumber;
      });
      phoneField.appendChild(phoneRow);
      phoneField.appendChild(phoneInput);
      phoneField.appendChild(phoneErr);

      const pw = createPasswordField({
        id: "auth-signup-password",
        name: "password",
        errorKey: "password",
        labelText: "Password",
        autocomplete: "new-password",
        placeholder: "At least 12 characters",
        showChecklist: true
      });
      pw.input.addEventListener("input", () => {
        clearFieldError(pw.input, pw.errEl);
        delete fieldErrors.password;
      });

      detachFieldBindings.push(
        bindAccessibleFieldValidation(nameInput, nameErr, (val) => validateCustomerName(val)),
        bindAccessibleFieldValidation(emailInput, emailErr, (val) => validateEmail(val)),
        bindAccessibleFieldValidation(phoneInput, phoneErr, (val) =>
          val.trim() ? validatePhilippineMobile(val.trim()) : { valid: true }
        ),
        bindAccessibleFieldValidation(pw.input, pw.errEl, (val) => validatePasswordPolicy(val))
      );
      fieldRefsByKey.fullName = { inputEl: nameInput, errEl: nameErr, label: "Full name" };
      fieldRefsByKey.email = { inputEl: emailInput, errEl: emailErr, label: "Email address" };
      fieldRefsByKey.contactNumber = { inputEl: phoneInput, errEl: phoneErr, label: "Mobile number" };
      fieldRefsByKey.password = { inputEl: pw.input, errEl: pw.errEl, label: "Password" };

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Create account";

      form.appendChild(nameField);
      form.appendChild(emailField);
      form.appendChild(phoneField);
      form.appendChild(pw.wrap);
      form.appendChild(submitBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (formBusy) return;
        clearFieldError(nameInput, nameErr);
        clearFieldError(emailInput, emailErr);
        clearFieldError(phoneInput, phoneErr);
        clearFieldError(pw.input, pw.errEl);
        clearFormErrorSummary(summaryHost);
        banner = null;
        fieldErrors = {};

        draft.fullName = formatCustomerName(nameInput.value);
        nameInput.value = draft.fullName;
        draft.email = emailInput.value;
        draft.contactNumber = phoneInput.value;

        const nCheck = validateCustomerName(nameInput.value);
        const eCheck = validateEmail(emailInput.value);
        const pRaw = phoneInput.value.trim();
        const mCheck = pRaw ? validatePhilippineMobile(pRaw) : { valid: true, value: "", error: "" };
        const pwCheck = validatePasswordPolicy(pw.input.value);

        const errs = [];
        if (!nCheck.valid) errs.push({ inputEl: nameInput, errEl: nameErr, label: "Full name", message: nCheck.error });
        if (!eCheck.valid) errs.push({ inputEl: emailInput, errEl: emailErr, label: "Email address", message: eCheck.error });
        if (!mCheck.valid) errs.push({ inputEl: phoneInput, errEl: phoneErr, label: "Mobile number", message: mCheck.error });
        if (!pwCheck.valid) errs.push({ inputEl: pw.input, errEl: pw.errEl, label: "Password", message: pwCheck.error });
        if (applySummaryAndErrors(errs, "Check your account details")) return;

        draft.fullName = nCheck.value;
        draft.email = eCheck.value;
        draft.contactNumber = mCheck.value || pRaw;

        formBusy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Creating account...";
        try {
          const res = await customerSignUp({
            fullName: nCheck.value,
            email: eCheck.value,
            contactNumber: mCheck.value,
            password: pw.input.value
          });
          if (disposed) return;
          if (res?.authenticated) {
            showToast("Welcome to MenuBurger.");
            await completeSignedInNavigation();
            return;
          }
          mode = "login";
          unverifiedEmail = eCheck.value;
          fieldErrors = {};
          startVerifyResendTimer(EMAIL_OTP_RESEND_COOLDOWN_SEC);
          banner = {
            type: "info",
            message: res?.message || "Account created. Check your email inbox and open the verification link to activate your account.",
            canResendVerification: true
          };
          render();
        } catch (err) {
          if (disposed) return;
          const payload = err?.payload || {};
          const reason = payload.reason || "";
          fieldErrors = payload.errors && typeof payload.errors === "object" ? { ...payload.errors } : {};
          if (err?.status === 409 && reason === "email-exists-unverified") {
            const targetEmail = payload.email || eCheck.value;
            draft.email = targetEmail;
            unverifiedEmail = targetEmail;
            banner = {
              type: "error",
              message: err.message,
              conflictEmail: targetEmail,
              canResendVerification: payload.canResendVerification !== false,
              canResetPassword: payload.canResetPassword !== false
            };
          } else if (err?.status === 409 && reason === "email-exists") {
            draft.email = eCheck.value;
            unverifiedEmail = "";
            banner = {
              type: "error",
              message: err.message,
              conflictEmail: eCheck.value,
              canResetPassword: payload.canResetPassword !== false
            };
          } else {
            unverifiedEmail = "";
            banner = Object.keys(fieldErrors).length > 0 ? null : { type: "error", message: err?.message || "Could not create account." };
          }
          render();
        } finally {
          formBusy = false;
        }
      });
    } else if (mode === "forgot") {
      const emailField = document.createElement("div");
      emailField.className = "auth-field";
      const emailLbl = document.createElement("label");
      emailLbl.className = "auth-label";
      emailLbl.htmlFor = "auth-forgot-email";
      emailLbl.textContent = "Account email";
      const emailInput = document.createElement("input");
      emailInput.id = "auth-forgot-email";
      emailInput.name = "email";
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      emailInput.value = draft.email;
      const emailErr = document.createElement("div");
      emailErr.id = "auth-forgot-email-err";
      emailErr.className = "mb-field-error";
      emailErr.dataset.error = "email";
      emailErr.hidden = true;
      emailInput.addEventListener("input", () => {
        draft.email = emailInput.value;
        clearFieldError(emailInput, emailErr);
        delete fieldErrors.email;
      });
      emailField.appendChild(emailLbl);
      emailField.appendChild(emailInput);
      emailField.appendChild(emailErr);

      detachFieldBindings.push(bindAccessibleFieldValidation(emailInput, emailErr, (val) => validateEmail(val)));
      fieldRefsByKey.email = { inputEl: emailInput, errEl: emailErr, label: "Account email" };

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Send reset link";

      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "mb-btn mb-btn--secondary auth-submit";
      backBtn.textContent = "Back to sign in";
      backBtn.addEventListener("click", () => {
        mode = "login";
        banner = null;
        unverifiedEmail = "";
        fieldErrors = {};
        render();
      });

      form.appendChild(emailField);
      form.appendChild(submitBtn);
      form.appendChild(backBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (formBusy) return;
        clearFieldError(emailInput, emailErr);
        clearFormErrorSummary(summaryHost);
        fieldErrors = {};
        draft.email = emailInput.value;
        const eCheck = validateEmail(emailInput.value);
        if (!eCheck.valid) {
          applySummaryAndErrors(
            [{ inputEl: emailInput, errEl: emailErr, label: "Account email", message: eCheck.error }],
            "Check your email address"
          );
          return;
        }
        draft.email = eCheck.value;
        formBusy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Sending...";
        try {
          const res = await customerForgotPassword(eCheck.value);
          if (disposed) return;
          banner = { type: "info", message: res?.message || "If an account exists for that email, a reset link has been sent." };
          mode = "login";
          render();
        } catch (err) {
          if (disposed) return;
          banner = { type: "error", message: err?.message || "Could not send password reset email." };
          render();
        } finally {
          formBusy = false;
        }
      });
    } else if (mode === "reset") {
      const pw = createPasswordField({
        id: "auth-reset-password",
        name: "newPassword",
        errorKey: "newPassword",
        labelText: "New password",
        autocomplete: "new-password",
        placeholder: "At least 12 characters",
        showChecklist: true
      });
      const pwConfirm = createPasswordField({
        id: "auth-reset-confirm",
        name: "confirmPassword",
        errorKey: "confirmPassword",
        labelText: "Confirm new password",
        autocomplete: "new-password",
        placeholder: "Re-enter new password"
      });
      pw.input.addEventListener("input", () => {
        clearFieldError(pw.input, pw.errEl);
        delete fieldErrors.newPassword;
      });
      pwConfirm.input.addEventListener("input", () => {
        clearFieldError(pwConfirm.input, pwConfirm.errEl);
        delete fieldErrors.confirmPassword;
      });

      detachFieldBindings.push(
        bindAccessibleFieldValidation(pw.input, pw.errEl, (val) => validatePasswordPolicy(val)),
        bindAccessibleFieldValidation(pwConfirm.input, pwConfirm.errEl, (val) =>
          !val
            ? "Confirm your new password."
            : val !== pw.input.value
              ? "Passwords do not match."
              : { valid: true }
        )
      );
      fieldRefsByKey.newPassword = { inputEl: pw.input, errEl: pw.errEl, label: "New password" };
      fieldRefsByKey.confirmPassword = { inputEl: pwConfirm.input, errEl: pwConfirm.errEl, label: "Confirm password" };

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Update password";

      form.appendChild(pw.wrap);
      form.appendChild(pwConfirm.wrap);
      form.appendChild(submitBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (formBusy) return;
        clearFieldError(pw.input, pw.errEl);
        clearFieldError(pwConfirm.input, pwConfirm.errEl);
        clearFormErrorSummary(summaryHost);
        const errs = [];
        const check = validatePasswordPolicy(pw.input.value);
        if (!check.valid) {
          errs.push({ inputEl: pw.input, errEl: pw.errEl, label: "New password", message: check.error });
        }
        if (pw.input.value !== pwConfirm.input.value) {
          errs.push({ inputEl: pwConfirm.input, errEl: pwConfirm.errEl, label: "Confirm password", message: "Passwords do not match." });
        }
        if (applySummaryAndErrors(errs, "Check your new password")) return;
        if (!hasRecoverySession) {
          banner = { type: "error", message: "Your reset link has expired. Request a fresh password reset link." };
          mode = "forgot";
          render();
          return;
        }
        formBusy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Updating...";
        try {
          const res = await customerResetPassword({ recovery: true, newPassword: pw.input.value });
          if (disposed) return;
          hasRecoverySession = false;
          mode = "login";
          banner = { type: "info", message: res?.message || "Password updated. Sign in with your new password." };
          render();
        } catch (err) {
          if (disposed) return;
          banner = { type: "error", message: err?.message || "Could not update password." };
          render();
        } finally {
          formBusy = false;
        }
      });
    }

    const hydratedErrors = [];
    for (const [key, msg] of Object.entries(fieldErrors)) {
      const ref = fieldRefsByKey[key];
      if (ref && msg) {
        hydratedErrors.push({ inputEl: ref.inputEl, errEl: ref.errEl, label: ref.label, message: msg });
      }
    }
    if (hydratedErrors.length > 0) {
      applySummaryAndErrors(hydratedErrors, "Check the highlighted fields");
    }

    card.appendChild(form);

    if ((mode === "login" || mode === "signup") && (providers.google || providers.facebook)) {
      const oauthWrap = document.createElement("div");
      oauthWrap.className = "auth-oauth";
      const lbl = document.createElement("div");
      lbl.className = "auth-oauth__label";
      lbl.textContent = "Or continue with";
      const grid = document.createElement("div");
      grid.className = "auth-oauth__grid";

      if (providers.google) {
        const gBtn = document.createElement("a");
        gBtn.className = "mb-btn mb-btn--secondary";
        gBtn.href = "/api/customer/auth/oauth/google";
        gBtn.setAttribute("data-barba-prevent", "");
        gBtn.textContent = "Continue with Google";
        grid.appendChild(gBtn);
      }
      if (providers.facebook) {
        const fBtn = document.createElement("a");
        fBtn.className = "mb-btn mb-btn--secondary";
        fBtn.href = "/api/customer/auth/oauth/facebook";
        fBtn.setAttribute("data-barba-prevent", "");
        fBtn.textContent = "Continue with Facebook";
        grid.appendChild(fBtn);
      }
      oauthWrap.appendChild(lbl);
      oauthWrap.appendChild(grid);
      card.appendChild(oauthWrap);
    }

    const foot = document.createElement("p");
    foot.className = "auth-foot";
    foot.textContent = "Customer accounts are strictly separated from MenuBurger staff portals.";
    card.appendChild(foot);

    stage.appendChild(card);
    root.appendChild(stage);
    revertSplit = revealTextWithSplitType(title, { y: 18, duration: 0.48 });
  };

  const handleAuthCallbacks = async () => {
    const hashParams = new URLSearchParams((window.location.hash || "").replace(/^#/, ""));
    const callbackError = hashParams.get("error") || params.get("error") || "";
    const callbackErrorCode = hashParams.get("error_code") || params.get("error_code") || "";
    const callbackErrorDesc = hashParams.get("error_description") || params.get("error_description") || "";
    const accessToken = hashParams.get("access_token") || "";
    const refreshToken = hashParams.get("refresh_token") || "";
    const expiresIn = hashParams.get("expires_in") || "";
    const hashType = hashParams.get("type") || params.get("type") || "";
    const tokenHash = params.get("token_hash") || "";

    if (callbackError || callbackErrorCode) {
      try {
        window.history.replaceState(null, "", window.location.pathname + (params.get("next") ? `?next=${encodeURIComponent(params.get("next"))}` : ""));
      } catch {}
      const cleanDesc = callbackErrorDesc
        ? callbackErrorDesc.replace(/\+/g, " ").trim()
        : "This email link is invalid or has expired. Request a new link and try again.";
      banner = { type: "error", message: cleanDesc };
      return false;
    }

    if (accessToken || tokenHash) {
      try {
        window.history.replaceState(null, "", window.location.pathname + (params.get("next") ? `?next=${encodeURIComponent(params.get("next"))}` : ""));
      } catch {}
      try {
        const res = await customerVerifyCallback({
          accessToken,
          refreshToken,
          expiresIn: Number(expiresIn) || 3600,
          tokenHash,
          oauthState: params.get("oauth_state") || "",
          type: hashType || (params.get("mode") === "reset" ? "recovery" : params.get("mode") === "oauth" ? "oauth" : "signup")
        });
        if (disposed) return true;
        if (res?.mode === "recovery") {
          hasRecoverySession = true;
          mode = "reset";
          draft.email = res.email || draft.email;
          banner = { type: "info", message: `Resetting password for ${res.email}.` };
          render();
          return true;
        }
        if (res?.ok && res?.customer) {
          const toastText = res.mode === "email_change"
            ? "Email address updated. You are signed in."
            : res.mode === "magiclink" || res.mode === "oauth"
              ? "Signed in to MenuBurger."
              : "Email verified. You are now signed in.";
          showToast(toastText);
          await completeSignedInNavigation();
          return true;
        }
      } catch (err) {
        if (disposed) return true;
        banner = { type: "error", message: err?.message || "This link is invalid or has expired." };
      }
    } else if (params.get("verified") === "1") {
      banner = { type: "info", message: "Your email is verified. Sign in with your email and password." };
    }
    return false;
  };

  render();

  fetchAuthProviders()
    .then((res) => {
      if (disposed || !res?.providers) return;
      const changed =
        providers.google !== Boolean(res.providers.google) ||
        providers.facebook !== Boolean(res.providers.facebook);
      providers = {
        email: true,
        google: Boolean(res.providers.google),
        facebook: Boolean(res.providers.facebook)
      };
      if (changed) render();
    })
    .catch(() => {});

  const handledCallback = await handleAuthCallbacks();
  if (!handledCallback && !disposed) {
    const auth = await initCustomerAuth();
    if (!disposed && auth.authenticated && mode !== "reset") {
      await completeSignedInNavigation({ freshAuth: false });
    } else if (!disposed) {
      render();
    }
  }

  return () => {
    disposed = true;
    stopResendTimer();
    stopVerifyResendTimer();
    clearFieldBindings();
    revertSplit();
    detachNameAutoCap();
    detachOffline();
    lenisCtrl.destroy();
  };
}

registerPageController("login", { mount: mountAuthPage });
registerPageController("signup", { mount: mountAuthPage });
initCustomerRouter();
