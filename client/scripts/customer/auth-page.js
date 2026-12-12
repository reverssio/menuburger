import { PASSWORD_MIN_LENGTH } from "/shared/config.js";
import { validateCustomerName, validateEmail, validatePasswordPolicy, validatePhilippineMobile } from "/shared/validation.js";
import { fetchBranches } from "/scripts/core/api.js";
import { getCartStore } from "/scripts/core/cart-store.js";
import {
  customerForgotPassword,
  customerResendVerification,
  customerResetPassword,
  customerSignIn,
  customerSignUp,
  customerVerifyCallback,
  fetchAuthProviders,
  initCustomerAuth
} from "/scripts/core/customer-auth.js";
import { createIcon, ensureIconSprite } from "/scripts/core/icons.js";
import { createSubpageLenis, revealTextWithSplitType } from "/scripts/core/motion.js";
import { initCustomerRouter, navigateTo, registerPageController } from "/scripts/core/router-barba.js";
import { mountOfflineBanner, showToast, syncAccountDataAfterAuth } from "/scripts/core/ui-shell.js";

function resolveSafeNextUrl(fallback = "/account") {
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
  const val = String(password || "");
  return [
    { label: `${PASSWORD_MIN_LENGTH}+ characters`, met: val.length >= PASSWORD_MIN_LENGTH },
    { label: "Uppercase letter", met: /[A-Z]/.test(val) },
    { label: "Lowercase letter", met: /[a-z]/.test(val) },
    { label: "Number (0-9)", met: /\d/.test(val) },
    { label: "Symbol (!@#...)", met: /[^A-Za-z0-9]/.test(val) },
    { label: "No spaces", met: val.length > 0 && !/\s/.test(val) }
  ];
}

function createPasswordField({ id, labelText, autocomplete, placeholder = "", showChecklist = false }) {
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
  errEl.className = "mb-field-error";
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
  const root = container.querySelector("#auth-root");
  if (!root) return () => {};

  const detachOffline = mountOfflineBanner();
  const lenisCtrl = createSubpageLenis();
  const cartStore = getCartStore();

  let disposed = false;
  let revertSplit = () => {};
  let providers = { email: true, google: false, facebook: false };
  let hasRecoverySession = false;
  let banner = null;
  let unverifiedEmail = "";

  const params = new URLSearchParams(window.location.search);
  const initialModeAttr = root.dataset.initialMode === "signup" ? "signup" : "login";
  let mode = params.get("mode") === "forgot"
    ? "forgot"
    : params.get("mode") === "reset"
      ? "reset"
      : initialModeAttr;

  const safeNext = resolveSafeNextUrl("/account");
  const closeDest = safeNext.startsWith("/checkout") ? "/cart" : safeNext === "/account" ? "/order" : safeNext;

  const completeSignedInNavigation = async () => {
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
    navigateTo(safeNext);
  };

  const render = () => {
    if (disposed) return;
    revertSplit();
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
        ? "Create an account to complete your checkout — your cart stays intact."
        : "Order across Tunasan and Biñan and keep every receipt in one place.";
    } else if (mode === "forgot") {
      title.textContent = "Reset password";
      sub.textContent = "Enter your account email and we will send a password reset link.";
    } else if (mode === "reset") {
      title.textContent = "Set a new password";
      sub.textContent = "Choose a strong 12+ character password you have not used recently.";
    } else {
      title.textContent = "Welcome back";
      sub.textContent = safeNext.startsWith("/checkout")
        ? "Sign in to place your order — your cart is waiting right where you left it."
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
      const msg = document.createElement("span");
      msg.textContent = banner.message;
      bEl.appendChild(msg);

      if (unverifiedEmail) {
        const resendBtn = document.createElement("button");
        resendBtn.type = "button";
        resendBtn.className = "mb-btn mb-btn--secondary";
        resendBtn.textContent = "Resend verification email";
        resendBtn.addEventListener("click", async () => {
          resendBtn.disabled = true;
          try {
            const res = await customerResendVerification(unverifiedEmail);
            banner = { type: "info", message: res?.message || "Verification link sent. Check your inbox." };
            unverifiedEmail = "";
            render();
          } catch (err) {
            banner = { type: "error", message: err?.message || "Could not resend verification email right now." };
            render();
          }
        });
        bEl.appendChild(resendBtn);
      }

      card.appendChild(bEl);
    }

    const form = document.createElement("form");
    form.className = "auth-form";
    form.noValidate = true;

    const showErr = (el, input, msg) => {
      el.textContent = msg || "";
      el.hidden = !msg;
      if (input) input.classList.toggle("mb-input-error", Boolean(msg));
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
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      const emailErr = document.createElement("div");
      emailErr.className = "mb-field-error";
      emailErr.hidden = true;
      emailField.appendChild(emailLbl);
      emailField.appendChild(emailInput);
      emailField.appendChild(emailErr);

      const pw = createPasswordField({
        id: "auth-login-password",
        labelText: "Password",
        autocomplete: "current-password",
        placeholder: "Enter your password"
      });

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
        showErr(emailErr, emailInput, "");
        showErr(pw.errEl, pw.input, "");
        banner = null;
        unverifiedEmail = "";

        const eCheck = validateEmail(emailInput.value);
        if (!eCheck.valid) {
          showErr(emailErr, emailInput, eCheck.error);
          emailInput.focus();
          return;
        }
        if (!pw.input.value) {
          showErr(pw.errEl, pw.input, "Enter your password.");
          pw.input.focus();
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in...";
        try {
          await customerSignIn({ email: eCheck.value, password: pw.input.value });
          if (disposed) return;
          showToast("Signed in to MenuBurger.");
          await completeSignedInNavigation();
        } catch (err) {
          if (disposed) return;
          if (err?.payload?.reason === "email-not-verified") {
            unverifiedEmail = err.payload.email || eCheck.value;
          }
          banner = { type: "error", message: err?.message || "Invalid email or password." };
          render();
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
      nameInput.type = "text";
      nameInput.className = "auth-input";
      nameInput.autocomplete = "name";
      nameInput.maxLength = 40;
      nameInput.placeholder = "Juan Dela Cruz";
      const nameErr = document.createElement("div");
      nameErr.className = "mb-field-error";
      nameErr.hidden = true;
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
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      const emailErr = document.createElement("div");
      emailErr.className = "mb-field-error";
      emailErr.hidden = true;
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
      phoneInput.type = "tel";
      phoneInput.inputMode = "tel";
      phoneInput.className = "auth-input";
      phoneInput.autocomplete = "tel";
      phoneInput.placeholder = "09171234567";
      const phoneErr = document.createElement("div");
      phoneErr.className = "mb-field-error";
      phoneErr.hidden = true;
      phoneField.appendChild(phoneRow);
      phoneField.appendChild(phoneInput);
      phoneField.appendChild(phoneErr);

      const pw = createPasswordField({
        id: "auth-signup-password",
        labelText: "Password",
        autocomplete: "new-password",
        placeholder: "At least 12 characters",
        showChecklist: true
      });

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
        showErr(nameErr, nameInput, "");
        showErr(emailErr, emailInput, "");
        showErr(phoneErr, phoneInput, "");
        showErr(pw.errEl, pw.input, "");
        banner = null;

        const nCheck = validateCustomerName(nameInput.value);
        const eCheck = validateEmail(emailInput.value);
        const pRaw = phoneInput.value.trim();
        const mCheck = pRaw ? validatePhilippineMobile(pRaw) : { valid: true, value: "", error: "" };
        const pwCheck = validatePasswordPolicy(pw.input.value);

        let firstBad = null;
        if (!nCheck.valid) { showErr(nameErr, nameInput, nCheck.error); firstBad ||= nameInput; }
        if (!eCheck.valid) { showErr(emailErr, emailInput, eCheck.error); firstBad ||= emailInput; }
        if (!mCheck.valid) { showErr(phoneErr, phoneInput, mCheck.error); firstBad ||= phoneInput; }
        if (!pwCheck.valid) { showErr(pw.errEl, pw.input, pwCheck.error); firstBad ||= pw.input; }
        if (firstBad) {
          firstBad.focus();
          return;
        }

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
          banner = {
            type: "info",
            message: res?.message || "Account created. Open the verification email we sent to activate your account before signing in."
          };
          render();
        } catch (err) {
          if (disposed) return;
          banner = { type: "error", message: err?.message || "Could not create account." };
          render();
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
      emailInput.type = "email";
      emailInput.className = "auth-input";
      emailInput.autocomplete = "email";
      emailInput.placeholder = "you@example.com";
      const emailErr = document.createElement("div");
      emailErr.className = "mb-field-error";
      emailErr.hidden = true;
      emailField.appendChild(emailLbl);
      emailField.appendChild(emailInput);
      emailField.appendChild(emailErr);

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
        render();
      });

      form.appendChild(emailField);
      form.appendChild(submitBtn);
      form.appendChild(backBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        showErr(emailErr, emailInput, "");
        const eCheck = validateEmail(emailInput.value);
        if (!eCheck.valid) {
          showErr(emailErr, emailInput, eCheck.error);
          emailInput.focus();
          return;
        }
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
        }
      });
    } else if (mode === "reset") {
      const pw = createPasswordField({
        id: "auth-reset-password",
        labelText: "New password",
        autocomplete: "new-password",
        placeholder: "At least 12 characters",
        showChecklist: true
      });
      const pwConfirm = createPasswordField({
        id: "auth-reset-confirm",
        labelText: "Confirm new password",
        autocomplete: "new-password",
        placeholder: "Re-enter new password"
      });

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "mb-btn mb-btn--primary auth-submit";
      submitBtn.textContent = "Update password";

      form.appendChild(pw.wrap);
      form.appendChild(pwConfirm.wrap);
      form.appendChild(submitBtn);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        showErr(pw.errEl, pw.input, "");
        showErr(pwConfirm.errEl, pwConfirm.input, "");
        const check = validatePasswordPolicy(pw.input.value);
        if (!check.valid) {
          showErr(pw.errEl, pw.input, check.error);
          pw.input.focus();
          return;
        }
        if (pw.input.value !== pwConfirm.input.value) {
          showErr(pwConfirm.errEl, pwConfirm.input, "Passwords do not match.");
          pwConfirm.input.focus();
          return;
        }
        if (!hasRecoverySession) {
          banner = { type: "error", message: "Your reset link has expired. Request a fresh password reset link." };
          mode = "forgot";
          render();
          return;
        }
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
        }
      });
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
          type: hashType || (params.get("mode") === "reset" ? "recovery" : "signup")
        });
        if (disposed) return true;
        if (res?.mode === "recovery") {
          hasRecoverySession = true;
          mode = "reset";
          banner = { type: "info", message: `Resetting password for ${res.email}.` };
          render();
          return true;
        }
        if (res?.ok && res?.customer) {
          const toastText = res.mode === "email_change"
            ? "Email address updated. You are signed in."
            : res.mode === "magiclink"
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
      await completeSignedInNavigation();
    } else if (!disposed) {
      render();
    }
  }

  return () => {
    disposed = true;
    revertSplit();
    detachOffline();
    lenisCtrl.destroy();
  };
}

registerPageController("login", { mount: mountAuthPage });
registerPageController("signup", { mount: mountAuthPage });
initCustomerRouter();
