import { formatPeso } from "/shared/config.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { formatTimestamp, initStaffWorkspace, showStaffModal } from "/scripts/staff/staff-shell.js";

const bannerEl = document.getElementById("staff-banner");
const kpisEl = document.getElementById("staff-kpis");
const tabsEl = document.getElementById("staff-tabs");
const panelEl = document.getElementById("staff-panel");

const CATEGORY_LABELS = {
  protein: "Protein",
  produce: "Produce",
  bakery: "Bakery",
  dairy: "Dairy",
  sauce: "Sauce",
  beverage: "Beverage",
  packaging: "Packaging"
};

const PO_STATUS_META = {
  draft: { label: "Draft", chipClass: "staff-chip" },
  submitted: { label: "Submitted", chipClass: "staff-chip staff-chip--gold" },
  approved: { label: "Approved", chipClass: "staff-chip staff-chip--flame" },
  received: { label: "Received", chipClass: "staff-chip staff-chip--success" },
  cancelled: { label: "Cancelled", chipClass: "staff-chip staff-chip--danger" }
};

const PAYMENT_TERMS_LABELS = {
  cod: "COD",
  net_7: "Net 7",
  net_15: "Net 15",
  net_30: "Net 30"
};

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

function buildPaymentCell(po) {
  const pay = getPoPayment(po);
  if (!pay) {
    return el("span", { className: "staff-muted", textContent: po.status === "cancelled" ? "—" : "Pending receipt" });
  }
  const today = getTodayManilaIso();
  const isOverdue = (pay.status === "unpaid" || pay.status === "payment_requested") && pay.due_date && String(pay.due_date) < today;
  const chip =
    pay.status === "paid"
      ? el("span", { className: "staff-chip staff-chip--success", textContent: "Paid" })
      : pay.status === "voided"
        ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Voided" })
        : isOverdue
          ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Overdue" })
          : pay.status === "payment_requested"
            ? el("span", { className: "staff-chip staff-chip--flame", textContent: "Requested" })
            : el("span", { className: "staff-chip staff-chip--gold", textContent: "Unpaid" });
  const subText = pay.status === "paid"
    ? (pay.payment_reference ? `Ref ${pay.payment_reference}` : "Settled")
    : pay.status === "voided"
      ? "Voided"
      : (pay.due_date ? `Due ${pay.due_date}` : "");
  return el("div", { style: { display: "grid", gap: "4px" } }, [
    chip,
    subText ? el("span", { className: "staff-mono staff-muted", style: { fontSize: "0.75rem" }, textContent: subText }) : null
  ]);
}

function openRequestPaymentModal(po) {
  const body = el("div", { style: { display: "grid", gap: "12px" } });
  const invoiceInput = el("input", {
    type: "text",
    className: "staff-input",
    maxlength: "80",
    placeholder: "Supplier invoice or DR number (optional)"
  });
  const notesInput = el("input", {
    type: "text",
    className: "staff-input",
    maxlength: "240",
    placeholder: "Payment note for Accounting (optional)"
  });
  const errHost = el("div");

  body.appendChild(
    el("p", {
      className: "staff-muted",
      textContent: `Send a payment request to Accounting for ${po.po_number} (${formatMoneyPrecise(po.total_cost_php)}).`
    })
  );
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Supplier Invoice #" }), invoiceInput]));
  body.appendChild(el("div", { className: "staff-field" }, [el("label", { textContent: "Notes" }), notesInput]));
  body.appendChild(errHost);

  showStaffModal({
    title: `Request Payment — ${po.po_number}`,
    bodyNode: body,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Send to Accounting",
        className: "staff-btn staff-btn--accent",
        onClick: async () => {
          errHost.textContent = "";
          try {
            await staffApi.requestPoPayment(po.id, {
              invoiceNumber: invoiceInput.value.trim(),
              notes: notesInput.value.trim()
            });
            setBanner(`Payment request sent to Accounting for ${po.po_number}.`, "ok");
            await loadAllData(false);
            return false;
          } catch (err) {
            errHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Could not send payment request." }));
            return true;
          }
        }
      }
    ]
  });
}

const DEFAULT_BRANCHES = [
  { id: "tunasan", name: "Tunasan Branch", short_name: "Tunasan" },
  { id: "binan", name: "Biñan Branch", short_name: "Biñan" }
];

const state = {
  user: null,
  activeTab: "low_stock",
  stock: [],
  purchaseOrders: [],
  suppliers: [],
  branches: DEFAULT_BRANCHES,
  monitorBranchFilter: "all",
  monitorLowOnly: false,
  poStatusFilter: "all",
  poBranchFilter: "all",
  draftPo: {
    branchId: "tunasan",
    supplierId: "",
    paymentTerms: "net_15",
    notes: "",
    approveImmediately: false,
    lines: []
  },
  scrollToPoForm: false,
  loading: false
};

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

function formatQty(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  if (Math.abs(num - Math.round(num)) < 0.0005) return String(Math.round(num));
  return num.toFixed(2).replace(/\.?0+$/, "");
}

function formatMoneyPrecise(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return formatPeso(0);
  if (Math.abs(num - Math.round(num)) < 0.005) return formatPeso(num);
  return `₱${num.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getBranchName(branchId) {
  const found = state.branches.find((b) => b.id === branchId);
  return found ? found.name : branchId || "-";
}

function getIngredientsCatalog() {
  const map = new Map();
  for (const row of state.stock) {
    const ing = row.ingredients;
    if (ing && !map.has(ing.id)) {
      map.set(ing.id, ing);
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.sku || a.id).localeCompare(b.sku || b.id));
}

function setBanner(message, type = "ok") {
  bannerEl.textContent = "";
  if (!message) return;
  const alert = el("div", {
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
  ]);
  bannerEl.appendChild(alert);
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

function renderKpis() {
  kpisEl.textContent = "";
  const activeSuppliers = state.suppliers.filter((s) => s.is_active).length;
  const lowStockCount = state.stock.filter((r) => r.isLowStock).length;
  const openOrApprovedPos = state.purchaseOrders.filter(
    (po) => po.status === "submitted" || po.status === "approved" || po.status === "draft"
  ).length;
  const receivedSpend = state.purchaseOrders
    .filter((po) => po.status === "received")
    .reduce((sum, po) => sum + Number(po.total_cost_php || 0), 0);

  const cards = [
    { label: "Active Suppliers", value: String(activeSuppliers), danger: false },
    { label: "Low-Stock Items (Chain-Wide)", value: String(lowStockCount), danger: lowStockCount > 0 },
    { label: "Open / Approved POs", value: String(openOrApprovedPos), danger: false },
    { label: "Total Received PO Spend", value: formatPeso(receivedSpend), danger: false }
  ];

  for (const card of cards) {
    kpisEl.appendChild(
      el("div", {
        className: "staff-kpi",
        style: card.danger ? { borderColor: "var(--cart-error)" } : {}
      }, [
        el("span", { className: "staff-kpi__label", textContent: card.label }),
        el("span", {
          className: "staff-kpi__value",
          textContent: card.value,
          style: card.danger ? { color: "var(--cart-error)" } : {}
        })
      ])
    );
  }
}

function renderTabs() {
  tabsEl.textContent = "";
  const tabs = [
    { id: "low_stock", label: "Low-Stock Monitor" },
    { id: "purchase_orders", label: "Purchase Orders" },
    { id: "suppliers", label: "Suppliers" }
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

function draftPoForBranch(branchId, focusRow = null) {
  const lowRows = state.stock.filter((r) => r.branch_id === branchId && r.isLowStock);
  const sourceRows = focusRow ? [focusRow] : lowRows;
  const catalog = getIngredientsCatalog();
  const activeSupplier = state.suppliers.find((s) => s.is_active) || state.suppliers[0];

  const lines = sourceRows.map((row) => {
    const ing = row.ingredients || {};
    const reorder = Number(ing.reorder_level ?? row.reorder_level ?? 20);
    const onHand = Number(row.quantity_on_hand || 0);
    const suggestedQty = Math.max(10, Math.ceil(reorder * 2 - onHand));
    return {
      ingredientId: row.ingredient_id,
      quantity: suggestedQty,
      unitCostPhp: Number(ing.unit_cost_php || 0)
    };
  });

  if (!lines.length && catalog.length) {
    lines.push({
      ingredientId: catalog[0].id,
      quantity: 20,
      unitCostPhp: Number(catalog[0].unit_cost_php || 0)
    });
  }

  const chosenSupplierId = state.draftPo.supplierId || activeSupplier?.id || "";
  const chosenSupplier = state.suppliers.find((s) => s.id === chosenSupplierId) || activeSupplier;
  state.draftPo = {
    branchId,
    supplierId: chosenSupplierId,
    paymentTerms: chosenSupplier?.default_payment_terms || state.draftPo.paymentTerms || "net_15",
    notes: focusRow
      ? `Low-stock replenishment for ${focusRow.ingredients?.name || focusRow.ingredient_id}`
      : `Low-stock replenishment for ${getBranchName(branchId)}`,
    approveImmediately: false,
    lines
  };
  state.activeTab = "purchase_orders";
  state.scrollToPoForm = true;
  renderTabs();
  renderPanel();
}

function renderLowStockTab() {
  const card = el("section", { className: "staff-card" });

  const branchSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter inventory by branch",
    style: { minInlineSize: "180px", inlineSize: "auto" },
    onChange: (ev) => {
      state.monitorBranchFilter = ev.target.value;
      renderPanel();
    }
  });
  branchSelect.appendChild(el("option", { value: "all", textContent: "All Branches" }));
  for (const br of state.branches) {
    const opt = el("option", { value: br.id, textContent: br.name });
    if (state.monitorBranchFilter === br.id) opt.selected = true;
    branchSelect.appendChild(opt);
  }

  const lowOnlyBtn = el("button", {
    type: "button",
    className: state.monitorLowOnly ? "staff-btn staff-btn--accent" : "staff-btn staff-btn--secondary",
    textContent: state.monitorLowOnly ? "Showing Low-Stock Only" : "Show Low-Stock Only",
    onClick: () => {
      state.monitorLowOnly = !state.monitorLowOnly;
      renderPanel();
    }
  });

  const refreshBtn = el("button", {
    type: "button",
    className: "staff-btn staff-btn--secondary",
    textContent: "Refresh",
    onClick: () => loadAllData(true)
  });

  const head = el("div", { className: "staff-card__head" }, [
    el("div", {}, [
      el("h2", { className: "staff-card__title", textContent: "Chain-Wide Low-Stock Monitor" }),
      el("p", {
        className: "staff-muted",
        textContent: "Monitor ingredient and packaging stock across Tunasan and Biñan branches and draft replenishment purchase orders in one click."
      })
    ]),
    el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
      branchSelect,
      lowOnlyBtn,
      refreshBtn
    ])
  ]);
  card.appendChild(head);

  const quickBar = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px" } });
  for (const br of state.branches) {
    const brLowCount = state.stock.filter((r) => r.branch_id === br.id && r.isLowStock).length;
    quickBar.appendChild(
      el("button", {
        type: "button",
        className: brLowCount > 0 ? "staff-btn staff-btn--accent" : "staff-btn staff-btn--secondary",
        textContent: `Draft PO for ${br.short_name || br.name} (${brLowCount} low)`,
        onClick: () => draftPoForBranch(br.id, null)
      })
    );
  }
  card.appendChild(quickBar);

  const filtered = state.stock
    .filter((row) => {
      if (state.monitorBranchFilter !== "all" && row.branch_id !== state.monitorBranchFilter) return false;
      if (state.monitorLowOnly && !row.isLowStock) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.isLowStock !== b.isLowStock) return a.isLowStock ? -1 : 1;
      const bDiff = (a.branch_id || "").localeCompare(b.branch_id || "");
      if (bDiff !== 0) return bDiff;
      return (a.ingredients?.sku || a.ingredient_id).localeCompare(b.ingredients?.sku || b.ingredient_id);
    });

  const rows = filtered.map((row) => {
    const ing = row.ingredients || {};
    const reorderLevel = ing.reorder_level ?? row.reorder_level ?? 0;
    const statusChip = row.isLowStock
      ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Low Stock" })
      : el("span", { className: "staff-chip staff-chip--success", textContent: "Healthy" });

    const draftBtn = el("button", {
      type: "button",
      className: row.isLowStock ? "staff-btn staff-btn--accent" : "staff-btn staff-btn--secondary",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.82rem" },
      textContent: "Draft PO for branch",
      onClick: () => draftPoForBranch(row.branch_id, row)
    });

    return el("tr", { className: row.isLowStock ? "is-low-stock" : "" }, [
      el("td", { style: { fontWeight: "700" }, textContent: getBranchName(row.branch_id) }),
      el("td", { className: "staff-mono", textContent: ing.sku || row.ingredient_id }),
      el("td", { style: { fontWeight: "700" }, textContent: ing.name || row.ingredient_id }),
      el("td", { textContent: CATEGORY_LABELS[ing.category] || ing.category || "-" }),
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: `${formatQty(row.quantity_on_hand)} ${ing.unit || ""}`.trim() }),
      el("td", { className: "staff-mono", textContent: `${formatQty(reorderLevel)} ${ing.unit || ""}`.trim() }),
      el("td", { className: "staff-mono", textContent: formatMoneyPrecise(ing.unit_cost_php || 0) }),
      el("td", {}, [statusChip]),
      el("td", {}, [draftBtn])
    ]);
  });

  card.appendChild(
    buildTable(
      ["Branch", "SKU", "Ingredient / Packaging", "Category", "On Hand", "Reorder Level", "Unit Cost", "Status", "Action"],
      rows,
      "No branch stock records match the selected filter."
    )
  );

  panelEl.appendChild(card);
}

function buildPoItemsNode(po) {
  const items = Array.isArray(po.purchase_order_items) ? po.purchase_order_items : [];
  if (!items.length) return el("span", { className: "staff-muted", textContent: "No line items" });
  const ul = el("ul", { style: { listStyle: "none", display: "grid", gap: "4px" } });
  for (const line of items) {
    const ing = line.ingredients || {};
    ul.appendChild(
      el("li", {
        textContent: `${ing.name || line.ingredient_id}: ${formatQty(line.quantity)} ${ing.unit || ""} @ ${formatMoneyPrecise(line.unit_cost_php)}`.trim()
      })
    );
  }
  return ul;
}

function confirmPoAction({ title, message, confirmLabel, confirmClass, onConfirm }) {
  const wrap = el("div", { style: { display: "grid", gap: "12px" } });
  wrap.appendChild(el("p", { textContent: message }));
  const errHost = el("div");
  wrap.appendChild(errHost);

  showStaffModal({
    title,
    bodyNode: wrap,
    actions: [
      { label: "Close", className: "staff-btn staff-btn--secondary" },
      {
        label: confirmLabel,
        className: confirmClass,
        onClick: async () => {
          errHost.textContent = "";
          try {
            await onConfirm();
            return false;
          } catch (err) {
            errHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Action failed." }));
            return true;
          }
        }
      }
    ]
  });
}

function renderPurchaseOrdersTab() {
  const stack = el("div", { style: { display: "grid", gap: "20px" } });

  const listCard = el("section", { className: "staff-card" });

  const branchFilter = el("select", {
    className: "staff-select",
    "aria-label": "Filter POs by branch",
    style: { minInlineSize: "160px", inlineSize: "auto" },
    onChange: (ev) => {
      state.poBranchFilter = ev.target.value;
      renderPanel();
    }
  });
  branchFilter.appendChild(el("option", { value: "all", textContent: "All Branches" }));
  for (const br of state.branches) {
    const opt = el("option", { value: br.id, textContent: br.name });
    if (state.poBranchFilter === br.id) opt.selected = true;
    branchFilter.appendChild(opt);
  }

  const statusFilter = el("select", {
    className: "staff-select",
    "aria-label": "Filter POs by status",
    style: { minInlineSize: "160px", inlineSize: "auto" },
    onChange: (ev) => {
      state.poStatusFilter = ev.target.value;
      renderPanel();
    }
  });
  const statusOptions = [
    ["all", "All Statuses"],
    ["submitted", "Submitted"],
    ["approved", "Approved"],
    ["received", "Received"],
    ["cancelled", "Cancelled"]
  ];
  for (const [val, lbl] of statusOptions) {
    const opt = el("option", { value: val, textContent: lbl });
    if (state.poStatusFilter === val) opt.selected = true;
    statusFilter.appendChild(opt);
  }

  listCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Purchase Orders" }),
        el("p", {
          className: "staff-muted",
          textContent: "Track, approve, cancel, or receive replenishment purchase orders across both branches."
        })
      ]),
      el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
        branchFilter,
        statusFilter,
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--secondary",
          textContent: "Refresh",
          onClick: () => loadAllData(true)
        })
      ])
    ])
  );

  const filteredPos = state.purchaseOrders.filter((po) => {
    if (state.poBranchFilter !== "all" && po.branch_id !== state.poBranchFilter) return false;
    if (state.poStatusFilter !== "all" && po.status !== state.poStatusFilter) return false;
    return true;
  });

  const poRows = filteredPos.map((po) => {
    const statusMeta = PO_STATUS_META[po.status] || { label: po.status, chipClass: "staff-chip" };
    const actionsWrap = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } });

    if (po.status === "submitted" || po.status === "draft") {
      const approveBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--accent",
        style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
        textContent: "Approve",
        onClick: async () => {
          approveBtn.disabled = true;
          try {
            await staffApi.updatePurchaseOrderStatus(po.id, "approved");
            setBanner(`Purchase order ${po.po_number} approved.`, "ok");
            await loadAllData(false);
          } catch (err) {
            setBanner(err.message || "Failed to approve PO.", "error");
            approveBtn.disabled = false;
          }
        }
      });
      actionsWrap.appendChild(approveBtn);

      actionsWrap.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--danger",
          style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
          textContent: "Cancel",
          onClick: () =>
            confirmPoAction({
              title: `Cancel ${po.po_number}`,
              message: `Cancel purchase order ${po.po_number} for ${po.branches?.name || getBranchName(po.branch_id)}?`,
              confirmLabel: "Cancel PO",
              confirmClass: "staff-btn staff-btn--danger",
              onConfirm: async () => {
                await staffApi.updatePurchaseOrderStatus(po.id, "cancelled");
                setBanner(`Purchase order ${po.po_number} cancelled.`, "ok");
                await loadAllData(false);
              }
            })
        })
      );
    } else if (po.status === "approved") {
      actionsWrap.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--accent",
          style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
          textContent: "Receive",
          onClick: () =>
            confirmPoAction({
              title: `Receive ${po.po_number}`,
              message: `Receive ${po.po_number} into ${po.branches?.name || getBranchName(po.branch_id)} stock? All line-item quantities will be added immediately.`,
              confirmLabel: "Receive into Stock",
              confirmClass: "staff-btn staff-btn--accent",
              onConfirm: async () => {
                await staffApi.receivePurchaseOrder(po.id);
                setBanner(`Purchase order ${po.po_number} received into branch stock.`, "ok");
                await loadAllData(false);
              }
            })
        })
      );
      actionsWrap.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--danger",
          style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
          textContent: "Cancel",
          onClick: () =>
            confirmPoAction({
              title: `Cancel ${po.po_number}`,
              message: `Cancel approved purchase order ${po.po_number}?`,
              confirmLabel: "Cancel PO",
              confirmClass: "staff-btn staff-btn--danger",
              onConfirm: async () => {
                await staffApi.updatePurchaseOrderStatus(po.id, "cancelled");
                setBanner(`Purchase order ${po.po_number} cancelled.`, "ok");
                await loadAllData(false);
              }
            })
        })
      );
    } else if (po.status === "received") {
      const pay = getPoPayment(po);
      if (pay && pay.status === "unpaid") {
        actionsWrap.appendChild(
          el("button", {
            type: "button",
            className: "staff-btn staff-btn--secondary",
            style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.8rem" },
            textContent: "Request Payment",
            onClick: () => openRequestPaymentModal(po)
          })
        );
      } else {
        const doneText =
          pay?.status === "paid"
            ? "Settled"
            : pay?.status === "payment_requested"
              ? "Sent"
              : pay?.status === "voided"
                ? "Voided"
                : "—";
        actionsWrap.appendChild(el("span", { className: "staff-muted", textContent: doneText }));
      }
    } else {
      actionsWrap.appendChild(el("span", { className: "staff-muted", textContent: "—" }));
    }

    const termsLabel = PAYMENT_TERMS_LABELS[po.payment_terms || "net_15"] || po.payment_terms || "Net 15";
    return el("tr", {}, [
      el("td", { className: "staff-mono", style: { fontWeight: "800", whiteSpace: "nowrap" }, textContent: po.po_number }),
      el("td", { textContent: po.branches?.name || getBranchName(po.branch_id) }),
      el("td", { textContent: po.suppliers?.name || po.supplier_id }),
      el("td", {}, [buildPoItemsNode(po)]),
      el("td", { className: "staff-mono", style: { fontWeight: "700", whiteSpace: "nowrap" }, textContent: formatMoneyPrecise(po.total_cost_php) }),
      el("td", { className: "staff-mono", style: { whiteSpace: "nowrap" }, textContent: termsLabel }),
      el("td", {}, [el("span", { className: statusMeta.chipClass, textContent: statusMeta.label })]),
      el("td", {}, [buildPaymentCell(po)]),
      el("td", { className: "staff-mono", textContent: formatTimestamp(po.created_at) }),
      el("td", {}, [actionsWrap])
    ]);
  });

  listCard.appendChild(
    buildTable(
      ["PO #", "Branch", "Supplier", "Line Items", "Total Cost", "Terms", "PO Status", "Payable", "Created", "Actions"],
      poRows,
      "No purchase orders match the selected filters."
    )
  );
  stack.appendChild(listCard);

  const createCard = el("section", { id: "create-po-card", className: "staff-card" });
  createCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Create Purchase Order" }),
        el("p", {
          className: "staff-muted",
          textContent: "Select target branch, supplier, and ingredient lines. Unit costs prefill automatically from ingredient catalog costs."
        })
      ])
    ])
  );

  const catalog = getIngredientsCatalog();
  if (!state.draftPo.lines.length && catalog.length) {
    state.draftPo.lines = [
      {
        ingredientId: catalog[0].id,
        quantity: 20,
        unitCostPhp: Number(catalog[0].unit_cost_php || 0)
      }
    ];
  }

  const form = el("form", { style: { display: "grid", gap: "16px" }, novalidate: "true" });

  const branchSelect = el("select", {
    id: "po-branch",
    className: "staff-select",
    required: "true",
    onChange: (ev) => {
      state.draftPo.branchId = ev.target.value;
    }
  });
  for (const br of state.branches) {
    const opt = el("option", { value: br.id, textContent: br.name });
    if (state.draftPo.branchId === br.id) opt.selected = true;
    branchSelect.appendChild(opt);
  }

  const activeSuppliers = state.suppliers.filter((s) => s.is_active);
  const supplierPool = activeSuppliers.length ? activeSuppliers : state.suppliers;
  if (!state.draftPo.supplierId && supplierPool.length) {
    state.draftPo.supplierId = supplierPool[0].id;
    state.draftPo.paymentTerms = supplierPool[0].default_payment_terms || "net_15";
  }

  const termsSelect = el("select", {
    id: "po-payment-terms",
    className: "staff-select",
    onChange: (ev) => {
      state.draftPo.paymentTerms = ev.target.value;
    }
  });
  for (const [val, lbl] of Object.entries(PAYMENT_TERMS_LABELS)) {
    const opt = el("option", { value: val, textContent: lbl });
    if ((state.draftPo.paymentTerms || "net_15") === val) opt.selected = true;
    termsSelect.appendChild(opt);
  }

  const supplierSelect = el("select", {
    id: "po-supplier",
    className: "staff-select",
    required: "true",
    onChange: (ev) => {
      state.draftPo.supplierId = ev.target.value;
      const picked = state.suppliers.find((s) => s.id === state.draftPo.supplierId);
      if (picked?.default_payment_terms) {
        state.draftPo.paymentTerms = picked.default_payment_terms;
        termsSelect.value = picked.default_payment_terms;
      }
    }
  });
  if (!supplierPool.length) {
    supplierSelect.appendChild(el("option", { value: "", textContent: "No suppliers available" }));
  } else {
    for (const sup of supplierPool) {
      const opt = el("option", {
        value: sup.id,
        textContent: sup.is_active ? sup.name : `${sup.name} (Inactive)`
      });
      if (state.draftPo.supplierId === sup.id) opt.selected = true;
      supplierSelect.appendChild(opt);
    }
  }

  const notesInput = el("input", {
    id: "po-notes",
    type: "text",
    className: "staff-input",
    placeholder: "Delivery instructions or replenishment notes",
    maxlength: "240",
    value: state.draftPo.notes || "",
    onInput: (ev) => {
      state.draftPo.notes = ev.target.value;
    }
  });

  const topGrid = el("div", { className: "staff-form-grid" }, [
    el("div", { className: "staff-field" }, [
      el("label", { for: "po-branch", textContent: "Target Branch" }),
      branchSelect
    ]),
    el("div", { className: "staff-field" }, [
      el("label", { for: "po-supplier", textContent: "Supplier" }),
      supplierSelect
    ]),
    el("div", { className: "staff-field" }, [
      el("label", { for: "po-payment-terms", textContent: "Payment Terms" }),
      termsSelect
    ]),
    el("div", { className: "staff-field" }, [
      el("label", { for: "po-notes", textContent: "Notes" }),
      notesInput
    ])
  ]);
  form.appendChild(topGrid);

  const linesHost = el("div", { style: { display: "grid", gap: "10px" } });
  const grandTotalVal = el("span", {
    className: "staff-mono",
    style: { fontSize: "1.2rem", fontWeight: "800" }
  });

  function updateGrandTotal() {
    const total = state.draftPo.lines.reduce((sum, line) => {
      const q = Number(line.quantity);
      const c = Number(line.unitCostPhp);
      if (!Number.isFinite(q) || !Number.isFinite(c) || q <= 0 || c < 0) return sum;
      return sum + Math.round(q * c * 100) / 100;
    }, 0);
    grandTotalVal.textContent = formatMoneyPrecise(total);
  }

  function renderLines() {
    linesHost.textContent = "";
    state.draftPo.lines.forEach((line, idx) => {
      const lineTotalNode = el("div", {
        className: "staff-mono",
        style: { fontWeight: "800", minBlockSize: "46px", display: "flex", alignItems: "center" }
      });

      const refreshLineTotal = () => {
        const q = Number(line.quantity);
        const c = Number(line.unitCostPhp);
        const sub = Number.isFinite(q) && Number.isFinite(c) && q > 0 && c >= 0 ? Math.round(q * c * 100) / 100 : 0;
        lineTotalNode.textContent = formatMoneyPrecise(sub);
        updateGrandTotal();
      };

      const ingSelect = el("select", {
        className: "staff-select",
        "aria-label": `Line ${idx + 1} ingredient`
      });
      for (const ing of catalog) {
        const opt = el("option", {
          value: ing.id,
          textContent: `${ing.sku} — ${ing.name} (${ing.unit})`
        });
        if (line.ingredientId === ing.id) opt.selected = true;
        ingSelect.appendChild(opt);
      }

      const qtyInput = el("input", {
        type: "number",
        min: "1",
        step: "any",
        className: "staff-input",
        value: String(line.quantity ?? ""),
        "aria-label": `Line ${idx + 1} quantity`
      });

      const costInput = el("input", {
        type: "number",
        min: "0",
        step: "0.01",
        className: "staff-input",
        value: String(line.unitCostPhp ?? ""),
        "aria-label": `Line ${idx + 1} unit cost`
      });

      ingSelect.addEventListener("change", () => {
        line.ingredientId = ingSelect.value;
        const chosen = catalog.find((i) => i.id === line.ingredientId);
        if (chosen) {
          line.unitCostPhp = Number(chosen.unit_cost_php || 0);
          costInput.value = String(line.unitCostPhp);
        }
        refreshLineTotal();
      });

      qtyInput.addEventListener("input", () => {
        line.quantity = Number(qtyInput.value);
        refreshLineTotal();
      });

      costInput.addEventListener("input", () => {
        line.unitCostPhp = Number(costInput.value);
        refreshLineTotal();
      });

      refreshLineTotal();

      const removeBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Remove",
        onClick: () => {
          state.draftPo.lines.splice(idx, 1);
          renderLines();
          updateGrandTotal();
        }
      });
      if (state.draftPo.lines.length <= 1) removeBtn.disabled = true;

      const rowGrid = el("div", {
        className: "staff-form-grid",
        style: {
          padding: "12px",
          borderRadius: "var(--radius-m)",
          backgroundColor: "var(--cart-well)"
        }
      }, [
        el("div", { className: "staff-field" }, [
          el("label", { textContent: idx === 0 ? "Ingredient / Packaging" : `Line ${idx + 1} Item` }),
          ingSelect
        ]),
        el("div", { className: "staff-field" }, [
          el("label", { textContent: "Quantity" }),
          qtyInput
        ]),
        el("div", { className: "staff-field" }, [
          el("label", { textContent: "Unit Cost (₱)" }),
          costInput
        ]),
        el("div", { className: "staff-field" }, [
          el("label", { textContent: "Line Total" }),
          lineTotalNode
        ]),
        el("div", { className: "staff-field" }, [
          el("label", { textContent: "Action" }),
          removeBtn
        ])
      ]);
      linesHost.appendChild(rowGrid);
    });
    updateGrandTotal();
  }

  renderLines();
  form.appendChild(linesHost);

  const addLineBtn = el("button", {
    type: "button",
    className: "staff-btn staff-btn--secondary",
    textContent: "+ Add Ingredient Line",
    onClick: () => {
      const used = new Set(state.draftPo.lines.map((l) => l.ingredientId));
      const nextIng = catalog.find((i) => !used.has(i.id)) || catalog[0];
      if (!nextIng) return;
      state.draftPo.lines.push({
        ingredientId: nextIng.id,
        quantity: 20,
        unitCostPhp: Number(nextIng.unit_cost_php || 0)
      });
      renderLines();
    }
  });

  const approveCheck = el("input", {
    id: "po-approve-now",
    type: "checkbox",
    style: { inlineSize: "18px", blockSize: "18px", accentColor: "var(--cart-ink)" }
  });
  approveCheck.checked = Boolean(state.draftPo.approveImmediately);
  approveCheck.addEventListener("change", () => {
    state.draftPo.approveImmediately = approveCheck.checked;
  });

  const approveLabel = el("label", {
    for: "po-approve-now",
    style: { display: "inline-flex", alignItems: "center", gap: "8px", fontWeight: "700", cursor: "pointer" }
  }, [approveCheck, "Approve immediately (ready for branch receiving)"]);

  const summaryBar = el("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "12px",
      paddingTop: "8px",
      borderTop: "1px solid var(--cart-hairline)"
    }
  }, [
    el("div", { style: { display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" } }, [
      addLineBtn,
      approveLabel
    ]),
    el("div", { style: { display: "flex", alignItems: "center", gap: "10px" } }, [
      el("span", { className: "staff-muted", textContent: "Grand Total:" }),
      grandTotalVal
    ])
  ]);
  form.appendChild(summaryBar);

  const errHost = el("div");
  form.appendChild(errHost);

  const submitBtn = el("button", {
    type: "submit",
    className: "staff-btn",
    textContent: "Create Purchase Order"
  });
  form.appendChild(el("div", { style: { display: "flex", justifyContent: "flex-end" } }, [submitBtn]));

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errHost.textContent = "";

    const branchId = branchSelect.value.trim();
    const supplierId = supplierSelect.value.trim();
    const notes = notesInput.value.trim() || "Standard branch replenishment";
    const items = state.draftPo.lines.map((l) => ({
      ingredientId: String(l.ingredientId || "").trim(),
      quantity: Number(l.quantity),
      unitCostPhp: Number(l.unitCostPhp)
    }));

    if (!branchId || !supplierId) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: "Select both a target branch and a supplier." }));
      return;
    }
    if (!items.length) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: "Add at least one ingredient line." }));
      return;
    }
    for (const line of items) {
      if (!line.ingredientId || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unitCostPhp) || line.unitCostPhp < 0) {
        errHost.appendChild(el("div", { className: "staff-alert", textContent: "Each line requires a valid ingredient, positive quantity, and non-negative unit cost." }));
        return;
      }
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Creating PO...";
    try {
      const res = await staffApi.createPurchaseOrder({
        branchId,
        supplierId,
        paymentTerms: termsSelect.value,
        notes,
        approveImmediately: approveCheck.checked,
        items
      });
      const poNum = res.purchaseOrder?.po_number || "PO";
      const createdStatus = res.purchaseOrder?.status === "approved" ? "Approved" : "Submitted";
      const termsTxt = PAYMENT_TERMS_LABELS[res.purchaseOrder?.paymentTerms || termsSelect.value] || "Net 15";
      setBanner(
        `Purchase order ${poNum} created for ${getBranchName(branchId)} (${createdStatus}, ${termsTxt}).`,
        "ok"
      );
      state.draftPo = {
        branchId,
        supplierId,
        paymentTerms: termsSelect.value || "net_15",
        notes: "",
        approveImmediately: false,
        lines: catalog.length
          ? [{ ingredientId: catalog[0].id, quantity: 20, unitCostPhp: Number(catalog[0].unit_cost_php || 0) }]
          : []
      };
      await loadAllData(false);
    } catch (err) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Failed to create purchase order." }));
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Create Purchase Order";
    }
  });

  createCard.appendChild(form);
  stack.appendChild(createCard);
  panelEl.appendChild(stack);

  if (state.scrollToPoForm) {
    state.scrollToPoForm = false;
    createCard.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function renderSuppliersTab() {
  const stack = el("div", { style: { display: "grid", gap: "20px" } });

  const listCard = el("section", { className: "staff-card" });
  listCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Suppliers Directory" }),
        el("p", {
          className: "staff-muted",
          textContent: "Manage approved MenuBurger chain suppliers for ingredient and packaging procurement."
        })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadAllData(true)
      })
    ])
  );

  const supRows = state.suppliers.map((sup) => {
    const statusChip = sup.is_active
      ? el("span", { className: "staff-chip staff-chip--success", textContent: "Active" })
      : el("span", { className: "staff-chip staff-chip--danger", textContent: "Inactive" });

    const toggleBtn = el("button", {
      type: "button",
      className: sup.is_active ? "staff-btn staff-btn--secondary" : "staff-btn staff-btn--accent",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.82rem" },
      textContent: sup.is_active ? "Set Inactive" : "Activate",
      onClick: async () => {
        toggleBtn.disabled = true;
        try {
          await staffApi.updateSupplier(sup.id, { is_active: !sup.is_active });
          setBanner(`Supplier ${sup.name} marked ${!sup.is_active ? "Active" : "Inactive"}.`, "ok");
          await loadAllData(false);
        } catch (err) {
          setBanner(err.message || "Failed to update supplier.", "error");
          toggleBtn.disabled = false;
        }
      }
    });

    const supTermsLabel = PAYMENT_TERMS_LABELS[sup.default_payment_terms || "net_15"] || "Net 15";
    return el("tr", {}, [
      el("td", { style: { fontWeight: "700" }, textContent: sup.name }),
      el("td", { textContent: sup.contact_person || "-" }),
      el("td", { className: "staff-mono", textContent: sup.phone || "-" }),
      el("td", { className: "staff-mono", textContent: sup.email || "-" }),
      el("td", { className: "staff-mono", textContent: supTermsLabel }),
      el("td", { className: "staff-muted", textContent: sup.address || "-" }),
      el("td", {}, [statusChip]),
      el("td", {}, [toggleBtn])
    ]);
  });

  listCard.appendChild(
    buildTable(
      ["Supplier Name", "Contact Person", "Phone", "Email", "Default Terms", "Address", "Status", "Action"],
      supRows,
      "No suppliers registered yet."
    )
  );
  stack.appendChild(listCard);

  const formCard = el("section", { className: "staff-card" });
  formCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Create Supplier" }),
        el("p", { className: "staff-muted", textContent: "Add a new verified supplier to the chain procurement directory." })
      ])
    ])
  );

  const form = el("form", { style: { display: "grid", gap: "14px" }, novalidate: "true" });
  const nameInput = el("input", { id: "sup-name", type: "text", className: "staff-input", required: "true", maxlength: "120" });
  const contactInput = el("input", { id: "sup-contact", type: "text", className: "staff-input", required: "true", maxlength: "80" });
  const phoneInput = el("input", { id: "sup-phone", type: "tel", className: "staff-input", required: "true", maxlength: "40" });
  const emailInput = el("input", { id: "sup-email", type: "email", className: "staff-input", required: "true", maxlength: "120" });
  const addressInput = el("input", { id: "sup-address", type: "text", className: "staff-input", required: "true", maxlength: "240" });
  const supTermsSelect = el("select", { id: "sup-terms", className: "staff-select" });
  for (const [val, lbl] of Object.entries(PAYMENT_TERMS_LABELS)) {
    const opt = el("option", { value: val, textContent: lbl });
    if (val === "net_15") opt.selected = true;
    supTermsSelect.appendChild(opt);
  }

  const grid = el("div", { className: "staff-form-grid" }, [
    el("div", { className: "staff-field" }, [el("label", { for: "sup-name", textContent: "Supplier Name" }), nameInput]),
    el("div", { className: "staff-field" }, [el("label", { for: "sup-contact", textContent: "Contact Person" }), contactInput]),
    el("div", { className: "staff-field" }, [el("label", { for: "sup-phone", textContent: "Phone" }), phoneInput]),
    el("div", { className: "staff-field" }, [el("label", { for: "sup-email", textContent: "Email" }), emailInput]),
    el("div", { className: "staff-field" }, [el("label", { for: "sup-terms", textContent: "Default Payment Terms" }), supTermsSelect]),
    el("div", { className: "staff-field", style: { gridColumn: "1 / -1" } }, [el("label", { for: "sup-address", textContent: "Business Address" }), addressInput])
  ]);
  form.appendChild(grid);

  const errHost = el("div");
  form.appendChild(errHost);

  const createBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Create Supplier" });
  form.appendChild(el("div", { style: { display: "flex", justifyContent: "flex-end" } }, [createBtn]));

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errHost.textContent = "";
    const payload = {
      name: nameInput.value.trim(),
      contact_person: contactInput.value.trim(),
      phone: phoneInput.value.trim(),
      email: emailInput.value.trim(),
      address: addressInput.value.trim(),
      default_payment_terms: supTermsSelect.value
    };

    if (payload.name.length < 2) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: "Supplier name must be at least 2 characters." }));
      return;
    }
    if (!payload.contact_person || !payload.phone || !payload.email || !payload.address) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: "Contact person, phone, email, and address are all required." }));
      return;
    }

    createBtn.disabled = true;
    createBtn.textContent = "Saving...";
    try {
      await staffApi.createSupplier(payload);
      setBanner(`Supplier "${payload.name}" added to directory.`, "ok");
      nameInput.value = "";
      contactInput.value = "";
      phoneInput.value = "";
      emailInput.value = "";
      addressInput.value = "";
      await loadAllData(false);
    } catch (err) {
      errHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Could not create supplier." }));
    } finally {
      createBtn.disabled = false;
      createBtn.textContent = "Create Supplier";
    }
  });

  formCard.appendChild(form);
  stack.appendChild(formCard);
  panelEl.appendChild(stack);
}

function renderPanel() {
  panelEl.textContent = "";
  if (state.activeTab === "low_stock") {
    renderLowStockTab();
  } else if (state.activeTab === "purchase_orders") {
    renderPurchaseOrdersTab();
  } else {
    renderSuppliersTab();
  }
}

async function loadAllData(showRefreshBanner = false) {
  state.loading = true;
  try {
    const [invRes, poRes, supRes, brRes] = await Promise.all([
      staffApi.getInventory(),
      staffApi.getPurchaseOrders(),
      staffApi.getSuppliers(),
      staffApi.getBranches()
    ]);
    state.stock = invRes.stock || [];
    state.purchaseOrders = poRes.purchaseOrders || [];
    state.suppliers = supRes.suppliers || [];
    if (Array.isArray(brRes.branches) && brRes.branches.length) {
      state.branches = brRes.branches;
    }
    if (showRefreshBanner) {
      setBanner("Chain-wide inventory, purchase orders, and suppliers refreshed.", "ok");
    }
  } catch (err) {
    setBanner(err.message || "Failed to load procurement workspace data.", "error");
  } finally {
    state.loading = false;
    renderKpis();
    renderTabs();
    renderPanel();
  }
}

async function boot() {
  const user = await initStaffWorkspace("procurement_officer");
  if (!user) return;
  state.user = user;
  await loadAllData(false);
}

boot();
