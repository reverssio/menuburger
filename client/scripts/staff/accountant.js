import { formatPeso, ORDER_TYPE_LABELS, PAYMENT_METHOD_LABELS } from "/shared/config.js";
import { ORDER_STATUS_LABELS } from "/shared/statusFlow.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { formatTimestamp, initStaffWorkspace, showStaffModal } from "/scripts/staff/staff-shell.js";

const bannerEl = document.getElementById("staff-banner");
const kpisEl = document.getElementById("staff-kpis");
const tabsEl = document.getElementById("staff-tabs");
const panelEl = document.getElementById("staff-panel");

const DEFAULT_BRANCHES = [
  { id: "tunasan", name: "Tunasan Branch", short_name: "Tunasan" },
  { id: "binan", name: "Biñan Branch", short_name: "Biñan" }
];

const ORDER_STATUS_CHIP = {
  placed: "staff-chip staff-chip--gold",
  received: "staff-chip staff-chip--gold",
  preparing: "staff-chip staff-chip--flame",
  ready_for_pickup: "staff-chip staff-chip--flame",
  ready_for_delivery: "staff-chip staff-chip--flame",
  out_for_delivery: "staff-chip staff-chip--dark",
  completed: "staff-chip staff-chip--success",
  cancelled: "staff-chip staff-chip--danger"
};

const PAYMENT_TERMS_LABELS = {
  cod: "COD",
  net_7: "Net 7",
  net_15: "Net 15",
  net_30: "Net 30"
};

const PO_METHOD_LABELS = {
  cash: "Cash",
  bank_transfer: "Bank Transfer",
  check: "Check"
};

const state = {
  user: null,
  activeTab: "summary",
  selectedBranchId: "",
  branches: DEFAULT_BRANCHES,
  report: null,
  purchaseOrders: [],
  payableFilter: "all",
  orderStatusFilter: "all",
  orderSearch: "",
  auditEventFilter: "all",
  loading: false
};

let toolbarHost = null;
let branchSelectEl = null;
let csvLinkEl = null;
let refreshToolbarBtn = null;

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(props)) {
    if (key === "className") {
      node.className = val;
    } else if (key === "textContent") {
      node.textContent = val;
    } else if (key === "style" && typeof val === "object") {
      Object.assign(node.style, val);
    } else if (key.startsWith("on") && typeof val === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (val !== undefined && val !== null) {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined) {
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
  }
  return node;
}

function formatMoneyPrecise(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "₱0";
  const hasCents = Math.abs(num - Math.round(num)) > 0.001;
  return `₱${num.toLocaleString("en-PH", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0
  })}`;
}

function getBranchName(branchId) {
  if (!branchId) return "Chain-Wide";
  const found = state.branches.find((b) => b.id === branchId);
  return found ? found.name : branchId;
}

function formatShare(part, total) {
  const numTotal = Number(total || 0);
  if (numTotal <= 0) return "0.0%";
  const pct = (Number(part || 0) / numTotal) * 100;
  return `${pct.toFixed(1)}%`;
}

function buildCsvHref(branchId) {
  return branchId
    ? `/api/staff/reports/export.csv?branchId=${encodeURIComponent(branchId)}`
    : "/api/staff/reports/export.csv";
}

function setBanner(message, type = "ok") {
  bannerEl.textContent = "";
  if (!message) return;
  bannerEl.appendChild(
    el("div", {
      className: type === "ok" ? "staff-alert staff-alert--ok" : "staff-alert",
      role: "status",
      "aria-live": "polite",
      style: { justifyContent: "space-between", alignItems: "center" }
    }, [
      el("span", { textContent: message }),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        style: { minBlockSize: "34px", paddingInline: "12px", fontSize: "0.78rem" },
        textContent: "Dismiss",
        onClick: () => {
          bannerEl.textContent = "";
        }
      })
    ])
  );
}

function buildTable(headers, rows, emptyText) {
  const wrap = el("div", { className: "staff-table-wrap" });
  const table = el("table", { className: "staff-table" });
  const thead = el("thead");
  const headRow = el("tr");
  for (const title of headers) {
    headRow.appendChild(el("th", { textContent: title }));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  if (!rows.length) {
    const tr = el("tr");
    tr.appendChild(el("td", { colspan: String(headers.length), className: "staff-muted", textContent: emptyText }));
    tbody.appendChild(tr);
  } else {
    for (const rowNode of rows) tbody.appendChild(rowNode);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function ensureFilterToolbar() {
  if (toolbarHost) return;
  toolbarHost = el("section", {
    className: "staff-card",
    style: { paddingBlock: "14px", paddingInline: "18px" }
  });

  branchSelectEl = el("select", {
    id: "acct-branch-filter",
    className: "staff-select",
    "aria-label": "Filter financial report by branch",
    style: { minInlineSize: "210px", inlineSize: "auto" },
    onChange: async (ev) => {
      state.selectedBranchId = ev.target.value;
      updateToolbarState();
      await loadReport(false);
    }
  });

  csvLinkEl = el("a", {
    className: "staff-btn staff-btn--accent",
    href: buildCsvHref(state.selectedBranchId),
    download: "menuburger-sales-report.csv",
    textContent: "Export CSV Report"
  });

  refreshToolbarBtn = el("button", {
    type: "button",
    className: "staff-btn staff-btn--secondary",
    textContent: "Refresh",
    onClick: () => loadReport(true)
  });

  const head = el("div", { className: "staff-card__head" }, [
    el("div", {}, [
      el("h1", { className: "staff-card__title", textContent: "Financial, Tax & Audit Console" }),
      el("p", {
        className: "staff-muted",
        textContent: "Chain-wide sales reconciliation, 12% VAT & promo tracking, price change history, and system audit logs."
      })
    ]),
    el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
      el("label", { for: "acct-branch-filter", className: "staff-muted", textContent: "Scope:" }),
      branchSelectEl,
      refreshToolbarBtn,
      csvLinkEl
    ])
  ]);

  toolbarHost.appendChild(head);
  kpisEl.parentNode.insertBefore(toolbarHost, kpisEl);
  populateBranchOptions();
}

function populateBranchOptions() {
  if (!branchSelectEl) return;
  branchSelectEl.textContent = "";
  const allOpt = el("option", { value: "", textContent: "All Branches" });
  if (state.selectedBranchId === "") allOpt.selected = true;
  branchSelectEl.appendChild(allOpt);
  for (const br of state.branches) {
    const opt = el("option", { value: br.id, textContent: br.name });
    if (state.selectedBranchId === br.id) opt.selected = true;
    branchSelectEl.appendChild(opt);
  }
}

function updateToolbarState() {
  if (csvLinkEl) {
    csvLinkEl.setAttribute("href", buildCsvHref(state.selectedBranchId));
  }
  if (refreshToolbarBtn) {
    refreshToolbarBtn.disabled = state.loading;
    refreshToolbarBtn.textContent = state.loading ? "Refreshing..." : "Refresh";
  }
}

function renderKpis() {
  kpisEl.textContent = "";
  const totals = state.report?.totals || {};
  const procurement = state.report?.procurement || {};

  const cards = [
    { label: "Net Sales", value: formatPeso(totals.netSalesPhp || 0) },
    { label: "Completed Revenue", value: formatPeso(totals.completedRevenuePhp || 0) },
    { label: "Total Discounts Granted", value: formatPeso(totals.discountsPhp || 0) },
    { label: "12% VAT Included", value: formatPeso(totals.vatIncludedPhp || 0) },
    { label: "Promo Discount Orders", value: String(totals.promoCount || 0) },
    { label: "Approved / Received PO Spend", value: formatMoneyPrecise(procurement.approvedOrReceivedPhp || 0) }
  ];

  for (const card of cards) {
    kpisEl.appendChild(
      el("div", { className: "staff-kpi" }, [
        el("span", { className: "staff-kpi__label", textContent: card.label }),
        el("span", { className: "staff-kpi__value", textContent: card.value })
      ])
    );
  }
}

function renderTabs() {
  tabsEl.textContent = "";
  const tabs = [
    { id: "summary", label: "Financial Summary" },
    { id: "orders", label: "Order Ledger" },
    { id: "payables", label: "PO Payables" },
    { id: "prices", label: "Price Change Audit" },
    { id: "audit", label: "System Audit Log" }
  ];
  for (const tab of tabs) {
    tabsEl.appendChild(
      el("button", {
        type: "button",
        className: state.activeTab === tab.id ? "staff-tab is-active" : "staff-tab",
        textContent: tab.label,
        onClick: () => {
          state.activeTab = tab.id;
          renderTabs();
          renderPanel();
        }
      })
    );
  }
}

function renderSummaryTab() {
  const report = state.report;
  if (!report) {
    panelEl.appendChild(el("section", { className: "staff-card" }, [el("p", { className: "staff-muted", textContent: "Loading financial report..." })]));
    return;
  }

  const totals = report.totals || {};
  const byBranch = Array.isArray(report.byBranch) ? report.byBranch : [];
  const byOrderType = report.byOrderType || { delivery: { count: 0, revenuePhp: 0 }, pickup: { count: 0, revenuePhp: 0 } };
  const byPayment = report.byPayment || { cash: { count: 0, revenuePhp: 0 }, pay_at_counter: { count: 0, revenuePhp: 0 } };
  const procurement = report.procurement || {};

  const stack = el("div", { style: { display: "grid", gap: "20px", minInlineSize: "0" } });

  const branchCard = el("section", { className: "staff-card" });
  branchCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Branch-by-Branch Sales Breakdown" }),
        el("p", { className: "staff-muted", textContent: "Active (non-cancelled) order volume, net sales, discounts, and 12% VAT per branch." })
      ])
    ])
  );

  const branchRows = byBranch.map((entry) =>
    el("tr", {}, [
      el("td", { style: { fontWeight: "700" }, textContent: getBranchName(entry.branchId) }),
      el("td", { className: "staff-mono", textContent: String(entry.orderCount || 0) }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatPeso(entry.netSalesPhp || 0) }),
      el("td", { className: "staff-mono", textContent: formatPeso(entry.discountsPhp || 0) }),
      el("td", { className: "staff-mono", textContent: formatPeso(entry.vatIncludedPhp || 0) })
    ])
  );
  if (byBranch.length > 1) {
    branchRows.push(
      el("tr", { style: { backgroundColor: "var(--cart-well)", fontWeight: "800" } }, [
        el("td", { textContent: "Chain Total" }),
        el("td", { className: "staff-mono", textContent: String(totals.activeOrderCount || 0) }),
        el("td", { className: "staff-mono", textContent: formatPeso(totals.netSalesPhp || 0) }),
        el("td", { className: "staff-mono", textContent: formatPeso(totals.discountsPhp || 0) }),
        el("td", { className: "staff-mono", textContent: formatPeso(totals.vatIncludedPhp || 0) })
      ])
    );
  }
  branchCard.appendChild(
    buildTable(
      ["Branch", "Active Orders", "Net Sales", "Discounts Granted", "12% VAT Included"],
      branchRows,
      "No active branch sales recorded for the selected scope."
    )
  );
  stack.appendChild(branchCard);

  const splitGrid = el("div", { className: "staff-kds-columns" });

  const fulfillmentCard = el("section", { className: "staff-card" });
  fulfillmentCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Fulfillment Breakdown" }),
        el("p", { className: "staff-muted", textContent: "Delivery vs Pick-up order counts and revenue." })
      ])
    ])
  );

  const fulfillmentRows = [
    ["delivery", byOrderType.delivery || { count: 0, revenuePhp: 0 }],
    ["pickup", byOrderType.pickup || { count: 0, revenuePhp: 0 }]
  ].map(([mode, stats]) =>
    el("tr", {}, [
      el("td", { style: { fontWeight: "700" }, textContent: ORDER_TYPE_LABELS[mode] || mode }),
      el("td", { className: "staff-mono", textContent: String(stats.count || 0) }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatPeso(stats.revenuePhp || 0) }),
      el("td", { className: "staff-mono", textContent: formatShare(stats.revenuePhp, totals.netSalesPhp) })
    ])
  );
  fulfillmentCard.appendChild(
    buildTable(["Fulfillment Mode", "Orders", "Revenue", "Share"], fulfillmentRows, "No fulfillment data.")
  );
  splitGrid.appendChild(fulfillmentCard);

  const paymentCard = el("section", { className: "staff-card" });
  paymentCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Payment Reconciliation" }),
        el("p", { className: "staff-muted", textContent: "Cash vs Pay at the Counter order counts and revenue." })
      ])
    ])
  );

  const paymentRows = [
    ["cash", byPayment.cash || { count: 0, revenuePhp: 0 }],
    ["pay_at_counter", byPayment.pay_at_counter || { count: 0, revenuePhp: 0 }]
  ].map(([method, stats]) =>
    el("tr", {}, [
      el("td", { style: { fontWeight: "700" }, textContent: PAYMENT_METHOD_LABELS[method] || method }),
      el("td", { className: "staff-mono", textContent: String(stats.count || 0) }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatPeso(stats.revenuePhp || 0) }),
      el("td", { className: "staff-mono", textContent: formatShare(stats.revenuePhp, totals.netSalesPhp) })
    ])
  );
  paymentCard.appendChild(
    buildTable(["Payment Method", "Orders", "Revenue", "Share"], paymentRows, "No payment reconciliation data.")
  );
  splitGrid.appendChild(paymentCard);
  stack.appendChild(splitGrid);

  const taxCard = el("section", { className: "staff-card" });
  taxCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "VAT, Discount & Procurement Summary" }),
        el("p", { className: "staff-muted", textContent: "Promotional discount breakdown, 12% VAT output, and procurement expenditure." })
      ])
    ])
  );

  const taxRows = [
    ["Gross Subtotal (Active Orders)", formatPeso(totals.grossSubtotalPhp || 0), `${totals.activeOrderCount || 0} active orders (${totals.completedOrderCount || 0} completed, ${totals.cancelledOrderCount || 0} cancelled)`],
    ["Delivery Fees Collected", formatPeso(totals.deliveryFeesPhp || 0), "Delivery fulfillment charges"],
    ["Promo Discount Orders", String(totals.promoCount || 0), "Promotional codes applied (12% VAT inclusive)"],
    ["Total Discounts Granted", formatPeso(totals.discountsPhp || 0), "Total promotional code discounts"],
    ["12% VAT Included", formatPeso(totals.vatIncludedPhp || 0), "Output VAT across active orders"],
    ["Net Sales", formatPeso(totals.netSalesPhp || 0), `Completed revenue: ${formatPeso(totals.completedRevenuePhp || 0)}`],
    ["Approved / Received PO Spend", formatMoneyPrecise(procurement.approvedOrReceivedPhp || 0), `Received POs: ${formatMoneyPrecise(procurement.receivedPhp || 0)} across ${procurement.totalCount || 0} POs`],
    ["Supplier Payables (Unpaid / Requested)", formatMoneyPrecise((procurement.unpaidPayablesPhp || 0) + (procurement.requestedPayablesPhp || 0)), `Settled PO spend: ${formatMoneyPrecise(procurement.paidPoSpendPhp || 0)}${procurement.overduePayablesCount ? ` · ${procurement.overduePayablesCount} overdue` : ""}`]
  ].map(([metric, val, detail]) =>
    el("tr", {}, [
      el("td", { style: { fontWeight: "700" }, textContent: metric }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: val }),
      el("td", { className: "staff-muted", textContent: detail })
    ])
  );
  taxCard.appendChild(
    buildTable(["Financial Line", "Amount / Count", "Accounting Notes"], taxRows, "No summary metrics available.")
  );
  stack.appendChild(taxCard);

  if (state.feedbackSummary?.ok) {
    const fbSum = state.feedbackSummary.summary || {};
    const fbComp = Array.isArray(state.feedbackSummary.branchComparison) ? state.feedbackSummary.branchComparison : [];
    const fbCard = el("section", { className: "staff-card" });
    fbCard.appendChild(
      el("div", { className: "staff-card__head" }, [
        el("div", {}, [
          el("h2", { className: "staff-card__title", textContent: "Customer Ratings Summary (Read-Only)" }),
          el("p", {
            className: "staff-muted",
            textContent: `Aggregate ratings across ${fbSum.totalCount || 0} reviews (average ${fbSum.avgRating !== null && fbSum.avgRating !== undefined ? `${Number(fbSum.avgRating).toFixed(2)} / 5` : "—"}).`
          })
        ])
      ])
    );
    const compRows = fbComp.map((b) =>
      el("tr", {}, [
        el("td", { style: { fontWeight: "700" }, textContent: b.branchName || b.branchId }),
        el("td", { className: "staff-mono", textContent: String(b.totalCount || 0) }),
        el("td", {
          className: "staff-mono",
          style: { fontWeight: "800" },
          textContent: b.avgRating !== null && b.avgRating !== undefined ? `${Number(b.avgRating).toFixed(2)} / 5` : "—"
        }),
        el("td", { className: "staff-mono", textContent: String(b.needsAttentionCount || 0) })
      ])
    );
    fbCard.appendChild(
      buildTable(["Branch", "Reviews", "Average Rating", "Unresolved 1–2★"], compRows, "No aggregate customer ratings yet.")
    );
    stack.appendChild(fbCard);
  }

  panelEl.appendChild(stack);
}

function renderOrderLedgerTab() {
  const card = el("section", { className: "staff-card" });
  const recentOrders = state.report?.recentOrders || [];

  const statusSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter order ledger by status",
    style: { minInlineSize: "170px", inlineSize: "auto" },
    onChange: (ev) => {
      state.orderStatusFilter = ev.target.value;
      renderOrdersTable();
    }
  });
  statusSelect.appendChild(el("option", { value: "all", textContent: "All Statuses" }));
  for (const [key, label] of Object.entries(ORDER_STATUS_LABELS)) {
    const opt = el("option", { value: key, textContent: label });
    if (state.orderStatusFilter === key) opt.selected = true;
    statusSelect.appendChild(opt);
  }

  const searchInput = el("input", {
    type: "search",
    className: "staff-input",
    placeholder: "Search order # or discount code...",
    value: state.orderSearch,
    "aria-label": "Search order ledger",
    style: { minInlineSize: "210px", inlineSize: "auto" },
    onInput: (ev) => {
      state.orderSearch = ev.target.value;
      renderOrdersTable();
    }
  });

  card.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Order Ledger" }),
        el("p", { className: "staff-muted", textContent: "Detailed per-order financial breakdown including fulfillment mode, payment method, discounts, and VAT." })
      ]),
      el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
        statusSelect,
        searchInput
      ])
    ])
  );

  const tableHost = el("div");
  card.appendChild(tableHost);

  function renderOrdersTable() {
    tableHost.textContent = "";
    const needle = state.orderSearch.trim().toLowerCase();
    const filtered = recentOrders.filter((o) => {
      if (state.orderStatusFilter !== "all" && o.status !== state.orderStatusFilter) return false;
      if (needle) {
        const hay = `${o.order_number || ""} ${o.branch_id || ""} ${o.discount_code || ""} ${o.discount_type || ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const rows = filtered.map((o) => {
      const statusChip = el("span", {
        className: ORDER_STATUS_CHIP[o.status] || "staff-chip",
        textContent: ORDER_STATUS_LABELS[o.status] || o.status
      });

      const discountText = Number(o.discount_amount_php || 0) > 0
        ? `${formatPeso(o.discount_amount_php)}${o.discount_code ? ` (${o.discount_code})` : o.discount_type ? ` (${o.discount_type.toUpperCase()})` : ""}`
        : formatPeso(0);

      const vatCell = el("span", { className: "staff-mono", textContent: formatPeso(o.vat_included_php || 0) });

      return el("tr", {}, [
        el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: o.order_number }),
        el("td", { textContent: getBranchName(o.branch_id) }),
        el("td", { textContent: ORDER_TYPE_LABELS[o.order_type] || o.order_type }),
        el("td", { textContent: PAYMENT_METHOD_LABELS[o.payment_method] || o.payment_method }),
        el("td", {}, [statusChip]),
        el("td", { className: "staff-mono", textContent: formatPeso(o.subtotal_php || 0) }),
        el("td", { className: "staff-mono", textContent: formatPeso(o.delivery_fee_php || 0) }),
        el("td", { className: "staff-mono", textContent: discountText }),
        el("td", {}, [vatCell]),
        el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatPeso(o.total_php || 0) }),
        el("td", { className: "staff-mono", textContent: formatTimestamp(o.created_at) })
      ]);
    });

    tableHost.appendChild(
      buildTable(
        ["Order #", "Branch", "Mode", "Payment", "Status", "Subtotal", "Delivery Fee", "Discount", "VAT", "Total", "Date"],
        rows,
        "No orders match the current filter."
      )
    );
  }

  renderOrdersTable();
  panelEl.appendChild(card);
}

function renderPriceChangeTab() {
  const card = el("section", { className: "staff-card" });
  const logs = state.report?.recentPriceChanges || [];

  card.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Price Change Audit" }),
        el("p", { className: "staff-muted", textContent: "Automated trigger log of base, variant, and branch-level price modifications." })
      ])
    ])
  );

  const rows = logs.map((row) => {
    const oldVal = row.old_price_php;
    const newVal = row.new_price_php;
    const oldText = oldVal === null || oldVal === undefined ? "None" : formatPeso(oldVal);
    const newText = newVal === null || newVal === undefined ? "Cleared" : formatPeso(newVal);
    let deltaText = "-";
    if (typeof oldVal === "number" && typeof newVal === "number") {
      const diff = newVal - oldVal;
      deltaText = `${diff >= 0 ? "+" : "-"}${formatPeso(Math.abs(diff))}`;
    }

    return el("tr", {}, [
      el("td", { className: "staff-mono", style: { fontWeight: "700" }, textContent: row.menu_item_id }),
      el("td", { className: "staff-mono", textContent: row.variant_key || "Base" }),
      el("td", { textContent: row.branch_id ? getBranchName(row.branch_id) : "Chain-Wide" }),
      el("td", { className: "staff-mono", textContent: oldText }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: newText }),
      el("td", { className: "staff-mono", textContent: deltaText }),
      el("td", { className: "staff-muted", textContent: row.reason || "-" }),
      el("td", { className: "staff-mono", textContent: formatTimestamp(row.created_at) })
    ]);
  });

  card.appendChild(
    buildTable(
      ["Menu Item ID", "Variant", "Branch", "Old Price", "New Price", "Delta", "Reason", "Date"],
      rows,
      "No price changes have been recorded yet."
    )
  );
  panelEl.appendChild(card);
}

function renderAuditLogTab() {
  const card = el("section", { className: "staff-card" });
  const logs = state.report?.recentAuditLogs || [];
  const eventTypes = Array.from(new Set(logs.map((l) => l.event_type).filter(Boolean))).sort();

  const eventSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter audit logs by event type",
    style: { minInlineSize: "210px", inlineSize: "auto" },
    onChange: (ev) => {
      state.auditEventFilter = ev.target.value;
      renderAuditTable();
    }
  });
  eventSelect.appendChild(el("option", { value: "all", textContent: "All Event Types" }));
  for (const evType of eventTypes) {
    const opt = el("option", { value: evType, textContent: evType });
    if (state.auditEventFilter === evType) opt.selected = true;
    eventSelect.appendChild(opt);
  }

  card.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "System Audit Log" }),
        el("p", { className: "staff-muted", textContent: "Security, order, payment, inventory, procurement, and pricing audit events." })
      ]),
      eventSelect
    ])
  );

  const tableHost = el("div");
  card.appendChild(tableHost);

  function renderAuditTable() {
    tableHost.textContent = "";
    const filtered = logs.filter((l) => state.auditEventFilter === "all" || l.event_type === state.auditEventFilter);

    const rows = filtered.map((log) =>
      el("tr", {}, [
        el("td", {}, [el("span", { className: "staff-chip staff-chip--dark", textContent: log.event_type || "-" })]),
        el("td", { className: "staff-mono", textContent: log.actor_role || "system / customer" }),
        el("td", { textContent: log.branch_id ? getBranchName(log.branch_id) : "Chain-Wide" }),
        el("td", { className: "staff-mono", textContent: log.entity_type || "-" }),
        el("td", { className: "staff-mono", textContent: log.entity_id || "-" }),
        el("td", { className: "staff-mono", textContent: formatTimestamp(log.created_at) })
      ])
    );

    tableHost.appendChild(
      buildTable(
        ["Event Type", "Actor Role", "Branch", "Entity Type", "Entity ID", "Date"],
        rows,
        "No audit log entries match the selected event type."
      )
    );
  }

  renderAuditTable();
  panelEl.appendChild(card);
}

function getPoPayment(po) {
  if (po?.payment && typeof po.payment === "object") return po.payment;
  const raw = po?.purchase_order_payments;
  if (Array.isArray(raw)) return raw[0] || null;
  if (raw && typeof raw === "object") return raw;
  return null;
}

function getTodayManilaIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

function openSettlePaymentModal(po, pay) {
  const body = el("div", { style: { display: "grid", gap: "12px" } });
  const methodSelect = el("select", { className: "staff-select" }, [
    el("option", { value: "bank_transfer", textContent: "Bank Transfer" }),
    el("option", { value: "cash", textContent: "Cash" }),
    el("option", { value: "check", textContent: "Check" })
  ]);
  const refInput = el("input", {
    type: "text",
    className: "staff-input",
    maxlength: "80",
    placeholder: "Transfer reference, check #, or voucher #"
  });
  const invInput = el("input", {
    type: "text",
    className: "staff-input",
    maxlength: "80",
    value: pay?.invoice_number || "",
    placeholder: "Supplier invoice number"
  });
  const notesInput = el("input", {
    type: "text",
    className: "staff-input",
    maxlength: "240",
    value: pay?.notes || "",
    placeholder: "Accounting notes (optional)"
  });
  const errHost = el("div");

  body.appendChild(
    el("p", {
      className: "staff-muted",
      textContent: `Record payment settlement for ${po.po_number} (${po.suppliers?.name || po.supplier_id}) totaling ${formatMoneyPrecise(pay?.amount_php ?? po.total_cost_php)}.`
    })
  );
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Payment Method" }), methodSelect]));
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Payment Reference #" }), refInput]));
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Supplier Invoice #" }), invInput]));
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Notes" }), notesInput]));
  body.appendChild(errHost);

  showStaffModal({
    title: `Record Payment — ${po.po_number}`,
    bodyNode: body,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Confirm Payment",
        className: "staff-btn staff-btn--accent",
        onClick: async () => {
          errHost.textContent = "";
          try {
            await staffApi.settlePoPayment(po.id, {
              paymentMethod: methodSelect.value,
              paymentReference: refInput.value.trim(),
              invoiceNumber: invInput.value.trim(),
              notes: notesInput.value.trim()
            });
            setBanner(`Recorded ${PO_METHOD_LABELS[methodSelect.value] || methodSelect.value} settlement for ${po.po_number}.`, "ok");
            await loadReport(false);
            return false;
          } catch (err) {
            errHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Could not record payment." }));
            return true;
          }
        }
      }
    ]
  });
}

function renderPayablesTab() {
  const card = el("section", { className: "staff-card" });
  const filterSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter supplier payables by status",
    style: { minInlineSize: "190px", inlineSize: "auto" },
    onChange: (ev) => {
      state.payableFilter = ev.target.value;
      renderPayablesTable();
    }
  });
  for (const [val, lbl] of [
    ["all", "All Purchase Orders"],
    ["unpaid", "Unpaid"],
    ["payment_requested", "Payment Requested"],
    ["overdue", "Overdue"],
    ["paid", "Paid"]
  ]) {
    const opt = el("option", { value: val, textContent: lbl });
    if (state.payableFilter === val) opt.selected = true;
    filterSelect.appendChild(opt);
  }

  card.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Purchase Order Payables" }),
        el("p", {
          className: "staff-muted",
          textContent: "Track supplier terms, due dates, payment requests from Procurement, and settle received purchase orders."
        })
      ]),
      filterSelect
    ])
  );

  const tableHost = el("div");
  card.appendChild(tableHost);

  function renderPayablesTable() {
    tableHost.textContent = "";
    const today = getTodayManilaIso();
    const scoped = (state.purchaseOrders || []).filter((po) => {
      if (state.selectedBranchId && po.branch_id !== state.selectedBranchId) return false;
      const pay = getPoPayment(po);
      if (state.payableFilter === "all") return true;
      if (!pay) return false;
      if (state.payableFilter === "overdue") {
        return (pay.status === "unpaid" || pay.status === "payment_requested") && pay.due_date && String(pay.due_date) < today;
      }
      return pay.status === state.payableFilter;
    });

    const rows = scoped.map((po) => {
      const pay = getPoPayment(po);
      const isOverdue = pay && (pay.status === "unpaid" || pay.status === "payment_requested") && pay.due_date && String(pay.due_date) < today;
      const payChip = !pay
        ? el("span", { className: "staff-muted", textContent: po.status === "cancelled" ? "Cancelled" : "Awaiting Receipt" })
        : pay.status === "paid"
          ? el("span", { className: "staff-chip staff-chip--success", textContent: `Paid (${PO_METHOD_LABELS[pay.payment_method] || pay.payment_method || "Settled"})` })
          : pay.status === "voided"
            ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Voided" })
            : isOverdue
              ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Overdue" })
              : pay.status === "payment_requested"
                ? el("span", { className: "staff-chip staff-chip--flame", textContent: "Payment Requested" })
                : el("span", { className: "staff-chip staff-chip--gold", textContent: "Unpaid" });

      const refParts = [];
      if (pay?.invoice_number) refParts.push(`Inv ${pay.invoice_number}`);
      if (pay?.payment_reference) refParts.push(`Ref ${pay.payment_reference}`);
      const refText = refParts.join(" · ") || "—";

      const actionCell =
        po.status === "received" && pay && (pay.status === "unpaid" || pay.status === "payment_requested")
          ? el("button", {
              type: "button",
              className: "staff-btn staff-btn--accent",
              style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
              textContent: "Record Payment",
              onClick: () => openSettlePaymentModal(po, pay)
            })
          : el("span", { className: "staff-muted", textContent: pay?.paid_at ? formatTimestamp(pay.paid_at) : "—" });

      return el("tr", {}, [
        el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: po.po_number }),
        el("td", { textContent: po.branches?.name || getBranchName(po.branch_id) }),
        el("td", { textContent: po.suppliers?.name || po.supplier_id }),
        el("td", { className: "staff-mono", textContent: PAYMENT_TERMS_LABELS[po.payment_terms || "net_15"] || "Net 15" }),
        el("td", { className: "staff-mono", textContent: pay?.due_date || "—" }),
        el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatMoneyPrecise(pay?.amount_php ?? po.total_cost_php) }),
        el("td", {}, [payChip]),
        el("td", { className: "staff-mono staff-muted", textContent: refText }),
        el("td", {}, [actionCell])
      ]);
    });

    tableHost.appendChild(
      buildTable(
        ["PO #", "Branch", "Supplier", "Terms", "Due Date", "Amount", "Payment Status", "Invoice / Ref", "Action"],
        rows,
        "No purchase orders match the selected payable filter."
      )
    );
  }

  renderPayablesTable();
  panelEl.appendChild(card);
}

function renderPanel() {
  panelEl.textContent = "";
  if (state.activeTab === "summary") {
    renderSummaryTab();
  } else if (state.activeTab === "orders") {
    renderOrderLedgerTab();
  } else if (state.activeTab === "payables") {
    renderPayablesTab();
  } else if (state.activeTab === "prices") {
    renderPriceChangeTab();
  } else {
    renderAuditLogTab();
  }
}

async function loadReport(showRefreshBanner = false) {
  state.loading = true;
  updateToolbarState();
  try {
    const fbQs = state.selectedBranchId ? `branchId=${encodeURIComponent(state.selectedBranchId)}` : "";
    const [data, fbRes, poRes] = await Promise.all([
      staffApi.getReportSummary(state.selectedBranchId),
      staffApi.getFeedback(fbQs).catch(() => null),
      staffApi.getPurchaseOrders(state.selectedBranchId).catch((err) => ({ ok: false, error: err?.message || "Unable to load purchase orders." }))
    ]);
    state.report = data;
    state.feedbackSummary = fbRes?.ok ? fbRes : null;
    if (poRes?.ok === false) {
      state.purchaseOrders = [];
      setBanner(poRes.error || "Unable to load purchase orders.", "error");
    } else {
      state.purchaseOrders = Array.isArray(poRes?.purchaseOrders) ? poRes.purchaseOrders : [];
    }
    if (Array.isArray(data.branches) && data.branches.length) {
      state.branches = data.branches;
      populateBranchOptions();
    }
    if (showRefreshBanner) {
      setBanner(`Financial report refreshed (${state.selectedBranchId ? getBranchName(state.selectedBranchId) : "All Branches"}).`, "ok");
    }
  } catch (err) {
    setBanner(err.message || "Failed to load financial report summary.", "error");
  } finally {
    state.loading = false;
    updateToolbarState();
    renderKpis();
    renderTabs();
    renderPanel();
  }
}

async function boot() {
  const user = await initStaffWorkspace("accountant");
  if (!user) return;
  state.user = user;
  ensureFilterToolbar();
  await loadReport(false);
}

boot();
