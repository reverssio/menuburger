import { ORDER_TYPE_DELIVERY, ORDER_TYPE_PICKUP } from "/shared/config.js";
import { fetchBranches } from "/scripts/core/api.js";
import {
  getCartStore,
  getSelectedBranchId,
  setSelectedBranchId
} from "/scripts/core/cart-store.js";
import {
  clearAllLocalCustomerData,
  customerSignOut,
  customerSignOutAll,
  getCustomerAuthState,
  getUiPrefs,
  initCustomerAuth,
  saveUiPrefs,
  updateCustomerProfile
} from "/scripts/core/customer-auth.js";
import { createIcon, ensureIconSprite } from "/scripts/core/icons.js";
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
    const headerHost = container.querySelector("#settings-header-host");
    const root = container.querySelector("#settings-root");
    const cartStore = getCartStore();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();

    let disposed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let branches = [];
    let authState = getCustomerAuthState();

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
      sub.textContent = "Configure your preferred MenuBurger kitchen, default service mode, motion comfort, and active sessions.";
      headCopy.appendChild(kicker);
      headCopy.appendChild(title);
      headCopy.appendChild(sub);
      head.appendChild(headCopy);

      const activeBranchObj = branches.find((b) => b.id === currentBranchId) || null;
      const headStatus = document.createElement("div");
      headStatus.className = "set-head__status";
      const sRows = [
        { k: "Kitchen", v: activeBranchObj ? activeBranchObj.shortName || activeBranchObj.name : "Choose below" },
        { k: "Motion", v: uiPrefs.motionPreference === "reduced" ? "Reduced" : uiPrefs.motionPreference === "full" ? "Full" : "System default" },
        { k: "Session", v: authState.authenticated ? "Signed in" : "Guest" }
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
        { href: "#set-motion", num: "02", label: "Motion Preview" },
        { href: "#set-account", num: "03", label: "Sessions & Data" },
        { href: "#set-help", num: "04", label: "Branch Info" }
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
      acctTitle.textContent = "Account & Device Data";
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
          message: "This clears your local browser cart, saved branch choice, cached orders, and motion preferences on this device. Account orders stored on the server are not deleted.",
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

    const [authRes, branchList] = await Promise.all([
      initCustomerAuth().catch(() => getCustomerAuthState()),
      fetchBranches().catch(() => [])
    ]);
    if (disposed) return () => {};
    authState = authRes;
    branches = Array.isArray(branchList) ? branchList : [];
    renderHeader();
    render();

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
