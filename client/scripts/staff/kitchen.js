import { ORDER_TYPE_DELIVERY, ORDER_TYPE_LABELS } from "/shared/config.js";
import { ORDER_STATUS_LABELS, canStaffTransition } from "/shared/statusFlow.js";
import { formatCustomerName } from "/shared/validation.js";
import { createIcon } from "/scripts/core/icons.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { formatTimestamp, initStaffWorkspace } from "/scripts/staff/staff-shell.js";

const ROLE_CODE = "kitchen_staff";
const REFRESH_INTERVAL_MS = 8000;

const TYPE_FILTERS = [
  { id: "all", label: "All Active Tickets", match: () => true },
  { id: "delivery", label: "Delivery", match: (o) => o.order_type === ORDER_TYPE_DELIVERY },
  { id: "pickup", label: "Pick-up", match: (o) => o.order_type !== ORDER_TYPE_DELIVERY }
];

const state = {
  user: null,
  orders: [],
  typeFilter: "all",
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

function formatElapsed(iso) {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "Just now";
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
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
  heading.textContent = `Kitchen Display System${branchLabel}`;

  const sub = document.createElement("p");
  sub.className = "staff-muted";
  sub.textContent = `High-contrast branch grill board · Auto-refreshes every 8s · Last synced ${formatSyncTime(state.lastUpdated)}`;

  left.appendChild(heading);
  left.appendChild(sub);

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "staff-btn staff-btn--secondary";
  refreshBtn.disabled = state.isFetching;
  refreshBtn.appendChild(createIcon("ico-refresh", { size: 16 }));
  const lbl = document.createElement("span");
  lbl.textContent = state.isFetching ? "Refreshing..." : "Refresh";
  refreshBtn.appendChild(lbl);
  refreshBtn.addEventListener("click", () => loadOrders(true));

  head.appendChild(left);
  head.appendChild(refreshBtn);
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

  const waitingCount = state.orders.filter((o) => o.status === "received").length;
  const preparingCount = state.orders.filter((o) => o.status === "preparing").length;
  const readyCount = state.orders.filter(
    (o) => o.status === "ready_for_pickup" || o.status === "ready_for_delivery"
  ).length;

  const cards = [
    {
      label: "Waiting in Queue",
      value: String(waitingCount),
      note: "Confirmed tickets ready to fire",
      highlight: waitingCount > 0
    },
    {
      label: "Currently Preparing",
      value: String(preparingCount),
      note: "Active on the grill and prep line",
      highlight: preparingCount > 0
    },
    {
      label: "Ready for Counter / Dispatch",
      value: String(readyCount),
      note: "Handed off to cashier counter",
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

  const activeKitchenOrders = state.orders.filter(
    (o) => o.status === "received" || o.status === "preparing"
  );

  for (const filter of TYPE_FILTERS) {
    const count = activeKitchenOrders.filter(filter.match).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `staff-tab${state.typeFilter === filter.id ? " is-active" : ""}`;
    btn.textContent = `${filter.label} (${count})`;
    btn.setAttribute("aria-pressed", state.typeFilter === filter.id ? "true" : "false");
    btn.addEventListener("click", () => {
      state.typeFilter = filter.id;
      renderTabs();
      renderPanel();
    });
    tabsHost.appendChild(btn);
  }
}

async function advanceKitchenOrder(order, nextStatus, note, successText) {
  if (state.busyOrderIds.has(order.id)) return;
  state.busyOrderIds.add(order.id);
  renderPanel();
  try {
    await staffApi.advanceOrder(order.id, { nextStatus, note });
    setBanner(successText, "ok");
    await loadOrders(false);
  } catch (err) {
    setBanner(err.message || "Unable to advance ticket.", "error");
  } finally {
    state.busyOrderIds.delete(order.id);
    renderPanel();
  }
}

function buildKdsTicket(order) {
  const isDelivery = order.order_type === ORDER_TYPE_DELIVERY;
  const isBusy = state.busyOrderIds.has(order.id);

  const card = document.createElement("article");
  card.className = `staff-ticket${order.status === "received" ? " staff-ticket--urgent" : ""}`;

  const head = document.createElement("div");
  head.className = "staff-ticket__head";

  const left = document.createElement("div");
  left.style.display = "grid";
  left.style.gap = "2px";

  const num = document.createElement("span");
  num.className = "staff-ticket__num";
  num.style.fontSize = "1.55rem";
  num.textContent = order.order_number;

  const meta = document.createElement("span");
  meta.className = "staff-muted staff-mono";
  meta.textContent = `${formatTimestamp(order.created_at)} · ${formatElapsed(order.created_at)}`;

  const cust = document.createElement("span");
  cust.style.fontSize = "0.86rem";
  cust.style.fontWeight = "800";
  cust.style.color = "var(--cart-ink-brand)";
  cust.textContent = formatCustomerName(order.customer_name || "");

  left.appendChild(num);
  left.appendChild(meta);
  left.appendChild(cust);

  const typeBadge = document.createElement("span");
  typeBadge.className = isDelivery ? "staff-chip staff-chip--flame" : "staff-chip staff-chip--gold";
  typeBadge.style.fontSize = "0.8rem";
  typeBadge.style.paddingBlock = "7px";
  typeBadge.style.paddingInline = "12px";
  typeBadge.appendChild(createIcon(isDelivery ? "ico-delivery" : "ico-bag", { size: 15 }));
  const badgeText = document.createElement("span");
  badgeText.textContent = ORDER_TYPE_LABELS[order.order_type] || order.order_type;
  typeBadge.appendChild(badgeText);

  head.appendChild(left);
  head.appendChild(typeBadge);
  card.appendChild(head);

  const itemsList = document.createElement("ul");
  itemsList.className = "staff-ticket__items";
  itemsList.style.gap = "12px";

  for (const item of order.order_items || []) {
    const li = document.createElement("li");
    li.className = "staff-ticket__line";
    li.style.gap = "5px";

    const mainRow = document.createElement("div");
    mainRow.style.display = "flex";
    mainRow.style.alignItems = "baseline";
    mainRow.style.gap = "10px";

    const qtyBadge = document.createElement("span");
    qtyBadge.className = "staff-mono";
    qtyBadge.style.display = "inline-flex";
    qtyBadge.style.alignItems = "center";
    qtyBadge.style.justifyContent = "center";
    qtyBadge.style.minInlineSize = "38px";
    qtyBadge.style.paddingBlock = "2px";
    qtyBadge.style.paddingInline = "8px";
    qtyBadge.style.borderRadius = "var(--radius-xs)";
    qtyBadge.style.backgroundColor = "var(--cart-ink)";
    qtyBadge.style.color = "var(--brand-primary)";
    qtyBadge.style.fontWeight = "800";
    qtyBadge.style.fontSize = "1.08rem";
    qtyBadge.textContent = `${item.quantity}x`;

    const nameBlock = document.createElement("div");
    nameBlock.style.display = "grid";
    nameBlock.style.gap = "2px";

    const prodName = document.createElement("span");
    prodName.style.fontFamily = "var(--font-display)";
    prodName.style.fontSize = "1.14rem";
    prodName.style.fontWeight = "800";
    prodName.style.lineHeight = "1.2";
    prodName.textContent = item.product_name;
    nameBlock.appendChild(prodName);

    if (item.variant_label) {
      const variantEl = document.createElement("span");
      variantEl.className = "staff-mono";
      variantEl.style.fontSize = "0.8rem";
      variantEl.style.fontWeight = "700";
      variantEl.style.color = "var(--cart-ink-brand)";
      variantEl.textContent = item.variant_label;
      nameBlock.appendChild(variantEl);
    }

    mainRow.appendChild(qtyBadge);
    mainRow.appendChild(nameBlock);
    li.appendChild(mainRow);

    if (item.customization_summary) {
      const custBox = document.createElement("div");
      custBox.style.marginInlineStart = "48px";
      custBox.style.padding = "6px 10px";
      custBox.style.borderRadius = "var(--radius-xs)";
      custBox.style.backgroundColor = "var(--cart-well)";
      custBox.style.borderInlineStart = "3px solid var(--brand-brown)";
      custBox.style.fontSize = "0.88rem";
      custBox.style.fontWeight = "800";
      custBox.textContent = item.customization_summary;
      li.appendChild(custBox);
    }

    if (item.special_request) {
      const reqBox = document.createElement("div");
      reqBox.style.marginInlineStart = "48px";
      reqBox.style.padding = "6px 10px";
      reqBox.style.borderRadius = "var(--radius-xs)";
      reqBox.style.backgroundColor = "var(--cart-error-surface)";
      reqBox.style.color = "var(--cart-error)";
      reqBox.style.fontSize = "0.88rem";
      reqBox.style.fontWeight = "800";
      reqBox.textContent = `Special request: ${item.special_request}`;
      li.appendChild(reqBox);
    }

    itemsList.appendChild(li);
  }
  card.appendChild(itemsList);

  if (order.order_note) {
    const noteBox = document.createElement("div");
    noteBox.className = "staff-ticket__note";
    noteBox.style.fontSize = "0.92rem";
    noteBox.textContent = `Order note: ${order.order_note}`;
    card.appendChild(noteBox);
  }

  const actions = document.createElement("div");
  actions.className = "staff-ticket__actions";

  if (
    order.status === "received" &&
    canStaffTransition(ROLE_CODE, order.order_type, order.status, "preparing")
  ) {
    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "staff-btn";
    startBtn.style.inlineSize = "100%";
    startBtn.style.minBlockSize = "50px";
    startBtn.style.fontSize = "0.96rem";
    startBtn.disabled = isBusy;
    startBtn.appendChild(createIcon("ico-flame", { size: 18 }));
    const lbl = document.createElement("span");
    lbl.textContent = "Start Preparing";
    startBtn.appendChild(lbl);
    startBtn.addEventListener("click", () => {
      advanceKitchenOrder(
        order,
        "preparing",
        "Started on grill",
        `Ticket ${order.order_number} moved to Preparing.`
      );
    });
    actions.appendChild(startBtn);
  }

  if (order.status === "preparing") {
    const nextReadyStatus = isDelivery ? "ready_for_delivery" : "ready_for_pickup";
    if (canStaffTransition(ROLE_CODE, order.order_type, order.status, nextReadyStatus)) {
      const readyBtn = document.createElement("button");
      readyBtn.type = "button";
      readyBtn.className = "staff-btn staff-btn--accent";
      readyBtn.style.inlineSize = "100%";
      readyBtn.style.minBlockSize = "50px";
      readyBtn.style.fontSize = "0.96rem";
      readyBtn.disabled = isBusy;
      readyBtn.appendChild(createIcon("ico-check", { size: 18 }));
      const lbl = document.createElement("span");
      lbl.textContent = isDelivery ? "Mark Ready for Delivery" : "Mark Ready for Pick-up";
      readyBtn.appendChild(lbl);
      readyBtn.addEventListener("click", () => {
        advanceKitchenOrder(
          order,
          nextReadyStatus,
          isDelivery ? "Packed and ready for delivery dispatch" : "Ready for counter pick-up",
          `Ticket ${order.order_number} marked ${ORDER_STATUS_LABELS[nextReadyStatus]}.`
        );
      });
      actions.appendChild(readyBtn);
    }
  }

  if (actions.childElementCount > 0) {
    card.appendChild(actions);
  }

  return card;
}

function buildColumn(title, count, chipClass, orders, emptyText) {
  const col = document.createElement("section");
  col.className = "staff-kds-col";
  col.setAttribute("aria-label", title);

  const head = document.createElement("div");
  head.className = "staff-kds-col__head";

  const titleSpan = document.createElement("span");
  titleSpan.textContent = title;

  const countChip = document.createElement("span");
  countChip.className = chipClass;
  countChip.textContent = `${count} ${count === 1 ? "ticket" : "tickets"}`;

  head.appendChild(titleSpan);
  head.appendChild(countChip);
  col.appendChild(head);

  if (orders.length === 0) {
    const empty = document.createElement("div");
    empty.className = "staff-card";
    empty.style.textAlign = "center";
    empty.style.paddingBlock = "28px";

    const msg = document.createElement("p");
    msg.className = "staff-muted";
    msg.textContent = emptyText;
    empty.appendChild(msg);
    col.appendChild(empty);
    return col;
  }

  for (const order of orders) {
    col.appendChild(buildKdsTicket(order));
  }
  return col;
}

function buildRecentlyReadyStrip(readyOrders) {
  const strip = document.createElement("section");
  strip.className = "staff-card";
  strip.setAttribute("aria-label", "Recently Ready");

  const head = document.createElement("div");
  head.className = "staff-card__head";

  const title = document.createElement("h2");
  title.className = "staff-card__title";
  title.textContent = "Recently Ready — Handed Off to Counter";

  const badge = document.createElement("span");
  badge.className = "staff-chip staff-chip--dark";
  badge.textContent = `${readyOrders.length} ready`;

  head.appendChild(title);
  head.appendChild(badge);
  strip.appendChild(head);

  if (readyOrders.length === 0) {
    const empty = document.createElement("p");
    empty.className = "staff-muted";
    empty.textContent = "No tickets are currently waiting at the counter for pick-up or delivery dispatch.";
    strip.appendChild(empty);
    return strip;
  }

  const wrap = document.createElement("div");
  wrap.className = "staff-table-wrap";

  const table = document.createElement("table");
  table.className = "staff-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const colName of ["Order", "Type", "Status", "Items", "Customer", "Updated"]) {
    const th = document.createElement("th");
    th.textContent = colName;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const order of readyOrders.slice(0, 12)) {
    const tr = document.createElement("tr");
    const isDelivery = order.order_type === ORDER_TYPE_DELIVERY;

    const tdNum = document.createElement("td");
    tdNum.className = "staff-mono";
    tdNum.style.fontWeight = "800";
    tdNum.textContent = order.order_number;

    const tdType = document.createElement("td");
    const typeChip = document.createElement("span");
    typeChip.className = isDelivery ? "staff-chip staff-chip--flame" : "staff-chip staff-chip--gold";
    typeChip.textContent = ORDER_TYPE_LABELS[order.order_type] || order.order_type;
    tdType.appendChild(typeChip);

    const tdStatus = document.createElement("td");
    const statusChip = document.createElement("span");
    statusChip.className = "staff-chip staff-chip--dark";
    statusChip.textContent = ORDER_STATUS_LABELS[order.status] || order.status;
    tdStatus.appendChild(statusChip);

    const tdItems = document.createElement("td");
    const summaryText = (order.order_items || [])
      .map((i) => `${i.quantity}x ${i.product_name}`)
      .join(", ");
    tdItems.textContent = summaryText || "—";

    const tdCustomer = document.createElement("td");
    tdCustomer.textContent = formatCustomerName(order.customer_name || "");

    const tdTime = document.createElement("td");
    tdTime.className = "staff-mono staff-muted";
    tdTime.textContent = formatTimestamp(order.updated_at || order.created_at);

    tr.appendChild(tdNum);
    tr.appendChild(tdType);
    tr.appendChild(tdStatus);
    tr.appendChild(tdItems);
    tr.appendChild(tdCustomer);
    tr.appendChild(tdTime);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  wrap.appendChild(table);
  strip.appendChild(wrap);
  return strip;
}

function renderPanel() {
  if (!panelHost) return;
  panelHost.textContent = "";

  const activeFilter = TYPE_FILTERS.find((f) => f.id === state.typeFilter) || TYPE_FILTERS[0];
  const byOldest = (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  const byNewestUpdate = (a, b) =>
    new Date(b.updated_at || b.created_at).getTime() -
    new Date(a.updated_at || a.created_at).getTime();

  const receivedOrders = state.orders
    .filter((o) => o.status === "received" && activeFilter.match(o))
    .sort(byOldest);

  const preparingOrders = state.orders
    .filter((o) => o.status === "preparing" && activeFilter.match(o))
    .sort(byOldest);

  const readyOrders = state.orders
    .filter((o) => o.status === "ready_for_pickup" || o.status === "ready_for_delivery")
    .sort(byNewestUpdate);

  const container = document.createElement("div");
  container.style.display = "grid";
  container.style.gap = "24px";

  const board = document.createElement("div");
  board.className = "staff-kds-columns";

  board.appendChild(
    buildColumn(
      "Received — Ready to Fire",
      receivedOrders.length,
      "staff-chip staff-chip--gold",
      receivedOrders,
      "No confirmed tickets waiting to fire."
    )
  );

  board.appendChild(
    buildColumn(
      "Preparing — On the Grill",
      preparingOrders.length,
      "staff-chip staff-chip--flame",
      preparingOrders,
      "No orders currently on the grill."
    )
  );

  container.appendChild(board);
  container.appendChild(buildRecentlyReadyStrip(readyOrders));

  const sentCard = document.createElement("section");
  sentCard.className = "staff-card";
  const sHead = document.createElement("div");
  sHead.className = "staff-card__head";
  const sTitleWrap = document.createElement("div");
  const sH2 = document.createElement("h2");
  sH2.className = "staff-card__title";
  sH2.textContent = "Anonymous Kitchen Item Sentiment";
  const sSub = document.createElement("p");
  sSub.className = "staff-muted";
  sSub.textContent = `${state.kitchenFeedback?.totalRatedOrders || 0} rated branch orders — aggregated likes and needs-work counts only.`;
  sTitleWrap.appendChild(sH2);
  sTitleWrap.appendChild(sSub);
  sHead.appendChild(sTitleWrap);
  sentCard.appendChild(sHead);

  const sentRows = Array.isArray(state.kitchenFeedback?.itemSentiment) ? state.kitchenFeedback.itemSentiment : [];
  if (sentRows.length === 0) {
    const emptyP = document.createElement("p");
    emptyP.className = "staff-muted";
    emptyP.textContent = "No item sentiment recorded for this branch yet.";
    sentCard.appendChild(emptyP);
  } else {
    const list = document.createElement("div");
    list.className = "staff-fb-sent-list";
    for (const row of sentRows.slice(0, 12)) {
      const r = document.createElement("div");
      r.className = "staff-fb-sent-row";
      const nm = document.createElement("span");
      nm.textContent = row.productName;
      const stats = document.createElement("span");
      stats.className = "staff-mono";
      stats.textContent = `${row.likes} liked · ${row.dislikes} needs work`;
      r.appendChild(nm);
      r.appendChild(stats);
      list.appendChild(r);
    }
    sentCard.appendChild(list);
  }
  container.appendChild(sentCard);

  panelHost.appendChild(container);
}

async function loadOrders(showErrors = true) {
  if (state.isFetching) return;
  state.isFetching = true;
  renderBanner();
  try {
    const [data, fbData] = await Promise.all([
      staffApi.getOrders(),
      staffApi.getFeedback().catch(() => null)
    ]);
    state.orders = Array.isArray(data.orders) ? data.orders : [];
    if (fbData?.ok) state.kitchenFeedback = fbData;
    state.lastUpdated = new Date();
  } catch (err) {
    if (showErrors) {
      setBanner(err.message || "Unable to load kitchen tickets.", "error");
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
