import {
  formatPeso,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS
} from "/shared/config.js";
import { formatPromoLine } from "/shared/discounts.js";
import {
  canCustomerCancel,
  getStatusFlowForOrderType,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS
} from "/shared/statusFlow.js";
import {
  cancelAccountOrder,
  fetchCustomerOrder,
  fetchCustomerOrders,
  fetchOrderFeedback,
  getCustomerAuthState,
  initCustomerAuth,
  subscribeCustomerAuth
} from "/scripts/core/customer-auth.js";
import {
  buildOrderStatusFeedbackSection,
  openFeedbackSheet
} from "/scripts/core/feedback-ui.js";
import {
  cancelCustomerOrder,
  fetchBranchMenu,
  fetchBranches,
  fetchOrderStatus
} from "/scripts/core/api.js";
import {
  getCartStore,
  getSavedOrderTokens,
  getSelectedBranchId,
  saveOrderToken
} from "/scripts/core/cart-store.js";
import {
  createIcon,
  createSpotIllustration,
  ensureIconSprite
} from "/scripts/core/icons.js";
import {
  animateDossierStack,
  createSubpageLenis,
  isReducedMotion,
  revealTextWithSplitType
} from "/scripts/core/motion.js";
import {
  mountCustomerHeader,
  mountOfflineBanner,
  openConfirmSheet,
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
    return new Intl.DateTimeFormat("en-PH", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(dt);
  } catch {
    return dt.toLocaleString();
  }
}

function formatClockTime(date) {
  if (!date) return "";
  try {
    return new Intl.DateTimeFormat("en-PH", {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit"
    }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

function normalizeOrder(raw, fallbackToken = "") {
  if (!raw || typeof raw !== "object") return null;
  const branchObj = raw.branch && typeof raw.branch === "object" ? raw.branch : {};
  const customerObj = raw.customer && typeof raw.customer === "object" ? raw.customer : {};
  const discountObj = raw.discount && typeof raw.discount === "object" ? raw.discount : {};
  const totalsObj = raw.totals && typeof raw.totals === "object" ? raw.totals : {};

  const orderType = raw.orderType === ORDER_TYPE_DELIVERY ? ORDER_TYPE_DELIVERY : "pickup";
  const paymentMethod = raw.paymentMethod || "cash";

  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => ({
        id: it.id ?? "",
        productId: it.productId ?? it.menuItemId ?? "",
        productName: it.productName ?? it.name ?? "Menu Item",
        variantId: it.variantId ?? "",
        variantLabel: it.variantLabel ?? "",
        excluded: Array.isArray(it.excluded)
          ? it.excluded
          : Array.isArray(it.excludedOptions)
            ? it.excludedOptions
            : [],
        customizationSummary: it.customizationSummary ?? "",
        specialRequest: it.specialRequest ?? it.note ?? "",
        unitPrice: Number(it.unitPrice ?? 0) || 0,
        qty: Math.max(1, Number(it.qty ?? it.quantity ?? 1) || 1),
        lineTotal: Number(it.lineTotal ?? 0) || 0
      }))
    : [];

  const statusHistory = Array.isArray(raw.statusHistory)
    ? raw.statusHistory.map((h) => ({
        status: h.status || "",
        note: h.note || "",
        at: h.at || h.createdAt || ""
      }))
    : [];

  return {
    id: raw.id ?? null,
    orderNumber: String(raw.orderNumber || ""),
    trackingToken: String(raw.trackingToken || fallbackToken || ""),
    branchId: branchObj.id ?? raw.branchId ?? "",
    branchName: branchObj.name ?? raw.branchName ?? "MenuBurger Branch",
    branchShortName: branchObj.shortName ?? raw.branchShortName ?? "",
    branchAddress: branchObj.address ?? raw.branchAddress ?? "",
    branchPhone: branchObj.phone ?? raw.branchPhone ?? "",
    orderType,
    paymentMethod,
    paymentStatus: raw.paymentStatus || "pending",
    status: raw.status || "placed",
    customerName: customerObj.name ?? raw.customerName ?? "",
    customerMobile: customerObj.mobile ?? raw.customerMobile ?? "",
    deliveryAddress: customerObj.deliveryAddress ?? raw.deliveryAddress ?? "",
    deliveryLandmark: customerObj.deliveryLandmark ?? raw.deliveryLandmark ?? "",
    cashChangeForPhp: customerObj.cashChangeFor ?? raw.cashChangeForPhp ?? null,
    orderNote: raw.orderNote || "",
    discountType: discountObj.type ?? raw.discountType ?? null,
    discountCode: discountObj.code ?? raw.discountCode ?? "",
    discountLabel: discountObj.label ?? raw.discountLabel ?? "",
    subtotalPhp: Number(totalsObj.subtotal ?? raw.subtotalPhp ?? 0) || 0,
    deliveryFeePhp: Number(totalsObj.deliveryFeePhp ?? raw.deliveryFeePhp ?? 0) || 0,
    discountAmountPhp: Number(totalsObj.discountAmount ?? discountObj.amount ?? raw.discountAmountPhp ?? 0) || 0,
    vatIncludedPhp: Number(totalsObj.vatIncluded ?? raw.vatIncludedPhp ?? 0) || 0,
    totalPhp: Number(totalsObj.total ?? raw.totalPhp ?? 0) || 0,
    cancelledReason: raw.cancelledReason || "",
    createdAt: raw.createdAt || "",
    items,
    statusHistory
  };
}

function getPaymentStatusLabel(order) {
  if (order.paymentStatus === "paid") return "Paid";
  if (order.paymentStatus === "voided" || order.status === "cancelled") return "Voided";
  if (order.orderType === ORDER_TYPE_DELIVERY) return "Cash on Delivery";
  return "Settle at Counter";
}

function getStatusBadgeClass(status) {
  if (status === "completed") return "po-status-badge po-status-badge--completed";
  if (status === "cancelled") return "po-status-badge po-status-badge--cancelled";
  if (status === "ready_for_pickup" || status === "ready_for_delivery" || status === "out_for_delivery") {
    return "po-status-badge po-status-badge--dispatch";
  }
  return "po-status-badge po-status-badge--active";
}

function isTerminalStatus(status) {
  return status === "completed" || status === "cancelled";
}

function createChip(text, iconId = "", extraClass = "") {
  const chip = document.createElement("span");
  chip.className = extraClass ? `po-chip ${extraClass}` : "po-chip";
  if (iconId) chip.appendChild(createIcon(iconId, { size: 16 }));
  const span = document.createElement("span");
  span.textContent = text;
  chip.appendChild(span);
  return chip;
}

function createLookupCard({ initialOrder = "", initialToken = "", heading = "Track an order", subtitle = "Enter the order number and tracking code from your confirmation screen.", centered = false, onSubmit }) {
  const card = document.createElement("section");
  card.className = centered ? "po-lookup-card po-lookup-card--centered" : "po-lookup-card";

  const folderTab = document.createElement("div");
  folderTab.className = "po-folder-tab po-folder-tab--lookup";
  const tabCode = document.createElement("span");
  tabCode.className = "po-folder-tab__code";
  tabCode.textContent = "ARCHIVE LOOKUP";
  const tabTag = document.createElement("span");
  tabTag.className = "po-folder-tab__tag";
  tabTag.textContent = "LIVE STATUS";
  folderTab.appendChild(tabCode);
  folderTab.appendChild(tabTag);
  card.appendChild(folderTab);

  const head = document.createElement("div");
  head.className = "po-panel__head";
  const title = document.createElement("h2");
  title.className = "po-panel__title";
  title.appendChild(createIcon("ico-search", { size: 22 }));
  const titleTxt = document.createElement("span");
  titleTxt.textContent = heading;
  title.appendChild(titleTxt);
  head.appendChild(title);
  card.appendChild(head);

  const copy = document.createElement("p");
  copy.className = "po-hero__subtitle";
  copy.textContent = subtitle;
  card.appendChild(copy);

  const form = document.createElement("form");
  form.className = "po-lookup-form";
  form.noValidate = true;

  const fields = document.createElement("div");
  fields.className = "po-lookup-fields";

  const orderField = document.createElement("div");
  orderField.className = "po-field";
  const orderLabel = document.createElement("label");
  orderLabel.className = "po-label";
  orderLabel.htmlFor = "po-lookup-order";
  orderLabel.textContent = "Order Number";
  const orderInput = document.createElement("input");
  orderInput.id = "po-lookup-order";
  orderInput.name = "order";
  orderInput.type = "text";
  orderInput.className = "po-input";
  orderInput.autocomplete = "off";
  orderInput.placeholder = "MB-20260401-0001";
  orderInput.value = initialOrder;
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
  tokenLabel.htmlFor = "po-lookup-token";
  tokenLabel.textContent = "Tracking Code";
  const tokenInput = document.createElement("input");
  tokenInput.id = "po-lookup-token";
  tokenInput.name = "token";
  tokenInput.type = "text";
  tokenInput.className = "po-input";
  tokenInput.autocomplete = "off";
  tokenInput.placeholder = "Paste tracking code";
  tokenInput.value = initialToken;
  const tokenErr = document.createElement("div");
  tokenErr.className = "mb-field-error";
  tokenErr.hidden = true;
  tokenField.appendChild(tokenLabel);
  tokenField.appendChild(tokenInput);
  tokenField.appendChild(tokenErr);

  fields.appendChild(orderField);
  fields.appendChild(tokenField);
  form.appendChild(fields);

  const actions = document.createElement("div");
  actions.className = "po-footer-actions__group";
  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "mb-btn mb-btn--primary";
  submitBtn.appendChild(createIcon("ico-receipt", { size: 18 }));
  const btnLbl = document.createElement("span");
  btnLbl.textContent = "Find Order";
  submitBtn.appendChild(btnLbl);
  actions.appendChild(submitBtn);

  const browseLink = document.createElement("a");
  browseLink.className = "mb-btn mb-btn--secondary";
  browseLink.href = "/order";
  browseLink.textContent = "Browse Menu";
  actions.appendChild(browseLink);

  form.appendChild(actions);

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
    let bad = false;
    if (!orderNum) {
      orderErr.textContent = "Enter your MenuBurger order number.";
      orderErr.hidden = false;
      orderInput.classList.add("mb-input-error");
      bad = true;
    }
    if (!tokenVal) {
      tokenErr.textContent = "Enter the tracking code for this order.";
      tokenErr.hidden = false;
      tokenInput.classList.add("mb-input-error");
      bad = true;
    }
    if (bad) {
      (orderNum ? tokenInput : orderInput).focus();
      return;
    }
    onSubmit(orderNum, tokenVal);
  });

  card.appendChild(form);
  return card;
}

function buildSpineSection(order, { onCancelClick }) {
  const panel = document.createElement("section");
  panel.className = "po-panel";
  panel.setAttribute("aria-label", "Live order progress");

  const head = document.createElement("div");
  head.className = "po-panel__head";

  const title = document.createElement("h2");
  title.className = "po-panel__title";
  title.appendChild(createIcon(order.orderType === ORDER_TYPE_DELIVERY ? "ico-delivery" : "ico-bag", { size: 22 }));
  const titleSpan = document.createElement("span");
  titleSpan.textContent = order.orderType === ORDER_TYPE_DELIVERY ? "Delivery Progress" : "Pick-up Progress";
  title.appendChild(titleSpan);
  head.appendChild(title);

  const flow = getStatusFlowForOrderType(order.orderType);
  const meta = document.createElement("span");
  meta.className = "po-panel__meta";
  if (order.status === "cancelled") {
    meta.textContent = "Cancelled";
  } else {
    const idx = Math.max(0, flow.indexOf(order.status));
    meta.textContent = `Step ${idx + 1} of ${flow.length}`;
  }
  head.appendChild(meta);
  panel.appendChild(head);

  const historyByStatus = new Map();
  for (const h of order.statusHistory) {
    if (h.status) historyByStatus.set(h.status, h);
  }

  if (order.status === "cancelled") {
    const box = document.createElement("div");
    box.className = "po-cancelled-box";

    const boxHead = document.createElement("div");
    boxHead.className = "po-cancelled-box__head";
    boxHead.appendChild(createIcon("ico-alert", { size: 22 }));
    const h3 = document.createElement("span");
    h3.textContent = "Order Cancelled";
    boxHead.appendChild(h3);
    box.appendChild(boxHead);

    const reason = document.createElement("p");
    reason.className = "po-cancelled-box__reason";
    reason.textContent = `Reason: ${order.cancelledReason || "Cancelled by customer"}`;
    box.appendChild(reason);

    const restock = document.createElement("div");
    restock.className = "po-cancelled-box__restock";
    restock.appendChild(createIcon("ico-check", { size: 16 }));
    const restockText = document.createElement("span");
    restockText.textContent = "Deducted branch ingredients have been restored.";
    restock.appendChild(restockText);
    box.appendChild(restock);

    const cancelEntry = historyByStatus.get("cancelled");
    if (cancelEntry && cancelEntry.at) {
      const timeNote = document.createElement("span");
      timeNote.className = "po-step__time";
      timeNote.textContent = `Cancelled on ${formatDateTime(cancelEntry.at)}`;
      box.appendChild(timeNote);
    }

    panel.appendChild(box);

    if (order.statusHistory.length > 0) {
      const histList = document.createElement("ul");
      histList.className = "po-history-list";
      for (const entry of order.statusHistory) {
        const li = document.createElement("li");
        li.className = "po-history-item";
        const st = document.createElement("span");
        st.className = "po-history-item__title";
        st.textContent = ORDER_STATUS_LABELS[entry.status] || entry.status;
        const tm = document.createElement("span");
        tm.className = "po-step__time";
        tm.textContent = formatDateTime(entry.at);
        li.appendChild(st);
        li.appendChild(tm);
        if (entry.note) {
          const nt = document.createElement("span");
          nt.className = "po-history-item__note";
          nt.textContent = entry.note;
          li.appendChild(nt);
        }
        histList.appendChild(li);
      }
      panel.appendChild(histList);
    }

    return panel;
  }

  const activeIdx = flow.indexOf(order.status);
  const progressRatio =
    order.status === "completed"
      ? 1
      : flow.length > 1 && activeIdx >= 0
        ? Math.max(0, Math.min(1, activeIdx / (flow.length - 1)))
        : 0;
  const spine = document.createElement("ol");
  spine.className = "po-spine";
  spine.style.setProperty("--spine-progress", `${Math.round(progressRatio * 100)}%`);

  flow.forEach((stepKey, idx) => {
    const isCompleted = order.status === "completed" ? idx <= activeIdx : idx < activeIdx;
    const isActive = order.status !== "completed" && idx === activeIdx;
    const stateClass = isCompleted ? "po-step--done" : isActive ? "po-step--active" : "po-step--upcoming";

    const li = document.createElement("li");
    li.className = `po-step ${stateClass}`;
    li.dataset.stepKey = stepKey;
    if (isActive) li.setAttribute("aria-current", "step");

    const rail = document.createElement("div");
    rail.className = "po-step__rail";
    const node = document.createElement("div");
    node.className = "po-step__node";
    if (isCompleted) {
      node.appendChild(createIcon("ico-check", { size: 18 }));
    } else {
      node.textContent = String(idx + 1);
    }
    rail.appendChild(node);
    li.appendChild(rail);

    const content = document.createElement("div");
    content.className = "po-step__content";

    const top = document.createElement("div");
    top.className = "po-step__top";
    const label = document.createElement("span");
    label.className = "po-step__label";
    label.textContent = ORDER_STATUS_LABELS[stepKey] || stepKey;
    top.appendChild(label);

    const hist = historyByStatus.get(stepKey);
    if (hist && hist.at) {
      const timeEl = document.createElement("span");
      timeEl.className = "po-step__time";
      timeEl.textContent = formatDateTime(hist.at);
      top.appendChild(timeEl);
    }
    content.appendChild(top);

    if (isActive || (order.status === "completed" && idx === flow.length - 1)) {
      const desc = document.createElement("p");
      desc.className = "po-step__desc";
      desc.textContent = ORDER_STATUS_DESCRIPTIONS[stepKey] || "";
      content.appendChild(desc);
    }

    if (hist && hist.note && (isCompleted || isActive)) {
      const note = document.createElement("span");
      note.className = "po-step__note";
      note.textContent = hist.note;
      content.appendChild(note);
    }

    li.appendChild(content);
    spine.appendChild(li);
  });

  panel.appendChild(spine);

  if (canCustomerCancel(order.status)) {
    const cancelBar = document.createElement("div");
    cancelBar.className = "po-cancel-bar";

    const copy = document.createElement("p");
    copy.className = "po-cancel-bar__copy";
    copy.textContent = "Need to change your order? You can cancel it while it is still awaiting branch confirmation.";
    cancelBar.appendChild(copy);

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mb-btn mb-btn--danger";
    cancelBtn.textContent = "Cancel Order";
    cancelBtn.addEventListener("click", onCancelClick);
    cancelBar.appendChild(cancelBtn);

    panel.appendChild(cancelBar);
  }

  return panel;
}

function buildReceiptSection(order) {
  const panel = document.createElement("section");
  panel.className = "po-panel";
  panel.setAttribute("aria-label", "Order receipt");

  const head = document.createElement("div");
  head.className = "po-panel__head";
  const title = document.createElement("h2");
  title.className = "po-panel__title";
  title.appendChild(createIcon("ico-receipt", { size: 22 }));
  const titleSpan = document.createElement("span");
  titleSpan.textContent = "Digital Receipt";
  title.appendChild(titleSpan);
  head.appendChild(title);

  const meta = document.createElement("span");
  meta.className = "po-panel__meta";
  meta.textContent = order.orderNumber;
  head.appendChild(meta);
  panel.appendChild(head);

  const branchBlock = document.createElement("div");
  branchBlock.className = "po-info-block";
  const branchLbl = document.createElement("span");
  branchLbl.className = "po-info-block__label";
  branchLbl.appendChild(createIcon("ico-counter", { size: 15 }));
  const branchLblTxt = document.createElement("span");
  branchLblTxt.textContent = "Branch";
  branchLbl.appendChild(branchLblTxt);
  const branchPrimary = document.createElement("div");
  branchPrimary.className = "po-info-block__primary";
  branchPrimary.textContent = order.branchName;
  branchBlock.appendChild(branchLbl);
  branchBlock.appendChild(branchPrimary);
  if (order.branchAddress) {
    const branchAddr = document.createElement("div");
    branchAddr.className = "po-info-block__secondary";
    branchAddr.textContent = order.branchAddress;
    branchBlock.appendChild(branchAddr);
  }
  if (order.branchPhone) {
    const branchPhone = document.createElement("div");
    branchPhone.className = "po-info-block__secondary";
    branchPhone.textContent = `Contact: ${order.branchPhone}`;
    branchBlock.appendChild(branchPhone);
  }
  panel.appendChild(branchBlock);

  if (order.orderType === ORDER_TYPE_DELIVERY && order.deliveryAddress) {
    const delivBlock = document.createElement("div");
    delivBlock.className = "po-info-block po-info-block--delivery";
    const delivLbl = document.createElement("span");
    delivLbl.className = "po-info-block__label";
    delivLbl.appendChild(createIcon("ico-pin", { size: 15 }));
    const delivLblTxt = document.createElement("span");
    delivLblTxt.textContent = "Delivery Address";
    delivLbl.appendChild(delivLblTxt);
    const delivPrimary = document.createElement("div");
    delivPrimary.className = "po-info-block__primary";
    delivPrimary.textContent = order.deliveryAddress;
    delivBlock.appendChild(delivLbl);
    delivBlock.appendChild(delivPrimary);
    if (order.deliveryLandmark) {
      const lm = document.createElement("div");
      lm.className = "po-info-block__secondary";
      lm.textContent = `Landmark: ${order.deliveryLandmark}`;
      delivBlock.appendChild(lm);
    }
    panel.appendChild(delivBlock);
  }

  const metaGrid = document.createElement("div");
  metaGrid.className = "po-meta-grid";

  const custBox = document.createElement("div");
  custBox.className = "po-info-block";
  const custLbl = document.createElement("span");
  custLbl.className = "po-info-block__label";
  custLbl.textContent = "Customer";
  const custVal = document.createElement("div");
  custVal.className = "po-info-block__primary";
  custVal.textContent = order.customerName || "Guest Customer";
  custBox.appendChild(custLbl);
  custBox.appendChild(custVal);
  if (order.customerMobile) {
    const custMob = document.createElement("div");
    custMob.className = "po-info-block__secondary";
    custMob.textContent = order.customerMobile;
    custBox.appendChild(custMob);
  }
  metaGrid.appendChild(custBox);

  const payBox = document.createElement("div");
  payBox.className = "po-info-block";
  const payLbl = document.createElement("span");
  payLbl.className = "po-info-block__label";
  payLbl.textContent = "Payment";
  const payVal = document.createElement("div");
  payVal.className = "po-info-block__primary";
  payVal.textContent = PAYMENT_METHOD_LABELS[order.paymentMethod] || "Cash";
  payBox.appendChild(payLbl);
  payBox.appendChild(payVal);
  const paySub = document.createElement("div");
  paySub.className = "po-info-block__secondary";
  if (order.cashChangeForPhp && Number(order.cashChangeForPhp) > 0) {
    const changeAmt = Math.max(0, Number(order.cashChangeForPhp) - order.totalPhp);
    paySub.textContent = `Change for ${formatPeso(order.cashChangeForPhp)} (est. change ${formatPeso(changeAmt)})`;
  } else {
    paySub.textContent = getPaymentStatusLabel(order);
  }
  payBox.appendChild(paySub);
  metaGrid.appendChild(payBox);
  panel.appendChild(metaGrid);

  if (order.orderNote) {
    const noteBox = document.createElement("div");
    noteBox.className = "po-info-block";
    const noteLbl = document.createElement("span");
    noteLbl.className = "po-info-block__label";
    noteLbl.textContent = "Order Note";
    const noteTxt = document.createElement("div");
    noteTxt.className = "po-info-block__secondary";
    noteTxt.textContent = order.orderNote;
    noteBox.appendChild(noteLbl);
    noteBox.appendChild(noteTxt);
    panel.appendChild(noteBox);
  }

  const itemsList = document.createElement("ul");
  itemsList.className = "po-receipt-items";
  for (const item of order.items) {
    const li = document.createElement("li");
    li.className = "po-receipt-line";

    const nameWrap = document.createElement("div");
    nameWrap.className = "po-receipt-line__name";
    const qtyBadge = document.createElement("span");
    qtyBadge.className = "po-receipt-line__qty";
    qtyBadge.textContent = `${item.qty}×`;
    nameWrap.appendChild(qtyBadge);
    const nameText = document.createElement("span");
    nameText.textContent = item.variantLabel ? `${item.productName} (${item.variantLabel})` : item.productName;
    nameWrap.appendChild(nameText);

    const lineTotal = document.createElement("span");
    lineTotal.className = "po-receipt-line__total";
    lineTotal.textContent = formatPeso(item.lineTotal);

    li.appendChild(nameWrap);
    li.appendChild(lineTotal);

    const metaDiv = document.createElement("div");
    metaDiv.className = "po-receipt-line__meta";
    const unitLine = document.createElement("span");
    unitLine.textContent = `${item.qty} × ${formatPeso(item.unitPrice)}`;
    metaDiv.appendChild(unitLine);

    if (item.customizationSummary) {
      const custLine = document.createElement("span");
      custLine.textContent = item.customizationSummary;
      metaDiv.appendChild(custLine);
    }

    if (item.specialRequest) {
      const reqLine = document.createElement("span");
      reqLine.className = "po-receipt-line__note";
      reqLine.textContent = `Request: ${item.specialRequest}`;
      metaDiv.appendChild(reqLine);
    }

    li.appendChild(metaDiv);
    itemsList.appendChild(li);
  }
  panel.appendChild(itemsList);

  const totals = document.createElement("div");
  totals.className = "po-totals";

  const addTotalRow = (label, value, modifier = "") => {
    const row = document.createElement("div");
    row.className = modifier ? `po-total-row ${modifier}` : "po-total-row";
    const l = document.createElement("span");
    l.textContent = label;
    const v = document.createElement("span");
    v.className = "po-total-row__val";
    v.textContent = value;
    row.appendChild(l);
    row.appendChild(v);
    totals.appendChild(row);
  };

  addTotalRow("Subtotal", formatPeso(order.subtotalPhp));

  if (order.discountAmountPhp > 0) {
    const promoInfo = formatPromoLine({
      code: order.discountCode,
      label: order.discountLabel
    });
    const row = document.createElement("div");
    row.className = "po-total-row po-total-row--discount";
    const wrap = document.createElement("div");
    wrap.className = "po-promo-wrap";
    const head = document.createElement("div");
    head.className = "po-promo-head";
    const prefix = document.createElement("span");
    prefix.textContent = order.discountCode ? "Promo" : (order.discountLabel || "Discount");
    head.appendChild(prefix);
    if (promoInfo.code) {
      const badge = document.createElement("span");
      badge.className = "po-promo-code";
      badge.textContent = promoInfo.code;
      head.appendChild(badge);
    }
    wrap.appendChild(head);
    if (order.discountCode && promoInfo.description) {
      const desc = document.createElement("span");
      desc.className = "po-promo-desc";
      desc.textContent = promoInfo.description;
      wrap.appendChild(desc);
    }
    const v = document.createElement("span");
    v.className = "po-total-row__val";
    v.textContent = `-${formatPeso(order.discountAmountPhp)}`;
    row.appendChild(wrap);
    row.appendChild(v);
    totals.appendChild(row);
  }

  if (order.orderType === ORDER_TYPE_DELIVERY) {
    addTotalRow(
      "Delivery Fee",
      order.deliveryFeePhp > 0 ? formatPeso(order.deliveryFeePhp) : `${formatPeso(0)} (Free)`
    );
  }

  addTotalRow("VAT Included (12%)", formatPeso(order.vatIncludedPhp));

  addTotalRow("Total", formatPeso(order.totalPhp), "po-total-row--grand");
  panel.appendChild(totals);

  return panel;
}

registerPageController("order-status", {
  mount(container) {
    ensureIconSprite();
    const detachOffline = mountOfflineBanner();
    const lenisApi = createSubpageLenis();
    const cartStore = getCartStore();
    const headerHost = container.querySelector("#mb-header-host");
    const root = container.querySelector("#po-order-status-root");

    let destroyed = false;
    let detachHeader = () => {};
    let revertSplit = () => {};
    let pollTimer = null;
    let inFlight = false;
    let currentOrder = null;
    let activeOrderNumber = "";
    let activeToken = "";
    let lastSyncedAt = null;
    let showInlineLookup = false;
    let hasAnimatedHero = false;
    let usingAccountApi = false;
    let isAuthenticated = Boolean(getCustomerAuthState().authenticated);
    let currentFeedbackData = null;
    let feedbackLoadedForOrder = "";
    let autoOpenedRateSheet = false;

    const addOrderItemsToCart = (order, menuData) => {
      if (!isAuthenticated) return;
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
      const selectedId = getSelectedBranchId() || currentOrder?.branchId || "";
      const activeBranch = branches.find((b) => b.id === selectedId) || null;
      renderHeader(activeBranch, branches);
    };

    detachHeader = mountCustomerHeader(headerHost, {
      activeRoute: "orders",
      cartStore
    });
    mountHeaderWithBranches();

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      stopPolling();
      if (!currentOrder || isTerminalStatus(currentOrder.status)) return;
      pollTimer = setInterval(() => {
        if (destroyed || document.visibilityState !== "visible") return;
        refreshOrder({ silent: true });
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (destroyed) return;
      if (document.visibilityState === "visible" && currentOrder && !isTerminalStatus(currentOrder.status)) {
        refreshOrder({ silent: true });
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const navigateToOrder = (orderNum, tokenVal) => {
      const qs = new URLSearchParams({ order: orderNum }).toString();
      const targetUrl = `/order-status?${qs}`;
      if (tokenVal) {
        saveOrderToken(orderNum, tokenVal);
      }
      if (window.location.pathname === "/order-status") {
        window.history.replaceState(null, "", targetUrl);
        showInlineLookup = false;
        hasAnimatedHero = false;
        loadOrder(orderNum, tokenVal);
        return;
      }
      navigateTo(targetUrl);
    };

    const renderLookupOnly = (message = "", initialOrder = "", initialToken = "", illustration = "") => {
      if (destroyed || !root) return;
      stopPolling();
      root.textContent = "";
      const wrap = document.createElement("div");
      wrap.className = "po-container";

      if (message) {
        const empty = document.createElement("section");
        empty.className = "mb-empty-card";
        empty.appendChild(createSpotIllustration(illustration || "not-found", "po-empty__art"));
        const h1 = document.createElement("h1");
        h1.className = "mb-empty-card__title";
        h1.textContent = illustration === "offline-error" ? "Could not reach server" : "Order not found";
        const p = document.createElement("p");
        p.className = "mb-empty-card__copy";
        p.textContent = message;
        empty.appendChild(h1);
        empty.appendChild(p);
        if (initialOrder && initialToken) {
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "mb-btn mb-btn--primary";
          retryBtn.textContent = "Try Again";
          retryBtn.addEventListener("click", () => loadOrder(initialOrder, initialToken));
          empty.appendChild(retryBtn);
        }
        wrap.appendChild(empty);
      }

      wrap.appendChild(
        createLookupCard({
          initialOrder,
          initialToken,
          heading: message ? "Check another order" : "Track your MenuBurger order",
          subtitle: "Enter your order number and tracking code to view live branch status and your digital receipt.",
          centered: true,
          onSubmit: navigateToOrder
        })
      );
      root.appendChild(wrap);
    };

    const renderOrderView = () => {
      if (destroyed || !root || !currentOrder) return;
      const order = currentOrder;
      revertSplit();
      root.textContent = "";

      const wrap = document.createElement("div");
      wrap.className = "po-container";

      const hero = document.createElement("section");
      hero.className = "po-hero";

      const heroBody = document.createElement("div");
      heroBody.className = "po-hero__body";

      const eyebrowRow = document.createElement("div");
      eyebrowRow.className = "po-hero__eyebrow-row";

      const statusBadge = document.createElement("span");
      statusBadge.className = getStatusBadgeClass(order.status);
      if (!isTerminalStatus(order.status)) {
        const dot = document.createElement("span");
        dot.className = "po-live-dot";
        dot.setAttribute("aria-hidden", "true");
        statusBadge.appendChild(dot);
      } else if (order.status === "completed") {
        statusBadge.appendChild(createIcon("ico-check", { size: 15 }));
      } else {
        statusBadge.appendChild(createIcon("ico-alert", { size: 15 }));
      }
      const badgeTxt = document.createElement("span");
      badgeTxt.textContent = ORDER_STATUS_LABELS[order.status] || order.status;
      statusBadge.appendChild(badgeTxt);
      eyebrowRow.appendChild(statusBadge);

      if (order.createdAt) {
        const placedTime = document.createElement("span");
        placedTime.className = "po-hero__time";
        placedTime.textContent = `Placed ${formatDateTime(order.createdAt)}`;
        eyebrowRow.appendChild(placedTime);
      }
      heroBody.appendChild(eyebrowRow);

      const titleGroup = document.createElement("div");
      titleGroup.className = "po-hero__title-group";
      const kicker = document.createElement("span");
      kicker.className = "po-hero__kicker";
      kicker.textContent = "Order Reference";
      const orderHeading = document.createElement("h1");
      orderHeading.className = "po-hero__order-num";
      orderHeading.textContent = order.orderNumber;
      const subtitle = document.createElement("p");
      subtitle.className = "po-hero__subtitle";
      subtitle.textContent = ORDER_STATUS_DESCRIPTIONS[order.status] || "";
      titleGroup.appendChild(kicker);
      titleGroup.appendChild(orderHeading);
      titleGroup.appendChild(subtitle);
      heroBody.appendChild(titleGroup);

      const chipRow = document.createElement("div");
      chipRow.className = "po-chip-row";
      chipRow.appendChild(
        createChip(
          ORDER_TYPE_LABELS[order.orderType] || "Pick-up",
          order.orderType === ORDER_TYPE_DELIVERY ? "ico-delivery" : "ico-bag",
          "po-chip--brand"
        )
      );
      chipRow.appendChild(
        createChip(
          PAYMENT_METHOD_LABELS[order.paymentMethod] || "Cash",
          order.paymentMethod === "pay_at_counter" ? "ico-counter" : "ico-cash"
        )
      );
      chipRow.appendChild(createChip(getPaymentStatusLabel(order)));

      if (order.trackingToken) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "po-copy-btn";
        copyBtn.setAttribute("aria-label", "Copy tracking code");
        copyBtn.appendChild(createIcon("ico-key", { size: 15 }));
        const codeSpan = document.createElement("span");
        codeSpan.textContent = `Code: ${order.trackingToken.slice(0, 8)}… · Copy`;
        copyBtn.appendChild(codeSpan);
        copyBtn.addEventListener("click", async () => {
          try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
              await navigator.clipboard.writeText(order.trackingToken);
              showToast("Tracking code copied to clipboard.");
            } else {
              showToast(`Tracking code: ${order.trackingToken}`);
            }
          } catch {
            showToast(`Tracking code: ${order.trackingToken}`);
          }
        });
        chipRow.appendChild(copyBtn);
      }
      heroBody.appendChild(chipRow);

      const syncBar = document.createElement("div");
      syncBar.className = "po-hero__sync";

      const syncMeta = document.createElement("span");
      syncMeta.className = "po-sync-meta";
      const syncedStr = lastSyncedAt ? `Updated ${formatClockTime(lastSyncedAt)}` : "Synced";
      syncMeta.textContent = isTerminalStatus(order.status)
        ? `Final status · ${syncedStr}`
        : `Live updates every 15s · ${syncedStr}`;
      syncBar.appendChild(syncMeta);

      const refreshBtn = document.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.className = "po-refresh-btn";
      refreshBtn.appendChild(createIcon("ico-refresh", { size: 17 }));
      const refreshLbl = document.createElement("span");
      refreshLbl.textContent = "Refresh";
      refreshBtn.appendChild(refreshLbl);
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.classList.add("is-spinning");
        await refreshOrder({ silent: false });
        if (!destroyed) {
          refreshBtn.disabled = false;
          refreshBtn.classList.remove("is-spinning");
        }
      });
      syncBar.appendChild(refreshBtn);
      heroBody.appendChild(syncBar);

      hero.appendChild(heroBody);

      const artWrap = document.createElement("div");
      artWrap.className = "po-hero__art-wrap";
      artWrap.appendChild(
        createSpotIllustration(
          order.orderType === ORDER_TYPE_DELIVERY ? "delivery-dispatch" : "pickup-bag",
          "po-hero__art"
        )
      );
      hero.appendChild(artWrap);

      wrap.appendChild(hero);

      const grid = document.createElement("div");
      grid.className = "po-grid";
      grid.appendChild(
        buildSpineSection(order, {
          onCancelClick: () => {
            openConfirmSheet({
              title: `Cancel ${order.orderNumber}?`,
              message: "Your order will be cancelled immediately and any deducted branch ingredients will be restored. This action cannot be undone.",
              confirmLabel: "Cancel Order",
              cancelLabel: "Keep Order",
              danger: true,
              onConfirm: async () => {
                try {
                  const res = usingAccountApi
                    ? await cancelAccountOrder(order.orderNumber)
                    : await cancelCustomerOrder(order.orderNumber, activeToken);
                  if (destroyed) return;
                  if (res && res.ok && res.order) {
                    currentOrder = normalizeOrder(res.order, activeToken);
                    lastSyncedAt = new Date();
                    stopPolling();
                    renderOrderView();
                    showToast("Order cancelled. Deducted branch ingredients have been restored.");
                  } else {
                    await refreshOrder({ silent: true });
                    showToast(res?.message || "Order status updated.");
                  }
                } catch (err) {
                  showToast(err?.message || "Unable to cancel order right now.");
                  await refreshOrder({ silent: true });
                }
              }
            });
          }
        })
      );
      grid.appendChild(buildReceiptSection(order));
      wrap.appendChild(grid);

      let fbSectionNode = null;
      if (isAuthenticated && usingAccountApi && order.status === "completed" && currentFeedbackData?.ok) {
        fbSectionNode = buildOrderStatusFeedbackSection({
          order,
          feedbackData: currentFeedbackData,
          onFeedbackUpdated: (savedFb) => {
            if (destroyed) return;
            currentFeedbackData = {
              ...currentFeedbackData,
              canRate: false,
              canEdit: Boolean(savedFb?.canEdit),
              feedback: savedFb
            };
            renderOrderView();
          }
        });
        if (fbSectionNode) {
          wrap.appendChild(fbSectionNode);
        }
      }

      const footerActions = document.createElement("div");
      footerActions.className = "po-footer-actions";

      const primaryGroup = document.createElement("div");
      primaryGroup.className = "po-footer-actions__group";

      const ordersLink = document.createElement("a");
      ordersLink.className = "mb-btn mb-btn--secondary";
      ordersLink.href = "/orders";
      ordersLink.appendChild(createIcon("ico-orders", { size: 18 }));
      const ordersTxt = document.createElement("span");
      ordersTxt.textContent = "Track in My Orders";
      ordersLink.appendChild(ordersTxt);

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
      reorderBtn.appendChild(createIcon(isAuthenticated ? "ico-tray" : "ico-lock", { size: 18 }));
      const reorderTxt = document.createElement("span");
      reorderTxt.textContent = "Reorder";
      reorderBtn.appendChild(reorderTxt);
      reorderBtn.addEventListener("click", () => handleReorder(order, reorderBtn));

      const orderMoreLink = document.createElement("a");
      orderMoreLink.className = "mb-btn mb-btn--primary";
      orderMoreLink.href = "/order";
      orderMoreLink.appendChild(createIcon("ico-flame", { size: 18 }));
      const orderMoreTxt = document.createElement("span");
      orderMoreTxt.textContent = "Order More";
      orderMoreLink.appendChild(orderMoreTxt);

      primaryGroup.appendChild(ordersLink);
      primaryGroup.appendChild(reorderBtn);
      if (
        isAuthenticated &&
        usingAccountApi &&
        order.status === "completed" &&
        currentFeedbackData?.ok &&
        currentFeedbackData.canRate &&
        !fbSectionNode
      ) {
        const rateFooterBtn = document.createElement("button");
        rateFooterBtn.type = "button";
        rateFooterBtn.className = "mb-btn mb-btn--secondary";
        rateFooterBtn.textContent = "Rate this order";
        rateFooterBtn.addEventListener("click", () => {
          openFeedbackSheet({
            orderNumber: order.orderNumber,
            orderType: order.orderType,
            items: currentFeedbackData.items || [],
            existingFeedback: null,
            readOnly: false,
            onSaved: (savedFb) => {
              if (destroyed) return;
              currentFeedbackData = {
                ...currentFeedbackData,
                canRate: false,
                canEdit: Boolean(savedFb?.canEdit),
                feedback: savedFb
              };
              renderOrderView();
            }
          });
        });
        primaryGroup.appendChild(rateFooterBtn);
      }
      primaryGroup.appendChild(orderMoreLink);
      footerActions.appendChild(primaryGroup);

      const toggleLookupBtn = document.createElement("button");
      toggleLookupBtn.type = "button";
      toggleLookupBtn.className = "po-text-link";
      toggleLookupBtn.appendChild(createIcon("ico-search", { size: 16 }));
      const toggleTxt = document.createElement("span");
      toggleTxt.textContent = showInlineLookup ? "Hide order lookup" : "Track another order";
      toggleLookupBtn.appendChild(toggleTxt);
      toggleLookupBtn.addEventListener("click", () => {
        showInlineLookup = !showInlineLookup;
        renderOrderView();
      });
      footerActions.appendChild(toggleLookupBtn);

      wrap.appendChild(footerActions);

      if (showInlineLookup) {
        wrap.appendChild(
          createLookupCard({
            heading: "Track another order",
            subtitle: "Enter an order number and tracking code to switch views.",
            onSubmit: navigateToOrder
          })
        );
      }

      root.appendChild(wrap);

      if (!hasAnimatedHero) {
        hasAnimatedHero = true;
        animateDossierStack(root.querySelectorAll(".po-panel, .po-lookup-card"));
        revertSplit = revealTextWithSplitType(orderHeading, { y: 18, duration: 0.55 });
        if (!isReducedMotion() && window.gsap) {
          const activeStep = root.querySelector(".po-step--active .po-step__content");
          if (activeStep) {
            window.gsap.fromTo(
              activeStep,
              { y: 12, opacity: 0.4 },
              { y: 0, opacity: 1, duration: 0.42, ease: "power3.out", clearProps: "transform" }
            );
          }
        }
      }
      if (
        currentOrder?.status === "completed" &&
        isAuthenticated &&
        usingAccountApi &&
        feedbackLoadedForOrder !== currentOrder.orderNumber
      ) {
        const orderNumToCheck = currentOrder.orderNumber;
        feedbackLoadedForOrder = orderNumToCheck;
        fetchOrderFeedback(orderNumToCheck)
          .then((fbRes) => {
            if (destroyed || !currentOrder || currentOrder.orderNumber !== orderNumToCheck) return;
            if (!fbRes?.ok) return;
            currentFeedbackData = fbRes;
            renderOrderView();
            const wantRate = new URLSearchParams(window.location.search).get("rate") === "1";
            if (wantRate && !autoOpenedRateSheet && (fbRes.canRate || fbRes.canEdit)) {
              autoOpenedRateSheet = true;
              openFeedbackSheet({
                orderNumber: currentOrder.orderNumber,
                orderType: currentOrder.orderType,
                items: fbRes.items || [],
                existingFeedback: fbRes.feedback || null,
                readOnly: false,
                onSaved: (savedFb) => {
                  if (destroyed) return;
                  currentFeedbackData = {
                    ...currentFeedbackData,
                    canRate: false,
                    canEdit: Boolean(savedFb?.canEdit),
                    feedback: savedFb
                  };
                  renderOrderView();
                }
              });
            }
          })
          .catch(() => {});
      }
    };

    const refreshOrder = async ({ silent = true } = {}) => {
      if (destroyed || inFlight || !activeOrderNumber) return;
      if (!usingAccountApi && !activeToken) return;
      inFlight = true;
      try {
        const res = usingAccountApi
          ? await fetchCustomerOrder(activeOrderNumber)
          : await fetchOrderStatus(activeOrderNumber, activeToken);
        if (destroyed) return;
        if (res && res.ok && res.order) {
          const prevStatus = currentOrder?.status;
          currentOrder = normalizeOrder(res.order, activeToken);
          lastSyncedAt = new Date();
          if (!usingAccountApi && activeToken) {
            saveOrderToken(currentOrder.orderNumber, currentOrder.trackingToken || activeToken);
          }
          renderOrderView();
          if (prevStatus && prevStatus !== currentOrder.status) {
            const label = ORDER_STATUS_LABELS[currentOrder.status] || currentOrder.status;
            showToast(`Order status updated: ${label}`);
          } else if (!silent) {
            showToast("Order status is up to date.");
          }
          if (isTerminalStatus(currentOrder.status)) {
            stopPolling();
          } else {
            startPolling();
          }
        }
      } catch (err) {
        if (!silent && !destroyed) {
          showToast(err?.message || "Unable to refresh order right now.");
        }
      } finally {
        inFlight = false;
      }
    };

    const loadOrder = async (orderNum, tokenVal = "", preferAccount = false) => {
      activeOrderNumber = orderNum;
      activeToken = tokenVal || "";
      usingAccountApi = Boolean(preferAccount && !tokenVal);
      inFlight = true;
      try {
        let res = null;
        if (preferAccount) {
          try {
            res = await fetchCustomerOrder(orderNum);
            usingAccountApi = true;
          } catch (acctErr) {
            if (tokenVal) {
              usingAccountApi = false;
              res = await fetchOrderStatus(orderNum, tokenVal);
            } else {
              throw acctErr;
            }
          }
        } else {
          usingAccountApi = false;
          res = await fetchOrderStatus(orderNum, tokenVal);
        }
        if (destroyed) return;
        if (res && res.ok && res.order) {
          currentOrder = normalizeOrder(res.order, tokenVal);
          lastSyncedAt = new Date();
          if (!usingAccountApi && tokenVal) {
            saveOrderToken(currentOrder.orderNumber, currentOrder.trackingToken || tokenVal);
          }
          renderOrderView();
          startPolling();
        } else {
          renderLookupOnly("We could not find an order matching that number and tracking code.", orderNum, tokenVal, "not-found");
        }
      } catch (err) {
        if (destroyed) return;
        const art = err?.offline ? "offline-error" : "not-found";
        const msg = err?.offline
          ? "Unable to reach MenuBurger server. Reconnect and try again."
          : err?.message || "We could not find an order matching that number and tracking code.";
        renderLookupOnly(msg, orderNum, tokenVal, art);
      } finally {
        inFlight = false;
      }
    };

    const unsubAuth = subscribeCustomerAuth((nextAuth) => {
      if (destroyed) return;
      const nextAuthed = Boolean(nextAuth?.authenticated);
      if (nextAuthed !== isAuthenticated) {
        isAuthenticated = nextAuthed;
        if (!isAuthenticated && usingAccountApi) {
          usingAccountApi = false;
          if (activeOrderNumber && activeToken) {
            loadOrder(activeOrderNumber, activeToken, false);
          } else {
            currentOrder = null;
            renderLookupOnly("Your session ended. Enter your order number and tracking code to view status.", activeOrderNumber, activeToken);
          }
          return;
        }
        if (currentOrder) {
          renderOrderView();
        }
      }
    });

    (async () => {
      const auth = await initCustomerAuth().catch(() => getCustomerAuthState());
      if (destroyed) return;
      isAuthenticated = Boolean(auth?.authenticated);

      const params = new URLSearchParams(window.location.search);
      const paramOrder = (params.get("order") || "").trim();
      const paramToken = (params.get("token") || "").trim();
      if (paramOrder && paramToken) {
        saveOrderToken(paramOrder, paramToken);
        try {
          window.history.replaceState(null, "", `/order-status?order=${encodeURIComponent(paramOrder)}`);
        } catch {}
      }
      const savedList = getSavedOrderTokens();
      const storedForParam = paramOrder
        ? savedList.find((entry) => entry.orderNumber === paramOrder)?.trackingToken || ""
        : "";
      const resolvedToken = paramToken || storedForParam;

      if (paramOrder && (resolvedToken || isAuthenticated)) {
        await loadOrder(paramOrder, resolvedToken, isAuthenticated);
      } else if (isAuthenticated) {
        try {
          const listRes = await fetchCustomerOrders();
          if (destroyed) return;
          const latest = Array.isArray(listRes?.orders) ? listRes.orders[0] : null;
          if (latest?.orderNumber) {
            await loadOrder(latest.orderNumber, "", true);
          } else {
            renderLookupOnly("", paramOrder, resolvedToken);
          }
        } catch {
          if (!destroyed) renderLookupOnly("", paramOrder, resolvedToken);
        }
      } else {
        if (savedList.length > 0) {
          await loadOrder(savedList[0].orderNumber, savedList[0].trackingToken, false);
        } else {
          renderLookupOnly("", paramOrder, resolvedToken);
        }
      }
    })();

    return () => {
      destroyed = true;
      unsubAuth();
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      revertSplit();
      detachHeader();
      detachOffline();
      lenisApi.destroy();
    };
  }
});

initCustomerRouter();
