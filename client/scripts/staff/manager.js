import {
  formatPeso,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  STAFF_ROLES
} from "/shared/config.js";
import { ORDER_STATUS_LABELS, getNextStatusForOrder } from "/shared/statusFlow.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { formatTimestamp, initStaffWorkspace, showStaffModal } from "/scripts/staff/staff-shell.js";

const TABS = [
  { id: "overview", label: "Branch Overview" },
  { id: "approvals", label: "Approvals" },
  { id: "orders", label: "Orders" },
  { id: "menu", label: "Branch Menu" },
  { id: "discounts", label: "Branch Discounts" },
  { id: "audit", label: "Staff & Audit" }
];

const state = {
  user: null,
  activeTab: "overview",
  ordersStatusFilter: "all",
  ordersTypeFilter: "all",
  menuCategoryFilter: "all",
  menuSearch: ""
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "className") node.className = val;
    else if (key === "textContent") node.textContent = String(val);
    else if (key === "style" && typeof val === "object") Object.assign(node.style, val);
    else if (key.startsWith("on") && typeof val === "function") node.addEventListener(key.slice(2).toLowerCase(), val);
    else if (key === "htmlFor") node.htmlFor = val;
    else if (key === "checked") node.checked = Boolean(val);
    else if (key === "disabled") node.disabled = Boolean(val);
    else if (key === "required") node.required = Boolean(val);
    else if (key === "value") node.value = String(val);
    else if (key === "selected") node.selected = Boolean(val);
    else node.setAttribute(key, val === true ? "" : String(val));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function showBanner(message, ok = true) {
  const host = document.getElementById("staff-banner");
  if (!host) return;
  host.textContent = "";
  const box = el("div", { className: ok ? "staff-alert staff-alert--ok" : "staff-alert", role: "status" }, [
    el("span", { textContent: message, style: { flex: "1" } }),
    el("button", {
      type: "button",
      className: "staff-btn staff-btn--secondary",
      style: { minBlockSize: "34px", paddingInline: "12px", fontSize: "0.78rem" },
      textContent: "Dismiss",
      onClick: () => {
        host.textContent = "";
      }
    })
  ]);
  host.appendChild(box);
}

function clearBanner() {
  const host = document.getElementById("staff-banner");
  if (host) host.textContent = "";
}

function makeKpi(label, value, sub = "") {
  return el("div", { className: "staff-kpi" }, [
    el("span", { className: "staff-kpi__label", textContent: label }),
    el("span", { className: "staff-kpi__value", textContent: value }),
    sub ? el("span", { className: "staff-muted", textContent: sub }) : null
  ]);
}

function buildTable(headers, rows, emptyText = "No records found.") {
  const theadRow = el("tr", {}, headers.map((h) => el("th", { textContent: h })));
  const tbody = el("tbody");
  if (!rows.length) {
    tbody.appendChild(
      el("tr", {}, [
        el("td", {
          colspan: String(headers.length),
          className: "staff-muted",
          textContent: emptyText
        })
      ])
    );
  } else {
    for (const row of rows) {
      if (row instanceof HTMLElement) {
        tbody.appendChild(row);
      } else {
        const tr = el("tr", row.rowClass ? { className: row.rowClass } : {});
        const cells = Array.isArray(row) ? row : row.cells;
        for (const cell of cells) {
          const td = el("td");
          if (cell instanceof Node) td.appendChild(cell);
          else td.textContent = cell === null || cell === undefined ? "" : String(cell);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    }
  }
  return el("div", { className: "staff-table-wrap" }, [
    el("table", { className: "staff-table" }, [el("thead", {}, [theadRow]), tbody])
  ]);
}

function orderStatusChip(status) {
  let mod = "staff-chip";
  if (status === "placed") mod = "staff-chip staff-chip--gold";
  else if (status === "received" || status === "preparing") mod = "staff-chip staff-chip--flame";
  else if (status === "ready_for_pickup" || status === "ready_for_delivery" || status === "out_for_delivery") mod = "staff-chip staff-chip--dark";
  else if (status === "completed") mod = "staff-chip staff-chip--success";
  else if (status === "cancelled") mod = "staff-chip staff-chip--danger";
  return el("span", { className: mod, textContent: ORDER_STATUS_LABELS[status] || status });
}

function formatDetailsSummary(details) {
  if (!details || typeof details !== "object") return "—";
  const entries = Object.entries(details);
  if (!entries.length) return "—";
  return entries
    .map(([k, v]) => {
      const val = v && typeof v === "object" ? JSON.stringify(v) : String(v);
      return `${k}: ${val}`;
    })
    .join(" · ");
}

function isUserLocked(u) {
  return Boolean(u.locked_until && new Date(u.locked_until).getTime() > Date.now());
}

function renderTabs() {
  const host = document.getElementById("staff-tabs");
  if (!host) return;
  host.textContent = "";
  for (const tab of TABS) {
    const active = state.activeTab === tab.id;
    const btn = el("button", {
      type: "button",
      role: "tab",
      "aria-selected": active ? "true" : "false",
      className: active ? "staff-tab is-active" : "staff-tab",
      textContent: tab.label,
      onClick: () => {
        if (state.activeTab === tab.id) return;
        state.activeTab = tab.id;
        clearBanner();
        renderTabs();
        loadActiveTab();
      }
    });
    host.appendChild(btn);
  }
}

async function renderOverviewTab(panel) {
  const [report, branchesRes] = await Promise.all([
    staffApi.getReportSummary(),
    staffApi.getBranches()
  ]);
  const totals = report.totals || {};
  const byOrderType = report.byOrderType || {};
  const byPayment = report.byPayment || {};
  const branches = branchesRes.branches || [];
  const myBranch = branches.find((b) => b.id === state.user.branchId) || branches[0] || null;
  const branchTitle = state.user.branchName || myBranch?.name || state.user.branchId || "Assigned Branch";

  const kpiCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: `${branchTitle} Performance` }),
        el("p", { className: "staff-muted", textContent: "Branch-scoped sales, fulfillment, VAT, and inventory alerts." })
      ]),
      el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--secondary",
          textContent: "Refresh",
          onClick: () => loadActiveTab()
        }),
        el("a", {
          href: "/api/staff/reports/export.csv",
          download: "menuburger-sales-report.csv",
          className: "staff-btn staff-btn--accent",
          textContent: "Export Branch Sales CSV"
        })
      ])
    ]),
    el("div", { className: "staff-kpi-grid" }, [
      makeKpi("Branch Net Sales", formatPeso(totals.netSalesPhp || 0), `Gross subtotal ${formatPeso(totals.grossSubtotalPhp || 0)}`),
      makeKpi("Completed Revenue", formatPeso(totals.completedRevenuePhp || 0), `${totals.completedOrderCount || 0} completed orders`),
      makeKpi("Active / Total Orders", `${totals.activeOrderCount || 0} / ${totals.orderCount || 0}`, `${totals.cancelledOrderCount || 0} cancelled`),
      makeKpi("Discounts Granted", formatPeso(totals.discountsPhp || 0), `${totals.promoCount || 0} promo code orders`),
      makeKpi("VAT Included (12%)", formatPeso(totals.vatIncludedPhp || 0), "Philippine VAT inclusive"),
      makeKpi("Delivery Fees", formatPeso(totals.deliveryFeesPhp || 0), "Delivery channel fees"),
      makeKpi("Low Stock Items", String(report.lowStockCount || 0), "At or below reorder threshold")
    ])
  ]);

  const channelRows = [
    [
      ORDER_TYPE_LABELS.delivery,
      String(byOrderType.delivery?.count || 0),
      el("span", { className: "staff-mono", textContent: formatPeso(byOrderType.delivery?.revenuePhp || 0) })
    ],
    [
      ORDER_TYPE_LABELS.pickup,
      String(byOrderType.pickup?.count || 0),
      el("span", { className: "staff-mono", textContent: formatPeso(byOrderType.pickup?.revenuePhp || 0) })
    ]
  ];

  const paymentRows = [
    [
      PAYMENT_METHOD_LABELS.cash,
      String(byPayment.cash?.count || 0),
      el("span", { className: "staff-mono", textContent: formatPeso(byPayment.cash?.revenuePhp || 0) })
    ],
    [
      PAYMENT_METHOD_LABELS.pay_at_counter,
      String(byPayment.pay_at_counter?.count || 0),
      el("span", { className: "staff-mono", textContent: formatPeso(byPayment.pay_at_counter?.revenuePhp || 0) })
    ]
  ];

  const splitsGrid = el("div", { className: "staff-kds-columns" }, [
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Delivery vs Pick-up" }),
      buildTable(["Channel", "Orders", "Revenue"], channelRows)
    ]),
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Cash vs Pay at the Counter" }),
      buildTable(["Payment Method", "Orders", "Revenue"], paymentRows)
    ])
  ]);

  panel.appendChild(kpiCard);
  panel.appendChild(splitsGrid);

  if (myBranch) {
    const addrInput = el("input", { id: "mgr-branch-addr", className: "staff-input", type: "text", required: true, value: myBranch.address || "" });
    const phoneInput = el("input", { id: "mgr-branch-phone", className: "staff-input", type: "text", value: myBranch.phone || "" });
    const feeInput = el("input", { id: "mgr-branch-fee", className: "staff-input", type: "number", min: "0", max: "500", step: "1", required: true, value: String(myBranch.delivery_fee_php ?? 0) });
    const saveBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Save Branch Settings" });

    const settingsForm = el(
      "form",
      {
        className: "staff-form-grid",
        onSubmit: async (e) => {
          e.preventDefault();
          const fee = Number.parseInt(feeInput.value, 10);
          if (!Number.isFinite(fee) || fee < 0 || fee > 500) {
            showBanner("Delivery fee must be between 0 and 500 PHP.", false);
            return;
          }
          saveBtn.disabled = true;
          try {
            await staffApi.updateBranch(state.user.branchId, {
              address: addrInput.value.trim(),
              phone: phoneInput.value.trim(),
              delivery_fee_php: fee
            });
            showBanner(`Updated ${myBranch.name} branch settings.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            saveBtn.disabled = false;
          }
        }
      },
      [
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-branch-addr", textContent: "Branch Address" }), addrInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-branch-phone", textContent: "Contact Phone" }), phoneInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-branch-fee", textContent: "Delivery Fee (PHP)" }), feeInput]),
        el("div", { className: "staff-field" }, [saveBtn])
      ]
    );

    panel.appendChild(
      el("section", { className: "staff-card" }, [
        el("div", { className: "staff-card__head" }, [
          el("div", {}, [
            el("h2", { className: "staff-card__title", textContent: "Branch Settings" }),
            el("p", { className: "staff-muted", textContent: `Manage address, contact number, and delivery fee for ${myBranch.name}.` })
          ]),
          el("span", { className: "staff-chip staff-chip--gold", textContent: myBranch.id })
        ]),
        settingsForm
      ])
    );
  }
}

async function renderApprovalsTab(panel) {
  const invRes = await staffApi.getInventory();
  const stock = invRes.stock || [];
  const adjustments = invRes.adjustments || [];
  const pending = adjustments.filter((a) => a.status === "pending_approval");

  const pendingCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Pending Large Inventory Adjustments" }),
        el("p", {
          className: "staff-muted",
          textContent: `${pending.length} adjustment request${pending.length === 1 ? "" : "s"} awaiting branch manager review.`
        })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadActiveTab()
      })
    ])
  ]);

  if (!pending.length) {
    pendingCard.appendChild(el("p", { className: "staff-muted", textContent: "No large inventory adjustments are pending for your branch." }));
  } else {
    const grid = el("div", { className: "staff-queue-grid" });
    for (const adj of pending) {
      const notesInput = el("input", {
        className: "staff-input",
        type: "text",
        placeholder: "Review notes (optional)",
        "aria-label": `Review notes for adjustment ${adj.id}`
      });
      const ingName = adj.ingredients?.name ? `${adj.ingredients.name} (${adj.ingredients.sku || adj.ingredient_id})` : adj.ingredient_id;
      const unit = adj.ingredients?.unit || "";
      const signedDelta = `${Number(adj.delta_qty) > 0 ? "+" : ""}${adj.delta_qty} ${unit}`.trim();

      const approveBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--accent",
        textContent: "Approve",
        onClick: async () => {
          approveBtn.disabled = true;
          rejectBtn.disabled = true;
          try {
            await staffApi.reviewAdjustment(adj.id, { decision: "approved", notes: notesInput.value.trim() });
            showBanner(`Approved adjustment #${adj.id} (${signedDelta}).`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            approveBtn.disabled = false;
            rejectBtn.disabled = false;
          }
        }
      });

      const rejectBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--danger",
        textContent: "Reject",
        onClick: async () => {
          approveBtn.disabled = true;
          rejectBtn.disabled = true;
          try {
            await staffApi.reviewAdjustment(adj.id, { decision: "rejected", notes: notesInput.value.trim() });
            showBanner(`Rejected adjustment #${adj.id}.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            approveBtn.disabled = false;
            rejectBtn.disabled = false;
          }
        }
      });

      grid.appendChild(
        el("article", { className: "staff-ticket staff-ticket--urgent" }, [
          el("div", { className: "staff-ticket__head" }, [
            el("div", {}, [
              el("div", { className: "staff-ticket__num", textContent: `#${adj.id}` }),
              el("span", { className: "staff-muted", textContent: formatTimestamp(adj.created_at) })
            ]),
            el("span", { className: "staff-chip staff-chip--flame", textContent: "Pending Approval" })
          ]),
          el("div", {}, [
            el("div", { style: { fontWeight: "800" }, textContent: ingName }),
            el("div", { className: "staff-mono", style: { fontWeight: "800", marginBlockStart: "4px" }, textContent: `Delta: ${signedDelta}` })
          ]),
          el("div", { className: "staff-ticket__note", textContent: `Reason: ${adj.reason}` }),
          notesInput,
          el("div", { className: "staff-ticket__actions" }, [approveBtn, rejectBtn])
        ])
      );
    }
    pendingCard.appendChild(grid);
  }

  const stockRows = stock.map((row) => {
    const ing = row.ingredients || {};
    const reorder = row.reorder_level ?? ing.reorder_level ?? 0;
    const low = Boolean(row.isLowStock);
    return {
      rowClass: low ? "is-low-stock" : "",
      cells: [
        el("span", { className: "staff-mono", textContent: ing.sku || row.ingredient_id }),
        ing.name || row.ingredient_id,
        ing.category || "—",
        el("span", { className: "staff-mono", style: { fontWeight: "800" }, textContent: `${Number(row.quantity_on_hand)} ${ing.unit || ""}`.trim() }),
        el("span", { className: "staff-mono", textContent: `${Number(reorder)} ${ing.unit || ""}`.trim() }),
        el("span", {
          className: low ? "staff-chip staff-chip--danger" : "staff-chip staff-chip--success",
          textContent: low ? "Low Stock" : "Healthy"
        }),
        formatTimestamp(row.updated_at)
      ]
    };
  });

  const stockCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Branch Stock Levels" }),
        el("p", {
          className: "staff-muted",
          textContent: `${stock.length} tracked ingredients · ${stock.filter((s) => s.isLowStock).length} low stock`
        })
      ])
    ]),
    buildTable(["SKU", "Ingredient", "Category", "On Hand", "Reorder Level", "Status", "Updated"], stockRows, "No inventory records found.")
  ]);

  const adjRows = adjustments.map((a) => {
    const unit = a.ingredients?.unit || "";
    const delta = `${Number(a.delta_qty) > 0 ? "+" : ""}${a.delta_qty} ${unit}`.trim();
    let chipClass = "staff-chip staff-chip--flame";
    if (a.status === "approved") chipClass = "staff-chip staff-chip--success";
    else if (a.status === "rejected") chipClass = "staff-chip staff-chip--danger";
    return [
      `#${a.id}`,
      a.ingredients?.name || a.ingredient_id,
      el("span", { className: "staff-mono", textContent: delta }),
      a.reason,
      el("span", { className: chipClass, textContent: a.status }),
      a.review_notes || "—",
      formatTimestamp(a.reviewed_at || a.created_at)
    ];
  });

  const historyCard = el("section", { className: "staff-card" }, [
    el("h2", { className: "staff-card__title", textContent: "Branch Adjustment History" }),
    buildTable(["ID", "Ingredient", "Delta", "Reason", "Status", "Review Notes", "Timestamp"], adjRows, "No inventory adjustments recorded.")
  ]);

  panel.appendChild(pendingCard);
  panel.appendChild(stockCard);
  panel.appendChild(historyCard);
}

function openCancelOrderModal(order) {
  const wrap = el("div", { style: { display: "grid", gap: "10px" } });
  const reasonArea = el("textarea", {
    id: "mgr-cancel-reason",
    className: "staff-textarea",
    placeholder: "Enter mandatory cancellation reason..."
  });
  const errBox = el("div");
  wrap.appendChild(
    el("p", {
      className: "staff-muted",
      textContent: `Cancelling order ${order.order_number} voids payment and automatically restocks deducted branch inventory.`
    })
  );
  wrap.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { htmlFor: "mgr-cancel-reason", textContent: "Cancellation Reason (Required)" }),
      reasonArea
    ])
  );
  wrap.appendChild(errBox);

  showStaffModal({
    title: `Cancel Order ${order.order_number}`,
    bodyNode: wrap,
    actions: [
      { label: "Keep Order", className: "staff-btn staff-btn--secondary" },
      {
        label: "Confirm Cancel",
        className: "staff-btn staff-btn--danger",
        onClick: async () => {
          errBox.textContent = "";
          const note = reasonArea.value.trim();
          if (!note) {
            errBox.appendChild(el("div", { className: "staff-alert", textContent: "Provide a cancellation reason." }));
            return true;
          }
          try {
            await staffApi.advanceOrder(order.id, { nextStatus: "cancelled", note });
            showBanner(`Order ${order.order_number} cancelled and inventory restored.`, true);
            await loadActiveTab();
            return false;
          } catch (err) {
            errBox.appendChild(el("div", { className: "staff-alert", textContent: err.message }));
            return true;
          }
        }
      }
    ]
  });
}

function openCompleteOrderModal(order) {
  const wrap = el("div", { style: { display: "grid", gap: "10px" } });
  const tenderInput = el("input", {
    id: "mgr-complete-tender",
    className: "staff-input",
    type: "number",
    min: String(order.total_php || 0),
    step: "1",
    value: String(order.cash_change_for_php || order.total_php || 0)
  });
  const changeLine = el("p", { className: "staff-mono", style: { fontWeight: "800" } });
  const errBox = el("div");

  function updateChange() {
    const tendered = Number.parseInt(tenderInput.value, 10);
    const total = Number(order.total_php || 0);
    if (!Number.isFinite(tendered) || tendered < total) {
      changeLine.textContent = `Amount due: ${formatPeso(total)}`;
    } else {
      changeLine.textContent = `Change due: ${formatPeso(tendered - total)}`;
    }
  }
  tenderInput.addEventListener("input", updateChange);
  updateChange();

  wrap.appendChild(
    el("p", {
      className: "staff-muted",
      textContent: `Order ${order.order_number} · ${ORDER_TYPE_LABELS[order.order_type] || order.order_type} · ${PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method}`
    })
  );
  wrap.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { htmlFor: "mgr-complete-tender", textContent: `Amount Tendered (PHP, Total ${formatPeso(order.total_php)})` }),
      tenderInput
    ])
  );
  wrap.appendChild(changeLine);
  wrap.appendChild(errBox);

  showStaffModal({
    title: `Complete & Settle ${order.order_number}`,
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Mark Completed",
        className: "staff-btn staff-btn--accent",
        onClick: async () => {
          errBox.textContent = "";
          const tendered = Number.parseInt(tenderInput.value, 10);
          if (!Number.isFinite(tendered) || tendered < Number(order.total_php || 0)) {
            errBox.appendChild(el("div", { className: "staff-alert", textContent: "Amount tendered must be at least the order total." }));
            return true;
          }
          try {
            await staffApi.advanceOrder(order.id, {
              nextStatus: "completed",
              amountTenderedPhp: tendered
            });
            showBanner(`Order ${order.order_number} marked completed.`, true);
            await loadActiveTab();
            return false;
          } catch (err) {
            errBox.appendChild(el("div", { className: "staff-alert", textContent: err.message }));
            return true;
          }
        }
      }
    ]
  });
}

async function renderOrdersTab(panel) {
  const qsParts = [];
  if (state.ordersStatusFilter !== "all" && state.ordersStatusFilter !== "active") {
    qsParts.push(`status=${encodeURIComponent(state.ordersStatusFilter)}`);
  }
  if (state.ordersTypeFilter !== "all") {
    qsParts.push(`orderType=${encodeURIComponent(state.ordersTypeFilter)}`);
  }

  const ordersRes = await staffApi.getOrders(qsParts.join("&"));
  let orders = ordersRes.orders || [];
  if (state.ordersStatusFilter === "active") {
    orders = orders.filter((o) => o.status !== "completed" && o.status !== "cancelled");
  }

  const statusFilter = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter branch orders by status",
      style: { inlineSize: "auto", minInlineSize: "170px" },
      onChange: (e) => {
        state.ordersStatusFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "all", textContent: "All Statuses", selected: state.ordersStatusFilter === "all" }),
      el("option", { value: "active", textContent: "Active Queue Only", selected: state.ordersStatusFilter === "active" }),
      ...Object.entries(ORDER_STATUS_LABELS).map(([k, lbl]) =>
        el("option", { value: k, textContent: lbl, selected: state.ordersStatusFilter === k })
      )
    ]
  );

  const typeFilter = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter branch orders by fulfillment channel",
      style: { inlineSize: "auto", minInlineSize: "150px" },
      onChange: (e) => {
        state.ordersTypeFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "all", textContent: "All Channels", selected: state.ordersTypeFilter === "all" }),
      el("option", { value: "delivery", textContent: ORDER_TYPE_LABELS.delivery, selected: state.ordersTypeFilter === "delivery" }),
      el("option", { value: "pickup", textContent: ORDER_TYPE_LABELS.pickup, selected: state.ordersTypeFilter === "pickup" })
    ]
  );

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("div", { className: "staff-card__head" }, [
        el("div", {}, [
          el("h2", { className: "staff-card__title", textContent: "Branch Order Queue" }),
          el("p", { className: "staff-muted", textContent: `${orders.length} order${orders.length === 1 ? "" : "s"} shown for ${state.user.branchName || state.user.branchId}.` })
        ]),
        el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
          statusFilter,
          typeFilter,
          el("button", {
            type: "button",
            className: "staff-btn staff-btn--secondary",
            textContent: "Refresh",
            onClick: () => loadActiveTab()
          })
        ])
      ])
    ])
  );

  if (!orders.length) {
    panel.appendChild(
      el("section", { className: "staff-card" }, [
        el("p", { className: "staff-muted", textContent: "No branch orders match the selected filters." })
      ])
    );
    return;
  }

  const grid = el("div", { className: "staff-queue-grid" });
  for (const order of orders) {
    const nextStatus = getNextStatusForOrder(order.order_type, order.status);
    const isTerminal = order.status === "completed" || order.status === "cancelled";

    const itemsList = el(
      "ul",
      { className: "staff-ticket__items" },
      (order.order_items || []).map((li) =>
        el("li", { className: "staff-ticket__line" }, [
          el("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px", fontWeight: "800" } }, [
            el("span", { textContent: `${li.quantity}x ${li.product_name}${li.variant_label ? ` (${li.variant_label})` : ""}` }),
            el("span", { className: "staff-mono", textContent: formatPeso(li.line_total_php) })
          ]),
          li.customization_summary ? el("span", { className: "staff-muted", textContent: li.customization_summary }) : null,
          li.special_request ? el("span", { className: "staff-muted", textContent: `Request: ${li.special_request}` }) : null
        ])
      )
    );

    const actions = el("div", { className: "staff-ticket__actions" });
    if (!isTerminal && nextStatus) {
      const advBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--accent",
        textContent: `Advance to ${ORDER_STATUS_LABELS[nextStatus] || nextStatus}`,
        onClick: async () => {
          if (nextStatus === "completed") {
            openCompleteOrderModal(order);
            return;
          }
          advBtn.disabled = true;
          try {
            await staffApi.advanceOrder(order.id, { nextStatus });
            showBanner(`Order ${order.order_number} advanced to ${ORDER_STATUS_LABELS[nextStatus] || nextStatus}.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            advBtn.disabled = false;
          }
        }
      });
      actions.appendChild(advBtn);
    }

    if (!isTerminal) {
      actions.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--danger",
          textContent: "Cancel Order",
          onClick: () => openCancelOrderModal(order)
        })
      );
    }

    grid.appendChild(
      el("article", { className: order.status === "placed" ? "staff-ticket staff-ticket--urgent" : "staff-ticket" }, [
        el("div", { className: "staff-ticket__head" }, [
          el("div", {}, [
            el("div", { className: "staff-ticket__num", textContent: order.order_number }),
            el("span", { className: "staff-muted", textContent: formatTimestamp(order.created_at) })
          ]),
          orderStatusChip(order.status)
        ]),
        el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, [
          el("span", { className: "staff-chip", textContent: ORDER_TYPE_LABELS[order.order_type] || order.order_type }),
          el("span", { className: "staff-chip", textContent: PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method }),
          el("span", {
            className: order.payment_status === "paid" ? "staff-chip staff-chip--success" : "staff-chip",
            textContent: order.payment_status
          })
        ]),
        el("div", { style: { display: "grid", gap: "3px", fontSize: "0.86rem" } }, [
          el("div", { style: { fontWeight: "800" }, textContent: `${order.customer_name} · ${order.customer_mobile}` }),
          order.order_type === "delivery" && order.delivery_address
            ? el("div", { className: "staff-muted", textContent: `Address: ${order.delivery_address}${order.delivery_landmark ? ` (${order.delivery_landmark})` : ""}` })
            : null,
          order.cash_change_for_php
            ? el("div", { className: "staff-muted", textContent: `Cash change requested for: ${formatPeso(order.cash_change_for_php)}` })
            : null
        ]),
        order.order_note ? el("div", { className: "staff-ticket__note", textContent: `Note: ${order.order_note}` }) : null,
        order.cancelled_reason ? el("div", { className: "staff-alert", textContent: `Cancelled: ${order.cancelled_reason}` }) : null,
        itemsList,
        el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontWeight: "800" } }, [
          el("span", {
            className: "staff-muted",
            textContent: `Subtotal ${formatPeso(order.subtotal_php)}${order.delivery_fee_php ? ` + Delivery ${formatPeso(order.delivery_fee_php)}` : ""}${order.discount_amount_php ? ` - Discount ${formatPeso(order.discount_amount_php)}` : ""}`
          }),
          el("span", { className: "staff-mono", style: { fontSize: "1.1rem" }, textContent: formatPeso(order.total_php) })
        ]),
        actions.childNodes.length ? actions : null
      ])
    );
  }
  panel.appendChild(grid);
}

async function renderMenuTab(panel) {
  const menuRes = await staffApi.getMenu();
  const categories = menuRes.categories || [];
  const items = menuRes.items || [];
  const variants = menuRes.variants || [];
  const branchMenuItems = menuRes.branchMenuItems || [];

  const catMap = Object.fromEntries(categories.map((c) => [c.id, c.label]));
  const variantsByItem = {};
  for (const v of variants) {
    if (!variantsByItem[v.menu_item_id]) variantsByItem[v.menu_item_id] = [];
    variantsByItem[v.menu_item_id].push(v);
  }
  const bmiMap = {};
  for (const row of branchMenuItems) {
    bmiMap[row.menu_item_id] = row;
  }

  panel.appendChild(
    el("div", { className: "staff-alert staff-alert--ok" }, [
      el("span", {
        textContent: "Any branch price override update is automatically logged in the branch Price Change Audit."
      })
    ])
  );

  const catFilterSelect = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter branch menu by category",
      style: { inlineSize: "auto", minInlineSize: "180px" },
      onChange: (e) => {
        state.menuCategoryFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "all", textContent: "All Categories", selected: state.menuCategoryFilter === "all" }),
      ...categories.map((c) => el("option", { value: c.id, textContent: c.label, selected: state.menuCategoryFilter === c.id }))
    ]
  );

  const searchInput = el("input", {
    className: "staff-input",
    type: "search",
    placeholder: "Filter by name or code...",
    value: state.menuSearch,
    style: { inlineSize: "auto", minInlineSize: "210px" }
  });
  searchInput.addEventListener("change", () => {
    state.menuSearch = searchInput.value.trim();
    loadActiveTab();
  });

  const q = state.menuSearch.toLowerCase();
  const filteredItems = items.filter((it) => {
    if (state.menuCategoryFilter !== "all" && it.category_id !== state.menuCategoryFilter) return false;
    if (q && !it.name.toLowerCase().includes(q) && !it.code.toLowerCase().includes(q)) return false;
    return true;
  });

  const rows = filteredItems.map((item) => {
    const bmi = bmiMap[item.id] || { is_available: true, is_sold_out: false, price_override_php: null };
    const availCb = el("input", { type: "checkbox", checked: Boolean(bmi.is_available) });
    const soldCb = el("input", { type: "checkbox", checked: Boolean(bmi.is_sold_out) });
    const overrideInput = el("input", {
      className: "staff-input",
      type: "number",
      min: "0",
      step: "1",
      placeholder: "Use base",
      style: { inlineSize: "120px", minBlockSize: "38px", paddingInline: "10px" },
      value: bmi.price_override_php !== null && bmi.price_override_php !== undefined ? String(bmi.price_override_php) : ""
    });

    const saveBtn = el("button", {
      type: "button",
      className: "staff-btn",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
      textContent: "Save",
      onClick: async () => {
        saveBtn.disabled = true;
        try {
          await staffApi.updateBranchItem({
            branchId: state.user.branchId,
            menuItemId: item.id,
            is_available: availCb.checked,
            is_sold_out: soldCb.checked,
            price_override_php: overrideInput.value.trim() === "" ? null : Number.parseInt(overrideInput.value, 10)
          });
          showBanner(`Saved branch menu settings for ${item.name}.`, true);
          await loadActiveTab();
        } catch (err) {
          showBanner(err.message, false);
          saveBtn.disabled = false;
        }
      }
    });

    const baseDisplay =
      item.base_price_php !== null && item.base_price_php !== undefined
        ? formatPeso(item.base_price_php)
        : (variantsByItem[item.id] || []).map((v) => `${v.label} ${formatPeso(v.price_php)}`).join(" / ");

    return [
      el("div", {}, [
        el("div", { style: { fontWeight: "800" }, textContent: item.name }),
        el("span", { className: "staff-mono staff-muted", textContent: `${item.code} · ${catMap[item.category_id] || item.category_id}` })
      ]),
      el("span", { className: "staff-mono", textContent: baseDisplay }),
      el("label", { style: { display: "inline-flex", gap: "6px", alignItems: "center", fontWeight: "700" } }, [availCb, "Available"]),
      el("label", { style: { display: "inline-flex", gap: "6px", alignItems: "center", fontWeight: "700" } }, [soldCb, "Sold Out"]),
      overrideInput,
      saveBtn
    ];
  });

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("div", { className: "staff-card__head" }, [
        el("div", {}, [
          el("h2", { className: "staff-card__title", textContent: "Branch Menu Availability & Pricing" }),
          el("p", { className: "staff-muted", textContent: `${filteredItems.length} of ${items.length} menu items shown.` })
        ]),
        el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
          catFilterSelect,
          searchInput,
          el("button", {
            type: "button",
            className: "staff-btn staff-btn--secondary",
            textContent: "Apply",
            onClick: () => {
              state.menuSearch = searchInput.value.trim();
              loadActiveTab();
            }
          })
        ])
      ]),
      buildTable(["Item", "Base Price", "Available", "Sold Out", "Override Price (PHP)", "Action"], rows, "No menu items match the filter.")
    ])
  );
}

async function renderDiscountsTab(panel) {
  const discRes = await staffApi.getDiscounts();
  const discounts = discRes.discounts || [];

  const codeInput = el("input", { id: "mgr-promo-code", className: "staff-input", type: "text", required: true, placeholder: "e.g. LOCAL10" });
  const labelInput = el("input", { id: "mgr-promo-label", className: "staff-input", type: "text", required: true, placeholder: "Branch Special 10% Off" });
  const typeSelect = el("select", { id: "mgr-promo-type", className: "staff-select" }, [
    el("option", { value: "percent", textContent: "Percent (%)" }),
    el("option", { value: "fixed", textContent: "Fixed Amount (PHP)" })
  ]);
  const valInput = el("input", { id: "mgr-promo-val", className: "staff-input", type: "number", min: "1", step: "1", required: true, placeholder: "10" });
  const minInput = el("input", { id: "mgr-promo-min", className: "staff-input", type: "number", min: "0", step: "1", value: "0" });
  const previewLine = el("div", { className: "staff-muted staff-mono", style: { fontSize: "0.82rem" } });
  const syncPromoPreview = () => {
    const v = Number.parseInt(valInput.value || "0", 10);
    const min = Number.parseInt(minInput.value || "0", 10);
    const eff = Number.isFinite(v) && v > 0
      ? (typeSelect.value === "fixed" ? `${formatPeso(v)} off` : `${v}% off`)
      : "Enter a positive discount value";
    previewLine.textContent = `Actual discount applied: ${eff}${Number.isFinite(min) && min > 0 ? ` (min spend ${formatPeso(min)})` : ""}`;
  };
  typeSelect.addEventListener("change", syncPromoPreview);
  valInput.addEventListener("input", syncPromoPreview);
  minInput.addEventListener("input", syncPromoPreview);
  syncPromoPreview();
  const createBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Create Branch Promo" });

  const createForm = el(
    "form",
    {
      style: { display: "grid", gap: "14px" },
      onSubmit: async (e) => {
        e.preventDefault();
        createBtn.disabled = true;
        try {
          await staffApi.createDiscount({
            code: codeInput.value.trim().toUpperCase(),
            label: labelInput.value.trim(),
            discount_type: typeSelect.value,
            discount_value: Number.parseInt(valInput.value, 10),
            min_spend_php: Number.parseInt(minInput.value || "0", 10),
            branch_id: state.user.branchId
          });
          showBanner(`Created branch promo ${codeInput.value.trim().toUpperCase()}.`, true);
          await loadActiveTab();
        } catch (err) {
          showBanner(err.message, false);
          createBtn.disabled = false;
        }
      }
    },
    [
      el("div", { className: "staff-form-grid" }, [
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-promo-code", textContent: "Promo Code" }), codeInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-promo-label", textContent: "Label" }), labelInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-promo-type", textContent: "Discount Type" }), typeSelect]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-promo-val", textContent: "Value" }), valInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "mgr-promo-min", textContent: "Min Spend (PHP)" }), minInput])
      ]),
      previewLine,
      el("div", {}, [createBtn])
    ]
  );

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Create Branch Promo Code" }),
      el("p", { className: "staff-muted", textContent: `New promos created here apply exclusively to ${state.user.branchName || state.user.branchId}.` }),
      createForm
    ])
  );

  const rows = discounts.map((d) => {
    const isBranchOwned = d.branch_id === state.user.branchId;
    const valDisplay = d.discount_type === "fixed" ? formatPeso(d.discount_value) : `${d.discount_value}%`;

    let actionNode;
    if (isBranchOwned) {
      const toggleBtn = el("button", {
        type: "button",
        className: d.is_active ? "staff-btn staff-btn--secondary" : "staff-btn staff-btn--accent",
        style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
        textContent: d.is_active ? "Disable" : "Enable",
        onClick: async () => {
          toggleBtn.disabled = true;
          try {
            await staffApi.updateDiscount(d.id, { is_active: !d.is_active });
            showBanner(`Promo ${d.code} ${d.is_active ? "disabled" : "enabled"}.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            toggleBtn.disabled = false;
          }
        }
      });

      const delBtn = el("button", {
        type: "button",
        className: "staff-btn staff-btn--danger",
        style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
        textContent: "Delete",
        onClick: () => {
          showStaffModal({
            title: "Delete Branch Promo",
            bodyNode: el("p", {
              className: "staff-muted",
              textContent: `Permanently delete branch promo code ${d.code} (${d.label})?`
            }),
            actions: [
              { label: "Cancel", className: "staff-btn staff-btn--secondary" },
              {
                label: "Delete Promo",
                className: "staff-btn staff-btn--danger",
                onClick: async () => {
                  try {
                    await staffApi.deleteDiscount(d.id);
                    showBanner(`Deleted promo code ${d.code}.`, true);
                    await loadActiveTab();
                  } catch (err) {
                    showBanner(err.message, false);
                  }
                }
              }
            ]
          });
        }
      });

      actionNode = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, [toggleBtn, delBtn]);
    } else {
      actionNode = el("span", { className: "staff-chip", textContent: "Chain-Wide (Admin)" });
    }

    return [
      el("span", { className: "staff-mono", style: { fontWeight: "800" }, textContent: d.code }),
      d.label,
      el("span", { className: "staff-mono", textContent: valDisplay }),
      el("span", { className: "staff-mono", textContent: formatPeso(d.min_spend_php || 0) }),
      isBranchOwned ? (state.user.branchName || d.branch_id) : "Chain-Wide",
      el("span", {
        className: d.is_active ? "staff-chip staff-chip--success" : "staff-chip",
        textContent: d.is_active ? "Active" : "Inactive"
      }),
      actionNode
    ];
  });

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("div", { className: "staff-card__head" }, [
        el("h2", { className: "staff-card__title", textContent: "Branch & Chain Promo Codes" }),
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--secondary",
          textContent: "Refresh",
          onClick: () => loadActiveTab()
        })
      ]),
      buildTable(["Code", "Label", "Discount", "Min Spend", "Scope", "Status", "Actions"], rows, "No promo codes available.")
    ])
  );
}

async function renderAuditTab(panel) {
  const [usersRes, priceRes, auditRes] = await Promise.all([
    staffApi.getUsers(),
    staffApi.getPriceLogs(),
    staffApi.getAuditLogs()
  ]);
  const users = usersRes.users || [];
  const priceLogs = priceRes.logs || [];
  const auditLogs = auditRes.logs || [];

  const staffRows = users.map((u) => {
    const locked = isUserLocked(u);
    const roleLabel = u.roles?.name || STAFF_ROLES[u.role_code]?.label || u.role_code;
    return [
      el("span", { className: "staff-mono", textContent: u.username }),
      u.full_name,
      u.email,
      roleLabel,
      el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, [
        el("span", {
          className: u.is_active ? "staff-chip staff-chip--success" : "staff-chip staff-chip--danger",
          textContent: u.is_active ? "Active" : "Inactive"
        }),
        locked ? el("span", { className: "staff-chip staff-chip--flame", textContent: "Locked" }) : null
      ]),
      u.last_login_at ? formatTimestamp(u.last_login_at) : "Never"
    ];
  });

  const priceRows = priceLogs.map((p) => [
    formatTimestamp(p.created_at),
    el("span", { className: "staff-mono", textContent: p.menu_item_id }),
    p.variant_key || "Base",
    el("span", { className: "staff-mono", textContent: p.old_price_php !== null && p.old_price_php !== undefined ? formatPeso(p.old_price_php) : "—" }),
    el("span", { className: "staff-mono", textContent: p.new_price_php !== null && p.new_price_php !== undefined ? formatPeso(p.new_price_php) : "Base" }),
    p.reason || "—"
  ]);

  const auditRows = auditLogs.map((a) => [
    formatTimestamp(a.created_at),
    el("span", { className: "staff-chip", textContent: a.event_type }),
    a.actor_role || "system",
    `${a.entity_type}${a.entity_id ? ` #${a.entity_id}` : ""}`,
    el("span", { className: "staff-muted", textContent: formatDetailsSummary(a.details) })
  ]);

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("div", { className: "staff-card__head" }, [
        el("div", {}, [
          el("h2", { className: "staff-card__title", textContent: "Branch Staff Roster" }),
          el("p", { className: "staff-muted", textContent: `${users.length} personnel assigned to ${state.user.branchName || state.user.branchId}.` })
        ]),
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--secondary",
          textContent: "Refresh",
          onClick: () => loadActiveTab()
        })
      ]),
      buildTable(["Username", "Full Name", "Email", "Role", "Status", "Last Sign In"], staffRows, "No branch staff found.")
    ])
  );

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Branch Price Change Logs" }),
      buildTable(["Timestamp", "Menu Item", "Variant", "Old Price", "New Price", "Reason"], priceRows, "No branch price changes recorded.")
    ])
  );

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Branch Audit Logs" }),
      buildTable(["Timestamp", "Event", "Actor Role", "Entity", "Details"], auditRows, "No branch audit events recorded.")
    ])
  );
}

async function loadActiveTab() {
  const panel = document.getElementById("staff-panel");
  if (!panel) return;
  panel.textContent = "";
  panel.style.display = "grid";
  panel.style.gap = "20px";

  panel.appendChild(
    el("section", { className: "staff-card" }, [
      el("p", { className: "staff-muted", textContent: "Loading branch workspace data..." })
    ])
  );

  try {
    const container = el("div", { style: { display: "grid", gap: "20px" } });
    if (state.activeTab === "overview") await renderOverviewTab(container);
    else if (state.activeTab === "approvals") await renderApprovalsTab(container);
    else if (state.activeTab === "orders") await renderOrdersTab(container);
    else if (state.activeTab === "menu") await renderMenuTab(container);
    else if (state.activeTab === "discounts") await renderDiscountsTab(container);
    else if (state.activeTab === "audit") await renderAuditTab(container);

    panel.textContent = "";
    panel.appendChild(container);
  } catch (err) {
    panel.textContent = "";
    panel.appendChild(
      el("section", { className: "staff-card" }, [
        el("div", { className: "staff-alert", textContent: err.message || "Failed to load branch workspace section." }),
        el("div", {}, [
          el("button", {
            type: "button",
            className: "staff-btn",
            textContent: "Retry",
            onClick: () => loadActiveTab()
          })
        ])
      ])
    );
  }
}

async function boot() {
  const user = await initStaffWorkspace("branch_manager");
  if (!user) return;
  state.user = user;
  renderTabs();
  await loadActiveTab();
}

boot();
