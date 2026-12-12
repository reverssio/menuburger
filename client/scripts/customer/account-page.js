import { formatPeso, PASSWORD_MIN_LENGTH } from "/shared/config.js";
import { ORDER_STATUS_LABELS } from "/shared/statusFlow.js";
import { validateCustomerProfile, validatePasswordPolicy } from "/shared/validation.js";
import { fetchBranches } from "/scripts/core/api.js";
import { getCartStore, getSelectedBranchId } from "/scripts/core/cart-store.js";
import {
  customerResetPassword,
  customerSignOut,
  customerSignOutAll,
  fetchCustomerOrders,
  fetchCustomerProfile,
  getCachedCustomerOrders,
  initCustomerAuth,
  updateCustomerProfile
} from "/scripts/core/customer-auth.js";
import { createIcon, createSpotIllustration, ensureIconSprite } from "/scripts/core/icons.js";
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
  async mount(container) {
    ensureIconSprite();
    const headerHost = container.querySelector("#account-header-host");
    const root = container.querySelector("#account-root");
    const cartStore = getCartStore();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();

    let disposed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let customer = null;
    let orders = getCachedCustomerOrders();
    let branches = [];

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
      root.textContent = "";

      const card = document.createElement("section");
      card.className = "mb-empty-card";
      card.appendChild(createSpotIllustration("pickup-bag"));

      const title = document.createElement("h1");
      title.className = "mb-empty-card__title";
      title.textContent = "Your MenuBurger Account";

      const copy = document.createElement("p");
      copy.className = "mb-empty-card__copy";
      copy.textContent = "Sign in or create a free customer account to save your profile, keep your cart synced, and view every order across refreshes and devices.";

      const actions = document.createElement("div");
      actions.className = "acct-guest-actions";

      const loginBtn = document.createElement("a");
      loginBtn.className = "mb-btn mb-btn--primary";
      loginBtn.href = "/login?next=/account";
      loginBtn.textContent = "Sign in";

      const signupBtn = document.createElement("a");
      signupBtn.className = "mb-btn mb-btn--accent";
      signupBtn.href = "/signup?next=/account";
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
      root.textContent = "";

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
      initBadge.textContent = getInitials(customer.fullName);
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
      nameEl.textContent = customer.fullName;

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

      const makeField = ({ id, label, type = "text", value = "", placeholder = "", multiline = false, maxLength = 120 }) => {
        const wrap = document.createElement("div");
        wrap.className = "acct-field";
        const lbl = document.createElement("label");
        lbl.className = "acct-label";
        lbl.htmlFor = id;
        lbl.textContent = label;
        const input = document.createElement(multiline ? "textarea" : "input");
        input.id = id;
        if (!multiline) input.type = type;
        input.className = multiline ? "acct-textarea" : "acct-input";
        input.value = value || "";
        input.placeholder = placeholder;
        input.maxLength = maxLength;
        const err = document.createElement("div");
        err.className = "mb-field-error";
        err.hidden = true;
        wrap.appendChild(lbl);
        wrap.appendChild(input);
        wrap.appendChild(err);
        return { wrap, input, err };
      };

      const fName = makeField({ id: "acct-full-name", label: "Full name", value: customer.fullName, maxLength: 40 });
      const fPhone = makeField({
        id: "acct-contact",
        label: "Philippine mobile number",
        type: "tel",
        value: customer.contactNumber,
        placeholder: "09171234567",
        maxLength: 20
      });
      const fAddr = makeField({
        id: "acct-address",
        label: "Default delivery address (optional)",
        value: customer.defaultDeliveryAddress || "",
        placeholder: "House/unit number, street, barangay, city",
        multiline: true,
        maxLength: 240
      });
      const fLandmark = makeField({
        id: "acct-landmark",
        label: "Default delivery landmark (optional)",
        value: customer.defaultDeliveryLandmark || "",
        placeholder: "Gate color, nearby corner, or instructions",
        maxLength: 120
      });

      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "mb-btn mb-btn--primary";
      saveBtn.textContent = "Save profile changes";

      profForm.appendChild(fName.wrap);
      profForm.appendChild(fPhone.wrap);
      profForm.appendChild(fAddr.wrap);
      profForm.appendChild(fLandmark.wrap);
      profForm.appendChild(saveBtn);

      profForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fieldsMap = {
          fullName: fName,
          contactNumber: fPhone,
          defaultDeliveryAddress: fAddr,
          defaultDeliveryLandmark: fLandmark
        };
        for (const f of Object.values(fieldsMap)) {
          f.err.hidden = true;
          f.err.textContent = "";
          f.input.classList.remove("mb-input-error");
        }

        const payload = {
          fullName: fName.input.value,
          contactNumber: fPhone.input.value,
          defaultDeliveryAddress: fAddr.input.value,
          defaultDeliveryLandmark: fLandmark.input.value
        };
        const check = validateCustomerProfile(payload);
        if (!check.valid) {
          for (const [k, msg] of Object.entries(check.errors)) {
            if (fieldsMap[k]) {
              fieldsMap[k].err.textContent = msg;
              fieldsMap[k].err.hidden = false;
              fieldsMap[k].input.classList.add("mb-input-error");
            }
          }
          fieldsMap[check.firstErrorField]?.input.focus();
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
          showToast(err?.message || "Could not save profile.");
        } finally {
          if (!disposed) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Save profile changes";
          }
        }
      });

      profilePanel.appendChild(profForm);
      leftCol.appendChild(profilePanel);

      const secPanel = document.createElement("section");
      secPanel.className = "acct-panel";
      const secHead = document.createElement("div");
      secHead.className = "acct-panel__head";
      const secTitle = document.createElement("h2");
      secTitle.className = "acct-panel__title";
      secTitle.appendChild(createIcon("ico-lock", { size: 19 }));
      const secSpan = document.createElement("span");
      secSpan.textContent = "Change Password";
      secTitle.appendChild(secSpan);
      secHead.appendChild(secTitle);
      secPanel.appendChild(secHead);

      const pwForm = document.createElement("form");
      pwForm.className = "acct-form";
      pwForm.noValidate = true;

      const fCurPw = makeField({ id: "acct-cur-pw", label: "Current password", type: "password", maxLength: 128 });
      const fNewPw = makeField({
        id: "acct-new-pw",
        label: `New password (${PASSWORD_MIN_LENGTH}+ chars, upper, lower, number, symbol)`,
        type: "password",
        maxLength: 128
      });
      const fConfPw = makeField({ id: "acct-conf-pw", label: "Confirm new password", type: "password", maxLength: 128 });
      const pwBtn = document.createElement("button");
      pwBtn.type = "submit";
      pwBtn.className = "mb-btn mb-btn--secondary";
      pwBtn.textContent = "Update password";

      pwForm.appendChild(fCurPw.wrap);
      pwForm.appendChild(fNewPw.wrap);
      pwForm.appendChild(fConfPw.wrap);
      pwForm.appendChild(pwBtn);

      pwForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        for (const f of [fCurPw, fNewPw, fConfPw]) {
          f.err.hidden = true;
          f.err.textContent = "";
          f.input.classList.remove("mb-input-error");
        }
        if (!fCurPw.input.value) {
          fCurPw.err.textContent = "Enter your current password.";
          fCurPw.err.hidden = false;
          fCurPw.input.classList.add("mb-input-error");
          fCurPw.input.focus();
          return;
        }
        const check = validatePasswordPolicy(fNewPw.input.value);
        if (!check.valid) {
          fNewPw.err.textContent = check.error;
          fNewPw.err.hidden = false;
          fNewPw.input.classList.add("mb-input-error");
          fNewPw.input.focus();
          return;
        }
        if (fNewPw.input.value !== fConfPw.input.value) {
          fConfPw.err.textContent = "New passwords do not match.";
          fConfPw.err.hidden = false;
          fConfPw.input.classList.add("mb-input-error");
          fConfPw.input.focus();
          return;
        }
        pwBtn.disabled = true;
        pwBtn.textContent = "Updating...";
        try {
          await customerResetPassword({
            currentPassword: fCurPw.input.value,
            newPassword: fNewPw.input.value
          });
          if (disposed) return;
          fCurPw.input.value = "";
          fNewPw.input.value = "";
          fConfPw.input.value = "";
          showToast("Password updated.");
        } catch (err) {
          if (disposed) return;
          fNewPw.err.textContent = err?.message || "Could not update password.";
          fNewPw.err.hidden = false;
          fNewPw.input.classList.add("mb-input-error");
        } finally {
          if (!disposed) {
            pwBtn.disabled = false;
            pwBtn.textContent = "Update password";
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
        emptyCopy.textContent = "No orders placed on your account yet. Explore the menu to start your first stack.";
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

    const auth = await initCustomerAuth();
    if (disposed) return () => {};
    if (!auth.authenticated) {
      renderGuestView();
    } else {
      customer = auth.customer;
      renderAccountView();
      Promise.all([
        fetchCustomerProfile().catch(() => null),
        fetchCustomerOrders().catch(() => null)
      ]).then(([profRes, ordRes]) => {
        if (disposed) return;
        if (profRes?.customer) customer = profRes.customer;
        if (Array.isArray(ordRes?.orders)) orders = ordRes.orders;
        renderAccountView();
      });
    }

    return () => {
      disposed = true;
      revertSplit();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
