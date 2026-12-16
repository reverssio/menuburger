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

const TX_TYPE_META = {
  order_deduction: { label: "Order Deduction", chipClass: "staff-chip staff-chip--dark" },
  order_cancel_restock: { label: "Order Cancel Restock", chipClass: "staff-chip staff-chip--gold" },
  purchase_order_receipt: { label: "PO Receipt", chipClass: "staff-chip staff-chip--success" },
  po_receipt: { label: "PO Receipt", chipClass: "staff-chip staff-chip--success" },
  manual_adjustment: { label: "Manual Adjustment", chipClass: "staff-chip staff-chip--flame" },
  initial_seed: { label: "Initial Stock", chipClass: "staff-chip" }
};

const ADJ_STATUS_META = {
  approved: { label: "Approved", chipClass: "staff-chip staff-chip--success" },
  pending_approval: { label: "Pending Approval", chipClass: "staff-chip staff-chip--gold" },
  rejected: { label: "Rejected", chipClass: "staff-chip staff-chip--danger" }
};

const PO_STATUS_META = {
  draft: { label: "Draft", chipClass: "staff-chip" },
  submitted: { label: "Submitted", chipClass: "staff-chip staff-chip--gold" },
  approved: { label: "Approved", chipClass: "staff-chip staff-chip--flame" },
  received: { label: "Received", chipClass: "staff-chip staff-chip--success" },
  cancelled: { label: "Cancelled", chipClass: "staff-chip staff-chip--danger" }
};

const state = {
  user: null,
  activeTab: "stock",
  stock: [],
  adjustments: [],
  transactions: [],
  purchaseOrders: [],
  menuItems: [],
  menuVariants: [],
  bom: [],
  categoryFilter: "all",
  stockSearch: "",
  selectedIngredientId: "",
  bomSearch: "",
  txTypeFilter: "all",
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

function formatDelta(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  const prefix = num > 0 ? "+" : "";
  return `${prefix}${formatQty(num)}`;
}

function formatMoneyPrecise(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return formatPeso(0);
  if (Math.abs(num - Math.round(num)) < 0.005) return formatPeso(num);
  return `₱${num.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

function getBranchPurchaseOrders() {
  if (!state.user?.branchId) return state.purchaseOrders;
  return state.purchaseOrders.filter((po) => po.branch_id === state.user.branchId);
}

function renderKpis() {
  kpisEl.textContent = "";
  const totalSkus = state.stock.length;
  const lowStockCount = state.stock.filter((row) => row.isLowStock).length;
  const pendingApprovals = state.adjustments.filter((adj) => adj.status === "pending_approval").length;
  const readyToReceive = getBranchPurchaseOrders().filter((po) => po.status === "approved").length;

  const cards = [
    { label: "Total Tracked SKUs", value: String(totalSkus), danger: false },
    { label: "Low-Stock Alerts", value: String(lowStockCount), danger: lowStockCount > 0 },
    { label: "Pending Manager Approvals", value: String(pendingApprovals), danger: pendingApprovals > 0 },
    { label: "Approved POs Ready to Receive", value: String(readyToReceive), danger: false }
  ];

  for (const card of cards) {
    const kpi = el("div", {
      className: "staff-kpi",
      style: card.danger ? { borderColor: "var(--cart-error)" } : {}
    }, [
      el("span", { className: "staff-kpi__label", textContent: card.label }),
      el("span", {
        className: "staff-kpi__value",
        textContent: card.value,
        style: card.danger ? { color: "var(--cart-error)" } : {}
      })
    ]);
    kpisEl.appendChild(kpi);
  }
}

function renderTabs() {
  tabsEl.textContent = "";
  const tabs = [
    { id: "stock", label: "Branch Stock" },
    { id: "adjust", label: "Submit Adjustment" },
    { id: "receive", label: "Receive Purchase Orders" },
    { id: "bom", label: "BOM Recipes & Transactions" }
  ];

  for (const tab of tabs) {
    const btn = el("button", {
      type: "button",
      className: state.activeTab === tab.id ? "staff-tab is-active" : "staff-tab",
      textContent: tab.label,
      onClick: () => {
        state.activeTab = tab.id;
        renderTabs();
        renderPanel();
      }
    });
    tabsEl.appendChild(btn);
  }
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
    const td = el("td", {
      colspan: String(headers.length),
      className: "staff-muted",
      textContent: emptyText
    });
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    for (const rowNode of rows) {
      tbody.appendChild(rowNode);
    }
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function renderStockTab() {
  const card = el("section", { className: "staff-card" });

  const categories = Array.from(
    new Set(state.stock.map((row) => row.ingredients?.category).filter(Boolean))
  ).sort();

  const catSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter by category",
    style: { minInlineSize: "170px", inlineSize: "auto" },
    onChange: (ev) => {
      state.categoryFilter = ev.target.value;
      renderPanel();
    }
  });
  catSelect.appendChild(el("option", { value: "all", textContent: "All Categories" }));
  for (const cat of categories) {
    const opt = el("option", { value: cat, textContent: CATEGORY_LABELS[cat] || cat });
    if (state.categoryFilter === cat) opt.selected = true;
    catSelect.appendChild(opt);
  }

  const searchInput = el("input", {
    type: "search",
    className: "staff-input",
    placeholder: "Search SKU or ingredient...",
    value: state.stockSearch,
    "aria-label": "Search branch stock",
    style: { minInlineSize: "min(250px, 100%)", maxInlineSize: "100%", inlineSize: "auto" },
    onInput: (ev) => {
      state.stockSearch = ev.target.value;
      renderStockTableBody();
    }
  });

  const refreshBtn = el("button", {
    type: "button",
    className: "staff-btn staff-btn--secondary",
    textContent: state.loading ? "Refreshing..." : "Refresh",
    onClick: () => loadAllData(true)
  });
  if (state.loading) refreshBtn.disabled = true;

  const controls = el("div", {
    style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" }
  }, [catSelect, searchInput, refreshBtn]);

  const head = el("div", { className: "staff-card__head" }, [
    el("div", {}, [
      el("h2", { className: "staff-card__title", textContent: "Branch Ingredient & Packaging Stock" }),
      el("p", {
        className: "staff-muted",
        textContent: "Live stock quantities isolated to your assigned branch. Items at or below reorder level are flagged."
      })
    ]),
    controls
  ]);
  card.appendChild(head);

  const tableHost = el("div");
  card.appendChild(tableHost);

  function renderStockTableBody() {
    tableHost.textContent = "";
    const needle = state.stockSearch.trim().toLowerCase();
    const filtered = state.stock.filter((row) => {
      const ing = row.ingredients || {};
      if (state.categoryFilter !== "all" && ing.category !== state.categoryFilter) return false;
      if (needle) {
        const hay = `${ing.sku || ""} ${ing.name || ""} ${ing.category || ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const rowNodes = filtered.map((row) => {
      const ing = row.ingredients || {};
      const reorderLevel = ing.reorder_level ?? row.reorder_level ?? 0;
      const threshold = ing.large_adjustment_threshold ?? 0;
      const statusChip = row.isLowStock
        ? el("span", { className: "staff-chip staff-chip--danger", textContent: "Low Stock" })
        : el("span", { className: "staff-chip staff-chip--success", textContent: "In Stock" });

      const adjustBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.82rem" },
        textContent: "Adjust",
        onClick: () => {
          state.selectedIngredientId = row.ingredient_id;
          state.activeTab = "adjust";
          renderTabs();
          renderPanel();
        }
      });

      return el("tr", { className: row.isLowStock ? "is-low-stock" : "" }, [
        el("td", { className: "staff-mono", textContent: ing.sku || row.ingredient_id }),
        el("td", { style: { fontWeight: "700" }, textContent: ing.name || row.ingredient_id }),
        el("td", { textContent: CATEGORY_LABELS[ing.category] || ing.category || "-" }),
        el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: formatQty(row.quantity_on_hand) }),
        el("td", { textContent: ing.unit || "-" }),
        el("td", { className: "staff-mono", textContent: formatQty(reorderLevel) }),
        el("td", { className: "staff-mono", textContent: `±${formatQty(threshold)}` }),
        el("td", {}, [statusChip]),
        el("td", {}, [adjustBtn])
      ]);
    });

    tableHost.appendChild(
      buildTable(
        ["SKU", "Ingredient / Packaging", "Category", "Qty on Hand", "Unit", "Reorder Level", "Large-Adj. Threshold", "Status", "Action"],
        rowNodes,
        "No inventory items match the selected filter."
      )
    );
  }

  renderStockTableBody();
  panelEl.appendChild(card);
}

function renderAdjustTab() {
  const stack = el("div", { style: { display: "grid", gap: "20px" } });

  const formCard = el("section", { className: "staff-card" });
  formCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Submit Inventory Adjustment" }),
        el("p", {
          className: "staff-muted",
          textContent: "Enter a positive or negative quantity delta and a mandatory reason. Adjustments meeting or exceeding the large-adjustment threshold require Branch Manager approval."
        })
      ])
    ])
  );

  const form = el("form", { style: { display: "grid", gap: "16px" }, novalidate: "true" });
  const grid = el("div", { className: "staff-form-grid" });

  const ingSelect = el("select", {
    id: "inv-adj-ingredient",
    className: "staff-select",
    required: "true"
  });
  ingSelect.appendChild(el("option", { value: "", textContent: "Select ingredient or packaging..." }));
  for (const row of state.stock) {
    const ing = row.ingredients || {};
    const opt = el("option", {
      value: row.ingredient_id,
      textContent: `${ing.sku || row.ingredient_id} — ${ing.name || row.ingredient_id} (${formatQty(row.quantity_on_hand)} ${ing.unit || ""})`
    });
    if (state.selectedIngredientId && state.selectedIngredientId === row.ingredient_id) {
      opt.selected = true;
    }
    ingSelect.appendChild(opt);
  }

  const deltaInput = el("input", {
    id: "inv-adj-delta",
    type: "number",
    step: "any",
    className: "staff-input",
    placeholder: "e.g. -5 or +15",
    required: "true"
  });

  const reasonInput = el("input", {
    id: "inv-adj-reason",
    type: "text",
    className: "staff-input",
    placeholder: "Mandatory reason (min 4 characters)",
    minlength: "4",
    maxlength: "240",
    required: "true"
  });

  grid.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { for: "inv-adj-ingredient", textContent: "Ingredient / Packaging" }),
      ingSelect
    ])
  );
  grid.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { for: "inv-adj-delta", textContent: "Delta Quantity (+/-)" }),
      deltaInput
    ])
  );
  grid.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { for: "inv-adj-reason", textContent: "Reason (Mandatory, min 4 chars)" }),
      reasonInput
    ])
  );

  const calloutHost = el("div");
  const errorHost = el("div");

  function findSelectedRow() {
    return state.stock.find((r) => r.ingredient_id === ingSelect.value) || null;
  }

  function updateCallout() {
    calloutHost.textContent = "";
    const row = findSelectedRow();
    const deltaVal = Number(deltaInput.value);
    if (!row) return;
    const ing = row.ingredients || {};
    const currentQty = Number(row.quantity_on_hand || 0);
    const threshold = Number(ing.large_adjustment_threshold || 0);
    const unit = ing.unit || "";

    if (!deltaInput.value.trim() || !Number.isFinite(deltaVal) || deltaVal === 0) {
      const info = el("p", {
        className: "staff-muted",
        textContent: `Current on hand: ${formatQty(currentQty)} ${unit} · Reorder level: ${formatQty(ing.reorder_level ?? row.reorder_level ?? 0)} ${unit} · Large-adjustment threshold: ±${formatQty(threshold)} ${unit}.`
      });
      calloutHost.appendChild(info);
      return;
    }

    const projected = currentQty + deltaVal;
    if (projected < 0) {
      calloutHost.appendChild(
        el("div", {
          className: "staff-alert",
          textContent: `Adjustment would result in negative stock (${formatQty(projected)} ${unit}). Current balance is ${formatQty(currentQty)} ${unit}.`
        })
      );
      return;
    }

    if (threshold > 0 && Math.abs(deltaVal) >= threshold) {
      calloutHost.appendChild(
        el("div", {
          className: "staff-alert",
          textContent: `Large adjustment threshold reached — this request will be queued for Branch Manager approval before stock changes. (Threshold: ±${formatQty(threshold)} ${unit}, Projected after approval: ${formatQty(projected)} ${unit})`
        })
      );
    } else {
      calloutHost.appendChild(
        el("div", {
          className: "staff-alert staff-alert--ok",
          textContent: `Within standard threshold (±${formatQty(threshold)} ${unit}) — stock updates immediately from ${formatQty(currentQty)} to ${formatQty(projected)} ${unit} unless your rolling 24-hour adjustments for this item reach the Branch Manager approval limit.`
        })
      );
    }
  }

  ingSelect.addEventListener("change", () => {
    state.selectedIngredientId = ingSelect.value;
    updateCallout();
  });
  deltaInput.addEventListener("input", updateCallout);
  updateCallout();

  const submitBtn = el("button", {
    type: "submit",
    className: "staff-btn",
    textContent: "Submit Adjustment"
  });

  form.appendChild(grid);
  form.appendChild(calloutHost);
  form.appendChild(errorHost);
  form.appendChild(el("div", { style: { display: "flex", gap: "10px" } }, [submitBtn]));

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    errorHost.textContent = "";
    const ingredientId = ingSelect.value.trim();
    const deltaQty = Number(deltaInput.value);
    const reason = reasonInput.value.trim();

    if (!ingredientId) {
      errorHost.appendChild(el("div", { className: "staff-alert", textContent: "Select an ingredient or packaging item." }));
      return;
    }
    if (!Number.isFinite(deltaQty) || deltaQty === 0) {
      errorHost.appendChild(el("div", { className: "staff-alert", textContent: "Enter a valid non-zero quantity delta." }));
      return;
    }
    if (reason.length < 4) {
      errorHost.appendChild(el("div", { className: "staff-alert", textContent: "Reason must be at least 4 characters." }));
      return;
    }

    const row = findSelectedRow();
    if (row && Number(row.quantity_on_hand || 0) + deltaQty < 0) {
      errorHost.appendChild(el("div", { className: "staff-alert", textContent: "Adjustment cannot reduce stock below zero." }));
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting...";
    try {
      const res = await staffApi.submitAdjustment({
        branchId: state.user.branchId,
        ingredientId,
        deltaQty,
        reason
      });
      const ingName = row?.ingredients?.name || ingredientId;
      if (res.status === "pending_approval" || res.requiresManagerApproval) {
        setBanner(
          `Adjustment #${res.adjustmentId || ""} for ${ingName} (${formatDelta(deltaQty)}) queued as Pending Approval for Branch Manager review.`,
          "ok"
        );
      } else {
        setBanner(
          `Adjustment #${res.adjustmentId || ""} for ${ingName} (${formatDelta(deltaQty)}) was applied immediately to branch stock.`,
          "ok"
        );
      }
      deltaInput.value = "";
      reasonInput.value = "";
      await loadAllData(false);
    } catch (err) {
      errorHost.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Failed to submit adjustment." }));
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit Adjustment";
    }
  });

  formCard.appendChild(form);
  stack.appendChild(formCard);

  const histCard = el("section", { className: "staff-card" });
  histCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Adjustment Requests" }),
        el("p", { className: "staff-muted", textContent: "Recent immediate adjustments and requests awaiting or reviewed by your Branch Manager." })
      ])
    ])
  );

  const adjRows = state.adjustments.map((adj) => {
    const ing = adj.ingredients || {};
    const statusMeta = ADJ_STATUS_META[adj.status] || { label: adj.status, chipClass: "staff-chip" };
    return el("tr", {}, [
      el("td", { className: "staff-mono", textContent: `#${adj.id}` }),
      el("td", {}, [
        el("div", { style: { fontWeight: "700" }, textContent: ing.name || adj.ingredient_id }),
        el("div", { className: "staff-muted staff-mono", textContent: ing.sku || "" })
      ]),
      el("td", {
        className: "staff-mono",
        style: { fontWeight: "800", color: Number(adj.delta_qty) < 0 ? "var(--cart-error)" : "var(--cart-success)" },
        textContent: `${formatDelta(adj.delta_qty)} ${ing.unit || ""}`.trim()
      }),
      el("td", { textContent: adj.reason || "-" }),
      el("td", { textContent: adj.requires_manager_approval ? "Manager Approval" : "Standard" }),
      el("td", {}, [el("span", { className: statusMeta.chipClass, textContent: statusMeta.label })]),
      el("td", { className: "staff-muted", textContent: adj.review_notes || "-" }),
      el("td", { className: "staff-mono", textContent: formatTimestamp(adj.created_at) })
    ]);
  });

  histCard.appendChild(
    buildTable(
      ["ID", "Ingredient", "Delta", "Reason", "Workflow", "Status", "Review Notes", "Submitted"],
      adjRows,
      "No inventory adjustments recorded for this branch yet."
    )
  );
  stack.appendChild(histCard);

  panelEl.appendChild(stack);
}

function buildPoItemsSummaryNode(po) {
  const items = Array.isArray(po.purchase_order_items) ? po.purchase_order_items : [];
  if (!items.length) return el("span", { className: "staff-muted", textContent: "No line items" });
  const list = el("ul", { style: { listStyle: "none", display: "grid", gap: "4px" } });
  for (const line of items) {
    const ing = line.ingredients || {};
    const li = el("li", {
      textContent: `${ing.name || line.ingredient_id}: ${formatQty(line.quantity)} ${ing.unit || ""}`.trim()
    });
    list.appendChild(li);
  }
  return list;
}

function openReceiveConfirmModal(po) {
  const wrap = el("div", { style: { display: "grid", gap: "12px" } });
  wrap.appendChild(
    el("p", {
      textContent: `Confirm receipt of ${po.po_number} from ${po.suppliers?.name || po.supplier_id}? All line-item quantities below will be atomically added to branch inventory.`
    })
  );
  wrap.appendChild(buildPoItemsSummaryNode(po));
  wrap.appendChild(
    el("p", {
      className: "staff-mono",
      style: { fontWeight: "800" },
      textContent: `Total PO Cost: ${formatMoneyPrecise(po.total_cost_php)}`
    })
  );

  const errBox = el("div");
  wrap.appendChild(errBox);

  showStaffModal({
    title: `Receive ${po.po_number} into Stock`,
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Receive into Stock",
        className: "staff-btn staff-btn--accent",
        onClick: async () => {
          errBox.textContent = "";
          try {
            await staffApi.receivePurchaseOrder(po.id);
            setBanner(`Purchase order ${po.po_number} received into branch stock.`, "ok");
            await loadAllData(false);
            return false;
          } catch (err) {
            errBox.appendChild(el("div", { className: "staff-alert", textContent: err.message || "Unable to receive PO." }));
            return true;
          }
        }
      }
    ]
  });
}

function renderReceiveTab() {
  const stack = el("div", { style: { display: "grid", gap: "20px" } });
  const branchPos = getBranchPurchaseOrders();
  const approvedPos = branchPos.filter((po) => po.status === "approved");
  const otherPos = branchPos.filter((po) => po.status !== "approved");

  const readyCard = el("section", { className: "staff-card" });
  readyCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Approved Purchase Orders Ready to Receive" }),
        el("p", {
          className: "staff-muted",
          textContent: "Verify physical delivery quantities before clicking Receive into Stock. Stock balances update atomically."
        })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh POs",
        onClick: () => loadAllData(true)
      })
    ])
  );

  const approvedRows = approvedPos.map((po) => {
    const receiveBtn = el("button", {
      type: "button",
      className: "staff-btn staff-btn--accent",
      textContent: "Receive into Stock",
      onClick: () => openReceiveConfirmModal(po)
    });
    return el("tr", {}, [
      el("td", { className: "staff-mono", style: { fontWeight: "800" }, textContent: po.po_number }),
      el("td", { textContent: po.suppliers?.name || po.supplier_id }),
      el("td", {}, [buildPoItemsSummaryNode(po)]),
      el("td", { className: "staff-mono", style: { fontWeight: "700" }, textContent: formatMoneyPrecise(po.total_cost_php) }),
      el("td", { className: "staff-muted", textContent: po.notes || "-" }),
      el("td", { className: "staff-mono", textContent: formatTimestamp(po.created_at) }),
      el("td", {}, [receiveBtn])
    ]);
  });

  readyCard.appendChild(
    buildTable(
      ["PO Number", "Supplier", "Items to Receive", "Total Cost", "Notes", "Created", "Action"],
      approvedRows,
      "No approved purchase orders are awaiting receipt for this branch."
    )
  );
  stack.appendChild(readyCard);

  const historyCard = el("section", { className: "staff-card" });
  historyCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Branch Purchase Order History" }),
        el("p", { className: "staff-muted", textContent: "Submitted, received, and cancelled purchase orders for your branch." })
      ])
    ])
  );

  const historyRows = otherPos.map((po) => {
    const statusMeta = PO_STATUS_META[po.status] || { label: po.status, chipClass: "staff-chip" };
    return el("tr", {}, [
      el("td", { className: "staff-mono", style: { fontWeight: "700" }, textContent: po.po_number }),
      el("td", { textContent: po.suppliers?.name || po.supplier_id }),
      el("td", {}, [buildPoItemsSummaryNode(po)]),
      el("td", { className: "staff-mono", textContent: formatMoneyPrecise(po.total_cost_php) }),
      el("td", {}, [el("span", { className: statusMeta.chipClass, textContent: statusMeta.label })]),
      el("td", { className: "staff-mono", textContent: po.received_at ? formatTimestamp(po.received_at) : formatTimestamp(po.created_at) })
    ]);
  });

  historyCard.appendChild(
    buildTable(
      ["PO Number", "Supplier", "Items", "Total Cost", "Status", "Updated / Received"],
      historyRows,
      "No other purchase orders found for this branch."
    )
  );
  stack.appendChild(historyCard);

  panelEl.appendChild(stack);
}

function renderBomAndTransactionsTab() {
  const stack = el("div", { style: { display: "grid", gap: "20px" } });

  const bomCard = el("section", { className: "staff-card" });
  const itemById = new Map(state.menuItems.map((m) => [m.id, m]));
  const variantByComposite = new Map(
    state.menuVariants.map((v) => [`${v.menu_item_id}::${v.variant_key}`, v])
  );

  const groupedBom = new Map();
  for (const row of state.bom) {
    const key = `${row.menu_item_id}::${row.variant_key || ""}`;
    if (!groupedBom.has(key)) {
      groupedBom.set(key, {
        menuItemId: row.menu_item_id,
        variantKey: row.variant_key || "",
        lines: []
      });
    }
    groupedBom.get(key).lines.push(row);
  }

  const bomSearchInput = el("input", {
    type: "search",
    className: "staff-input",
    placeholder: "Filter menu item or ingredient...",
    value: state.bomSearch,
    "aria-label": "Filter BOM recipes",
    style: { minInlineSize: "220px", inlineSize: "auto" },
    onInput: (ev) => {
      state.bomSearch = ev.target.value;
      renderBomTable();
    }
  });

  bomCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Recipe Bill of Materials (BOM)" }),
        el("p", {
          className: "staff-muted",
          textContent: "Exact ingredient and packaging quantities deducted per unit ordered. Delivery orders also deduct 1 Kraft Delivery Carrier Bag."
        })
      ]),
      bomSearchInput
    ])
  );

  const bomTableHost = el("div");
  bomCard.appendChild(bomTableHost);

  function renderBomTable() {
    bomTableHost.textContent = "";
    const needle = state.bomSearch.trim().toLowerCase();
    const groups = Array.from(groupedBom.values()).sort((a, b) => {
      const itemA = itemById.get(a.menuItemId);
      const itemB = itemById.get(b.menuItemId);
      const orderDiff = (itemA?.sort_order ?? 999) - (itemB?.sort_order ?? 999);
      if (orderDiff !== 0) return orderDiff;
      return a.variantKey.localeCompare(b.variantKey);
    });

    const filtered = groups.filter((group) => {
      if (!needle) return true;
      const item = itemById.get(group.menuItemId);
      const variant = variantByComposite.get(`${group.menuItemId}::${group.variantKey}`);
      const hayParts = [
        item?.name || group.menuItemId,
        item?.code || "",
        variant?.label || group.variantKey,
        ...group.lines.map((l) => `${l.ingredients?.name || l.ingredient_id} ${l.ingredients?.sku || ""}`)
      ];
      return hayParts.join(" ").toLowerCase().includes(needle);
    });

    const rows = filtered.map((group) => {
      const item = itemById.get(group.menuItemId);
      const variant = variantByComposite.get(`${group.menuItemId}::${group.variantKey}`);
      const ul = el("ul", { style: { listStyle: "none", display: "grid", gap: "4px" } });
      for (const line of group.lines) {
        const ing = line.ingredients || {};
        const removableNote = line.removable_option_key ? ` (removable: ${line.removable_option_key})` : "";
        const catBadge = ing.category === "packaging" ? "[Packaging] " : "";
        ul.appendChild(
          el("li", {
            textContent: `${catBadge}${ing.name || line.ingredient_id} (${ing.sku || line.ingredient_id}) — ${formatQty(line.quantity_per_unit)} ${ing.unit || ""}${removableNote}`.trim()
          })
        );
      }

      return el("tr", {}, [
        el("td", { className: "staff-mono", textContent: item?.code || group.menuItemId }),
        el("td", { style: { fontWeight: "700" }, textContent: item?.name || group.menuItemId }),
        el("td", { textContent: variant?.label || (group.variantKey ? group.variantKey : "Standard") }),
        el("td", {}, [ul])
      ]);
    });

    bomTableHost.appendChild(
      buildTable(
        ["Code", "Menu Item", "Variant", "Ingredient & Packaging Deductions per Unit"],
        rows,
        "No recipe BOM entries match the current filter."
      )
    );
  }

  renderBomTable();
  stack.appendChild(bomCard);

  const txCard = el("section", { className: "staff-card" });
  const txSelect = el("select", {
    className: "staff-select",
    "aria-label": "Filter transactions by type",
    style: { minInlineSize: "200px", inlineSize: "auto" },
    onChange: (ev) => {
      state.txTypeFilter = ev.target.value;
      renderTxTable();
    }
  });
  const txOptions = [
    ["all", "All Transaction Types"],
    ["order_deduction", "Order Deduction"],
    ["order_cancel_restock", "Order Cancel Restock"],
    ["purchase_order_receipt", "PO Receipt"],
    ["manual_adjustment", "Manual Adjustment"]
  ];
  for (const [val, lbl] of txOptions) {
    const opt = el("option", { value: val, textContent: lbl });
    if (state.txTypeFilter === val) opt.selected = true;
    txSelect.appendChild(opt);
  }

  txCard.appendChild(
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Recent Inventory Transactions Ledger" }),
        el("p", {
          className: "staff-muted",
          textContent: "Immutable stock movement audit trail covering order deductions, cancellation restocks, PO receipts, and manual adjustments."
        })
      ]),
      txSelect
    ])
  );

  const txHost = el("div");
  txCard.appendChild(txHost);

  function renderTxTable() {
    txHost.textContent = "";
    const filtered = state.transactions.filter((tx) => {
      if (state.txTypeFilter === "all") return true;
      if (state.txTypeFilter === "purchase_order_receipt") {
        return tx.transaction_type === "purchase_order_receipt" || tx.transaction_type === "po_receipt";
      }
      return tx.transaction_type === state.txTypeFilter;
    });

    const rows = filtered.map((tx) => {
      const ing = tx.ingredients || {};
      const meta = TX_TYPE_META[tx.transaction_type] || { label: tx.transaction_type, chipClass: "staff-chip" };
      const refText = tx.reference_id ? `${tx.reference_type || "ref"}: ${tx.reference_id}` : "-";
      return el("tr", {}, [
        el("td", { className: "staff-mono", textContent: formatTimestamp(tx.created_at) }),
        el("td", {}, [el("span", { className: meta.chipClass, textContent: meta.label })]),
        el("td", {}, [
          el("div", { style: { fontWeight: "700" }, textContent: ing.name || tx.ingredient_id }),
          el("div", { className: "staff-muted staff-mono", textContent: ing.sku || "" })
        ]),
        el("td", {
          className: "staff-mono",
          style: { fontWeight: "800", color: Number(tx.delta_qty) < 0 ? "var(--cart-error)" : "var(--cart-success)" },
          textContent: `${formatDelta(tx.delta_qty)} ${ing.unit || ""}`.trim()
        }),
        el("td", { className: "staff-mono", textContent: `${formatQty(tx.balance_after)} ${ing.unit || ""}`.trim() }),
        el("td", { className: "staff-mono", textContent: refText }),
        el("td", { className: "staff-muted", textContent: tx.reason || "-" })
      ]);
    });

    txHost.appendChild(
      buildTable(
        ["Date", "Type", "Ingredient", "Delta", "Balance After", "Reference", "Reason"],
        rows,
        "No inventory transactions recorded for the selected filter."
      )
    );
  }

  renderTxTable();
  stack.appendChild(txCard);

  panelEl.appendChild(stack);
}

function renderPanel() {
  panelEl.textContent = "";
  if (state.activeTab === "stock") {
    renderStockTab();
  } else if (state.activeTab === "adjust") {
    renderAdjustTab();
  } else if (state.activeTab === "receive") {
    renderReceiveTab();
  } else {
    renderBomAndTransactionsTab();
  }
}

async function loadAllData(showRefreshBanner = false) {
  state.loading = true;
  try {
    const [invRes, poRes, menuRes] = await Promise.all([
      staffApi.getInventory(),
      staffApi.getPurchaseOrders(),
      staffApi.getMenu()
    ]);
    state.stock = invRes.stock || [];
    state.adjustments = invRes.adjustments || [];
    state.transactions = invRes.transactions || [];
    state.purchaseOrders = poRes.purchaseOrders || [];
    state.menuItems = menuRes.items || [];
    state.menuVariants = menuRes.variants || [];
    state.bom = menuRes.bom || [];
    if (showRefreshBanner) {
      setBanner("Branch inventory, purchase orders, and BOM recipes refreshed.", "ok");
    }
  } catch (err) {
    setBanner(err.message || "Failed to load inventory workspace data.", "error");
  } finally {
    state.loading = false;
    renderKpis();
    renderTabs();
    renderPanel();
  }
}

async function boot() {
  const user = await initStaffWorkspace("inventory_staff");
  if (!user) return;
  state.user = user;
  await loadAllData(false);
}

boot();
