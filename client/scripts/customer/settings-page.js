import { ORDER_TYPE_DELIVERY, ORDER_TYPE_PICKUP } from "/shared/config.js";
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
  showToast
} from "/scripts/core/ui-shell.js";

registerPageController("settings", {
  async mount(container) {
    ensureIconSprite();
    ensureLiveAnnouncer();
    const headerHost = container.querySelector("#settings-header-host");
    const root = container.querySelector("#settings-root");
    const cartStore = getCartStore();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();

    let disposed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let detachFieldBindings = [];
    let branches = [];
    let authState = getCustomerAuthState();
    let mfaResendTimerId = 0;
    let activeMfaResendBtn = null;
    let mfaState = {
      enabled: Boolean(authState.customer?.twoFactorEnabled),
      recoveryCodesRemaining: Number(authState.customer?.recoveryCodesRemaining) || 0,
      hasPassword: authState.customer?.hasPassword !== false,
      step: "idle",
      maskedEmail: "",
      useRecovery: false,
      recoveryCodes: [],
      resendReadyAtMs: 0,
      notice: ""
    };

    const clearFieldBindings = () => {
      for (const fn of detachFieldBindings) {
        try {
          fn();
        } catch {}
      }
      detachFieldBindings = [];
    };

    const stopMfaResendTimer = () => {
      if (mfaResendTimerId) {
        clearInterval(mfaResendTimerId);
        mfaResendTimerId = 0;
      }
      activeMfaResendBtn = null;
    };

    const syncMfaResendBtn = () => {
      if (!activeMfaResendBtn) return;
      const rem = Math.max(0, Math.ceil((mfaState.resendReadyAtMs - Date.now()) / 1000));
      if (rem > 0) {
        activeMfaResendBtn.disabled = true;
        activeMfaResendBtn.textContent = `Resend code (${rem}s)`;
      } else {
        activeMfaResendBtn.disabled = false;
        activeMfaResendBtn.textContent = "Resend code";
        if (mfaResendTimerId) {
          clearInterval(mfaResendTimerId);
          mfaResendTimerId = 0;
        }
      }
    };

    const startMfaResendTimer = (seconds = 60) => {
      const sec = Math.max(1, Math.trunc(Number(seconds) || 60));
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

    const render = () => {
      if (disposed || !root) return;
      revertSplit();
      clearFieldBindings();
      activeMfaResendBtn = null;
      if (!authState.authenticated) {
        stopMfaResendTimer();
        mfaState.enabled = false;
        mfaState.recoveryCodesRemaining = 0;
        mfaState.step = "idle";
        mfaState.recoveryCodes = [];
        mfaState.notice = "";
      }
      root.textContent = "";

      const uiPrefs = getUiPrefs();
      const currentBranchId = getSelectedBranchId() || authState.customer?.preferredBranchId || "";

      const head = document.createElement("header");
      head.className = "set-head";
      head.setAttribute("data-enter", "");
      const headCopy = document.createElement("div");
      headCopy.className = "set-head__copy";
      const kicker = document.createElement("span");
      kicker.className = "mb-ribbon";
      kicker.textContent = "PREFERENCES & CONTROLS";
      const title = document.createElement("h1");
      title.className = "set-title";
      title.textContent = "SETTINGS";
      const sub = document.createElement("p");
      sub.className = "set-sub";
      sub.textContent = "Pick your MenuBurger branch, default service mode, theme, motion setting, and active sessions.";
      headCopy.appendChild(kicker);
      headCopy.appendChild(title);
      headCopy.appendChild(sub);
      head.appendChild(headCopy);

      const themeLabel =
        uiPrefs.themePref === "liquid-glass"
          ? "Liquid Glass"
          : uiPrefs.themePref === "dark"
            ? "Dark Mode"
            : "Default";
      const activeBranchObj = branches.find((b) => b.id === currentBranchId) || null;
      const headStatus = document.createElement("div");
      headStatus.className = "set-head__status";
      const sRows = [
        { k: "Kitchen", v: activeBranchObj ? activeBranchObj.shortName || activeBranchObj.name : "Choose below" },
        { k: "Theme", v: themeLabel },
        {
          k: "Motion",
          v: uiPrefs.motionPref === "reduce" ? "Reduced" : uiPrefs.motionPref === "no-preference" ? "Full" : "System default"
        },
        { k: "Session", v: authState.authenticated ? "Signed in" : "Guest" },
        { k: "Two-Factor", v: authState.authenticated ? (mfaState.enabled ? "Email OTP on" : "Off") : "Guest" }
      ];
      for (const r of sRows) {
        const row = document.createElement("div");
        row.className = "set-head__stat-row";
        const k = document.createElement("span");
        k.className = "set-head__stat-k";
        k.textContent = r.k;
        const v = document.createElement("span");
        v.className = "set-head__stat-v";
        v.textContent = r.v;
        row.appendChild(k);
        row.appendChild(v);
        headStatus.appendChild(row);
      }
      head.appendChild(headStatus);
      root.appendChild(head);

      const layout = document.createElement("div");
      layout.className = "set-layout";

      const rail = document.createElement("nav");
      rail.className = "set-rail";
      rail.setAttribute("aria-label", "Settings sections");
      const railItems = [
        { href: "#set-ordering", num: "01", label: "Branch & Mode" },
        { href: "#set-appearance", num: "02", label: "Appearance" },
        { href: "#set-motion", num: "03", label: "Motion Preview" },
        { href: "#set-account", num: "04", label: "Account & Security" },
        { href: "#set-help", num: "05", label: "Branch Info" }
      ];
      for (const r of railItems) {
        const a = document.createElement("a");
        a.className = "set-rail__link";
        a.href = r.href;
        const n = document.createElement("span");
        n.className = "set-rail__num";
        n.textContent = r.num;
        const l = document.createElement("span");
        l.textContent = r.label;
        a.appendChild(n);
        a.appendChild(l);
        rail.appendChild(a);
      }

      const deck = document.createElement("div");
      deck.className = "set-deck";

      const orderPanel = document.createElement("section");
      orderPanel.id = "set-ordering";
      orderPanel.className = "set-panel";
      const orderHead = document.createElement("div");
      orderHead.className = "set-panel__head";
      orderHead.appendChild(createIcon("ico-pin", { size: 19 }));
      const orderTitle = document.createElement("h2");
      orderTitle.className = "set-panel__title";
      orderTitle.textContent = "Ordering Preferences";
      orderHead.appendChild(orderTitle);
      orderPanel.appendChild(orderHead);

      const branchRow = document.createElement("div");
      branchRow.className = "set-row";
      const bLbl = document.createElement("div");
      bLbl.className = "set-row__label";
      bLbl.textContent = "Preferred Branch";
      const bDesc = document.createElement("p");
      bDesc.className = "set-row__desc";
      bDesc.textContent = "Each MenuBurger branch runs its own live menu availability and ingredient inventory.";
      const bGrid = document.createElement("div");
      bGrid.className = "set-branch-grid";

      for (const branch of branches) {
        const isSelected = branch.id === currentBranchId;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-branch-opt${isSelected ? " is-active" : ""}`;
        btn.setAttribute("aria-pressed", String(isSelected));
        const nm = document.createElement("span");
        nm.className = "set-branch-opt__name";
        nm.textContent = branch.name;
        const ad = document.createElement("span");
        ad.className = "set-branch-opt__addr";
        ad.textContent = branch.address;
        btn.appendChild(nm);
        btn.appendChild(ad);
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
        bGrid.appendChild(btn);
      }

      branchRow.appendChild(bLbl);
      branchRow.appendChild(bDesc);
      branchRow.appendChild(bGrid);
      orderPanel.appendChild(branchRow);

      const modeRow = document.createElement("div");
      modeRow.className = "set-row";
      const mLbl = document.createElement("div");
      mLbl.className = "set-row__label";
      mLbl.textContent = "Default Service Mode";
      const mDesc = document.createElement("p");
      mDesc.className = "set-row__desc";
      mDesc.textContent = "Delivery uses Cash on hand-off. Pick-up uses Pay at the Counter.";

      const modeSeg = document.createElement("div");
      modeSeg.className = "set-seg";
      modeSeg.setAttribute("role", "radiogroup");
      modeSeg.setAttribute("aria-label", "Default service mode");

      const modes = [
        { value: ORDER_TYPE_PICKUP, label: "Pick-up (Counter)" },
        { value: ORDER_TYPE_DELIVERY, label: "Delivery (Cash)" }
      ];
      for (const m of modes) {
        const active = uiPrefs.defaultServiceMode === m.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-seg__btn${active ? " is-active" : ""}`;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        btn.textContent = m.label;
        btn.addEventListener("click", () => {
          saveUiPrefs({ defaultServiceMode: m.value });
          cartStore.setOrderType(m.value);
          persistProfilePref({ preferredServiceMode: m.value });
          render();
          showToast(`Default mode set to ${m.value === ORDER_TYPE_DELIVERY ? "Delivery" : "Pick-up"}.`);
        });
        modeSeg.appendChild(btn);
      }

      modeRow.appendChild(mLbl);
      modeRow.appendChild(mDesc);
      modeRow.appendChild(modeSeg);
      orderPanel.appendChild(modeRow);
      deck.appendChild(orderPanel);

      const appearancePanel = document.createElement("section");
      appearancePanel.id = "set-appearance";
      appearancePanel.className = "set-panel";
      const appHead = document.createElement("div");
      appHead.className = "set-panel__head";
      appHead.appendChild(createIcon("ico-eye", { size: 19 }));
      const appTitle = document.createElement("h2");
      appTitle.className = "set-panel__title";
      appTitle.textContent = "Appearance & Theme";
      appHead.appendChild(appTitle);
      appearancePanel.appendChild(appHead);

      const themeRow = document.createElement("div");
      themeRow.className = "set-row";
      const tLbl = document.createElement("div");
      tLbl.className = "set-row__label";
      tLbl.textContent = "Color Theme";
      const tDesc = document.createElement("p");
      tDesc.className = "set-row__desc";
      tDesc.textContent = "Pick warm cream, frosted glass panels, or espresso dark mode across customer and staff screens.";

      const themeGrid = document.createElement("div");
      themeGrid.className = "set-theme-grid";
      themeGrid.setAttribute("role", "radiogroup");
      themeGrid.setAttribute("aria-label", "Color theme");

      const themeOptions = [
        {
          value: "default",
          label: "Default",
          desc: "Warm cream cards, espresso ink, and gold highlights."
        },
        {
          value: "liquid-glass",
          label: "Liquid Glass",
          desc: "Frosted translucent panels with crisp specular rims."
        },
        {
          value: "dark",
          label: "Dark Mode",
          desc: "Deep espresso surfaces with high-contrast cream text and gold buttons."
        }
      ];

      const selectTheme = (opt) => {
        if (uiPrefs.themePref === opt.value) return;
        saveUiPrefs({ themePref: opt.value });
        persistProfilePref({ themePref: opt.value });
        showToast(`Theme set to ${opt.label}.`);
      };

      themeOptions.forEach((opt, idx) => {
        const active = uiPrefs.themePref === opt.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-theme-opt${active ? " is-active" : ""}`;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        btn.setAttribute("tabindex", active ? "0" : "-1");

        const headRow = document.createElement("span");
        headRow.className = "set-theme-opt__head";
        const nm = document.createElement("span");
        nm.className = "set-theme-opt__name";
        nm.textContent = opt.label;
        headRow.appendChild(nm);
        if (active) {
          const badge = document.createElement("span");
          badge.className = "set-theme-opt__badge";
          badge.textContent = "Active";
          headRow.appendChild(badge);
        }

        const desc = document.createElement("span");
        desc.className = "set-theme-opt__desc";
        desc.textContent = opt.desc;

        btn.appendChild(headRow);
        btn.appendChild(desc);

        btn.addEventListener("click", () => selectTheme(opt));
        btn.addEventListener("keydown", (e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            const nextIdx = (idx + 1) % themeOptions.length;
            selectTheme(themeOptions[nextIdx]);
            const nextEl = root.querySelectorAll('#set-appearance [role="radio"]')[nextIdx];
            if (nextEl) nextEl.focus();
          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
            e.preventDefault();
            const prevIdx = (idx - 1 + themeOptions.length) % themeOptions.length;
            selectTheme(themeOptions[prevIdx]);
            const prevEl = root.querySelectorAll('#set-appearance [role="radio"]')[prevIdx];
            if (prevEl) prevEl.focus();
          }
        });

        themeGrid.appendChild(btn);
      });

      themeRow.appendChild(tLbl);
      themeRow.appendChild(tDesc);
      themeRow.appendChild(themeGrid);
      appearancePanel.appendChild(themeRow);
      deck.appendChild(appearancePanel);

      const motionPanel = document.createElement("section");
      motionPanel.id = "set-motion";
      motionPanel.className = "set-panel";
      const motHead = document.createElement("div");
      motHead.className = "set-panel__head";
      motHead.appendChild(createIcon("ico-motion", { size: 19 }));
      const motTitle = document.createElement("h2");
      motTitle.className = "set-panel__title";
      motTitle.textContent = "Display & Motion";
      motHead.appendChild(motTitle);
      motionPanel.appendChild(motHead);

      const motRow = document.createElement("div");
      motRow.className = "set-row";
      const motLbl = document.createElement("div");
      motLbl.className = "set-row__label";
      motLbl.textContent = "Motion Preference";
      const motDesc = document.createElement("p");
      motDesc.className = "set-row__desc";
      motDesc.textContent = "Follow your device setting, reduce page transitions and scroll motion, or enable full motion.";

      const motSeg = document.createElement("div");
      motSeg.className = "set-seg";
      motSeg.setAttribute("role", "radiogroup");
      motSeg.setAttribute("aria-label", "Motion preference");

      const motOptions = [
        { value: "system", label: "System" },
        { value: "reduce", label: "Reduced" },
        { value: "no-preference", label: "Full" }
      ];
      for (const opt of motOptions) {
        const active = uiPrefs.motionPref === opt.value;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `set-seg__btn${active ? " is-active" : ""}`;
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(active));
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          saveUiPrefs({ motionPref: opt.value });
          persistProfilePref({ reducedMotionPref: opt.value });
          render();
          showToast(`Motion preference set to ${opt.label}.`);
        });
        motSeg.appendChild(btn);
      }

      motRow.appendChild(motLbl);
      motRow.appendChild(motDesc);
      motRow.appendChild(motSeg);

      const previewChip = document.createElement("div");
      previewChip.className = `set-motion-demo${uiPrefs.motionPref === "reduce" ? " is-reduced" : ""}`;
      const previewTrack = document.createElement("div");
      previewTrack.className = "set-motion-demo__track";
      const previewRunner = document.createElement("span");
      previewRunner.className = "set-motion-demo__runner";
      previewRunner.setAttribute("aria-hidden", "true");
      previewTrack.appendChild(previewRunner);
      const previewLbl = document.createElement("span");
      previewLbl.className = "set-motion-demo__label";
      previewLbl.textContent = uiPrefs.motionPref === "reduce"
        ? "Live preview: Reduced motion active — instant transitions"
        : uiPrefs.motionPref === "no-preference"
          ? "Live preview: Full motion active — kinetic transitions & parallax"
          : "Live preview: Following your device system motion setting";
      previewChip.appendChild(previewTrack);
      previewChip.appendChild(previewLbl);
      motRow.appendChild(previewChip);

      motionPanel.appendChild(motRow);
      deck.appendChild(motionPanel);

      const acctPanel = document.createElement("section");
      acctPanel.id = "set-account";
      acctPanel.className = "set-panel";
      const acctHead = document.createElement("div");
      acctHead.className = "set-panel__head";
      acctHead.appendChild(createIcon("ico-user", { size: 19 }));
      const acctTitle = document.createElement("h2");
      acctTitle.className = "set-panel__title";
      acctTitle.textContent = "Account & Security";
      acctHead.appendChild(acctTitle);
      acctPanel.appendChild(acctHead);

      const acctRow = document.createElement("div");
      acctRow.className = "set-row";
      const acctDesc = document.createElement("p");
      acctDesc.className = "set-row__desc";
      acctDesc.textContent = authState.authenticated
        ? `Signed in as ${authState.customer?.fullName} (${authState.customer?.email}).`
        : "Not signed in. Sign in to sync your profile, cart, and order history across sessions.";

      const acctActions = document.createElement("div");
      acctActions.className = "set-actions";

      if (authState.authenticated) {
        const profLink = document.createElement("a");
        profLink.className = "mb-btn mb-btn--primary";
        profLink.href = "/account";
        profLink.textContent = "Open Profile & Password";
        acctActions.appendChild(profLink);

        const outBtn = document.createElement("button");
        outBtn.type = "button";
        outBtn.className = "mb-btn mb-btn--secondary";
        outBtn.textContent = "Sign out";
        outBtn.addEventListener("click", () => {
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
        });
        acctActions.appendChild(outBtn);

        const outAllBtn = document.createElement("button");
        outAllBtn.type = "button";
        outAllBtn.className = "mb-btn mb-btn--secondary";
        outAllBtn.textContent = "Sign out all devices";
        outAllBtn.addEventListener("click", () => {
          openConfirmSheet({
            title: "Sign out of all devices?",
            message: "Revokes every active MenuBurger session across all browsers and phones.",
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
        });
        acctActions.appendChild(outAllBtn);
      } else {
        const inLink = document.createElement("a");
        inLink.className = "mb-btn mb-btn--primary";
        inLink.href = "/login?next=/settings";
        inLink.textContent = "Sign in";
        const upLink = document.createElement("a");
        upLink.className = "mb-btn mb-btn--accent";
        upLink.href = "/signup?next=/settings";
        upLink.textContent = "Create account";
        acctActions.appendChild(inLink);
        acctActions.appendChild(upLink);
      }

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "mb-btn mb-btn--danger";
      clearBtn.textContent = "Clear device data";
      clearBtn.addEventListener("click", () => {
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
      });
      acctActions.appendChild(clearBtn);

      acctRow.appendChild(acctDesc);
      acctRow.appendChild(acctActions);
      acctPanel.appendChild(acctRow);

      const mfaBox = document.createElement("div");
      mfaBox.className = "set-mfa-box";
      mfaBox.id = "set-mfa";

      const mfaHead = document.createElement("div");
      mfaHead.className = "set-mfa-head";
      const mfaTitleWrap = document.createElement("div");
      mfaTitleWrap.className = "set-mfa-title-wrap";
      mfaTitleWrap.appendChild(createIcon("ico-shield", { size: 18 }));
      const mfaLabel = document.createElement("div");
      mfaLabel.className = "set-row__label";
      mfaLabel.textContent = "Email Two-Factor Authentication";
      mfaTitleWrap.appendChild(mfaLabel);

      const mfaBadge = document.createElement("span");
      mfaBadge.className = `set-mfa-badge ${authState.authenticated && mfaState.enabled ? "set-mfa-badge--on" : "set-mfa-badge--off"}`;
      mfaBadge.textContent = authState.authenticated ? (mfaState.enabled ? "Enabled" : "Off") : "Sign in required";
      mfaHead.appendChild(mfaTitleWrap);
      mfaHead.appendChild(mfaBadge);
      mfaBox.appendChild(mfaHead);

      const mfaDesc = document.createElement("p");
      mfaDesc.className = "set-row__desc";
      mfaDesc.textContent = "Optional. Off by default. When turned on, we send a 6-digit code to your email each time you sign in.";
      mfaBox.appendChild(mfaDesc);

      if (!authState.authenticated) {
        const guestHint = document.createElement("p");
        guestHint.className = "set-row__desc";
        guestHint.textContent = "Sign in to turn on email verification codes and save backup recovery codes for your account.";
        const guestActions = document.createElement("div");
        guestActions.className = "set-actions";
        const signInLink = document.createElement("a");
        signInLink.className = "mb-btn mb-btn--primary";
        signInLink.href = "/login?next=/settings";
        signInLink.textContent = "Sign in";
        guestActions.appendChild(signInLink);
        mfaBox.appendChild(guestHint);
        mfaBox.appendChild(guestActions);
      } else if (mfaState.step === "recovery-codes") {
        const codesCard = document.createElement("div");
        codesCard.className = "set-mfa-card set-mfa-card--codes";

        const cTitle = document.createElement("h3");
        cTitle.className = "set-mfa-codes-title";
        cTitle.textContent = "Save your 8 one-time recovery codes";

        const cCopy = document.createElement("p");
        cCopy.className = "set-mfa-codes-copy";
        cCopy.textContent = "Keep these codes somewhere safe. Each code works once to sign in or turn off 2FA if you cannot reach your email. We only show them now.";

        const cGrid = document.createElement("div");
        cGrid.className = "set-mfa-codes-grid";
        for (const codeVal of mfaState.recoveryCodes) {
          const item = document.createElement("div");
          item.className = "set-mfa-code-item";
          item.textContent = codeVal;
          cGrid.appendChild(item);
        }

        const cActions = document.createElement("div");
        cActions.className = "set-actions";
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "mb-btn mb-btn--primary";
        copyBtn.textContent = "Copy all codes";
        copyBtn.addEventListener("click", async () => {
          const payloadText = mfaState.recoveryCodes.join("\n");
          try {
            await navigator.clipboard.writeText(payloadText);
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
        doneBtn.addEventListener("click", () => {
          mfaState.step = "idle";
          mfaState.recoveryCodes = [];
          render();
        });

        cActions.appendChild(copyBtn);
        cActions.appendChild(doneBtn);
        codesCard.appendChild(cTitle);
        codesCard.appendChild(cCopy);
        codesCard.appendChild(cGrid);
        codesCard.appendChild(cActions);
        mfaBox.appendChild(codesCard);
      } else if (mfaState.step === "enabling") {
        const card = document.createElement("div");
        card.className = "set-mfa-card";

        const form = document.createElement("form");
        form.className = "set-mfa-form";
        form.noValidate = true;

        const summaryHost = document.createElement("div");
        summaryHost.hidden = true;
        form.appendChild(summaryHost);

        const hint = document.createElement("p");
        hint.className = "set-mfa-hint";
        hint.textContent = `Enter the 6-digit code sent to ${mfaState.maskedEmail || authState.customer?.email || "your email"}.`;
        form.appendChild(hint);

        const field = document.createElement("div");
        field.className = "set-mfa-field";
        const lbl = document.createElement("label");
        lbl.className = "set-mfa-label";
        lbl.htmlFor = "set-mfa-enable-code";
        lbl.textContent = "6-digit verification code";
        const input = document.createElement("input");
        input.id = "set-mfa-enable-code";
        input.name = "code";
        input.type = "text";
        input.inputMode = "numeric";
        input.autocomplete = "one-time-code";
        input.maxLength = 6;
        input.pattern = "\\d{6}";
        input.placeholder = "000000";
        input.className = "set-mfa-input set-mfa-input--otp";
        const errEl = document.createElement("div");
        errEl.id = "set-mfa-enable-code-err";
        errEl.className = "mb-field-error";
        errEl.hidden = true;

        input.addEventListener("input", () => {
          input.value = input.value.replace(/\D/g, "").slice(0, 6);
          clearFieldError(input, errEl);
        });
        const validateEnableOtp = (val) =>
          /^\d{6}$/.test(String(val || "").trim())
            ? { valid: true }
            : "Enter the 6-digit verification code from your email.";
        detachFieldBindings.push(bindAccessibleFieldValidation(input, errEl, validateEnableOtp));

        field.appendChild(lbl);
        field.appendChild(input);
        field.appendChild(errEl);
        form.appendChild(field);

        const actions = document.createElement("div");
        actions.className = "set-actions";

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
          clearFormErrorSummary(summaryHost);
          resendBtn.disabled = true;
          resendBtn.textContent = "Sending...";
          try {
            const res = await startEnableTwoFactor();
            if (disposed) return;
            mfaState.maskedEmail = res?.maskedEmail || mfaState.maskedEmail;
            startMfaResendTimer(Number(res?.resendCooldownSec) || 60);
            showToast(`Sent a fresh code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            syncMfaResendBtn();
            const msg = err?.message || "Could not resend verification code.";
            showFormErrorSummary(summaryHost, [{ message: msg }], { title: "Could not resend code" });
            announceFormMessage(msg);
          }
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "mb-btn mb-btn--ghost";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => {
          stopMfaResendTimer();
          mfaState.step = "idle";
          render();
        });

        actions.appendChild(confirmBtn);
        actions.appendChild(resendBtn);
        actions.appendChild(cancelBtn);
        form.appendChild(actions);

        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          clearFormErrorSummary(summaryHost);
          clearFieldError(input, errEl);
          const check = validateEnableOtp(input.value);
          if (check !== true && check?.valid !== true) {
            const msg = typeof check === "string" ? check : "Enter the 6-digit verification code.";
            setFieldError(input, errEl, msg, { shake: true });
            showFormErrorSummary(summaryHost, [{ inputEl: input, label: "Verification code", message: msg }], {
              firstInputEl: input,
              title: "Check your verification code"
            });
            announceFormMessage(msg);
            return;
          }
          confirmBtn.disabled = true;
          confirmBtn.textContent = "Verifying...";
          try {
            const res = await confirmEnableTwoFactor({ code: input.value.trim() });
            if (disposed) return;
            stopMfaResendTimer();
            authState = getCustomerAuthState();
            mfaState.enabled = true;
            mfaState.recoveryCodes = Array.isArray(res?.recoveryCodes) ? res.recoveryCodes : [];
            mfaState.recoveryCodesRemaining = Number(res?.recoveryCodesRemaining) || mfaState.recoveryCodes.length;
            mfaState.step = "recovery-codes";
            render();
            showToast("Email two-factor authentication turned on.");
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
          }
        });

        card.appendChild(form);
        mfaBox.appendChild(card);
      } else if (mfaState.step === "disabling") {
        const card = document.createElement("div");
        card.className = "set-mfa-card";

        const form = document.createElement("form");
        form.className = "set-mfa-form";
        form.noValidate = true;

        const summaryHost = document.createElement("div");
        summaryHost.hidden = true;
        form.appendChild(summaryHost);

        if (mfaState.notice) {
          const noteEl = document.createElement("p");
          noteEl.className = "set-row__desc";
          noteEl.textContent = mfaState.notice;
          form.appendChild(noteEl);
        }

        const hint = document.createElement("p");
        hint.className = "set-mfa-hint";
        hint.textContent = mfaState.useRecovery
          ? "Confirm your identity with a saved recovery code (XXXX-XXXX)."
          : `Enter the 6-digit code sent to ${mfaState.maskedEmail || authState.customer?.email || "your email"}.`;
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
          detachFieldBindings.push(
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
        codeLbl.textContent = mfaState.useRecovery ? "Recovery code" : "6-digit verification code";

        const codeInput = document.createElement("input");
        if (mfaState.useRecovery) {
          codeInput.id = "set-mfa-disable-recovery";
          codeInput.name = "recoveryCode";
          codeInput.type = "text";
          codeInput.inputMode = "text";
          codeInput.autocomplete = "off";
          codeInput.maxLength = 9;
          codeInput.spellcheck = false;
          codeInput.placeholder = "ABCD-2345";
          codeInput.className = "set-mfa-input set-mfa-input--recovery";
        } else {
          codeInput.id = "set-mfa-disable-code";
          codeInput.name = "code";
          codeInput.type = "text";
          codeInput.inputMode = "numeric";
          codeInput.autocomplete = "one-time-code";
          codeInput.maxLength = 6;
          codeInput.pattern = "\\d{6}";
          codeInput.placeholder = "000000";
          codeInput.className = "set-mfa-input set-mfa-input--otp";
        }
        const codeErr = document.createElement("div");
        codeErr.id = `${codeInput.id}-err`;
        codeErr.className = "mb-field-error";
        codeErr.hidden = true;

        codeInput.addEventListener("input", () => {
          if (mfaState.useRecovery) {
            codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 9);
          } else {
            codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 6);
          }
          clearFieldError(codeInput, codeErr);
        });

        const validateDisableCode = (val) => {
          if (mfaState.useRecovery) {
            const cleaned = String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
            return cleaned.length === 8 ? { valid: true } : "Enter your 8-character recovery code (XXXX-XXXX).";
          }
          return /^\d{6}$/.test(String(val || "").trim())
            ? { valid: true }
            : "Enter the 6-digit verification code from your email.";
        };
        detachFieldBindings.push(bindAccessibleFieldValidation(codeInput, codeErr, validateDisableCode));

        codeField.appendChild(codeLbl);
        codeField.appendChild(codeInput);
        codeField.appendChild(codeErr);
        form.appendChild(codeField);

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "set-mfa-link-btn";
        toggleBtn.textContent = mfaState.useRecovery
          ? "Use a 6-digit email code instead"
          : "Use a recovery code instead";
        toggleBtn.addEventListener("click", async () => {
          mfaState.useRecovery = !mfaState.useRecovery;
          mfaState.notice = "";
          if (!mfaState.useRecovery && !mfaState.maskedEmail) {
            try {
              const res = await startDisableTwoFactor();
              if (disposed) return;
              mfaState.maskedEmail = res?.maskedEmail || "";
              startMfaResendTimer(Number(res?.resendCooldownSec) || 60);
            } catch (err) {
              if (disposed) return;
              mfaState.notice = err?.message || "Could not send email code. You can still use a recovery code.";
            }
          }
          render();
        });
        form.appendChild(toggleBtn);

        const actions = document.createElement("div");
        actions.className = "set-actions";

        const offBtn = document.createElement("button");
        offBtn.type = "submit";
        offBtn.className = "mb-btn mb-btn--danger";
        offBtn.textContent = "Turn off 2FA";

        if (!mfaState.useRecovery) {
          const resendBtn = document.createElement("button");
          resendBtn.type = "button";
          resendBtn.className = "mb-btn mb-btn--secondary";
          activeMfaResendBtn = resendBtn;
          syncMfaResendBtn();
          resendBtn.addEventListener("click", async () => {
            clearFormErrorSummary(summaryHost);
            resendBtn.disabled = true;
            resendBtn.textContent = "Sending...";
            try {
              const res = await startDisableTwoFactor();
              if (disposed) return;
              mfaState.maskedEmail = res?.maskedEmail || mfaState.maskedEmail;
              startMfaResendTimer(Number(res?.resendCooldownSec) || 60);
              showToast(`Sent a fresh code to ${mfaState.maskedEmail || "your email"}.`);
            } catch (err) {
              if (disposed) return;
              syncMfaResendBtn();
              const msg = err?.message || "Could not resend verification code.";
              showFormErrorSummary(summaryHost, [{ message: msg }], { title: "Could not resend code" });
              announceFormMessage(msg);
            }
          });
          actions.appendChild(offBtn);
          actions.appendChild(resendBtn);
        } else {
          actions.appendChild(offBtn);
        }

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "mb-btn mb-btn--ghost";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => {
          stopMfaResendTimer();
          mfaState.step = "idle";
          mfaState.notice = "";
          render();
        });
        actions.appendChild(cancelBtn);
        form.appendChild(actions);

        form.addEventListener("submit", async (e) => {
          e.preventDefault();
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

          offBtn.disabled = true;
          offBtn.textContent = "Turning off...";
          try {
            await confirmDisableTwoFactor({
              currentPassword: curPwInput ? curPwInput.value : "",
              useRecoveryCode: mfaState.useRecovery,
              code: mfaState.useRecovery ? "" : codeInput.value.trim(),
              recoveryCode: mfaState.useRecovery ? codeInput.value.trim() : ""
            });
            if (disposed) return;
            stopMfaResendTimer();
            authState = getCustomerAuthState();
            mfaState.enabled = false;
            mfaState.recoveryCodesRemaining = 0;
            mfaState.step = "idle";
            mfaState.notice = "";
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
          }
        });

        card.appendChild(form);
        mfaBox.appendChild(card);
      } else if (mfaState.enabled) {
        const meta = document.createElement("div");
        meta.className = "set-mfa-meta";
        meta.textContent = `${mfaState.recoveryCodesRemaining} backup recovery ${mfaState.recoveryCodesRemaining === 1 ? "code" : "codes"} remaining`;
        mfaBox.appendChild(meta);

        const mfaActions = document.createElement("div");
        mfaActions.className = "set-actions";
        const disableStartBtn = document.createElement("button");
        disableStartBtn.type = "button";
        disableStartBtn.className = "mb-btn mb-btn--secondary";
        disableStartBtn.textContent = "Turn off 2FA";
        disableStartBtn.addEventListener("click", async () => {
          disableStartBtn.disabled = true;
          disableStartBtn.textContent = "Sending code...";
          try {
            const res = await startDisableTwoFactor();
            if (disposed) return;
            mfaState.step = "disabling";
            mfaState.useRecovery = false;
            mfaState.maskedEmail = res?.maskedEmail || "";
            mfaState.notice = "";
            startMfaResendTimer(Number(res?.resendCooldownSec) || 60);
            render();
            showToast(`Sent a verification code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            mfaState.step = "disabling";
            mfaState.useRecovery = true;
            mfaState.maskedEmail = "";
            mfaState.notice = err?.message || "Email verification could not be sent. Use a backup recovery code instead.";
            render();
          }
        });
        mfaActions.appendChild(disableStartBtn);
        mfaBox.appendChild(mfaActions);
      } else {
        const mfaActions = document.createElement("div");
        mfaActions.className = "set-actions";
        const enableStartBtn = document.createElement("button");
        enableStartBtn.type = "button";
        enableStartBtn.className = "mb-btn mb-btn--primary";
        enableStartBtn.textContent = "Turn on email 2FA";
        enableStartBtn.addEventListener("click", async () => {
          enableStartBtn.disabled = true;
          enableStartBtn.textContent = "Sending code...";
          try {
            const res = await startEnableTwoFactor();
            if (disposed) return;
            mfaState.step = "enabling";
            mfaState.maskedEmail = res?.maskedEmail || "";
            startMfaResendTimer(Number(res?.resendCooldownSec) || 60);
            render();
            showToast(`Sent a 6-digit code to ${mfaState.maskedEmail || "your email"}.`);
          } catch (err) {
            if (disposed) return;
            enableStartBtn.disabled = false;
            enableStartBtn.textContent = "Turn on email 2FA";
            showToast(err?.message || "Could not start 2FA setup right now.");
          }
        });
        mfaActions.appendChild(enableStartBtn);
        mfaBox.appendChild(mfaActions);
      }

      acctPanel.appendChild(mfaBox);
      deck.appendChild(acctPanel);

      const helpPanel = document.createElement("section");
      helpPanel.id = "set-help";
      helpPanel.className = "set-panel";
      const helpHead = document.createElement("div");
      helpHead.className = "set-panel__head";
      helpHead.appendChild(createIcon("ico-help", { size: 19 }));
      const helpTitle = document.createElement("h2");
      helpTitle.className = "set-panel__title";
      helpTitle.textContent = "About & Help";
      helpHead.appendChild(helpTitle);
      helpPanel.appendChild(helpHead);

      const helpGrid = document.createElement("div");
      helpGrid.className = "set-help-grid";
      const helpItems = [
        { k: "Payment Rules", v: "Delivery orders are settled in Cash upon hand-off. Pick-up orders are settled via Pay at the Counter." },
        { k: "Order Cancellation", v: "Orders may be cancelled before branch confirmation directly from your live Order Status screen." },
        ...branches.map((b) => ({ k: b.name, v: `${b.address}${b.phone ? ` · ${b.phone}` : ""}` }))
      ];
      for (const item of helpItems) {
        const box = document.createElement("div");
        box.className = "set-help-item";
        const k = document.createElement("span");
        k.className = "set-help-item__k";
        k.textContent = item.k;
        const v = document.createElement("span");
        v.className = "set-help-item__v";
        v.textContent = item.v;
        box.appendChild(k);
        box.appendChild(v);
        helpGrid.appendChild(box);
      }
      helpPanel.appendChild(helpGrid);

      const quickLinks = document.createElement("div");
      quickLinks.className = "set-actions";
      for (const [href, label] of [["/", "Home"], ["/order", "Menu"], ["/orders", "My Orders"]]) {
        const a = document.createElement("a");
        a.className = "mb-btn mb-btn--secondary";
        a.href = href;
        a.textContent = label;
        quickLinks.appendChild(a);
      }
      helpPanel.appendChild(quickLinks);
      deck.appendChild(helpPanel);

      layout.appendChild(rail);
      layout.appendChild(deck);
      root.appendChild(layout);

      revertSplit = revealTextWithSplitType(title, { y: 16, duration: 0.48 });
    };

    renderHeader();
    render();

    const unsubUiPrefs = subscribeUiPrefs(() => {
      if (!disposed) render();
    });

    const [authRes, branchList] = await Promise.all([
      initCustomerAuth().catch(() => getCustomerAuthState()),
      fetchBranches().catch(() => [])
    ]);
    if (disposed) return () => {};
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

    return () => {
      disposed = true;
      unsubUiPrefs();
      stopMfaResendTimer();
      clearFieldBindings();
      revertSplit();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
