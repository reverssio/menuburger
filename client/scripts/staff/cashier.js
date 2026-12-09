import {
  formatPeso,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS
} from "/shared/config.js";
import { ORDER_STATUS_LABELS, canStaffTransition } from "/shared/statusFlow.js";
import { createIcon } from "/scripts/core/icons.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import {
  formatTimestamp,
  initStaffWorkspace,
  showStaffModal
} from "/scripts/staff/staff-shell.js";

const ROLE_CODE = "cashier";
const REFRESH_INTERVAL_MS = 10000;

const TABS = [
  {
    id: "placed",
    label: "Incoming (Placed)",
    match: (o) => o.status === "placed",
    sortAsc: true
  },
  {
    id: "kitchen",
    label: "In Kitchen",
    match: (o) => o.status === "received" || o.status === "preparing",
    sortAsc: true
  },
  {
    id: "ready",
    label: "Ready for Hand-off / Dispatch",
    match: (o) => o.status === "ready_for_pickup" || o.status === "ready_for_delivery",
    sortAsc: true
  },
  {
    id: "delivery",
    label: "Out for Delivery",
    match: (o) => o.status === "out_for_delivery",
    sortAsc: true
  },
  {
    id: "history",
    label: "Completed & Cancelled",
    match: (o) => o.status === "completed" || o.status === "cancelled",
    sortAsc: false
  }
];

const state = {
  user: null,
  orders: [],
  activeTab: "placed",
  isFetching: false,
  lastUpdated: null,
  bannerMessage: "",
  bannerType: "",
  busyOrderIds: new Set(),
  refreshTimer: null
};

const bannerHost = document.getElementById("staff-banner");
const kpiHost = document.getElementById("staff-kpis");
const tabsHost = document.getElementById("staff-tabs");
const panelHost = document.getElementById("staff-panel");

function getPaymentRecord(order) {
  if (!order || !order.payments) return null;
  if (Array.isArray(order.payments)) return order.payments[0] || null;
  return order.payments;
}

function setBanner(message, type = "ok") {
  state.bannerMessage = message;
  state.bannerType = type;
  renderBanner();
}

function clearBanner() {
  state.bannerMessage = "";
  state.bannerType = "";
  renderBanner();
}

function formatSyncTime(dateObj) {
  if (!dateObj) return "Syncing...";
  try {
    return dateObj.toLocaleTimeString("en-PH", {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit"
    });
  } catch {
    return "Synced";
  }
}

function statusChipClass(status) {
  if (status === "placed") return "staff-chip staff-chip--flame";
  if (status === "received" || status === "preparing") return "staff-chip staff-chip--gold";
  if (status === "ready_for_pickup" || status === "ready_for_delivery" || status === "out_for_delivery") {
    return "staff-chip staff-chip--dark";
  }
  if (status === "completed") return "staff-chip staff-chip--success";
  if (status === "cancelled") return "staff-chip staff-chip--danger";
  return "staff-chip";
}

function makeLabeledRow(labelText, valueText, options = {}) {
  const row = document.createElement("div");
  row.style.display = "flex";
  row.style.justifyContent = "space-between";
  row.style.alignItems = "baseline";
  row.style.gap = "12px";
  row.style.fontSize = options.large ? "1.02rem" : "0.86rem";
  row.style.fontWeight = options.bold ? "800" : "600";
  if (options.color) row.style.color = options.color;

  const left = document.createElement("span");
  left.textContent = labelText;

  const right = document.createElement("span");
  right.className = "staff-mono";
  right.textContent = valueText;

  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function renderBanner() {
  if (!bannerHost) return;
  bannerHost.textContent = "";

  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "12px";

  const head = document.createElement("div");
  head.className = "staff-card__head";

  const left = document.createElement("div");
  left.style.display = "grid";
  left.style.gap = "4px";

  const heading = document.createElement("h1");
  heading.className = "staff-card__title";
  heading.style.fontSize = "clamp(1.3rem, 2.4vw, 1.65rem)";
  const branchLabel = state.user?.branchName ? ` — ${state.user.branchName}` : "";
  heading.textContent = `Cashier Counter Queue${branchLabel}`;

  const sub = document.createElement("p");
  sub.className = "staff-muted";
  sub.textContent = `Branch-isolated live queue · Auto-refreshes every 10s · Last synced ${formatSyncTime(state.lastUpdated)}`;

  left.appendChild(heading);
  left.appendChild(sub);

  const controls = document.createElement("div");
  controls.style.display = "flex";
  controls.style.alignItems = "center";
  controls.style.gap = "8px";

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "staff-btn staff-btn--secondary";
  refreshBtn.disabled = state.isFetching;
  refreshBtn.appendChild(createIcon("ico-refresh", { size: 16 }));
  const refreshLbl = document.createElement("span");
  refreshLbl.textContent = state.isFetching ? "Refreshing..." : "Refresh";
  refreshBtn.appendChild(refreshLbl);
  refreshBtn.addEventListener("click", () => loadOrders(true));

  controls.appendChild(refreshBtn);
  head.appendChild(left);
  head.appendChild(controls);
  wrap.appendChild(head);

  if (state.bannerMessage) {
    const alert = document.createElement("div");
    alert.className = state.bannerType === "error" ? "staff-alert" : "staff-alert staff-alert--ok";
    alert.setAttribute("role", state.bannerType === "error" ? "alert" : "status");
    alert.appendChild(createIcon(state.bannerType === "error" ? "ico-alert" : "ico-check", { size: 18 }));

    const msgSpan = document.createElement("span");
    msgSpan.style.flex = "1";
    msgSpan.textContent = state.bannerMessage;
    alert.appendChild(msgSpan);

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.setAttribute("aria-label", "Dismiss message");
    dismissBtn.style.display = "inline-flex";
    dismissBtn.style.alignItems = "center";
    dismissBtn.appendChild(createIcon("ico-close", { size: 16 }));
    dismissBtn.addEventListener("click", clearBanner);
    alert.appendChild(dismissBtn);

    wrap.appendChild(alert);
  }

  bannerHost.appendChild(wrap);
}

function renderKpis() {
  if (!kpiHost) return;
  kpiHost.textContent = "";

  const incomingCount = state.orders.filter((o) => o.status === "placed").length;
  const readyCount = state.orders.filter(
    (o) => o.status === "ready_for_pickup" || o.status === "ready_for_delivery"
  ).length;
  const outForDeliveryCount = state.orders.filter((o) => o.status === "out_for_delivery").length;
  const completedOrders = state.orders.filter((o) => o.status === "completed");
  const completedTotalPhp = completedOrders.reduce((sum, o) => sum + (Number(o.total_php) || 0), 0);

  const cards = [
    {
      label: "Incoming Placed",
      value: String(incomingCount),
      note: "Awaiting counter confirmation",
      highlight: incomingCount > 0
    },
    {
      label: "Ready for Hand-off / Dispatch",
      value: String(readyCount),
      note: "Packed by kitchen",
      highlight: readyCount > 0
    },
    {
      label: "Out for Delivery",
      value: String(outForDeliveryCount),
      note: "Active cash deliveries",
      highlight: false
    },
    {
      label: "Completed Cash / Counter Total",
      value: formatPeso(completedTotalPhp),
      note: `${completedOrders.length} settled ${completedOrders.length === 1 ? "order" : "orders"}`,
      highlight: false
    }
  ];

  for (const item of cards) {
    const card = document.createElement("div");
    card.className = "staff-kpi";
    if (item.highlight) {
      card.style.borderColor = "var(--brand-secondary)";
      card.style.borderWidth = "2px";
    }

    const lbl = document.createElement("span");
    lbl.className = "staff-kpi__label";
    lbl.textContent = item.label;

    const val = document.createElement("span");
    val.className = "staff-kpi__value";
    val.textContent = item.value;

    const note = document.createElement("span");
    note.className = "staff-muted";
    note.textContent = item.note;

    card.appendChild(lbl);
    card.appendChild(val);
    card.appendChild(note);
    kpiHost.appendChild(card);
  }
}

function renderTabs() {
  if (!tabsHost) return;
  tabsHost.textContent = "";

  for (const tab of TABS) {
    const count = state.orders.filter(tab.match).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `staff-tab${state.activeTab === tab.id ? " is-active" : ""}`;
    btn.textContent = `${tab.label} (${count})`;
    btn.setAttribute("aria-pressed", state.activeTab === tab.id ? "true" : "false");
    btn.addEventListener("click", () => {
      state.activeTab = tab.id;
      renderTabs();
      renderPanel();
    });
    tabsHost.appendChild(btn);
  }
}

async function performTransition(order, payload, successText) {
  if (state.busyOrderIds.has(order.id)) return false;
  state.busyOrderIds.add(order.id);
  renderPanel();
  try {
    await staffApi.advanceOrder(order.id, payload);
    setBanner(successText, "ok");
    await loadOrders(false);
    return true;
  } catch (err) {
    setBanner(err.message || "Unable to update order status.", "error");
    return false;
  } finally {
    state.busyOrderIds.delete(order.id);
    renderPanel();
  }
}

function openCancelModal(order) {
  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "12px";

  const info = document.createElement("p");
  info.className = "staff-muted";
  info.textContent = `Cancelling ${order.order_number} (${order.customer_name}) will void payment and restore deducted branch inventory.`;
  wrap.appendChild(info);

  const field = document.createElement("div");
  field.className = "staff-field";

  const lbl = document.createElement("label");
  lbl.htmlFor = `cancel-reason-${order.id}`;
  lbl.textContent = "Cancellation reason (required)";

  const textarea = document.createElement("textarea");
  textarea.id = `cancel-reason-${order.id}`;
  textarea.className = "staff-textarea";
  textarea.maxLength = 200;
  textarea.placeholder = "Customer requested cancellation, unreachable mobile number, or branch issue";

  field.appendChild(lbl);
  field.appendChild(textarea);
  wrap.appendChild(field);

  const errorBox = document.createElement("div");
  wrap.appendChild(errorBox);

  showStaffModal({
    title: `Cancel Order ${order.order_number}`,
    bodyNode: wrap,
    actions: [
      { label: "Keep Order", className: "staff-btn staff-btn--secondary" },
      {
        label: "Confirm Cancellation",
        className: "staff-btn staff-btn--danger",
        onClick: async () => {
          errorBox.textContent = "";
          const reason = textarea.value.trim();
          if (!reason) {
            const err = document.createElement("div");
            err.className = "staff-alert";
            err.textContent = "Provide a cancellation reason before cancelling this order.";
            errorBox.appendChild(err);
            textarea.focus();
            return true;
          }
          try {
            await staffApi.advanceOrder(order.id, {
              nextStatus: "cancelled",
              note: reason
            });
            setBanner(`Order ${order.order_number} cancelled and inventory restored.`, "ok");
            await loadOrders(false);
            return false;
          } catch (apiErr) {
            const err = document.createElement("div");
            err.className = "staff-alert";
            err.textContent = apiErr.message || "Cancellation failed.";
            errorBox.appendChild(err);
            return true;
          }
        }
      }
    ]
  });

  textarea.focus();
}

function openSettleModal(order) {
  const totalDue = Number(order.total_php) || 0;
  const paymentLabel = PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method;
  const defaultTendered =
    order.cash_change_for_php && Number(order.cash_change_for_php) >= totalDue
      ? Number(order.cash_change_for_php)
      : totalDue;

  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "14px";

  const summary = document.createElement("div");
  summary.style.display = "grid";
  summary.style.gap = "8px";
  summary.style.padding = "12px 14px";
  summary.style.borderRadius = "var(--radius-s)";
  summary.style.backgroundColor = "var(--cart-well)";

  summary.appendChild(makeLabeledRow("Order", `${order.order_number} · ${order.customer_name}`, { bold: true }));
  summary.appendChild(
    makeLabeledRow(
      "Fulfillment & Payment",
      `${ORDER_TYPE_LABELS[order.order_type] || order.order_type} · ${paymentLabel}`
    )
  );
  summary.appendChild(makeLabeledRow("Total Due", formatPeso(totalDue), { bold: true, large: true }));
  if (order.cash_change_for_php) {
    summary.appendChild(
      makeLabeledRow("Customer Change Request", `Bill of ${formatPeso(order.cash_change_for_php)}`)
    );
  }
  wrap.appendChild(summary);

  const field = document.createElement("div");
  field.className = "staff-field";

  const lbl = document.createElement("label");
  lbl.htmlFor = `settle-tendered-${order.id}`;
  lbl.textContent = "Amount Tendered (₱)";

  const input = document.createElement("input");
  input.id = `settle-tendered-${order.id}`;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = String(totalDue);
  input.step = "1";
  input.className = "staff-input staff-mono";
  input.value = String(defaultTendered);

  field.appendChild(lbl);
  field.appendChild(input);
  wrap.appendChild(field);

  const quickRow = document.createElement("div");
  quickRow.style.display = "flex";
  quickRow.style.flexWrap = "wrap";
  quickRow.style.gap = "8px";

  const quickCandidates = [totalDue, 500, 1000].filter((val, idx, arr) => val >= totalDue && arr.indexOf(val) === idx);
  for (const preset of quickCandidates) {
    const qBtn = document.createElement("button");
    qBtn.type = "button";
    qBtn.className = "staff-btn staff-btn--secondary";
    qBtn.style.minBlockSize = "36px";
    qBtn.style.paddingInline = "12px";
    qBtn.style.fontSize = "0.8rem";
    qBtn.textContent = preset === totalDue ? `Exact (${formatPeso(preset)})` : formatPeso(preset);
    qBtn.addEventListener("click", () => {
      input.value = String(preset);
      updateChangePreview();
    });
    quickRow.appendChild(qBtn);
  }
  wrap.appendChild(quickRow);

  const changeBox = document.createElement("div");
  changeBox.style.padding = "12px 14px";
  changeBox.style.borderRadius = "var(--radius-s)";
  changeBox.style.display = "flex";
  changeBox.style.justifyContent = "space-between";
  changeBox.style.alignItems = "center";
  changeBox.style.fontWeight = "800";

  const changeLabel = document.createElement("span");
  const changeValue = document.createElement("span");
  changeValue.className = "staff-mono";
  changeValue.style.fontSize = "1.15rem";
  changeBox.appendChild(changeLabel);
  changeBox.appendChild(changeValue);
  wrap.appendChild(changeBox);

  const errorBox = document.createElement("div");
  wrap.appendChild(errorBox);

  function parseTendered() {
    const raw = input.value.trim();
    if (!raw) return Number.NaN;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }

  function updateChangePreview() {
    const tendered = parseTendered();
    if (!Number.isFinite(tendered)) {
      changeBox.style.backgroundColor = "var(--cart-error-surface)";
      changeBox.style.color = "var(--cart-error)";
      changeLabel.textContent = "Enter amount tendered";
      changeValue.textContent = "—";
      return;
    }
    const diff = tendered - totalDue;
    if (diff < 0) {
      changeBox.style.backgroundColor = "var(--cart-error-surface)";
      changeBox.style.color = "var(--cart-error)";
      changeLabel.textContent = "Insufficient amount";
      changeValue.textContent = `Short by ${formatPeso(Math.abs(diff))}`;
    } else {
      changeBox.style.backgroundColor = "var(--cart-success-surface)";
      changeBox.style.color = "var(--cart-success)";
      changeLabel.textContent = "Change to Return";
      changeValue.textContent = formatPeso(diff);
    }
  }

  input.addEventListener("input", updateChangePreview);
  updateChangePreview();

  showStaffModal({
    title: `Settle & Complete ${order.order_number}`,
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Complete & Settle",
        className: "staff-btn",
        onClick: async () => {
          errorBox.textContent = "";
          const amountTenderedPhp = parseTendered();
          if (!Number.isFinite(amountTenderedPhp) || amountTenderedPhp < totalDue) {
            const err = document.createElement("div");
            err.className = "staff-alert";
            err.textContent = `Amount tendered must be at least ${formatPeso(totalDue)}.`;
            errorBox.appendChild(err);
            input.focus();
            return true;
          }
          try {
            await staffApi.advanceOrder(order.id, {
              nextStatus: "completed",
              note: "Settled and handed off",
              amountTenderedPhp
            });
            const change = Math.max(0, amountTenderedPhp - totalDue);
            setBanner(
              `Order ${order.order_number} settled (${formatPeso(amountTenderedPhp)} tendered, ${formatPeso(change)} change).`,
              "ok"
            );
            await loadOrders(false);
            return false;
          } catch (apiErr) {
            const err = document.createElement("div");
            err.className = "staff-alert";
            err.textContent = apiErr.message || "Failed to settle payment.";
            errorBox.appendChild(err);
            return true;
          }
        }
      }
    ]
  });

  input.focus();
  input.select();
}

function buildOrderTicket(order) {
  const isDelivery = order.order_type === ORDER_TYPE_DELIVERY;
  const isUrgent =
    order.status === "placed" ||
    order.status === "ready_for_pickup" ||
    order.status === "ready_for_delivery";
  const isBusy = state.busyOrderIds.has(order.id);
  const paymentRecord = getPaymentRecord(order);

  const card = document.createElement("article");
  card.className = `staff-ticket${isUrgent ? " staff-ticket--urgent" : ""}`;

  const head = document.createElement("div");
  head.className = "staff-ticket__head";

  const idCol = document.createElement("div");
  idCol.style.display = "grid";
  idCol.style.gap = "2px";

  const num = document.createElement("span");
  num.className = "staff-ticket__num";
  num.textContent = order.order_number;

  const ts = document.createElement("span");
  ts.className = "staff-muted staff-mono";
  ts.textContent = formatTimestamp(order.created_at);

  idCol.appendChild(num);
  idCol.appendChild(ts);

  const chips = document.createElement("div");
  chips.style.display = "flex";
  chips.style.flexWrap = "wrap";
  chips.style.justifyContent = "flex-end";
  chips.style.gap = "6px";

  const typeChip = document.createElement("span");
  typeChip.className = isDelivery ? "staff-chip staff-chip--flame" : "staff-chip staff-chip--gold";
  typeChip.appendChild(createIcon(isDelivery ? "ico-delivery" : "ico-bag", { size: 14 }));
  const typeText = document.createElement("span");
  const typeLabel = ORDER_TYPE_LABELS[order.order_type] || order.order_type;
  const payLabel = PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method;
  typeText.textContent = `${typeLabel} · ${payLabel}`;
  typeChip.appendChild(typeText);

  const statusChip = document.createElement("span");
  statusChip.className = statusChipClass(order.status);
  statusChip.textContent = ORDER_STATUS_LABELS[order.status] || order.status;

  chips.appendChild(typeChip);
  chips.appendChild(statusChip);
  head.appendChild(idCol);
  head.appendChild(chips);
  card.appendChild(head);

  const customerBox = document.createElement("div");
  customerBox.style.display = "grid";
  customerBox.style.gap = "6px";

  const customerLine = document.createElement("div");
  customerLine.style.display = "flex";
  customerLine.style.flexWrap = "wrap";
  customerLine.style.justifyContent = "space-between";
  customerLine.style.gap = "8px";
  customerLine.style.fontWeight = "800";
  customerLine.style.fontSize = "0.94rem";

  const custName = document.createElement("span");
  custName.textContent = order.customer_name;

  const custMobile = document.createElement("span");
  custMobile.className = "staff-mono";
  custMobile.style.color = "var(--cart-ink-brand)";
  custMobile.textContent = order.customer_mobile;

  customerLine.appendChild(custName);
  customerLine.appendChild(custMobile);
  customerBox.appendChild(customerLine);

  if (isDelivery && order.delivery_address) {
    const addrBox = document.createElement("div");
    addrBox.style.display = "grid";
    addrBox.style.gap = "3px";
    addrBox.style.padding = "10px 12px";
    addrBox.style.borderRadius = "var(--radius-xs)";
    addrBox.style.backgroundColor = "var(--cart-well)";
    addrBox.style.borderInlineStart = "4px solid var(--brand-secondary)";

    const addrTitle = document.createElement("div");
    addrTitle.style.display = "flex";
    addrTitle.style.alignItems = "center";
    addrTitle.style.gap = "6px";
    addrTitle.style.fontWeight = "800";
    addrTitle.style.fontSize = "0.84rem";
    addrTitle.style.color = "var(--cart-ink-brand)";
    addrTitle.appendChild(createIcon("ico-pin", { size: 15 }));
    const addrTitleText = document.createElement("span");
    addrTitleText.textContent = "Delivery Address";
    addrTitle.appendChild(addrTitleText);

    const addrBody = document.createElement("p");
    addrBody.style.fontSize = "0.88rem";
    addrBody.style.fontWeight = "700";
    addrBody.style.lineHeight = "1.4";
    addrBody.textContent = order.delivery_address;

    addrBox.appendChild(addrTitle);
    addrBox.appendChild(addrBody);

    if (order.delivery_landmark) {
      const lm = document.createElement("p");
      lm.className = "staff-muted";
      lm.textContent = `Landmark: ${order.delivery_landmark}`;
      addrBox.appendChild(lm);
    }
    customerBox.appendChild(addrBox);
  }

  if (order.cash_change_for_php) {
    const changeCallout = document.createElement("div");
    changeCallout.style.display = "flex";
    changeCallout.style.alignItems = "center";
    changeCallout.style.gap = "8px";
    changeCallout.style.padding = "8px 11px";
    changeCallout.style.borderRadius = "var(--radius-xs)";
    changeCallout.style.backgroundColor = "var(--brand-primary)";
    changeCallout.style.color = "var(--cart-ink)";
    changeCallout.style.fontWeight = "800";
    changeCallout.style.fontSize = "0.85rem";
    changeCallout.appendChild(createIcon("ico-cash", { size: 16 }));

    const changeSpan = document.createElement("span");
    const bill = Number(order.cash_change_for_php) || 0;
    const expectedChange = bill - (Number(order.total_php) || 0);
    changeSpan.textContent =
      expectedChange >= 0
        ? `Prepare change for ${formatPeso(bill)} (Change: ${formatPeso(expectedChange)})`
        : `Prepare change for ${formatPeso(bill)}`;
    changeCallout.appendChild(changeSpan);
    customerBox.appendChild(changeCallout);
  }

  if (order.order_note) {
    const noteBox = document.createElement("div");
    noteBox.className = "staff-ticket__note";
    noteBox.textContent = `Order note: ${order.order_note}`;
    customerBox.appendChild(noteBox);
  }

  if (order.status === "cancelled" && order.cancelled_reason) {
    const cancelBox = document.createElement("div");
    cancelBox.className = "staff-alert";
    cancelBox.textContent = `Cancelled: ${order.cancelled_reason}`;
    customerBox.appendChild(cancelBox);
  }

  card.appendChild(customerBox);

  const itemsList = document.createElement("ul");
  itemsList.className = "staff-ticket__items";

  for (const item of order.order_items || []) {
    const li = document.createElement("li");
    li.className = "staff-ticket__line";

    const topRow = document.createElement("div");
    topRow.style.display = "flex";
    topRow.style.justifyContent = "space-between";
    topRow.style.alignItems = "baseline";
    topRow.style.gap = "10px";

    const namePart = document.createElement("span");
    namePart.style.fontWeight = "800";
    namePart.style.fontSize = "0.92rem";
    const variantSuffix = item.variant_label ? ` (${item.variant_label})` : "";
    namePart.textContent = `${item.quantity}x ${item.product_name}${variantSuffix}`;

    const linePrice = document.createElement("span");
    linePrice.className = "staff-mono";
    linePrice.style.fontWeight = "700";
    linePrice.style.fontSize = "0.86rem";
    linePrice.textContent = formatPeso(item.line_total_php);

    topRow.appendChild(namePart);
    topRow.appendChild(linePrice);
    li.appendChild(topRow);

    if (item.customization_summary) {
      const customEl = document.createElement("span");
      customEl.className = "staff-muted";
      customEl.textContent = item.customization_summary;
      li.appendChild(customEl);
    }

    if (item.special_request) {
      const reqEl = document.createElement("span");
      reqEl.style.fontSize = "0.82rem";
      reqEl.style.fontWeight = "800";
      reqEl.style.color = "var(--cart-ink-brand)";
      reqEl.textContent = `Special request: ${item.special_request}`;
      li.appendChild(reqEl);
    }

    itemsList.appendChild(li);
  }
  card.appendChild(itemsList);

  const totalsBox = document.createElement("div");
  totalsBox.style.display = "grid";
  totalsBox.style.gap = "4px";

  totalsBox.appendChild(makeLabeledRow("Subtotal", formatPeso(order.subtotal_php)));

  if (Number(order.delivery_fee_php) > 0) {
    totalsBox.appendChild(makeLabeledRow("Delivery Fee", formatPeso(order.delivery_fee_php)));
  }

  if (Number(order.discount_amount_php) > 0) {
    const discName = order.discount_label || order.discount_code || order.discount_type || "Discount";
    totalsBox.appendChild(
      makeLabeledRow(`Discount (${discName})`, `-${formatPeso(order.discount_amount_php)}`, {
        color: "var(--cart-success)"
      })
    );
  }

  if (order.vat_exempt) {
    totalsBox.appendChild(makeLabeledRow("VAT Status", "VAT-Exempt (SC/PWD)"));
  } else {
    totalsBox.appendChild(makeLabeledRow("VAT Included (12%)", formatPeso(order.vat_included_php)));
  }

  const totalLine = makeLabeledRow("Total Due", formatPeso(order.total_php), {
    bold: true,
    large: true
  });
  totalLine.style.paddingBlockStart = "6px";
  totalLine.style.marginBlockStart = "4px";
  totalLine.style.borderBlockStart = "1px solid var(--cart-hairline-strong)";
  totalsBox.appendChild(totalLine);

  const payMeta = document.createElement("div");
  payMeta.className = "staff-muted";
  payMeta.style.display = "flex";
  payMeta.style.justifyContent = "space-between";
  payMeta.style.gap = "8px";

  const payMethodSpan = document.createElement("span");
  payMethodSpan.textContent = `Method: ${payLabel}`;
  const payStatusSpan = document.createElement("span");
  payStatusSpan.className = "staff-mono";
  payStatusSpan.textContent = `Payment: ${String(order.payment_status || "unpaid").toUpperCase()}`;
  payMeta.appendChild(payMethodSpan);
  payMeta.appendChild(payStatusSpan);
  totalsBox.appendChild(payMeta);

  if (order.status === "completed" && paymentRecord && paymentRecord.amount_tendered_php !== null && paymentRecord.amount_tendered_php !== undefined) {
    totalsBox.appendChild(
      makeLabeledRow(
        "Settled (Tendered / Change)",
        `${formatPeso(paymentRecord.amount_tendered_php)} / ${formatPeso(paymentRecord.change_given_php || 0)}`,
        { color: "var(--cart-success)" }
      )
    );
  }

  card.appendChild(totalsBox);

  const actions = document.createElement("div");
  actions.className = "staff-ticket__actions";

  if (order.status === "placed" && canStaffTransition(ROLE_CODE, order.order_type, order.status, "received")) {
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "staff-btn";
    confirmBtn.disabled = isBusy;
    confirmBtn.appendChild(createIcon("ico-check", { size: 16 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Confirm Order (Send to Kitchen)";
    confirmBtn.appendChild(lbl);
    confirmBtn.addEventListener("click", () => {
      performTransition(
        order,
        { nextStatus: "received", note: "Confirmed at branch counter" },
        `Order ${order.order_number} confirmed and sent to kitchen.`
      );
    });
    actions.appendChild(confirmBtn);
  }

  if (
    order.status === "ready_for_delivery" &&
    canStaffTransition(ROLE_CODE, order.order_type, order.status, "out_for_delivery")
  ) {
    const dispatchBtn = document.createElement("button");
    dispatchBtn.type = "button";
    dispatchBtn.className = "staff-btn staff-btn--accent";
    dispatchBtn.disabled = isBusy;
    dispatchBtn.appendChild(createIcon("ico-delivery", { size: 16 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Dispatch for Delivery";
    dispatchBtn.appendChild(lbl);
    dispatchBtn.addEventListener("click", () => {
      performTransition(
        order,
        { nextStatus: "out_for_delivery", note: "Dispatched from branch" },
        `Order ${order.order_number} dispatched for delivery.`
      );
    });
    actions.appendChild(dispatchBtn);
  }

  if (
    (order.status === "ready_for_pickup" || order.status === "out_for_delivery") &&
    canStaffTransition(ROLE_CODE, order.order_type, order.status, "completed")
  ) {
    const settleBtn = document.createElement("button");
    settleBtn.type = "button";
    settleBtn.className = "staff-btn";
    settleBtn.disabled = isBusy;
    settleBtn.appendChild(createIcon("ico-cash", { size: 16 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Complete & Settle Payment";
    settleBtn.appendChild(lbl);
    settleBtn.addEventListener("click", () => openSettleModal(order));
    actions.appendChild(settleBtn);
  }

  if (canStaffTransition(ROLE_CODE, order.order_type, order.status, "cancelled")) {
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "staff-btn staff-btn--danger";
    cancelBtn.disabled = isBusy;
    const lbl = document.createElement("span");
    lbl.textContent = "Cancel Order";
    cancelBtn.appendChild(lbl);
    cancelBtn.addEventListener("click", () => openCancelModal(order));
    actions.appendChild(cancelBtn);
  }

  if (actions.childElementCount > 0) {
    card.appendChild(actions);
  }

  return card;
}

function renderPanel() {
  if (!panelHost) return;
  panelHost.textContent = "";

  const currentTab = TABS.find((t) => t.id === state.activeTab) || TABS[0];
  const filtered = state.orders.filter(currentTab.match).sort((a, b) => {
    const ta = new Date(a.created_at).getTime();
    const tb = new Date(b.created_at).getTime();
    return currentTab.sortAsc ? ta - tb : tb - ta;
  });

  if (filtered.length === 0) {
    const emptyCard = document.createElement("section");
    emptyCard.className = "staff-card";
    emptyCard.style.textAlign = "center";
    emptyCard.style.paddingBlock = "40px";

    const title = document.createElement("h2");
    title.className = "staff-card__title";
    title.textContent = `No orders in ${currentTab.label}`;

    const desc = document.createElement("p");
    desc.className = "staff-muted";
    desc.textContent = "New branch orders appear automatically every 10 seconds.";

    emptyCard.appendChild(title);
    emptyCard.appendChild(desc);
    panelHost.appendChild(emptyCard);
    return;
  }

  const grid = document.createElement("section");
  grid.className = "staff-queue-grid";
  grid.setAttribute("aria-label", currentTab.label);

  for (const order of filtered) {
    grid.appendChild(buildOrderTicket(order));
  }
  panelHost.appendChild(grid);
}

async function loadOrders(showErrors = true) {
  if (state.isFetching) return;
  state.isFetching = true;
  renderBanner();
  try {
    const data = await staffApi.getOrders();
    state.orders = Array.isArray(data.orders) ? data.orders : [];
    state.lastUpdated = new Date();
  } catch (err) {
    if (showErrors) {
      setBanner(err.message || "Unable to load branch orders.", "error");
    }
  } finally {
    state.isFetching = false;
    renderBanner();
    renderKpis();
    renderTabs();
    renderPanel();
  }
}

async function bootstrap() {
  const user = await initStaffWorkspace(ROLE_CODE);
  if (!user) return;
  state.user = user;
  await loadOrders(true);
  state.refreshTimer = window.setInterval(() => {
    loadOrders(false);
  }, REFRESH_INTERVAL_MS);
  window.addEventListener("beforeunload", () => {
    if (state.refreshTimer) window.clearInterval(state.refreshTimer);
  });
}

bootstrap();
