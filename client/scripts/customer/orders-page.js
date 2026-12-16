import {
  formatPeso,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS
} from "/shared/config.js";
import { ORDER_STATUS_LABELS } from "/shared/statusFlow.js";
import {
  fetchBranches,
  fetchBranchMenu,
  lookupSavedOrders
} from "/scripts/core/api.js";
import {
  clearSavedOrderTokens,
  getCartStore,
  getSavedOrderTokens,
  getSelectedBranchId
} from "/scripts/core/cart-store.js";
import {
  claimGuestOrders,
  fetchCustomerFeedbackStatus,
  fetchCustomerOrders,
  getCachedCustomerOrders,
  getCustomerAuthState,
  initCustomerAuth,
  subscribeCustomerAuth
} from "/scripts/core/customer-auth.js";
import {
  hasUnseenBranchReply,
  markBranchReplySeen,
  openFeedbackSheet
} from "/scripts/core/feedback-ui.js";
import {
  createIcon,
  createSpotIllustration,
  ensureIconSprite
} from "/scripts/core/icons.js";
import {
  animateDossierStack,
  animateHeightCollapse,
  createSubpageLenis,
  revealTextWithSplitType
} from "/scripts/core/motion.js";
import {
  mountCustomerHeader,
  mountOfflineBanner,
  openConfirmSheet,
  setOrdersNavDot,
  showToast
} from "/scripts/core/ui-shell.js";
import {
  initCustomerRouter,
  navigateTo,
  registerPageController
} from "/scripts/core/router-barba.js";

const POLL_INTERVAL_MS = 15000;

function formatDateTime(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  try {
    const sameYear = dt.getFullYear() === new Date().getFullYear();
    return new Intl.DateTimeFormat("en-PH", {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      hour: "numeric",
      minute: "2-digit"
    }).format(dt);
  } catch {
    return dt.toLocaleString();
  }
}

function normalizeOrder(raw) {
  if (!raw || typeof raw !== "object") return null;
  const branchObj = raw.branch && typeof raw.branch === "object" ? raw.branch : {};
  const totalsObj = raw.totals && typeof raw.totals === "object" ? raw.totals : {};
  const discountObj = raw.discount && typeof raw.discount === "object" ? raw.discount : {};
  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => ({
        productId: it.productId ?? it.menuItemId ?? "",
        productName: it.productName ?? it.name ?? "Menu Item",
        variantId: it.variantId ?? "",
        variantLabel: it.variantLabel ?? "",
        excluded: Array.isArray(it.excluded)
          ? it.excluded
          : Array.isArray(it.excludedOptions)
            ? it.excludedOptions
            : [],
        specialRequest: it.specialRequest ?? it.note ?? "",
        qty: Math.max(1, Number(it.qty ?? it.quantity ?? 1) || 1),
        unitPricePhp: Number(it.unitPricePhp ?? it.unit_price_php ?? 0) || 0,
        lineTotalPhp: Number(it.lineTotalPhp ?? it.line_total_php ?? 0) || 0
      }))
    : [];

  return {
    orderNumber: String(raw.orderNumber || ""),
    trackingToken: String(raw.trackingToken || ""),
    customerId: raw.customerId || null,
    branchId: branchObj.id ?? raw.branchId ?? "",
    branchName: branchObj.name ?? raw.branchName ?? "MenuBurger Branch",
    branchShortName: branchObj.shortName ?? raw.branchShortName ?? "",
    branchAddress: branchObj.address ?? raw.branchAddress ?? "",
    orderType: raw.orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : "pickup",
    paymentMethod: raw.paymentMethod || (raw.orderType === ORDER_TYPE_DELIVERY ? "cash" : "pay_at_counter"),
    status: raw.status || "placed",
    discountCode: discountObj.code ?? raw.discountCode ?? "",
    discountLabel: discountObj.label ?? raw.discountLabel ?? "",
    discountAmountPhp: Number(totalsObj.discountAmount ?? discountObj.amount ?? raw.discountAmountPhp ?? 0) || 0,
    subtotalPhp: Number(totalsObj.subtotal ?? raw.subtotalPhp ?? 0) || 0,
    totalPhp: Number(totalsObj.total ?? raw.totalPhp ?? 0) || 0,
    createdAt: raw.createdAt || "",
    items
  };
}

function isPastOrder(status) {
  return status === "completed" || status === "cancelled";
}

function getStatusBadgeClass(status) {
  if (status === "completed") return "po-status-badge po-status-badge--completed";
  if (status === "cancelled") return "po-status-badge po-status-badge--cancelled";
  if (status === "ready_for_pickup" || status === "ready_for_delivery" || status === "out_for_delivery") {
    return "po-status-badge po-status-badge--dispatch";
  }
  return "po-status-badge po-status-badge--active";
}

function summarizeItems(items) {
  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);
  const countLabel = totalQty === 1 ? "1 item" : `${totalQty} items`;
  if (!items.length) return countLabel;
  const preview = items
    .slice(0, 2)
    .map((it) => `${it.qty}× ${it.productName}`)
    .join(", ");
  const extra = items.length > 2 ? ` +${items.length - 2} more` : "";
  return `${countLabel} · ${preview}${extra}`;
}

function createLookupSection(onSubmit) {
  const card = document.createElement("section");
  card.className = "po-lookup-card";
  card.setAttribute("aria-label", "Track an order by number and code");

  const folderTab = document.createElement("div");
  folderTab.className = "po-folder-tab po-folder-tab--lookup";
  const tabCode = document.createElement("span");
  tabCode.className = "po-folder-tab__code";
  tabCode.textContent = "ARCHIVE LOOKUP";
  const tabTag = document.createElement("span");
  tabTag.className = "po-folder-tab__tag";
  tabTag.textContent = "NUMBER + CODE";
  folderTab.appendChild(tabCode);
  folderTab.appendChild(tabTag);
  card.appendChild(folderTab);

  const head = document.createElement("div");
  head.className = "po-panel__head";
  const title = document.createElement("h2");
  title.className = "po-panel__title";
  title.appendChild(createIcon("ico-search", { size: 22 }));
  const titleSpan = document.createElement("span");
  titleSpan.textContent = "Track an order by number & code";
  title.appendChild(titleSpan);
  head.appendChild(title);
  card.appendChild(head);

  const form = document.createElement("form");
  form.className = "po-lookup-form";
  form.noValidate = true;

  const fields = document.createElement("div");
  fields.className = "po-lookup-fields";

  const orderField = document.createElement("div");
  orderField.className = "po-field";
  const orderLabel = document.createElement("label");
  orderLabel.className = "po-label";
  orderLabel.htmlFor = "po-orders-lookup-num";
  orderLabel.textContent = "Order Number";
  const orderInput = document.createElement("input");
  orderInput.id = "po-orders-lookup-num";
  orderInput.type = "text";
  orderInput.className = "po-input";
  orderInput.autocomplete = "off";
  orderInput.placeholder = "MB-20260401-0001";
  const orderErr = document.createElement("div");
  orderErr.className = "mb-field-error";
  orderErr.hidden = true;
  orderField.appendChild(orderLabel);
  orderField.appendChild(orderInput);
  orderField.appendChild(orderErr);

  const tokenField = document.createElement("div");
  tokenField.className = "po-field";
  const tokenLabel = document.createElement("label");
  tokenLabel.className = "po-label";
  tokenLabel.htmlFor = "po-orders-lookup-token";
  tokenLabel.textContent = "Tracking Code";
  const tokenInput = document.createElement("input");
  tokenInput.id = "po-orders-lookup-token";
  tokenInput.type = "text";
  tokenInput.className = "po-input";
  tokenInput.autocomplete = "off";
  tokenInput.placeholder = "Paste tracking code";
  const tokenErr = document.createElement("div");
  tokenErr.className = "mb-field-error";
  tokenErr.hidden = true;
  tokenField.appendChild(tokenLabel);
  tokenField.appendChild(tokenInput);
  tokenField.appendChild(tokenErr);

  fields.appendChild(orderField);
  fields.appendChild(tokenField);
  form.appendChild(fields);

  const btnRow = document.createElement("div");
  btnRow.className = "po-footer-actions__group";
  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "mb-btn mb-btn--primary";
  submitBtn.appendChild(createIcon("ico-arrow-right", { size: 18 }));
  const btnSpan = document.createElement("span");
  btnSpan.textContent = "Track Order";
  submitBtn.appendChild(btnSpan);
  btnRow.appendChild(submitBtn);
  form.appendChild(btnRow);

  const clearErrors = () => {
    orderErr.hidden = true;
    orderErr.textContent = "";
    orderInput.classList.remove("mb-input-error");
    tokenErr.hidden = true;
    tokenErr.textContent = "";
    tokenInput.classList.remove("mb-input-error");
  };

  orderInput.addEventListener("input", clearErrors);
  tokenInput.addEventListener("input", clearErrors);

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    clearErrors();
    const orderNum = orderInput.value.trim().toUpperCase();
    const tokenVal = tokenInput.value.trim();
    let invalid = false;
    if (!orderNum) {
      orderErr.textContent = "Enter an order number.";
      orderErr.hidden = false;
      orderInput.classList.add("mb-input-error");
      invalid = true;
    }
    if (!tokenVal) {
      tokenErr.textContent = "Enter the tracking code.";
      tokenErr.hidden = false;
      tokenInput.classList.add("mb-input-error");
      invalid = true;
    }
    if (invalid) {
      (orderNum ? tokenInput : orderInput).focus();
      return;
    }
    onSubmit(orderNum, tokenVal);
  });

  card.appendChild(form);
  return card;
}

registerPageController("orders", {
  mount(container) {
    ensureIconSprite();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();
    const cartStore = getCartStore();
    const headerHost = container.querySelector("#mb-header-host");
    const root = container.querySelector("#po-orders-root");

    let destroyed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let cleanupDossier = () => {};
    let hasAnimatedTitle = false;
    let pollTimer = null;
    let isAuthenticated = false;
    let currentOrders = [];
    let feedbackByOrder = new Map();

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      stopPolling();
      const hasActive = currentOrders.some((o) => !isPastOrder(o.status));
      if (!hasActive) return;
      pollTimer = setInterval(() => {
        if (destroyed || document.visibilityState !== "visible") return;
        hydrateOrders({ showSuccessToast: false, silent: true });
      }, POLL_INTERVAL_MS);
    };

    const onVisibilityChange = () => {
      if (destroyed) return;
      if (document.visibilityState === "visible" && currentOrders.some((o) => !isPastOrder(o.status))) {
        hydrateOrders({ showSuccessToast: false, silent: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const renderHeader = (activeBranch, branches) => {
      detachHeader();
      detachHeader = mountCustomerHeader(headerHost, {
        activeRoute: "orders",
        branch: activeBranch,
        branches,
        cartStore,
        onBranchSwitched: (nextBranch) => {
          renderHeader(nextBranch, branches);
          showToast(`Switched branch to ${nextBranch.name}.`);
        }
      });
    };

    const mountHeaderWithBranches = async () => {
      let branches = [];
      try {
        branches = await fetchBranches();
      } catch {
        branches = [];
      }
      if (destroyed) return;
      const selectedId = getSelectedBranchId() || "";
      const activeBranch = branches.find((b) => b.id === selectedId) || null;
      renderHeader(activeBranch, branches);
    };

    detachHeader = mountCustomerHeader(headerHost, {
      activeRoute: "orders",
      cartStore
    });
    mountHeaderWithBranches();

    const goTrackOrder = (orderNum, tokenVal) => {
      const qs = tokenVal
        ? new URLSearchParams({ order: orderNum, token: tokenVal }).toString()
        : new URLSearchParams({ order: orderNum }).toString();
      navigateTo(`/order-status?${qs}`);
    };

    const addOrderItemsToCart = (order, menuData) => {
      const menuItems = Array.isArray(menuData?.items) ? menuData.items : [];
      const itemMap = new Map(menuItems.map((m) => [m.id, m]));
      cartStore.setCatalog(menuData?.branch || null, menuItems);

      let addedCount = 0;
      let skippedCount = 0;

      for (const line of order.items) {
        const prod = itemMap.get(line.productId);
        if (!prod || !prod.available || prod.soldOut) {
          skippedCount += 1;
          continue;
        }
        let variantId = "";
        if (Array.isArray(prod.variants) && prod.variants.length > 0) {
          const matched =
            prod.variants.find((v) => v.id === line.variantId) ||
            prod.variants.find((v) => v.isDefault) ||
            prod.variants[0];
          variantId = matched ? matched.id : "";
        }
        const validOptionIds = new Set((prod.options || []).map((o) => o.id));
        const excludedOptions = (line.excluded || []).filter((k) => validOptionIds.has(k));

        cartStore.addItem({
          productId: prod.id,
          variantId,
          excludedOptions,
          specialRequest: line.specialRequest || "",
          qty: line.qty,
          branchId: order.branchId
        });
        addedCount += 1;
      }

      if (addedCount === 0) {
        showToast("None of the items from this order are currently available at this branch.");
        return;
      }
      if (skippedCount > 0) {
        showToast(`Added ${addedCount} available item${addedCount === 1 ? "" : "s"} (${skippedCount} unavailable skipped).`);
      } else {
        showToast(`Added items from ${order.orderNumber} to your cart.`);
      }
      navigateTo("/cart");
    };

    const handleReorder = async (order, triggerBtn) => {
      if (!isAuthenticated) {
        showToast("Sign in to reorder items into your tray.", {
          actionLabel: "Sign in",
          duration: 5000,
          onAction: () => navigateTo("/login?next=/order")
        });
        return;
      }
      if (!order.branchId || !order.items.length) {
        showToast("This order has no items available to reorder.");
        return;
      }
      triggerBtn.disabled = true;
      try {
        const menuData = await fetchBranchMenu(order.branchId, { force: true });
        if (destroyed) return;
        const state = cartStore.getState();
        if (state.totals.itemCount > 0 && state.branchId && state.branchId !== order.branchId) {
          openConfirmSheet({
            title: `Switch to ${order.branchName}?`,
            message: `Your cart currently has ${state.totals.itemCount} item${state.totals.itemCount === 1 ? "" : "s"} from another branch. Reordering from ${order.branchName} will replace your current cart.`,
            confirmLabel: "Switch & Reorder",
            cancelLabel: "Keep current cart",
            danger: true,
            onConfirm: () => {
              cartStore.switchBranch(order.branchId, { clearCart: true });
              addOrderItemsToCart(order, menuData);
            }
          });
          return;
        }
        if (state.branchId !== order.branchId) {
          cartStore.switchBranch(order.branchId, { clearCart: false });
        }
        addOrderItemsToCart(order, menuData);
      } catch (err) {
        showToast(err?.message || "Unable to load branch menu for reorder.");
      } finally {
        if (!destroyed) triggerBtn.disabled = false;
      }
    };

    const buildOrderCard = (order) => {
      const active = !isPastOrder(order.status);
      const card = document.createElement("article");
      card.className = active ? "po-order-card po-order-card--active" : "po-order-card po-order-card--past";
      card.setAttribute("data-enter", "");

      const rivet = document.createElement("div");
      rivet.className = "po-folder-tab po-order-card__rivet";
      const rLbl = document.createElement("span");
      rLbl.className = "po-folder-tab__code";
      const rDot = document.createElement("span");
      rDot.className = "mb-rivet-head__dot";
      rDot.setAttribute("aria-hidden", "true");
      const rTxt = document.createElement("span");
      rTxt.textContent = active ? `LIVE DOSSIER · ${order.orderNumber}` : `ARCHIVE FILE · ${order.orderNumber}`;
      rLbl.appendChild(rDot);
      rLbl.appendChild(rTxt);
      rivet.appendChild(rLbl);
      if (order.createdAt) {
        const timeEl = document.createElement("span");
        timeEl.className = "po-order-card__time";
        timeEl.textContent = formatDateTime(order.createdAt);
        rivet.appendChild(timeEl);
      }
      card.appendChild(rivet);

      const inner = document.createElement("div");
      inner.className = "po-order-card__inner";

      const top = document.createElement("div");
      top.className = "po-order-card__top";

      const idBlock = document.createElement("div");
      const numEl = document.createElement("h3");
      numEl.className = "po-order-card__num";
      numEl.textContent = order.orderNumber;
      idBlock.appendChild(numEl);
      top.appendChild(idBlock);

      const badge = document.createElement("span");
      badge.className = getStatusBadgeClass(order.status);
      if (active) {
        const dot = document.createElement("span");
        dot.className = "po-live-dot";
        dot.setAttribute("aria-hidden", "true");
        badge.appendChild(dot);
      }
      const badgeTxt = document.createElement("span");
      badgeTxt.textContent = ORDER_STATUS_LABELS[order.status] || order.status;
      badge.appendChild(badgeTxt);
      top.appendChild(badge);
      inner.appendChild(top);

      const branchRow = document.createElement("div");
      branchRow.className = "po-order-card__branch";
      branchRow.appendChild(createIcon("ico-pin", { size: 17 }));
      const branchCopy = document.createElement("div");
      const bName = document.createElement("div");
      bName.className = "po-order-card__branch-name";
      bName.textContent = order.branchName;
      branchCopy.appendChild(bName);
      if (order.branchAddress) {
        const bAddr = document.createElement("div");
        bAddr.className = "po-order-card__branch-addr";
        bAddr.textContent = order.branchAddress;
        branchCopy.appendChild(bAddr);
      }
      branchRow.appendChild(branchCopy);
      inner.appendChild(branchRow);

      const chips = document.createElement("div");
      chips.className = "po-chip-row";
      const modeChip = document.createElement("span");
      modeChip.className = "po-chip";
      modeChip.appendChild(createIcon(order.orderType === ORDER_TYPE_DELIVERY ? "ico-delivery" : "ico-bag", { size: 15 }));
      const modeTxt = document.createElement("span");
      modeTxt.textContent = ORDER_TYPE_LABELS[order.orderType] || "Pick-up";
      modeChip.appendChild(modeTxt);
      chips.appendChild(modeChip);

      const payChip = document.createElement("span");
      payChip.className = "po-chip";
      payChip.appendChild(createIcon(order.paymentMethod === "pay_at_counter" ? "ico-counter" : "ico-cash", { size: 15 }));
      const payTxt = document.createElement("span");
      payTxt.textContent = PAYMENT_METHOD_LABELS[order.paymentMethod] || "Pay at the Counter";
      payChip.appendChild(payTxt);
      chips.appendChild(payChip);
      inner.appendChild(chips);

      const summary = document.createElement("div");
      summary.className = "po-order-card__summary";
      const itemsSpan = document.createElement("span");
      itemsSpan.className = "po-order-card__items";
      itemsSpan.textContent = summarizeItems(order.items);
      const totalSpan = document.createElement("span");
      totalSpan.className = "po-order-card__total";
      totalSpan.textContent = formatPeso(order.totalPhp);
      summary.appendChild(itemsSpan);
      summary.appendChild(totalSpan);
      inner.appendChild(summary);

      if (Array.isArray(order.items) && order.items.length > 0) {
        const peekBtn = document.createElement("button");
        peekBtn.type = "button";
        peekBtn.className = "po-order-card__peek-btn";
        peekBtn.setAttribute("aria-expanded", "false");
        peekBtn.textContent = `Items preview (${order.items.length})`;

        const peekList = document.createElement("ul");
        peekList.className = "po-order-card__peek-list";
        peekList.hidden = true;
        for (const it of order.items) {
          const li = document.createElement("li");
          li.className = "po-order-card__peek-item";
          const nameSpan = document.createElement("span");
          const variantText = it.variantLabel ? ` (${it.variantLabel})` : "";
          nameSpan.textContent = `${it.qty}× ${it.productName}${variantText}`;
          const amtSpan = document.createElement("span");
          amtSpan.className = "po-order-card__peek-amt";
          const lineAmt = it.lineTotalPhp || it.unitPricePhp * it.qty;
          amtSpan.textContent = lineAmt > 0 ? formatPeso(lineAmt) : "—";
          li.appendChild(nameSpan);
          li.appendChild(amtSpan);
          peekList.appendChild(li);
        }

        let peekOpen = false;
        peekBtn.addEventListener("click", () => {
          peekOpen = !peekOpen;
          peekBtn.setAttribute("aria-expanded", String(peekOpen));
          peekBtn.classList.toggle("is-open", peekOpen);
          animateHeightCollapse(peekList, peekOpen);
        });

        inner.appendChild(peekBtn);
        inner.appendChild(peekList);
      }

      if (order.discountAmountPhp > 0) {
        const promoBar = document.createElement("div");
        promoBar.className = "po-order-card__promo";
        const pLeft = document.createElement("div");
        pLeft.className = "po-order-card__promo-left";
        const pLbl = document.createElement("span");
        pLbl.textContent = order.discountCode ? "Promo" : (order.discountLabel || "Discount");
        pLeft.appendChild(pLbl);
        if (order.discountCode) {
          const pCode = document.createElement("span");
          pCode.className = "po-promo-code";
          pCode.textContent = order.discountCode;
          pLeft.appendChild(pCode);
          if (order.discountLabel) {
            const pDesc = document.createElement("span");
            pDesc.textContent = order.discountLabel;
            pLeft.appendChild(pDesc);
          }
        }
        const pVal = document.createElement("span");
        pVal.className = "po-order-card__promo-val";
        pVal.textContent = `-${formatPeso(order.discountAmountPhp)}`;
        promoBar.appendChild(pLeft);
        promoBar.appendChild(pVal);
        inner.appendChild(promoBar);
      }

      const actions = document.createElement("div");
      actions.className = "po-order-card__actions";

      const qs = isAuthenticated && order.customerId
        ? new URLSearchParams({ order: order.orderNumber }).toString()
        : new URLSearchParams({ order: order.orderNumber, token: order.trackingToken }).toString();
      const viewLink = document.createElement("a");
      viewLink.className = active ? "mb-btn mb-btn--accent" : "mb-btn mb-btn--primary";
      viewLink.href = `/order-status?${qs}`;
      viewLink.appendChild(createIcon("ico-receipt", { size: 17 }));
      const viewSpan = document.createElement("span");
      viewSpan.textContent = "View Receipt & Track";
      viewLink.appendChild(viewSpan);

      const reorderBtn = document.createElement("button");
      reorderBtn.type = "button";
      reorderBtn.className = isAuthenticated
        ? "mb-btn mb-btn--secondary"
        : "mb-btn mb-btn--secondary is-auth-locked";
      if (!isAuthenticated) {
        reorderBtn.setAttribute("aria-disabled", "true");
        reorderBtn.style.opacity = "0.72";
        reorderBtn.style.borderStyle = "dashed";
        reorderBtn.setAttribute("aria-label", "Reorder (sign in required)");
      } else {
        reorderBtn.setAttribute("aria-label", "Reorder");
      }
      reorderBtn.appendChild(createIcon(isAuthenticated ? "ico-tray" : "ico-lock", { size: 17 }));
      const reorderSpan = document.createElement("span");
      reorderSpan.textContent = "Reorder";
      reorderBtn.appendChild(reorderSpan);
      reorderBtn.addEventListener("click", () => handleReorder(order, reorderBtn));

      actions.appendChild(viewLink);
      actions.appendChild(reorderBtn);
      inner.appendChild(actions);

      if (isAuthenticated && order.status === "completed") {
        const fbInfo = feedbackByOrder.get(order.orderNumber) || null;
        const fbRow = document.createElement("div");
        fbRow.className = "fb-card-row";

        if (fbInfo?.hasFeedback) {
          const scoreEl = document.createElement("span");
          scoreEl.className = "fb-card-row__score";
          scoreEl.textContent = `Your rating: ${fbInfo.overallRating} / 5`;
          fbRow.appendChild(scoreEl);

          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "fb-card-row__btn fb-card-row__btn--ghost";
          editBtn.textContent = fbInfo.canEdit ? "Edit rating" : "View rating";
          editBtn.addEventListener("click", () => {
            openFeedbackSheet({
              orderNumber: order.orderNumber,
              orderType: order.orderType,
              items: [],
              existingFeedback: null,
              readOnly: !fbInfo.canEdit,
              onSaved: (savedFb) => {
                if (destroyed) return;
                feedbackByOrder.set(order.orderNumber, {
                  ...fbInfo,
                  hasFeedback: true,
                  overallRating: savedFb.overallRating,
                  canEdit: Boolean(savedFb.canEdit),
                  editLockedAt: savedFb.editLockedAt
                });
                renderPage({ orders: currentOrders, syncing: false });
              }
            });
          });
          fbRow.appendChild(editBtn);
          inner.appendChild(fbRow);

          if (fbInfo.hasPublicReply && fbInfo.publicReplyText) {
            markBranchReplySeen(order.orderNumber, fbInfo.publicReplyAt);
            const replyBox = document.createElement("div");
            replyBox.className = "fb-reply-box";
            const rHead = document.createElement("div");
            rHead.className = "fb-reply-box__head";
            rHead.textContent = `Branch reply · ${order.branchName || "MenuBurger"}`;
            const rText = document.createElement("p");
            rText.className = "fb-reply-box__text";
            rText.textContent = fbInfo.publicReplyText;
            replyBox.appendChild(rHead);
            replyBox.appendChild(rText);
            inner.appendChild(replyBox);
          }
        } else {
          const promptEl = document.createElement("span");
          promptEl.className = "fb-card-row__score";
          promptEl.textContent = "Order complete";
          fbRow.appendChild(promptEl);

          const rateBtn = document.createElement("button");
          rateBtn.type = "button";
          rateBtn.className = "fb-card-row__btn";
          rateBtn.textContent = "Rate this order";
          rateBtn.addEventListener("click", () => {
            openFeedbackSheet({
              orderNumber: order.orderNumber,
              orderType: order.orderType,
              items: [],
              existingFeedback: null,
              readOnly: false,
              onSaved: (savedFb) => {
                if (destroyed) return;
                feedbackByOrder.set(order.orderNumber, {
                  orderNumber: order.orderNumber,
                  hasFeedback: true,
                  overallRating: savedFb.overallRating,
                  canEdit: Boolean(savedFb.canEdit),
                  editLockedAt: savedFb.editLockedAt,
                  hasPublicReply: false
                });
                renderPage({ orders: currentOrders, syncing: false });
              }
            });
          });
          fbRow.appendChild(rateBtn);
          inner.appendChild(fbRow);
        }
      }

      card.appendChild(inner);

      return card;
    };

    const renderPage = ({ orders = [], error = null, syncing = false } = {}) => {
      if (destroyed || !root) return;
      currentOrders = orders;
      revertSplit();
      root.textContent = "";

      const wrap = document.createElement("div");
      wrap.className = "po-container";

      const pageHead = document.createElement("div");
      pageHead.className = "po-page-head";
      pageHead.setAttribute("data-enter", "");

      const headCopy = document.createElement("div");
      headCopy.className = "po-page-head__copy";
      const ribbon = document.createElement("span");
      ribbon.className = "mb-ribbon";
      ribbon.textContent = "LIVE KITCHEN TRACKING";
      const title = document.createElement("h1");
      title.className = "po-page-title";
      title.textContent = "MY ORDERS";
      const subtitle = document.createElement("p");
      subtitle.className = "po-page-subtitle";
      subtitle.textContent = isAuthenticated
        ? "Synced to your MenuBurger account with live status updates across Tunasan and Biñan."
        : "Sign in to sync your orders across sessions, or track a previous order using its reference code.";
      headCopy.appendChild(ribbon);
      headCopy.appendChild(title);
      headCopy.appendChild(subtitle);
      pageHead.appendChild(headCopy);

      const headActions = document.createElement("div");
      headActions.className = "po-page-head__actions";

      const refreshBtn = document.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.className = `po-refresh-btn${syncing ? " is-spinning" : ""}`;
      refreshBtn.disabled = syncing;
      refreshBtn.appendChild(createIcon("ico-refresh", { size: 17 }));
      const rSpan = document.createElement("span");
      rSpan.textContent = syncing ? "Syncing..." : "Refresh";
      refreshBtn.appendChild(rSpan);
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.classList.add("is-spinning");
        await hydrateOrders({ showSuccessToast: true });
        if (!destroyed) {
          refreshBtn.disabled = false;
          refreshBtn.classList.remove("is-spinning");
        }
      });
      headActions.appendChild(refreshBtn);

      const menuCta = document.createElement("a");
      menuCta.className = "mb-btn mb-btn--accent";
      menuCta.href = "/order";
      menuCta.appendChild(createIcon("ico-flame", { size: 18 }));
      const menuSpan = document.createElement("span");
      menuSpan.textContent = "Explore Menu";
      menuCta.appendChild(menuSpan);
      headActions.appendChild(menuCta);
      pageHead.appendChild(headActions);

      wrap.appendChild(pageHead);

      if (!isAuthenticated) {
        const signInCard = document.createElement("section");
        signInCard.className = "po-auth-banner";
        const copyBox = document.createElement("div");
        copyBox.className = "po-auth-banner__copy";
        const bTitle = document.createElement("h2");
        bTitle.className = "po-auth-banner__title";
        bTitle.textContent = "Sign in to see your account orders";
        const bDesc = document.createElement("p");
        bDesc.className = "po-auth-banner__desc";
        bDesc.textContent = "Your active orders, receipts, and saved details stay linked to your MenuBurger account on any device.";
        copyBox.appendChild(bTitle);
        copyBox.appendChild(bDesc);

        const bActions = document.createElement("div");
        bActions.className = "po-auth-banner__actions";
        const loginLink = document.createElement("a");
        loginLink.className = "mb-btn mb-btn--primary";
        loginLink.href = "/login?next=/orders";
        loginLink.textContent = "Sign in";
        const signupLink = document.createElement("a");
        signupLink.className = "mb-btn mb-btn--secondary";
        signupLink.href = "/signup?next=/orders";
        signupLink.textContent = "Create account";
        bActions.appendChild(loginLink);
        bActions.appendChild(signupLink);

        signInCard.appendChild(copyBox);
        signInCard.appendChild(bActions);
        wrap.appendChild(signInCard);
      }

      if (error && orders.length === 0) {
        const errCard = document.createElement("section");
        errCard.className = "mb-empty-card";
        errCard.appendChild(createSpotIllustration("offline-error", "po-empty__art"));
        const errTitle = document.createElement("h2");
        errTitle.className = "mb-empty-card__title";
        errTitle.textContent = "Unable to load your orders";
        const errCopy = document.createElement("p");
        errCopy.className = "mb-empty-card__copy";
        errCopy.textContent = error;
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "mb-btn mb-btn--primary";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => hydrateOrders({ showSuccessToast: false }));
        errCard.appendChild(errTitle);
        errCard.appendChild(errCopy);
        errCard.appendChild(retryBtn);
        wrap.appendChild(errCard);
      } else if (orders.length === 0) {
        const empty = document.createElement("section");
        empty.className = "mb-empty-card";
        empty.appendChild(createSpotIllustration("empty-orders", "po-empty__art"));
        const emptyTitle = document.createElement("h2");
        emptyTitle.className = "mb-empty-card__title";
        emptyTitle.textContent = isAuthenticated ? "No orders on your account yet" : "No guest orders on this device";
        const emptyCopy = document.createElement("p");
        emptyCopy.className = "mb-empty-card__copy";
        emptyCopy.textContent = "Place a Delivery or Pick-up order from Tunasan or Biñan and it will appear here with live kitchen updates.";
        const cta = document.createElement("a");
        cta.className = "mb-btn mb-btn--primary";
        cta.href = "/order";
        cta.textContent = "Explore Menu";
        empty.appendChild(emptyTitle);
        empty.appendChild(emptyCopy);
        empty.appendChild(cta);
        wrap.appendChild(empty);
      } else {
        const activeOrders = orders.filter((o) => !isPastOrder(o.status));
        const pastOrders = orders.filter((o) => isPastOrder(o.status));

        if (activeOrders.length > 0) {
          const activeSec = document.createElement("section");
          activeSec.className = "po-section";
          const secHead = document.createElement("div");
          secHead.className = "po-section__head";
          const secTitle = document.createElement("h2");
          secTitle.className = "po-section__title";
          secTitle.textContent = "Active Orders";
          const secCount = document.createElement("span");
          secCount.className = "po-section__count";
          secCount.textContent = String(activeOrders.length);
          secHead.appendChild(secTitle);
          secHead.appendChild(secCount);
          activeSec.appendChild(secHead);

          const grid = document.createElement("div");
          grid.className = "po-orders-grid";
          for (const ord of activeOrders) {
            grid.appendChild(buildOrderCard(ord));
          }
          activeSec.appendChild(grid);
          wrap.appendChild(activeSec);
        }

        if (pastOrders.length > 0) {
          const pastSec = document.createElement("section");
          pastSec.className = "po-section";
          const secHead = document.createElement("div");
          secHead.className = "po-section__head";
          const secTitle = document.createElement("h2");
          secTitle.className = "po-section__title";
          secTitle.textContent = "Order History";
          const secCount = document.createElement("span");
          secCount.className = "po-section__count";
          secCount.textContent = String(pastOrders.length);
          secHead.appendChild(secTitle);
          secHead.appendChild(secCount);
          pastSec.appendChild(secHead);

          const grid = document.createElement("div");
          grid.className = "po-orders-grid";
          for (const ord of pastOrders) {
            grid.appendChild(buildOrderCard(ord));
          }
          pastSec.appendChild(grid);
          wrap.appendChild(pastSec);
        }
      }

      wrap.appendChild(createLookupSection(goTrackOrder));
      root.appendChild(wrap);

      cleanupDossier();
      const dossierCards = root.querySelectorAll(".po-order-card, .po-lookup-card");
      cleanupDossier = animateDossierStack(dossierCards);

      if (!hasAnimatedTitle) {
        hasAnimatedTitle = true;
        revertSplit = revealTextWithSplitType(title, { y: 18, duration: 0.55 });
      }
      startPolling();
    };

    const hydrateOrders = async ({ showSuccessToast = false, silent = false } = {}) => {
      let timedOut = false;
      const safetyTimer = setTimeout(() => {
        timedOut = true;
        if (!destroyed && root) {
          const btn = root.querySelector(".po-refresh-btn");
          if (btn && btn.disabled) {
            btn.disabled = false;
            btn.classList.remove("is-spinning");
            const span = btn.querySelector("span");
            if (span) span.textContent = "Refresh";
          }
        }
      }, 10000);
      try {
        if (isAuthenticated) {
          const legacyTokens = getSavedOrderTokens();
          if (legacyTokens.length > 0) {
            try {
              const claimed = await claimGuestOrders(legacyTokens);
              if (claimed?.claimed > 0) clearSavedOrderTokens();
            } catch {}
          }
          const [res, fbStatus] = await Promise.all([
            fetchCustomerOrders(),
            fetchCustomerFeedbackStatus().catch(() => null)
          ]);
          if (destroyed) return;
          feedbackByOrder = new Map();
          if (fbStatus?.ok && Array.isArray(fbStatus.orders)) {
            for (const entry of fbStatus.orders) {
              if (entry?.orderNumber) feedbackByOrder.set(entry.orderNumber, entry);
            }
            const showDot =
              Number(fbStatus.unratedRecentCount) > 0 ||
              hasUnseenBranchReply(fbStatus.orders);
            setOrdersNavDot(showDot);
          }
          const list = Array.isArray(res?.orders) ? res.orders.map(normalizeOrder).filter(Boolean) : [];
          renderPage({ orders: list, syncing: false });
          if (showSuccessToast) showToast("Orders refreshed.");
          return;
        }

        const saved = getSavedOrderTokens();
        if (!saved.length) {
          renderPage({ orders: [], syncing: false });
          return;
        }
        const res = await lookupSavedOrders(saved);
        if (destroyed) return;
        const list = Array.isArray(res?.orders) ? res.orders.map(normalizeOrder).filter(Boolean) : [];
        renderPage({ orders: list, syncing: false });
        if (showSuccessToast) showToast("Orders refreshed.");
      } catch (err) {
        if (destroyed) return;
        if (silent && currentOrders.length > 0) return;
        renderPage({
          orders: currentOrders,
          syncing: false,
          error: err?.message || "Unable to reach MenuBurger server. Check your connection and try again."
        });
      } finally {
        clearTimeout(safetyTimer);
        if (!destroyed && !timedOut && root) {
          const btn = root.querySelector(".po-refresh-btn");
          if (btn && btn.disabled) {
            btn.disabled = false;
            btn.classList.remove("is-spinning");
            const span = btn.querySelector("span");
            if (span) span.textContent = "Refresh";
          }
        }
      }
    };

    const unsubAuth = subscribeCustomerAuth((nextAuth) => {
      if (destroyed) return;
      const nextAuthed = Boolean(nextAuth?.authenticated);
      if (nextAuthed !== isAuthenticated) {
        isAuthenticated = nextAuthed;
        currentOrders = [];
        hydrateOrders({ showSuccessToast: false, silent: true });
      }
    });

    const initialAuth = getCustomerAuthState();
    const cachedOrders = (!initialAuth.initialized || initialAuth.authenticated)
      ? getCachedCustomerOrders().map(normalizeOrder).filter(Boolean)
      : [];
    if (cachedOrders.length > 0) {
      isAuthenticated = true;
      renderPage({ orders: cachedOrders, syncing: false });
    } else if (initialAuth.initialized && !initialAuth.authenticated) {
      isAuthenticated = false;
      renderPage({ orders: [], syncing: false });
    }

    (async () => {
      const auth = await initCustomerAuth().catch(() => getCustomerAuthState());
      if (destroyed) return;
      isAuthenticated = Boolean(auth?.authenticated);
      await hydrateOrders({ showSuccessToast: false, silent: cachedOrders.length > 0 });
    })();

    return () => {
      destroyed = true;
      unsubAuth();
      stopPolling();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      cleanupDossier();
      revertSplit();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
