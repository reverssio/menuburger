import {
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_RESEND_COOLDOWN_SEC,
  EMAIL_OTP_TTL_MINUTES,
  MFA_RECOVERY_CODE_LENGTH,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_PICKUP
} from "/shared/config.js";
import {
  attachEmailOtpInput,
  validateEmailOtp,
  validateRecoveryCode
} from "/shared/validation.js";
import { fetchBranches } from "/scripts/core/api.js";
import {
  getCartStore,
  getSelectedBranchId,
  setSelectedBranchId
} from "/scripts/core/cart-store.js";
import {
  clearAllLocalCustomerData,
  confirmDisableTwoFactor,
  confirmEnableTwoFactor,
  customerSignOut,
  customerSignOutAll,
  getCustomerAuthState,
  getCustomerTwoFactorStatus,
  getUiPrefs,
  initCustomerAuth,
  saveUiPrefs,
  startDisableTwoFactor,
  startEnableTwoFactor,
  subscribeUiPrefs,
  updateCustomerProfile
} from "/scripts/core/customer-auth.js";
import { createIcon, ensureIconSprite } from "/scripts/core/icons.js";
import {
  announceFormMessage,
  bindAccessibleFieldValidation,
  clearFieldError,
  clearFormErrorSummary,
  ensureLiveAnnouncer,
  setFieldError,
  showFormErrorSummary
} from "/scripts/core/form-feedback.js";
import { createSubpageLenis, revealTextWithSplitType } from "/scripts/core/motion.js";
import { initCustomerRouter, registerPageController } from "/scripts/core/router-barba.js";
import {
  mountCustomerHeader,
  mountOfflineBanner,
  openConfirmSheet,
  openSheet,
  showToast
} from "/scripts/core/ui-shell.js";

registerPageController("settings", {
  mount(container) {
    ensureIconSprite();
    ensureLiveAnnouncer();
    const headerHost = container.querySelector("#settings-header-host");
    const root = container.querySelector("#settings-root");
    const cartStore = getCartStore();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();

    let disposed = false;
    let mfaActionBusy = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let spyObserver = null;
    let activeMfaSheet = null;
    let branches = [];
    let authState = getCustomerAuthState();
    let mfaResendTimerId = 0;
    let activeMfaResendBtn = null;
    let detachModalBindings = [];
    let activeSectionId = "set-ordering";
    let mfaState = {
      enabled: Boolean(authState.customer?.twoFactorEnabled),
      recoveryCodesRemaining: Number(authState.customer?.recoveryCodesRemaining) || 0,
      hasPassword: authState.customer?.hasPassword !== false,
      maskedEmail: "",
      useRecovery: false,
      resendReadyAtMs: 0,
      notice: ""
    };

    const clearModalBindings = () => {
      for (const fn of detachModalBindings) {
        try {
          fn();
        } catch {}
      }
      detachModalBindings = [];
    };

    const stopMfaResendTimer = () => {
      if (mfaResendTimerId) {
        clearInterval(mfaResendTimerId);
        mfaResendTimerId = 0;
      }
      activeMfaResendBtn = null;
    };

    const closeActiveMfaSheet = () => {
      stopMfaResendTimer();
      clearModalBindings();
      if (activeMfaSheet) {
        const ref = activeMfaSheet;
        activeMfaSheet = null;
        try {
          ref.close();
        } catch {}
      }
    };

    const syncMfaResendBtn = () => {
      const rem = Math.max(0, Math.ceil((mfaState.resendReadyAtMs - Date.now()) / 1000));
      if (rem <= 0 && mfaResendTimerId) {
        clearInterval(mfaResendTimerId);
        mfaResendTimerId = 0;
      } else if (rem > 0 && !mfaResendTimerId && !disposed && activeMfaResendBtn) {
        mfaResendTimerId = setInterval(() => {
          if (disposed) {
            stopMfaResendTimer();
            return;
          }
          syncMfaResendBtn();
        }, 1000);
      }
      if (!activeMfaResendBtn) return;
      if (rem > 0) {
        activeMfaResendBtn.disabled = true;
        activeMfaResendBtn.textContent = `Resend (${rem}s)`;
      } else {
        activeMfaResendBtn.disabled = false;
        activeMfaResendBtn.textContent = "Resend code";
      }
    };

    const startMfaResendTimer = (seconds = EMAIL_OTP_RESEND_COOLDOWN_SEC) => {
      const sec = Math.max(1, Math.trunc(Number(seconds) || EMAIL_OTP_RESEND_COOLDOWN_SEC));
      mfaState.resendReadyAtMs = Date.now() + sec * 1000;
      if (mfaResendTimerId) clearInterval(mfaResendTimerId);
      mfaResendTimerId = setInterval(() => {
        if (disposed) {
          stopMfaResendTimer();
          return;
        }
        syncMfaResendBtn();
      }, 1000);
      syncMfaResendBtn();
    };

    const disconnectSpy = () => {
      if (spyObserver) {
        try {
          spyObserver.disconnect();
        } catch {}
        spyObserver = null;
      }
    };

    const updateJumpCurrent = (id) => {
      activeSectionId = id;
      if (!root) return;
      for (const link of root.querySelectorAll(".set-jump__link")) {
        const match = link.getAttribute("href") === `#${id}`;
        link.classList.toggle("is-current", match);
        if (match) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    };

    const attachScrollSpy = () => {
      disconnectSpy();
      if (typeof IntersectionObserver === "undefined" || !root) return;
      const sections = Array.from(root.querySelectorAll(".set-sheet[id]"));
      if (sections.length === 0) return;
      spyObserver = new IntersectionObserver(
        (entries) => {
          let best = null;
          for (const entry of entries) {
            if (entry.isIntersecting) {
              if (!best || entry.intersectionRatio > best.intersectionRatio) {
                best = entry;
              }
            }
          }
          if (best?.target?.id) {
            updateJumpCurrent(best.target.id);
          }
        },
        { rootMargin: "-20% 0px -60% 0px", threshold: [0.1, 0.4, 0.7] }
      );
      for (const sec of sections) spyObserver.observe(sec);
    };

    const renderHeader = () => {
      detachHeader();
      const selectedId = getSelectedBranchId() || "";
      const activeBranch = branches.find((b) => b.id === selectedId) || null;
      detachHeader = mountCustomerHeader(headerHost, {
        activeRoute: "settings",
        branch: activeBranch,
        branches,
        cartStore,
        onBranchSwitched: (next) => {
          renderHeader();
          render();
          showToast(`Switched branch to ${next.name}.`);
        }
      });
    };

    const persistProfilePref = async (patchObj) => {
      if (!authState.authenticated) return;
      try {
        await updateCustomerProfile(patchObj);
      } catch {}
    };

    const openRecoveryCodesModal = (codes) => {
      closeActiveMfaSheet();
      const wrap = document.createElement("div");
      wrap.className = "set-mfa-modal";

      const copy = document.createElement("p");
      copy.className = "set-mfa-modal__copy";
      copy.textContent = "Keep these 8 one-time codes somewhere safe. Each code works once to sign in or turn off 2FA if you lose access to email. We only show them now.";
      wrap.appendChild(copy);

      const grid = document.createElement("div");
      grid.className = "set-mfa-codes-grid";
      for (const codeVal of codes) {
        const item = document.createElement("div");
        item.className = "set-mfa-code-item";
        item.textContent = codeVal;
        grid.appendChild(item);
      }
      wrap.appendChild(grid);

      const foot = document.createElement("div");
      foot.className = "mb-sheet-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "mb-btn mb-btn--primary";
      copyBtn.textContent = "Copy all codes";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(codes.join("\n"));
          copyBtn.textContent = "Copied";
          showToast("Recovery codes copied.");
        } catch {
          showToast("Select and copy the codes above.");
        }
      });

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "mb-btn mb-btn--secondary";
      doneBtn.textContent = "I saved my codes";

      foot.appendChild(copyBtn);
      foot.appendChild(doneBtn);

      activeMfaSheet = openSheet({
        title: "Save your 8 recovery codes",
        contentNode: wrap,
        footerNode: foot,
        maxWidth: 460,
        onClose: () => {
          activeMfaSheet = null;
        }
      });

      doneBtn.addEventListener("click", () => {
        closeActiveMfaSheet();
      });
    };

    const openEnableMfaModal = () => {
      closeActiveMfaSheet();
      const form = document.createElement("form");
      form.className = "set-mfa-form";
      form.noValidate = true;

      const summaryHost = document.createElement("div");
      summaryHost.hidden = true;
      form.appendChild(summaryHost);

      const hint = document.createElement("p");
      hint.className = "set-mfa-modal__copy";
      hint.textContent = `Enter the ${EMAIL_OTP_LENGTH}-digit code sent to ${mfaState.maskedEmail || authState.customer?.email || "your email"}. Codes expire in ${EMAIL_OTP_TTL_MINUTES} minutes.`;
      form.appendChild(hint);

      const field = document.createElement("div");
      field.className = "set-mfa-field";
      const lbl = document.createElement("label");
      lbl.className = "set-mfa-label";
      lbl.htmlFor = "set-mfa-enable-code";
      lbl.textContent = `${EMAIL_OTP_LENGTH}-digit verification code`;

      const input = document.createElement("input");
      input.id = "set-mfa-enable-code";
      input.name = "code";
      input.className = "set-mfa-input set-mfa-input--otp";

      const errEl = document.createElement("div");
      errEl.id = "set-mfa-enable-code-err";
      errEl.className = "mb-field-error";
      errEl.hidden = true;

      detachModalBindings.push(attachEmailOtpInput(input, () => clearFieldError(input, errEl)));

      const validateEnableOtp = (val) => {
        const otp = validateEmailOtp(val);
        return otp.valid ? { valid: true } : otp.error;
      };
      detachModalBindings.push(bindAccessibleFieldValidation(input, errEl, validateEnableOtp));

      field.appendChild(lbl);
      field.appendChild(input);
      field.appendChild(errEl);
      form.appendChild(field);

      const actions = document.createElement("div");
      actions.className = "set-mfa-actions";

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "submit";
      confirmBtn.className = "mb-btn mb-btn--primary";
      confirmBtn.textContent = "Confirm & turn on 2FA";

      const resendBtn = document.createElement("button");
      resendBtn.type = "button";
      resendBtn.className = "mb-btn mb-btn--secondary";
      activeMfaResendBtn = resendBtn;
      syncMfaResendBtn();
      resendBtn.addEventListener("click", async () => {
        if (mfaActionBusy) return;
        mfaActionBusy = true;
        clearFormErrorSummary(summaryHost);
        resendBtn.disabled = true;
        resendBtn.textContent = "Sending...";
        try {
          const res = await startEnableTwoFactor();
          if (disposed) return;
          mfaState.maskedEmail = res?.maskedEmail || mfaState.maskedEmail;
          startMfaResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
          showToast(`Sent a fresh ${EMAIL_OTP_LENGTH}-digit code to ${mfaState.maskedEmail || "your email"}.`);
        } catch (err) {
          if (disposed) return;
          const retrySec = Number(err?.payload?.retryAfterSec) || 0;
          if (retrySec > 0) startMfaResendTimer(retrySec);
          else syncMfaResendBtn();
          const msg = err?.message || "Could not resend verification code.";
          showFormErrorSummary(summaryHost, [{ message: msg }], { title: "Could not resend code" });
          announceFormMessage(msg);
        } finally {
          mfaActionBusy = false;
        }
      });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "mb-btn mb-btn--ghost";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", () => closeActiveMfaSheet());

      actions.appendChild(confirmBtn);
      actions.appendChild(resendBtn);
      actions.appendChild(cancelBtn);
      form.appendChild(actions);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (mfaActionBusy) return;
        clearFormErrorSummary(summaryHost);
        clearFieldError(input, errEl);
        const check = validateEnableOtp(input.value);
        if (check !== true && check?.valid !== true) {
          const msg = typeof check === "string" ? check : `Enter the ${EMAIL_OTP_LENGTH}-digit verification code.`;
          setFieldError(input, errEl, msg, { shake: true });
          showFormErrorSummary(summaryHost, [{ inputEl: input, label: "Verification code", message: msg }], {
            firstInputEl: input,
            title: "Check your verification code"
          });
          announceFormMessage(msg);
          return;
        }
        mfaActionBusy = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Verifying...";
        try {
          const res = await confirmEnableTwoFactor({ code: validateEmailOtp(input.value).value });
          if (disposed) return;
          stopMfaResendTimer();
          authState = getCustomerAuthState();
          mfaState.enabled = true;
          const codes = Array.isArray(res?.recoveryCodes) ? res.recoveryCodes : [];
          mfaState.recoveryCodesRemaining = Number(res?.recoveryCodesRemaining) || codes.length;
          render();
          showToast("Email two-factor authentication turned on.");
          if (codes.length > 0) {
            openRecoveryCodesModal(codes);
          } else {
            closeActiveMfaSheet();
          }
        } catch (err) {
          if (disposed) return;
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Confirm & turn on 2FA";
          const msg = err?.message || "Could not verify code.";
          setFieldError(input, errEl, msg, { shake: true });
          showFormErrorSummary(summaryHost, [{ inputEl: input, label: "Verification code", message: msg }], {
            firstInputEl: input,
            title: "Verification failed"
          });
          announceFormMessage(msg);
        } finally {
          mfaActionBusy = false;
        }
      });

      activeMfaSheet = openSheet({
        title: "Verify email 2FA",
        contentNode: form,
        maxWidth: 460,
        onClose: () => {
          stopMfaResendTimer();
          clearModalBindings();
          activeMfaSheet = null;
        }
      });
      setTimeout(() => {
        if (!disposed && document.contains(input)) input.focus();
      }, 60);
    };

    const openDisableMfaModal = () => {
      closeActiveMfaSheet();
      const form = document.createElement("form");
      form.className = "set-mfa-form";
      form.noValidate = true;

      const summaryHost = document.createElement("div");
      summaryHost.hidden = true;
      form.appendChild(summaryHost);

      if (mfaState.notice) {
        const noteEl = document.createElement("p");
        noteEl.className = "set-mfa-modal__copy";
        noteEl.textContent = mfaState.notice;
        form.appendChild(noteEl);
      }

      const hint = document.createElement("p");
      hint.className = "set-mfa-modal__copy";
      hint.textContent = mfaState.useRecovery
        ? "Confirm with one of your saved recovery codes (XXXX-XXXX)."
        : `Enter the ${EMAIL_OTP_LENGTH}-digit code sent to ${mfaState.maskedEmail || authState.customer?.email || "your email"}. Codes expire in ${EMAIL_OTP_TTL_MINUTES} minutes.`;
      form.appendChild(hint);

      let curPwInput = null;
      let curPwErr = null;
      if (mfaState.hasPassword !== false) {
        const pwField = document.createElement("div");
        pwField.className = "set-mfa-field";
        const pwLbl = document.createElement("label");
        pwLbl.className = "set-mfa-label";
        pwLbl.htmlFor = "set-mfa-disable-pw";
        pwLbl.textContent = "Current password";
        curPwInput = document.createElement("input");
        curPwInput.id = "set-mfa-disable-pw";
        curPwInput.name = "currentPassword";
        curPwInput.type = "password";
        curPwInput.autocomplete = "current-password";
        curPwInput.placeholder = "Enter your current password";
        curPwInput.className = "set-mfa-input";
        curPwErr = document.createElement("div");
        curPwErr.id = "set-mfa-disable-pw-err";
        curPwErr.className = "mb-field-error";
        curPwErr.hidden = true;
        curPwInput.addEventListener("input", () => clearFieldError(curPwInput, curPwErr));
        detachModalBindings.push(
          bindAccessibleFieldValidation(curPwInput, curPwErr, (val) =>
            val ? { valid: true } : "Enter your current password."
          )
        );
        pwField.appendChild(pwLbl);
        pwField.appendChild(curPwInput);
        pwField.appendChild(curPwErr);
        form.appendChild(pwField);
      }

      const codeField = document.createElement("div");
      codeField.className = "set-mfa-field";
      const codeLbl = document.createElement("label");
      codeLbl.className = "set-mfa-label";
      codeLbl.htmlFor = mfaState.useRecovery ? "set-mfa-disable-recovery" : "set-mfa-disable-code";
      codeLbl.textContent = mfaState.useRecovery ? "Recovery code" : `${EMAIL_OTP_LENGTH}-digit verification code`;

      const codeInput = document.createElement("input");
      if (mfaState.useRecovery) {
        codeInput.id = "set-mfa-disable-recovery";
        codeInput.name = "recoveryCode";
        codeInput.type = "text";
        codeInput.inputMode = "text";
        codeInput.autocomplete = "off";
        codeInput.maxLength = MFA_RECOVERY_CODE_LENGTH + 1;
        codeInput.spellcheck = false;
        codeInput.placeholder = "ABCD-2345";
        codeInput.className = "set-mfa-input set-mfa-input--recovery";
      } else {
        codeInput.id = "set-mfa-disable-code";
        codeInput.name = "code";
        codeInput.className = "set-mfa-input set-mfa-input--otp";
      }

      const codeErr = document.createElement("div");
      codeErr.id = `${codeInput.id}-err`;
      codeErr.className = "mb-field-error";
      codeErr.hidden = true;

      if (mfaState.useRecovery) {
        codeInput.addEventListener("input", () => {
          codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, MFA_RECOVERY_CODE_LENGTH + 1);
          clearFieldError(codeInput, codeErr);
        });
      } else {
        detachModalBindings.push(attachEmailOtpInput(codeInput, () => clearFieldError(codeInput, codeErr)));
      }

      const validateDisableCode = (val) => {
        if (mfaState.useRecovery) {
          const rec = validateRecoveryCode(val);
          return rec.valid ? { valid: true } : rec.error;
        }
        const otp = validateEmailOtp(val);
        return otp.valid ? { valid: true } : otp.error;
      };
      detachModalBindings.push(bindAccessibleFieldValidation(codeInput, codeErr, validateDisableCode));

      codeField.appendChild(codeLbl);
      codeField.appendChild(codeInput);
      codeField.appendChild(codeErr);
      form.appendChild(codeField);

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "set-mfa-link-btn";
      toggleBtn.textContent = mfaState.useRecovery
        ? `Use a ${EMAIL_OTP_LENGTH}-digit email code instead`
        : "Use a recovery code instead";
      toggleBtn.addEventListener("click", async () => {
        if (mfaActionBusy) return;
        const currentSheet = activeMfaSheet;
        const nextUseRecovery = !mfaState.useRecovery;
        mfaState.notice = "";
        if (!nextUseRecovery && !mfaState.maskedEmail) {
          mfaActionBusy = true;
          toggleBtn.disabled = true;
          toggleBtn.textContent = "Sending code...";
          try {
            const res = await startDisableTwoFactor();
            if (disposed) return;
            mfaState.maskedEmail = res?.maskedEmail || "";
            startMfaResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
          } catch (err) {
            if (disposed) return;
            const retrySec = Number(err?.payload?.retryAfterSec) || 0;
            if (retrySec > 0) startMfaResendTimer(retrySec);
            mfaState.notice = err?.message || "Could not send email code. You can still use a recovery code.";
          } finally {
            mfaActionBusy = false;
          }
        }
        if (disposed || activeMfaSheet !== currentSheet) return;
        mfaState.useRecovery = nextUseRecovery;
        openDisableMfaModal();
      });
      form.appendChild(toggleBtn);

      const actions = document.createElement("div");
      actions.className = "set-mfa-actions";

      const offBtn = document.createElement("button");
      offBtn.type = "submit";
      offBtn.className = "mb-btn mb-btn--danger";
      offBtn.textContent = "Turn off 2FA";
      actions.appendChild(offBtn);

      if (!mfaState.useRecovery) {
        const resendBtn = document.createElement("button");
        resendBtn.type = "button";
        resendBtn.className = "mb-btn mb-btn--secondary";
        activeMfaResendBtn = resendBtn;
        syncMfaResendBtn();
        resendBtn.addEventListener("click", async () => {
          if (mfaActionBusy) return;
          mfaActionBusy = true;
          clearFormErrorSummary(summaryHost);
          resendBtn.disabled = true;
          resendBtn.textContent = "Sending...";
          try {
            const res = await startDisableTwoFactor();
            if (disposed) return;
            mfaState.maskedEmail = res?.maskedEmail || mfaState.maskedEmail;
            startMfaResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
            showToast(`Sent a fresh ${EMAIL_OTP_LENGTH}-digit code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            const retrySec = Number(err?.payload?.retryAfterSec) || 0;
            if (retrySec > 0) startMfaResendTimer(retrySec);
            else syncMfaResendBtn();
            const msg = err?.message || "Could not resend verification code.";
            showFormErrorSummary(summaryHost, [{ message: msg }], { title: "Could not resend code" });
            announceFormMessage(msg);
          } finally {
            mfaActionBusy = false;
          }
        });
        actions.appendChild(resendBtn);
      }

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "mb-btn mb-btn--ghost";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", () => {
        mfaState.notice = "";
        closeActiveMfaSheet();
      });
      actions.appendChild(cancelBtn);
      form.appendChild(actions);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (mfaActionBusy) return;
        clearFormErrorSummary(summaryHost);
        if (curPwInput) clearFieldError(curPwInput, curPwErr);
        clearFieldError(codeInput, codeErr);

        const errs = [];
        if (curPwInput && !curPwInput.value) {
          errs.push({
            inputEl: curPwInput,
            errEl: curPwErr,
            label: "Current password",
            message: "Enter your current password."
          });
        }
        const codeCheck = validateDisableCode(codeInput.value);
        if (codeCheck !== true && codeCheck?.valid !== true) {
          const msg = typeof codeCheck === "string" ? codeCheck : "Check this field.";
          errs.push({
            inputEl: codeInput,
            errEl: codeErr,
            label: mfaState.useRecovery ? "Recovery code" : "Verification code",
            message: msg
          });
        }
        if (errs.length > 0) {
          for (const item of errs) {
            setFieldError(item.inputEl, item.errEl, item.message, { shake: true });
          }
          showFormErrorSummary(summaryHost, errs, {
            firstInputEl: errs[0].inputEl,
            title: "Check your confirmation details"
          });
          announceFormMessage(errs.map((item) => `${item.label}: ${item.message}`).join(" "));
          return;
        }

        mfaActionBusy = true;
        offBtn.disabled = true;
        offBtn.textContent = "Turning off...";
        try {
          await confirmDisableTwoFactor({
            currentPassword: curPwInput ? curPwInput.value : "",
            useRecoveryCode: mfaState.useRecovery,
            code: mfaState.useRecovery ? "" : validateEmailOtp(codeInput.value).value,
            recoveryCode: mfaState.useRecovery ? codeInput.value.trim() : ""
          });
          if (disposed) return;
          authState = getCustomerAuthState();
          mfaState.enabled = false;
          mfaState.recoveryCodesRemaining = 0;
          mfaState.notice = "";
          closeActiveMfaSheet();
          render();
          showToast("Email two-factor authentication turned off.");
        } catch (err) {
          if (disposed) return;
          offBtn.disabled = false;
          offBtn.textContent = "Turn off 2FA";
          const msg = err?.message || "Could not turn off two-factor authentication.";
          const isPwErr = err?.payload?.field === "currentPassword" && curPwInput;
          const targetInput = isPwErr ? curPwInput : codeInput;
          const targetErr = isPwErr ? curPwErr : codeErr;
          const targetLabel = isPwErr
            ? "Current password"
            : mfaState.useRecovery
              ? "Recovery code"
              : "Verification code";
          setFieldError(targetInput, targetErr, msg, { shake: true });
          showFormErrorSummary(summaryHost, [{ inputEl: targetInput, label: targetLabel, message: msg }], {
            firstInputEl: targetInput,
            title: "Could not turn off 2FA"
          });
          announceFormMessage(msg);
        } finally {
          mfaActionBusy = false;
        }
      });

      activeMfaSheet = openSheet({
        title: "Turn off email 2FA",
        contentNode: form,
        maxWidth: 460,
        onClose: () => {
          stopMfaResendTimer();
          clearModalBindings();
          mfaState.notice = "";
          activeMfaSheet = null;
        }
      });
    };

    const buildThemeSwatch = (themeValue) => {
      const swatch = document.createElement("span");
      swatch.className = `set-swatch set-swatch--${themeValue}`;
      swatch.setAttribute("aria-hidden", "true");
      const bar = document.createElement("span");
      bar.className = "set-swatch__bar";
      const card = document.createElement("span");
      card.className = "set-swatch__card";
      const line1 = document.createElement("span");
      line1.className = "set-swatch__line";
      const pill = document.createElement("span");
      pill.className = "set-swatch__pill";
      card.appendChild(line1);
      card.appendChild(pill);
      swatch.appendChild(bar);
      swatch.appendChild(card);
      return swatch;
    };

    const render = () => {
      if (disposed || !root) return;
      revertSplit();
      disconnectSpy();
      if (!authState.authenticated) {
        mfaState.enabled = false;
        mfaState.recoveryCodesRemaining = 0;
        mfaState.notice = "";
      }
      root.textContent = "";

      const uiPrefs = getUiPrefs();
      const currentBranchId = getSelectedBranchId() || authState.customer?.preferredBranchId || "";
      const activeBranchObj = branches.find((b) => b.id === currentBranchId) || null;
      const themeLabel =
        uiPrefs.themePref === "liquid-glass"
          ? "Liquid Glass"
          : uiPrefs.themePref === "dark"
            ? "Dark Mode"
            : "Default";
      const motionLabel =
        uiPrefs.motionPref === "reduce"
          ? "Reduced"
          : uiPrefs.motionPref === "no-preference"
            ? "Full"
            : "System";

      const masthead = document.createElement("header");
      masthead.className = "set-masthead";
      masthead.setAttribute("data-enter", "");

      const kicker = document.createElement("span");
      kicker.className = "set-kicker";
      kicker.textContent = "PREFERENCES";

      const title = document.createElement("h1");
      title.className = "set-title";
      title.textContent = "Settings";

      const sub = document.createElement("p");
      sub.className = "set-sub";
      sub.textContent = "Manage your branch, service mode, theme, motion, and account security.";

      const summary = document.createElement("div");
      summary.className = "set-summary-strip";
      const dot = document.createElement("span");
      dot.className = "set-breathe-dot";
      dot.setAttribute("aria-hidden", "true");
      summary.appendChild(dot);

      const summaryTokens = [
        activeBranchObj ? (activeBranchObj.shortName || activeBranchObj.name) : "No branch set",
        themeLabel,
        `${motionLabel} motion`,
        authState.authenticated ? (mfaState.enabled ? "2FA on" : "2FA off") : "Guest"
      ];
      summaryTokens.forEach((tok, idx) => {
        if (idx > 0) {
          const sep = document.createElement("span");
          sep.className = "set-summary-sep";
          sep.setAttribute("aria-hidden", "true");
          sep.textContent = "·";
          summary.appendChild(sep);
        }
        const span = document.createElement("span");
        span.className = "set-summary-tok";
        span.textContent = tok;
        summary.appendChild(span);
      });

      masthead.appendChild(kicker);
      masthead.appendChild(title);
      masthead.appendChild(sub);
      masthead.appendChild(summary);
      root.appendChild(masthead);

      const workspace = document.createElement("div");
      workspace.className = "set-workspace";

      const jump = document.createElement("nav");
      jump.className = "set-jump";
      jump.setAttribute("aria-label", "Settings sections");
      const jumpItems = [
        { id: "set-ordering", num: "01", label: "Ordering" },
        { id: "set-appearance", num: "02", label: "Appearance" },
        { id: "set-account", num: "03", label: "Security" },
        { id: "set-help", num: "04", label: "Branches" }
      ];
      for (const item of jumpItems) {
        const a = document.createElement("a");
        a.className = `set-jump__link${activeSectionId === item.id ? " is-current" : ""}`;
        a.href = `#${item.id}`;
        if (activeSectionId === item.id) a.setAttribute("aria-current", "location");
        const num = document.createElement("span");
        num.className = "set-jump__num";
        num.textContent = item.num;
        const lbl = document.createElement("span");
        lbl.textContent = item.label;
        a.appendChild(num);
        a.appendChild(lbl);
        a.addEventListener("click", (e) => {
          const targetEl = root.querySelector(`#${item.id}`);
          if (!targetEl) return;
          e.preventDefault();
          updateJumpCurrent(item.id);
          targetEl.scrollIntoView({ behavior: uiPrefs.motionPref === "reduce" ? "auto" : "smooth", block: "start" });
        });
        jump.appendChild(a);
      }

      const stack = document.createElement("div");
      stack.className = "set-stack";

      const orderingSheet = document.createElement("section");
      orderingSheet.id = "set-ordering";
      orderingSheet.className = "set-sheet";

      const ordHead = document.createElement("div");
      ordHead.className = "set-sheet__head";
      ordHead.appendChild(createIcon("ico-pin", { size: 18 }));
      const ordH2 = document.createElement("h2");
      ordH2.className = "set-sheet__title";
      ordH2.textContent = "Ordering";
      ordHead.appendChild(ordH2);
      orderingSheet.appendChild(ordHead);

      const branchItem = document.createElement("div");
      branchItem.className = "set-item set-item--stack";
      const branchMeta = document.createElement("div");
      branchMeta.className = "set-item__meta";
      const branchLabel = document.createElement("div");
      branchLabel.className = "set-item__label";
      branchLabel.textContent = "Preferred branch";
      const branchDesc = document.createElement("p");
      branchDesc.className = "set-item__desc";
      branchDesc.textContent = "Menus and ingredient stock are tracked separately per kitchen.";
      branchMeta.appendChild(branchLabel);
      branchMeta.appendChild(branchDesc);

      const branchList = document.createElement("div");
      branchList.className = "set-branch-list";
      branchList.setAttribute("role", "radiogroup");
      branchList.setAttribute("aria-label", "Preferred branch");

      for (const branch of branches) {
        const isSelected = branch.id === currentBranchId;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-branch-opt${isSelected ? " is-active" : ""}`;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(isSelected));

        const radio = document.createElement("span");
        radio.className = "set-radio-ring";
        radio.setAttribute("aria-hidden", "true");

        const info = document.createElement("span");
        info.className = "set-branch-opt__info";
        const nm = document.createElement("span");
        nm.className = "set-branch-opt__name";
        nm.textContent = branch.name;
        const ad = document.createElement("span");
        ad.className = "set-branch-opt__addr";
        ad.textContent = branch.address;
        info.appendChild(nm);
        info.appendChild(ad);

        btn.appendChild(radio);
        btn.appendChild(info);

        btn.addEventListener("click", () => {
          if (isSelected) return;
          const st = cartStore.getState();
          const applyBranch = (clearCart) => {
            setSelectedBranchId(branch.id);
            cartStore.switchBranch(branch.id, { clearCart });
            persistProfilePref({ preferredBranchId: branch.id });
            renderHeader();
            render();
            showToast(`Preferred branch set to ${branch.name}.`);
          };
          if (st.totals.itemCount > 0 && st.branchId && st.branchId !== branch.id) {
            openConfirmSheet({
              title: `Switch to ${branch.name}?`,
              message: `Switching branches clears your current ${st.totals.itemCount}-item cart because menus and inventory are isolated per branch.`,
              confirmLabel: `Switch to ${branch.shortName || branch.name}`,
              cancelLabel: "Keep current cart",
              danger: true,
              onConfirm: () => applyBranch(true)
            });
            return;
          }
          applyBranch(false);
        });
        branchList.appendChild(btn);
      }

      branchItem.appendChild(branchMeta);
      branchItem.appendChild(branchList);
      orderingSheet.appendChild(branchItem);

      const modeItem = document.createElement("div");
      modeItem.className = "set-item";
      const modeMeta = document.createElement("div");
      modeMeta.className = "set-item__meta";
      const modeLabel = document.createElement("div");
      modeLabel.className = "set-item__label";
      modeLabel.textContent = "Default service mode";
      const modeDesc = document.createElement("p");
      modeDesc.className = "set-item__desc";
      modeDesc.textContent = "Pick-up pays at the counter. Delivery pays Cash on hand-off.";
      modeMeta.appendChild(modeLabel);
      modeMeta.appendChild(modeDesc);

      const modes = [
        { value: ORDER_TYPE_PICKUP, label: "Pick-up", hint: "Counter" },
        { value: ORDER_TYPE_DELIVERY, label: "Delivery", hint: "Cash" }
      ];
      const activeModeIdx = Math.max(0, modes.findIndex((m) => m.value === uiPrefs.defaultServiceMode));
      const modeSeg = document.createElement("div");
      modeSeg.className = "set-segmented set-segmented--2";
      modeSeg.setAttribute("role", "radiogroup");
      modeSeg.setAttribute("aria-label", "Default service mode");
      modeSeg.style.setProperty("--seg-index", String(activeModeIdx));

      const modeThumb = document.createElement("span");
      modeThumb.className = "set-segmented__thumb";
      modeThumb.setAttribute("aria-hidden", "true");
      modeSeg.appendChild(modeThumb);

      modes.forEach((m) => {
        const active = uiPrefs.defaultServiceMode === m.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-segmented__btn${active ? " is-active" : ""}`;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        const mainSpan = document.createElement("span");
        mainSpan.className = "set-segmented__label";
        mainSpan.textContent = m.label;
        const hintSpan = document.createElement("span");
        hintSpan.className = "set-segmented__hint";
        hintSpan.textContent = m.hint;
        btn.appendChild(mainSpan);
        btn.appendChild(hintSpan);
        btn.addEventListener("click", () => {
          if (active) return;
          saveUiPrefs({ defaultServiceMode: m.value }, { explicit: true });
          cartStore.setOrderType(m.value);
          persistProfilePref({ preferredServiceMode: m.value });
          render();
          announceFormMessage(`Default order mode set to ${m.label}.`);
        });
        modeSeg.appendChild(btn);
      });

      modeItem.appendChild(modeMeta);
      modeItem.appendChild(modeSeg);
      orderingSheet.appendChild(modeItem);
      stack.appendChild(orderingSheet);

      const appearanceSheet = document.createElement("section");
      appearanceSheet.id = "set-appearance";
      appearanceSheet.className = "set-sheet";

      const appHead = document.createElement("div");
      appHead.className = "set-sheet__head";
      appHead.appendChild(createIcon("ico-eye", { size: 18 }));
      const appH2 = document.createElement("h2");
      appH2.className = "set-sheet__title";
      appH2.textContent = "Appearance & Motion";
      appHead.appendChild(appH2);
      appearanceSheet.appendChild(appHead);

      const themeItem = document.createElement("div");
      themeItem.className = "set-item set-item--stack";
      const themeMeta = document.createElement("div");
      themeMeta.className = "set-item__meta";
      const themeLbl = document.createElement("div");
      themeLbl.className = "set-item__label";
      themeLbl.textContent = "Color theme";
      const themeDesc = document.createElement("p");
      themeDesc.className = "set-item__desc";
      themeDesc.textContent = "Applies across every customer screen and persists across tabs.";
      themeMeta.appendChild(themeLbl);
      themeMeta.appendChild(themeDesc);

      const themeGrid = document.createElement("div");
      themeGrid.className = "set-theme-grid";
      themeGrid.setAttribute("role", "radiogroup");
      themeGrid.setAttribute("aria-label", "Color theme");

      const themeOptions = [
        { value: "default", label: "Default" },
        { value: "liquid-glass", label: "Liquid Glass" },
        { value: "dark", label: "Dark Mode" }
      ];

      const selectTheme = (opt, originEl = null) => {
        if (uiPrefs.themePref === opt.value) return;
        saveUiPrefs({ themePref: opt.value }, { animate: true, originEl, explicit: true });
        persistProfilePref({ themePref: opt.value });
        announceFormMessage(`Theme set to ${opt.label}.`);
      };

      themeOptions.forEach((opt, idx) => {
        const active = uiPrefs.themePref === opt.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-theme-opt${active ? " is-active" : ""}`;
        btn.dataset.themeOpt = opt.value;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        btn.setAttribute("tabindex", active ? "0" : "-1");

        btn.appendChild(buildThemeSwatch(opt.value));

        const foot = document.createElement("span");
        foot.className = "set-theme-opt__foot";
        const nm = document.createElement("span");
        nm.className = "set-theme-opt__name";
        nm.textContent = opt.label;
        const indicator = document.createElement("span");
        indicator.className = "set-theme-opt__dot";
        indicator.setAttribute("aria-hidden", "true");
        foot.appendChild(nm);
        foot.appendChild(indicator);
        btn.appendChild(foot);

        btn.addEventListener("click", () => selectTheme(opt, btn));
        btn.addEventListener("keydown", (e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            const nextIdx = (idx + 1) % themeOptions.length;
            const nextEl = root.querySelectorAll('#set-appearance [data-theme-opt]')[nextIdx];
            selectTheme(themeOptions[nextIdx], nextEl || btn);
            if (nextEl) nextEl.focus();
          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
            e.preventDefault();
            const prevIdx = (idx - 1 + themeOptions.length) % themeOptions.length;
            const prevEl = root.querySelectorAll('#set-appearance [data-theme-opt]')[prevIdx];
            selectTheme(themeOptions[prevIdx], prevEl || btn);
            if (prevEl) prevEl.focus();
          }
        });
        themeGrid.appendChild(btn);
      });

      themeItem.appendChild(themeMeta);
      themeItem.appendChild(themeGrid);
      appearanceSheet.appendChild(themeItem);

      const motionItem = document.createElement("div");
      motionItem.className = "set-item set-item--stack";
      const motionHeadRow = document.createElement("div");
      motionHeadRow.className = "set-item__split";
      const motionMeta = document.createElement("div");
      motionMeta.className = "set-item__meta";
      const motionLbl = document.createElement("div");
      motionLbl.className = "set-item__label";
      motionLbl.textContent = "Motion";
      const motionDesc = document.createElement("p");
      motionDesc.className = "set-item__desc";
      motionDesc.textContent = "Match your device setting, dial back transitions, or keep full motion.";
      motionMeta.appendChild(motionLbl);
      motionMeta.appendChild(motionDesc);

      const motOptions = [
        { value: "system", label: "System" },
        { value: "reduce", label: "Reduced" },
        { value: "no-preference", label: "Full" }
      ];
      const activeMotIdx = Math.max(0, motOptions.findIndex((o) => o.value === uiPrefs.motionPref));
      const motSeg = document.createElement("div");
      motSeg.className = "set-segmented set-segmented--3";
      motSeg.setAttribute("role", "radiogroup");
      motSeg.setAttribute("aria-label", "Motion preference");
      motSeg.style.setProperty("--seg-index", String(activeMotIdx));

      const motThumb = document.createElement("span");
      motThumb.className = "set-segmented__thumb";
      motThumb.setAttribute("aria-hidden", "true");
      motSeg.appendChild(motThumb);

      motOptions.forEach((opt) => {
        const active = uiPrefs.motionPref === opt.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-segmented__btn${active ? " is-active" : ""}`;
        btn.dataset.motionOpt = opt.value;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          if (active) return;
          saveUiPrefs({ motionPref: opt.value }, { explicit: true });
          persistProfilePref({ reducedMotionPref: opt.value });
          render();
          announceFormMessage(`Motion set to ${opt.label}.`);
        });
        motSeg.appendChild(btn);
      });

      motionHeadRow.appendChild(motionMeta);
      motionHeadRow.appendChild(motSeg);
      motionItem.appendChild(motionHeadRow);

      const previewStrip = document.createElement("div");
      previewStrip.className = `set-motion-strip${uiPrefs.motionPref === "reduce" ? " is-reduced" : ""}`;
      const previewTrack = document.createElement("span");
      previewTrack.className = "set-motion-strip__track";
      const previewRunner = document.createElement("span");
      previewRunner.className = "set-motion-strip__runner";
      previewRunner.setAttribute("aria-hidden", "true");
      previewTrack.appendChild(previewRunner);
      const previewText = document.createElement("span");
      previewText.className = "set-motion-strip__label";
      previewText.textContent =
        uiPrefs.motionPref === "reduce"
          ? "Reduced — instant transitions, no parallax"
          : uiPrefs.motionPref === "no-preference"
            ? "Full — smooth transitions and motion active"
            : "System — follows your device setting";
      previewStrip.appendChild(previewTrack);
      previewStrip.appendChild(previewText);
      motionItem.appendChild(previewStrip);

      appearanceSheet.appendChild(motionItem);
      stack.appendChild(appearanceSheet);

      const accountSheet = document.createElement("section");
      accountSheet.id = "set-account";
      accountSheet.className = "set-sheet";

      const acctHead = document.createElement("div");
      acctHead.className = "set-sheet__head";
      acctHead.appendChild(createIcon("ico-shield", { size: 18 }));
      const acctH2 = document.createElement("h2");
      acctH2.className = "set-sheet__title";
      acctH2.textContent = "Account & Security";
      acctHead.appendChild(acctH2);
      accountSheet.appendChild(acctHead);

      const idItem = document.createElement("div");
      idItem.className = "set-item";
      const idMeta = document.createElement("div");
      idMeta.className = "set-item__meta";
      const idLbl = document.createElement("div");
      idLbl.className = "set-item__label";
      idLbl.textContent = authState.authenticated ? (authState.customer?.fullName || "Signed in") : "Customer account";
      const idDesc = document.createElement("p");
      idDesc.className = "set-item__desc";
      idDesc.textContent = authState.authenticated
        ? (authState.customer?.email || "Account active on this device.")
        : "Sign in to sync your profile, tray, and order history across devices.";
      idMeta.appendChild(idLbl);
      idMeta.appendChild(idDesc);

      const idActions = document.createElement("div");
      idActions.className = "set-inline-actions";
      if (authState.authenticated) {
        const profLink = document.createElement("a");
        profLink.className = "set-pill-btn set-pill-btn--primary";
        profLink.href = "/account";
        profLink.textContent = "Profile & password";
        idActions.appendChild(profLink);
      } else {
        const inLink = document.createElement("a");
        inLink.className = "set-pill-btn set-pill-btn--primary";
        inLink.href = "/login";
        inLink.textContent = "Sign in";
        const upLink = document.createElement("a");
        upLink.className = "set-pill-btn set-pill-btn--secondary";
        upLink.href = "/signup";
        upLink.textContent = "Create account";
        idActions.appendChild(inLink);
        idActions.appendChild(upLink);
      }
      idItem.appendChild(idMeta);
      idItem.appendChild(idActions);
      accountSheet.appendChild(idItem);

      const mfaItem = document.createElement("div");
      mfaItem.className = "set-item";
      mfaItem.id = "set-mfa";
      const mfaMeta = document.createElement("div");
      mfaMeta.className = "set-item__meta";
      const mfaTop = document.createElement("div");
      mfaTop.className = "set-item__label-row";
      const mfaLbl = document.createElement("span");
      mfaLbl.className = "set-item__label";
      mfaLbl.textContent = "Email two-factor verification";
      const mfaBadge = document.createElement("span");
      mfaBadge.className = `set-mfa-badge ${authState.authenticated && mfaState.enabled ? "set-mfa-badge--on" : "set-mfa-badge--off"}`;
      mfaBadge.textContent = authState.authenticated ? (mfaState.enabled ? "Enabled" : "Off") : "Sign in";
      mfaTop.appendChild(mfaLbl);
      mfaTop.appendChild(mfaBadge);

      const mfaDesc = document.createElement("p");
      mfaDesc.className = "set-item__desc";
      mfaDesc.textContent = authState.authenticated && mfaState.enabled
        ? `${EMAIL_OTP_LENGTH}-digit email code required on sign-in. ${mfaState.recoveryCodesRemaining} backup ${mfaState.recoveryCodesRemaining === 1 ? "code" : "codes"} left.`
        : `Optional. Sends a ${EMAIL_OTP_LENGTH}-digit code to your email each time you sign in.`;
      mfaMeta.appendChild(mfaTop);
      mfaMeta.appendChild(mfaDesc);

      const mfaAct = document.createElement("div");
      mfaAct.className = "set-inline-actions";
      if (!authState.authenticated) {
        const signLink = document.createElement("a");
        signLink.className = "set-pill-btn set-pill-btn--secondary";
        signLink.href = "/login";
        signLink.textContent = "Sign in to set up";
        mfaAct.appendChild(signLink);
      } else if (mfaState.enabled) {
        const disableBtn = document.createElement("button");
        disableBtn.type = "button";
        disableBtn.className = "set-pill-btn set-pill-btn--secondary";
        disableBtn.textContent = "Turn off 2FA";
        disableBtn.addEventListener("click", async () => {
          if (mfaActionBusy) return;
          mfaActionBusy = true;
          disableBtn.disabled = true;
          disableBtn.textContent = "Sending code...";
          try {
            const res = await startDisableTwoFactor();
            if (disposed) return;
            mfaState.useRecovery = false;
            mfaState.maskedEmail = res?.maskedEmail || "";
            mfaState.notice = "";
            startMfaResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
            disableBtn.disabled = false;
            disableBtn.textContent = "Turn off 2FA";
            openDisableMfaModal();
            showToast(`Sent a ${EMAIL_OTP_LENGTH}-digit code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            const retrySec = Number(err?.payload?.retryAfterSec) || 0;
            if (retrySec > 0) startMfaResendTimer(retrySec);
            mfaState.useRecovery = true;
            mfaState.maskedEmail = "";
            mfaState.notice = err?.message || "Email verification could not be sent. Use a backup recovery code instead.";
            disableBtn.disabled = false;
            disableBtn.textContent = "Turn off 2FA";
            openDisableMfaModal();
          } finally {
            mfaActionBusy = false;
          }
        });
        mfaAct.appendChild(disableBtn);
      } else {
        const enableBtn = document.createElement("button");
        enableBtn.type = "button";
        enableBtn.className = "set-pill-btn set-pill-btn--primary";
        enableBtn.textContent = "Turn on email 2FA";
        enableBtn.addEventListener("click", async () => {
          if (mfaActionBusy) return;
          mfaActionBusy = true;
          enableBtn.disabled = true;
          enableBtn.textContent = "Sending code...";
          try {
            const res = await startEnableTwoFactor();
            if (disposed) return;
            mfaState.maskedEmail = res?.maskedEmail || "";
            startMfaResendTimer(Number(res?.resendCooldownSec) || EMAIL_OTP_RESEND_COOLDOWN_SEC);
            enableBtn.disabled = false;
            enableBtn.textContent = "Turn on email 2FA";
            openEnableMfaModal();
            showToast(`Sent a ${EMAIL_OTP_LENGTH}-digit code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            const retrySec = Number(err?.payload?.retryAfterSec) || 0;
            if (retrySec > 0) startMfaResendTimer(retrySec);
            enableBtn.disabled = false;
            enableBtn.textContent = "Turn on email 2FA";
            showToast(err?.message || "Could not start 2FA setup right now.");
          } finally {
            mfaActionBusy = false;
          }
        });
        mfaAct.appendChild(enableBtn);
      }
      mfaItem.appendChild(mfaMeta);
      mfaItem.appendChild(mfaAct);
      accountSheet.appendChild(mfaItem);

      const actionList = document.createElement("div");
      actionList.className = "set-action-list";

      const addActionRow = ({ icon, title: rowTitle, desc: rowDesc, danger = false, onClick }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-action-row${danger ? " is-danger" : ""}`;
        const lead = document.createElement("span");
        lead.className = "set-action-row__lead";
        lead.appendChild(createIcon(icon, { size: 17 }));
        const txt = document.createElement("span");
        txt.className = "set-action-row__text";
        const t = document.createElement("span");
        t.className = "set-action-row__title";
        t.textContent = rowTitle;
        const d = document.createElement("span");
        d.className = "set-action-row__desc";
        d.textContent = rowDesc;
        txt.appendChild(t);
        txt.appendChild(d);
        lead.appendChild(txt);
        const arrow = document.createElement("span");
        arrow.className = "set-action-row__cue";
        arrow.setAttribute("aria-hidden", "true");
        arrow.appendChild(createIcon("ico-arrow-right", { size: 15 }));
        btn.appendChild(lead);
        btn.appendChild(arrow);
        btn.addEventListener("click", onClick);
        actionList.appendChild(btn);
      };

      if (authState.authenticated) {
        addActionRow({
          icon: "ico-user",
          title: "Sign out on this device",
          desc: "Keep your orders safe on your account and sign out here.",
          onClick: () => {
            openConfirmSheet({
              title: "Sign out?",
              message: "Your local cart stays on this device, and your orders stay safe in your account.",
              confirmLabel: "Sign out",
              cancelLabel: "Cancel",
              onConfirm: async () => {
                await customerSignOut();
                authState = getCustomerAuthState();
                renderHeader();
                render();
                showToast("Signed out.");
              }
            });
          }
        });
        addActionRow({
          icon: "ico-shield",
          title: "Sign out of all devices",
          desc: "End every active MenuBurger session across all browsers and phones.",
          danger: true,
          onClick: () => {
            openConfirmSheet({
              title: "Sign out of all devices?",
              message: "This ends every active MenuBurger session across all browsers and phones.",
              confirmLabel: "Sign out all devices",
              cancelLabel: "Cancel",
              danger: true,
              onConfirm: async () => {
                await customerSignOutAll();
                authState = getCustomerAuthState();
                renderHeader();
                render();
                showToast("All sessions signed out.");
              }
            });
          }
        });
      }

      addActionRow({
        icon: "ico-trash",
        title: "Clear device data",
        desc: "Reset local cart, branch choice, cached orders, and saved UI preferences on this device.",
        danger: true,
        onClick: () => {
          openConfirmSheet({
            title: "Clear device data?",
            message: "This clears your local browser cart, saved branch choice, cached orders, and theme and motion preferences on this device. Account orders stored on the server are not deleted.",
            confirmLabel: "Clear device data",
            cancelLabel: "Cancel",
            danger: true,
            onConfirm: () => {
              clearAllLocalCustomerData();
              cartStore.clearCart({ keepBranch: false, syncServer: false });
              renderHeader();
              render();
              showToast("Local device data cleared.");
            }
          });
        }
      });

      accountSheet.appendChild(actionList);
      stack.appendChild(accountSheet);

      const helpSheet = document.createElement("section");
      helpSheet.id = "set-help";
      helpSheet.className = "set-sheet";

      const helpHead = document.createElement("div");
      helpHead.className = "set-sheet__head";
      helpHead.appendChild(createIcon("ico-help", { size: 18 }));
      const helpH2 = document.createElement("h2");
      helpH2.className = "set-sheet__title";
      helpH2.textContent = "Branch Info & Policies";
      helpHead.appendChild(helpH2);
      helpSheet.appendChild(helpHead);

      const infoList = document.createElement("dl");
      infoList.className = "set-info-list";
      const infoRows = [
        { k: "Payment", v: "Delivery orders settle in Cash on hand-off. Pick-up orders settle via Pay at the Counter." },
        { k: "Cancellation", v: "Cancel any placed order directly on Order Status before branch confirmation." },
        ...branches.map((b) => ({ k: b.name, v: b.address, phone: b.phone || "" }))
      ];
      for (const row of infoRows) {
        const wrap = document.createElement("div");
        wrap.className = "set-info-row";
        const dt = document.createElement("dt");
        dt.className = "set-info-row__k";
        dt.textContent = row.k;
        const dd = document.createElement("dd");
        dd.className = "set-info-row__v";
        dd.textContent = row.v;
        if (row.phone) {
          dd.appendChild(document.createTextNode(" · "));
          const tel = document.createElement("a");
          tel.className = "set-info-tel";
          tel.href = `tel:${row.phone.replace(/[^\d+]/g, "")}`;
          tel.textContent = row.phone;
          dd.appendChild(tel);
        }
        wrap.appendChild(dt);
        wrap.appendChild(dd);
        infoList.appendChild(wrap);
      }
      helpSheet.appendChild(infoList);

      const quickNav = document.createElement("div");
      quickNav.className = "set-quick-nav";
      for (const [href, label] of [["/", "Home"], ["/order", "Menu"], ["/orders", "My Orders"]]) {
        const a = document.createElement("a");
        a.className = "set-quick-link";
        a.href = href;
        a.textContent = label;
        quickNav.appendChild(a);
      }
      helpSheet.appendChild(quickNav);
      stack.appendChild(helpSheet);

      workspace.appendChild(jump);
      workspace.appendChild(stack);
      root.appendChild(workspace);

      attachScrollSpy();
      revertSplit = revealTextWithSplitType(title, { y: 14, duration: 0.42 });
    };

    renderHeader();
    render();

    const unsubUiPrefs = subscribeUiPrefs(() => {
      if (!disposed) render();
    });

    Promise.all([
      initCustomerAuth().catch(() => getCustomerAuthState()),
      fetchBranches().catch(() => [])
    ]).then(([authRes, branchList]) => {
      if (disposed) return;
      authState = authRes;
      branches = Array.isArray(branchList) ? branchList : [];
      mfaState.enabled = Boolean(authState.customer?.twoFactorEnabled);
      mfaState.recoveryCodesRemaining = Number(authState.customer?.recoveryCodesRemaining) || 0;
      renderHeader();
      render();

      if (authState.authenticated) {
        getCustomerTwoFactorStatus()
          .then((res) => {
            if (disposed || !res?.ok) return;
            mfaState.enabled = Boolean(res.enabled);
            mfaState.recoveryCodesRemaining = Number(res.recoveryCodesRemaining) || 0;
            if (typeof res.hasPassword === "boolean") {
              mfaState.hasPassword = res.hasPassword;
            }
            render();
          })
          .catch(() => {});
      }
    });

    return () => {
      disposed = true;
      unsubUiPrefs();
      closeActiveMfaSheet();
      disconnectSpy();
      revertSplit();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
