import { formatPeso, PASSWORD_MIN_LENGTH } from "/shared/config.js";
import { ORDER_STATUS_LABELS } from "/shared/statusFlow.js";
import {
  attachAutoCapitalizeNameInput,
  formatCustomerName,
  validateCustomerProfile,
  validatePasswordPolicy
} from "/shared/validation.js";
import { fetchBranches } from "/scripts/core/api.js";
import { getCartStore, getSelectedBranchId } from "/scripts/core/cart-store.js";
import {
  customerResetPassword,
  customerSignOut,
  customerSignOutAll,
  fetchCustomerOrders,
  fetchCustomerProfile,
  getCachedCustomerOrders,
  getCustomerAuthState,
  initCustomerAuth,
  updateCustomerProfile
} from "/scripts/core/customer-auth.js";
import { createIcon, createSpotIllustration, ensureIconSprite } from "/scripts/core/icons.js";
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
  showToast
} from "/scripts/core/ui-shell.js";

function getInitials(name) {
  const parts = String(name || "MB").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "MB";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDate(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric" }).format(dt);
  } catch {
    return dt.toLocaleDateString();
  }
}

registerPageController("account", {
  mount(container) {
    ensureIconSprite();
    ensureLiveAnnouncer();
    const headerHost = container.querySelector("#account-header-host");
    const root = container.querySelector("#account-root");
    const cartStore = getCartStore();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();

    let disposed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let detachNameAutoCap = () => {};
    let detachFieldBindings = [];
    let customer = null;
    let orders = getCachedCustomerOrders();
    let branches = [];

    const clearFieldBindings = () => {
      for (const fn of detachFieldBindings) {
        try {
          fn();
        } catch {}
      }
      detachFieldBindings = [];
    };

    const renderHeader = () => {
      detachHeader();
      const selectedId = getSelectedBranchId() || customer?.preferredBranchId || "";
      const activeBranch = branches.find((b) => b.id === selectedId) || null;
      detachHeader = mountCustomerHeader(headerHost, {
        activeRoute: "account",
        branch: activeBranch,
        branches,
        cartStore,
        onBranchSwitched: (next) => {
          renderHeader();
          showToast(`Switched branch to ${next.name}.`);
        }
      });
    };

    renderHeader();
    fetchBranches()
      .then((list) => {
        if (disposed) return;
        branches = Array.isArray(list) ? list : [];
        renderHeader();
      })
      .catch(() => {});

    const renderGuestView = () => {
      if (disposed || !root) return;
      revertSplit();
      detachNameAutoCap();
      detachNameAutoCap = () => {};
      clearFieldBindings();
      root.textContent = "";

      const card = document.createElement("section");
      card.className = "mb-empty-card";
      card.appendChild(createSpotIllustration("pickup-bag"));

      const title = document.createElement("h1");
      title.className = "mb-empty-card__title";
      title.textContent = "Your MenuBurger Account";

      const copy = document.createElement("p");
      copy.className = "mb-empty-card__copy";
      copy.textContent = "Sign in or create a free account to save your delivery details, keep your tray synced, and check past orders from any device.";

      const actions = document.createElement("div");
      actions.className = "acct-guest-actions";

      const loginBtn = document.createElement("a");
      loginBtn.className = "mb-btn mb-btn--primary";
      loginBtn.href = "/login";
      loginBtn.textContent = "Sign in";

      const signupBtn = document.createElement("a");
      signupBtn.className = "mb-btn mb-btn--accent";
      signupBtn.href = "/signup";
      signupBtn.textContent = "Create account";

      const settingsBtn = document.createElement("a");
      settingsBtn.className = "mb-btn mb-btn--secondary";
      settingsBtn.href = "/settings";
      settingsBtn.appendChild(createIcon("ico-settings", { size: 17 }));
      const sLbl = document.createElement("span");
      sLbl.textContent = "Settings";
      settingsBtn.appendChild(sLbl);

      actions.appendChild(loginBtn);
      actions.appendChild(signupBtn);
      actions.appendChild(settingsBtn);

      card.appendChild(title);
      card.appendChild(copy);
      card.appendChild(actions);
      root.appendChild(card);

      revertSplit = revealTextWithSplitType(title, { y: 18, duration: 0.48 });
    };

    const renderAccountView = () => {
      if (disposed || !root || !customer) return;
      revertSplit();
      detachNameAutoCap();
      detachNameAutoCap = () => {};
      clearFieldBindings();
      root.textContent = "";

      const displayName = formatCustomerName(customer.fullName || "");

      const hero = document.createElement("section");
      hero.className = "acct-hero";
      hero.setAttribute("data-enter", "");

      const idWrap = document.createElement("div");
      idWrap.className = "acct-hero__id";

      const avatar = document.createElement("div");
      avatar.className = "acct-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.appendChild(createIcon("icon-mb-symbol-amber", { size: 32 }));
      const initBadge = document.createElement("span");
      initBadge.className = "acct-avatar__initials";
      initBadge.textContent = getInitials(displayName);
      avatar.appendChild(initBadge);

      const meta = document.createElement("div");
      meta.className = "acct-hero__meta";

      const kicker = document.createElement("span");
      kicker.className = "mb-ribbon";
      kicker.textContent = customer.createdAt
        ? `MEMBER SINCE ${formatDate(customer.createdAt).toUpperCase()}`
        : "MENUBURGER MEMBER";

      const nameEl = document.createElement("h1");
      nameEl.className = "acct-hero__name";
      nameEl.textContent = displayName;

      const emailEl = document.createElement("div");
      emailEl.className = "acct-hero__email";
      emailEl.textContent = customer.email;

      meta.appendChild(kicker);
      meta.appendChild(nameEl);
      meta.appendChild(emailEl);
      idWrap.appendChild(avatar);
      idWrap.appendChild(meta);

      const heroActions = document.createElement("div");
      heroActions.className = "acct-hero__actions";

      const settingsLink = document.createElement("a");
      settingsLink.className = "mb-btn mb-btn--secondary";
      settingsLink.href = "/settings";
      settingsLink.appendChild(createIcon("ico-settings", { size: 17 }));
      const setLbl = document.createElement("span");
      setLbl.textContent = "Settings";
      settingsLink.appendChild(setLbl);

      const logoutBtn = document.createElement("button");
      logoutBtn.type = "button";
      logoutBtn.className = "mb-btn mb-btn--primary";
      logoutBtn.appendChild(createIcon("ico-logout", { size: 17 }));
      const outLbl = document.createElement("span");
      outLbl.textContent = "Sign out";
      logoutBtn.appendChild(outLbl);
      logoutBtn.addEventListener("click", () => {
        openConfirmSheet({
          title: "Sign out of MenuBurger?",
          message: "Your current cart will remain on this device, and your order history stays saved on your account.",
          confirmLabel: "Sign out",
          cancelLabel: "Stay signed in",
          onConfirm: async () => {
            await customerSignOut();
            showToast("Signed out. Your cart is still safe on this device.");
            customer = null;
            orders = [];
            renderGuestView();
          }
        });
      });

      heroActions.appendChild(settingsLink);
      heroActions.appendChild(logoutBtn);
      hero.appendChild(idWrap);
      hero.appendChild(heroActions);
      root.appendChild(hero);

      const activeCount = orders.filter((o) => o.status !== "completed" && o.status !== "cancelled").length;
      const completedCount = orders.filter((o) => o.status === "completed").length;

      const stats = document.createElement("section");
      stats.className = "acct-stats";
      stats.setAttribute("aria-label", "Account overview");
      const statCards = [
        { label: "Active Orders", value: String(activeCount) },
        { label: "Completed Orders", value: String(completedCount) },
        { label: "Total Orders", value: String(orders.length) }
      ];
      for (const s of statCards) {
        const box = document.createElement("div");
        box.className = "acct-stat";
        const l = document.createElement("span");
        l.className = "acct-stat__label";
        l.textContent = s.label;
        const v = document.createElement("span");
        v.className = "acct-stat__value";
        v.textContent = s.value;
        box.appendChild(l);
        box.appendChild(v);
        stats.appendChild(box);
      }
      root.appendChild(stats);

      const grid = document.createElement("div");
      grid.className = "acct-grid";

      const leftCol = document.createElement("div");
      leftCol.className = "acct-col";

      const profilePanel = document.createElement("section");
      profilePanel.className = "acct-panel";
      const profHead = document.createElement("div");
      profHead.className = "acct-panel__head";
      const profTitle = document.createElement("h2");
      profTitle.className = "acct-panel__title";
      profTitle.appendChild(createIcon("ico-edit", { size: 19 }));
      const profSpan = document.createElement("span");
      profSpan.textContent = "Profile & Delivery Details";
      profTitle.appendChild(profSpan);
      profHead.appendChild(profTitle);
      profilePanel.appendChild(profHead);

      const profForm = document.createElement("form");
      profForm.className = "acct-form";
      profForm.noValidate = true;
      profForm.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && e.target?.tagName !== "TEXTAREA" && (e.isComposing || e.keyCode === 229)) {
          e.preventDefault();
        }
      });

      const makeField = ({
        id,
        name = "",
        label,
        type = "text",
        value = "",
        placeholder = "",
        autocomplete = "",
        multiline = false,
        maxLength = 120
      }) => {
        const wrap = document.createElement("div");
        wrap.className = "acct-field";
        const lbl = document.createElement("label");
        lbl.className = "acct-label";
        lbl.htmlFor = id;
        lbl.textContent = label;
        const input = document.createElement(multiline ? "textarea" : "input");
        input.id = id;
        if (name) input.name = name;
        if (!multiline) input.type = type;
        if (autocomplete) input.autocomplete = autocomplete;
        input.className = multiline ? "acct-textarea" : "acct-input";
        input.value = value || "";
        input.placeholder = placeholder;
        input.maxLength = maxLength;
        const err = document.createElement("div");
        err.id = `${id}-err`;
        err.className = "mb-field-error";
        if (name) err.dataset.error = name;
        err.hidden = true;
        wrap.appendChild(lbl);
        wrap.appendChild(input);
        wrap.appendChild(err);
        return { wrap, input, err };
      };

      const fName = makeField({
        id: "acct-full-name",
        name: "fullName",
        label: "Full name",
        value: displayName,
        placeholder: "JAMES BOND",
        autocomplete: "name",
        maxLength: 40
      });
      detachNameAutoCap = attachAutoCapitalizeNameInput(fName.input);
      const fPhone = makeField({
        id: "acct-contact",
        name: "contactNumber",
        label: "Philippine mobile number",
        type: "tel",
        value: customer.contactNumber,
        placeholder: "09171234567",
        autocomplete: "tel",
        maxLength: 20
      });
      const fAddr = makeField({
        id: "acct-address",
        name: "defaultDeliveryAddress",
        label: "Default delivery address (optional)",
        value: customer.defaultDeliveryAddress || "",
        placeholder: "House/unit number, street, barangay, city",
        autocomplete: "street-address",
        multiline: true,
        maxLength: 240
      });
      const fLandmark = makeField({
        id: "acct-landmark",
        name: "defaultDeliveryLandmark",
        label: "Default delivery landmark (optional)",
        value: customer.defaultDeliveryLandmark || "",
        placeholder: "Gate color, nearby corner, or instructions",
        maxLength: 120
      });

      const profSummaryHost = document.createElement("div");
      profSummaryHost.hidden = true;
      profForm.appendChild(profSummaryHost);

      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "mb-btn mb-btn--primary";
      saveBtn.textContent = "Save profile changes";

      profForm.appendChild(fName.wrap);
      profForm.appendChild(fPhone.wrap);
      profForm.appendChild(fAddr.wrap);
      profForm.appendChild(fLandmark.wrap);
      profForm.appendChild(saveBtn);

      const profileFieldLabels = {
        fullName: "Full name",
        contactNumber: "Mobile number",
        defaultDeliveryAddress: "Default delivery address",
        defaultDeliveryLandmark: "Default delivery landmark"
      };
      const fieldsMap = {
        fullName: fName,
        contactNumber: fPhone,
        defaultDeliveryAddress: fAddr,
        defaultDeliveryLandmark: fLandmark
      };

      for (const [key, fieldObj] of Object.entries(fieldsMap)) {
        detachFieldBindings.push(
          bindAccessibleFieldValidation(fieldObj.input, fieldObj.err, (val) => {
            const res = validateCustomerProfile({ [key]: val });
            return res.valid ? { valid: true } : res.errors[key] || "Check this field.";
          })
        );
      }

      profForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearFormErrorSummary(profSummaryHost);
        for (const f of Object.values(fieldsMap)) {
          clearFieldError(f.input, f.err);
        }

        const payload = {
          fullName: fName.input.value,
          contactNumber: fPhone.input.value,
          defaultDeliveryAddress: fAddr.input.value,
          defaultDeliveryLandmark: fLandmark.input.value
        };
        const check = validateCustomerProfile(payload);
        if (!check.valid) {
          const summaryEntries = [];
          for (const [k, msg] of Object.entries(check.errors)) {
            if (fieldsMap[k]) {
              setFieldError(fieldsMap[k].input, fieldsMap[k].err, msg, { shake: true });
              summaryEntries.push({
                inputEl: fieldsMap[k].input,
                label: profileFieldLabels[k] || "",
                message: msg
              });
            }
          }
          showFormErrorSummary(profSummaryHost, summaryEntries, {
            firstInputEl: fieldsMap[check.firstErrorField]?.input || null,
            title: "Check your profile details"
          });
          announceFormMessage(summaryEntries.map((item) => (item.label ? `${item.label}: ${item.message}` : item.message)).join(" "));
          return;
        }

        saveBtn.disabled = true;
        saveBtn.textContent = "Saving...";
        try {
          const res = await updateCustomerProfile(check.normalized);
          if (disposed) return;
          if (res?.customer) customer = res.customer;
          showToast("Profile updated.");
          renderAccountView();
        } catch (err) {
          if (disposed) return;
          const serverErrs = err?.payload?.errors;
          if (serverErrs && typeof serverErrs === "object") {
            const summaryEntries = [];
            for (const [k, msg] of Object.entries(serverErrs)) {
              if (fieldsMap[k]) {
                setFieldError(fieldsMap[k].input, fieldsMap[k].err, msg, { shake: true });
                summaryEntries.push({
                  inputEl: fieldsMap[k].input,
                  label: profileFieldLabels[k] || "",
                  message: msg
                });
              }
            }
            if (summaryEntries.length > 0) {
              showFormErrorSummary(profSummaryHost, summaryEntries, {
                firstInputEl: fieldsMap[err.payload.firstErrorField]?.input || summaryEntries[0].inputEl,
                title: "Check your profile details"
              });
              announceFormMessage(summaryEntries.map((item) => (item.label ? `${item.label}: ${item.message}` : item.message)).join(" "));
              return;
            }
          }
          const msg = err?.message || "Could not save profile.";
          showFormErrorSummary(profSummaryHost, [{ message: msg }], { title: "Could not save profile" });
          announceFormMessage(msg);
          showToast(msg);
        } finally {
          if (!disposed) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Save profile changes";
          }
        }
      });

      profilePanel.appendChild(profForm);
      leftCol.appendChild(profilePanel);

      const hasPassword = customer.hasPassword !== false;
      const secPanel = document.createElement("section");
      secPanel.className = "acct-panel";
      const secHead = document.createElement("div");
      secHead.className = "acct-panel__head";
      const secTitle = document.createElement("h2");
      secTitle.className = "acct-panel__title";
      secTitle.appendChild(createIcon("ico-lock", { size: 19 }));
      const secSpan = document.createElement("span");
      secSpan.textContent = hasPassword ? "Change Password" : "Set Password";
      secTitle.appendChild(secSpan);
      secHead.appendChild(secTitle);
      secPanel.appendChild(secHead);

      const pwForm = document.createElement("form");
      pwForm.className = "acct-form";
      pwForm.noValidate = true;
      pwForm.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && e.target?.tagName !== "TEXTAREA" && (e.isComposing || e.keyCode === 229)) {
          e.preventDefault();
        }
      });

      const pwSummaryHost = document.createElement("div");
      pwSummaryHost.hidden = true;
      pwForm.appendChild(pwSummaryHost);

      const fCurPw = hasPassword
        ? makeField({
            id: "acct-cur-pw",
            name: "currentPassword",
            label: "Current password",
            type: "password",
            autocomplete: "current-password",
            maxLength: 128
          })
        : null;
      const fNewPw = makeField({
        id: "acct-new-pw",
        name: "newPassword",
        label: `New password (${PASSWORD_MIN_LENGTH}+ chars, upper, lower, number, symbol)`,
        type: "password",
        autocomplete: "new-password",
        maxLength: 128
      });
      const fConfPw = makeField({
        id: "acct-conf-pw",
        name: "confirmPassword",
        label: "Confirm new password",
        type: "password",
        autocomplete: "new-password",
        maxLength: 128
      });
      const pwBtn = document.createElement("button");
      pwBtn.type = "submit";
      pwBtn.className = "mb-btn mb-btn--secondary";
      pwBtn.textContent = hasPassword ? "Update password" : "Set password";

      if (fCurPw) {
        pwForm.appendChild(fCurPw.wrap);
        detachFieldBindings.push(
          bindAccessibleFieldValidation(fCurPw.input, fCurPw.err, (val) =>
            val ? { valid: true } : "Enter your current password."
          )
        );
      }
      pwForm.appendChild(fNewPw.wrap);
      pwForm.appendChild(fConfPw.wrap);
      pwForm.appendChild(pwBtn);

      detachFieldBindings.push(
        bindAccessibleFieldValidation(fNewPw.input, fNewPw.err, (val) => validatePasswordPolicy(val)),
        bindAccessibleFieldValidation(fConfPw.input, fConfPw.err, (val) =>
          !val
            ? "Confirm your new password."
            : val !== fNewPw.input.value
              ? "New passwords do not match."
              : { valid: true }
        )
      );

      pwForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearFormErrorSummary(pwSummaryHost);
        const pwFields = fCurPw ? [fCurPw, fNewPw, fConfPw] : [fNewPw, fConfPw];
        for (const f of pwFields) {
          clearFieldError(f.input, f.err);
        }

        const errs = [];
        if (fCurPw && !fCurPw.input.value) {
          errs.push({ inputEl: fCurPw.input, errEl: fCurPw.err, label: "Current password", message: "Enter your current password." });
        }
        const check = validatePasswordPolicy(fNewPw.input.value);
        if (!check.valid) {
          errs.push({ inputEl: fNewPw.input, errEl: fNewPw.err, label: "New password", message: check.error });
        }
        if (fNewPw.input.value !== fConfPw.input.value) {
          errs.push({ inputEl: fConfPw.input, errEl: fConfPw.err, label: "Confirm password", message: "New passwords do not match." });
        }
        if (errs.length > 0) {
          for (const item of errs) {
            setFieldError(item.inputEl, item.errEl, item.message, { shake: true });
          }
          showFormErrorSummary(pwSummaryHost, errs, {
            firstInputEl: errs[0].inputEl,
            title: "Check your password fields"
          });
          announceFormMessage(errs.map((item) => `${item.label}: ${item.message}`).join(" "));
          return;
        }

        pwBtn.disabled = true;
        pwBtn.textContent = "Updating...";
        try {
          const pwPayload = { newPassword: fNewPw.input.value };
          if (fCurPw) pwPayload.currentPassword = fCurPw.input.value;
          const res = await customerResetPassword(pwPayload);
          if (disposed) return;
          if (fCurPw) fCurPw.input.value = "";
          fNewPw.input.value = "";
          fConfPw.input.value = "";
          showToast(res?.message || "Password updated.");
          if (res?.reauthRequired) {
            customer = null;
            orders = [];
            renderGuestView();
            return;
          }
          if (!hasPassword && customer) {
            customer = { ...customer, hasPassword: true };
            renderAccountView();
          }
        } catch (err) {
          if (disposed) return;
          const msg = err?.message || "Could not update password.";
          const isCurPw = err?.payload?.reason === "wrong-current-password" && fCurPw;
          const target = isCurPw ? fCurPw : fNewPw;
          const targetLabel = isCurPw ? "Current password" : "New password";
          setFieldError(target.input, target.err, msg, { shake: true });
          showFormErrorSummary(pwSummaryHost, [{ inputEl: target.input, label: targetLabel, message: msg }], {
            firstInputEl: target.input,
            title: "Could not update password"
          });
          announceFormMessage(msg);
        } finally {
          if (!disposed) {
            pwBtn.disabled = false;
            pwBtn.textContent = hasPassword ? "Update password" : "Set password";
          }
        }
      });

      secPanel.appendChild(pwForm);

      const signOutAllWrap = document.createElement("div");
      signOutAllWrap.className = "acct-session-box";
      const signOutAllCopy = document.createElement("p");
      signOutAllCopy.className = "acct-session-box__copy";
      signOutAllCopy.textContent = "Signed in on another phone or browser? Revoke all active customer sessions immediately.";
      const signOutAllBtn = document.createElement("button");
      signOutAllBtn.type = "button";
      signOutAllBtn.className = "mb-btn mb-btn--danger";
      signOutAllBtn.textContent = "Sign out all devices";
      signOutAllBtn.addEventListener("click", () => {
        openConfirmSheet({
          title: "Sign out of all devices?",
          message: "Every active MenuBurger session on this and other devices will be revoked immediately.",
          confirmLabel: "Sign out all devices",
          cancelLabel: "Cancel",
          danger: true,
          onConfirm: async () => {
            await customerSignOutAll();
            showToast("All customer sessions revoked.");
            customer = null;
            orders = [];
            renderGuestView();
          }
        });
      });
      signOutAllWrap.appendChild(signOutAllCopy);
      signOutAllWrap.appendChild(signOutAllBtn);
      secPanel.appendChild(signOutAllWrap);

      leftCol.appendChild(secPanel);

      const rightCol = document.createElement("div");
      rightCol.className = "acct-col";

      const ordersPanel = document.createElement("section");
      ordersPanel.className = "acct-panel";
      const ordHead = document.createElement("div");
      ordHead.className = "acct-panel__head";
      const ordTitle = document.createElement("h2");
      ordTitle.className = "acct-panel__title";
      ordTitle.appendChild(createIcon("ico-orders", { size: 19 }));
      const ordSpan = document.createElement("span");
      ordSpan.textContent = "Recent Orders";
      ordTitle.appendChild(ordSpan);
      const allLink = document.createElement("a");
      allLink.className = "mb-btn mb-btn--ghost";
      allLink.href = "/orders";
      allLink.textContent = "View all";
      ordHead.appendChild(ordTitle);
      ordHead.appendChild(allLink);
      ordersPanel.appendChild(ordHead);

      if (orders.length === 0) {
        const emptyCopy = document.createElement("p");
        emptyCopy.className = "mb-confirm-copy";
        emptyCopy.textContent = "No orders on this account yet. Head to the menu to place your first order.";
        const menuLink = document.createElement("a");
        menuLink.className = "mb-btn mb-btn--accent";
        menuLink.href = "/order";
        menuLink.textContent = "Explore Menu";
        ordersPanel.appendChild(emptyCopy);
        ordersPanel.appendChild(menuLink);
      } else {
        const list = document.createElement("div");
        list.className = "acct-order-list";
        for (const ord of orders.slice(0, 6)) {
          const row = document.createElement("a");
          row.className = "acct-order-row";
          row.href = `/order-status?order=${encodeURIComponent(ord.orderNumber)}`;

          const l = document.createElement("div");
          l.className = "acct-order-row__left";
          const num = document.createElement("span");
          num.className = "acct-order-row__num";
          num.textContent = ord.orderNumber;
          const m = document.createElement("span");
          m.className = "acct-order-row__meta";
          const bName = ord.branchName || ord.branch?.name || "MenuBurger";
          const stLbl = ORDER_STATUS_LABELS[ord.status] || ord.status;
          m.textContent = `${bName} · ${stLbl}`;
          l.appendChild(num);
          l.appendChild(m);

          const r = document.createElement("div");
          r.className = "acct-order-row__right";
          const tot = document.createElement("span");
          tot.className = "acct-order-row__total";
          tot.textContent = formatPeso(ord.totalPhp ?? ord.totals?.total ?? 0);
          r.appendChild(tot);
          r.appendChild(createIcon("ico-arrow-right", { size: 16 }));

          row.appendChild(l);
          row.appendChild(r);
          list.appendChild(row);
        }
        ordersPanel.appendChild(list);
      }

      rightCol.appendChild(ordersPanel);

      grid.appendChild(leftCol);
      grid.appendChild(rightCol);
      root.appendChild(grid);

      revertSplit = revealTextWithSplitType(nameEl, { y: 16, duration: 0.48 });
    };

    const buildAccountSig = (cust, ordList) => {
      if (!cust) return "guest";
      try {
        return JSON.stringify({
          id: cust.id,
          fullName: cust.fullName,
          email: cust.email,
          contactNumber: cust.contactNumber,
          defaultDeliveryAddress: cust.defaultDeliveryAddress,
          defaultDeliveryLandmark: cust.defaultDeliveryLandmark,
          preferredBranchId: cust.preferredBranchId,
          preferredServiceMode: cust.preferredServiceMode,
          hasPassword: cust.hasPassword,
          emailVerified: cust.emailVerified,
          orders: (Array.isArray(ordList) ? ordList : []).slice(0, 6).map((o) => [
            o.orderNumber,
            o.status,
            o.totalPhp ?? o.totals?.total ?? 0
          ])
        });
      } catch {
        return String(Date.now());
      }
    };

    let lastRenderedSig = "";
    const initialAuth = getCustomerAuthState();
    if (initialAuth.authenticated && initialAuth.customer) {
      customer = initialAuth.customer;
      lastRenderedSig = buildAccountSig(customer, orders);
      renderAccountView();
    } else if (initialAuth.initialized && !initialAuth.authenticated) {
      lastRenderedSig = "guest";
      renderGuestView();
    }

    (async () => {
      const auth = await initCustomerAuth().catch(() => getCustomerAuthState());
      if (disposed) return;
      if (!auth?.authenticated) {
        if (lastRenderedSig !== "guest") {
          customer = null;
          lastRenderedSig = "guest";
          renderGuestView();
        }
        return;
      }
      customer = auth.customer;
      const authSig = buildAccountSig(customer, orders);
      if (authSig !== lastRenderedSig) {
        lastRenderedSig = authSig;
        renderAccountView();
      }
      const [profRes, ordRes] = await Promise.all([
        fetchCustomerProfile().catch(() => null),
        fetchCustomerOrders().catch(() => null)
      ]);
      if (disposed) return;
      if (profRes?.customer) customer = profRes.customer;
      if (Array.isArray(ordRes?.orders)) orders = ordRes.orders;
      const nextSig = buildAccountSig(customer, orders);
      if (nextSig !== lastRenderedSig) {
        lastRenderedSig = nextSig;
        renderAccountView();
      }
    })();

    return () => {
      disposed = true;
      revertSplit();
      detachNameAutoCap();
      clearFieldBindings();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
