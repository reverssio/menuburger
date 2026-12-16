import {
  formatPeso,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  STAFF_ROLES
} from "/shared/config.js";
import { ORDER_STATUS_LABELS, getNextStatusForOrder } from "/shared/statusFlow.js";
import { validatePasswordPolicy } from "/shared/validation.js";
import { staffApi } from "/scripts/staff/staff-api.js";
import { renderStaffFeedbackTab } from "/scripts/staff/staff-feedback-panel.js";
import {
  buildLockedSettlementModalBody,
  buildOrderSettledRow,
  formatCustomerName,
  formatTimestamp,
  initStaffWorkspace,
  showStaffModal
} from "/scripts/staff/staff-shell.js";

const TABS = [
  { id: "overview", label: "Overview & Reports" },
  { id: "employees", label: "Employees" },
  { id: "branches", label: "Branches" },
  { id: "menu", label: "Menu & Prices" },
  { id: "discounts", label: "Discounts" },
  { id: "approvals", label: "Approvals" },
  { id: "orders", label: "Orders" },
  { id: "feedback", label: "Feedback" },
  { id: "logs", label: "Audit & Price Logs" }
];

const state = {
  user: null,
  activeTab: "overview",
  branches: [],
  overviewBranchFilter: "",
  menuCategoryFilter: "all",
  menuSearch: "",
  menuSelectedBranch: "",
  ordersBranchFilter: "",
  ordersStatusFilter: "all",
  ordersTypeFilter: "all",
  feedbackFilters: {
    branchId: "",
    rating: "",
    orderType: "",
    triageStatus: "",
    dateFrom: "",
    dateTo: ""
  }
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

function branchNameById(branchId, branchesList = state.branches) {
  if (!branchId) return "Chain-Wide";
  const found = branchesList.find((b) => b.id === branchId);
  return found ? found.name : branchId;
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
  if (!details || typeof details !== "object") return "";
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
    staffApi.getReportSummary(state.overviewBranchFilter),
    staffApi.getBranches()
  ]);
  state.branches = branchesRes.branches || report.branches || [];
  const totals = report.totals || {};
  const byOrderType = report.byOrderType || {};
  const byPayment = report.byPayment || {};
  const byBranch = report.byBranch || [];
  const proc = report.procurement || {};

  const filterSelect = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter reports by branch",
      style: { inlineSize: "auto", minInlineSize: "200px" },
      onChange: (e) => {
        state.overviewBranchFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "", textContent: "All Branches (Chain-Wide)", selected: !state.overviewBranchFilter }),
      ...state.branches.map((b) =>
        el("option", { value: b.id, textContent: b.name, selected: state.overviewBranchFilter === b.id })
      )
    ]
  );

  const exportHref = state.overviewBranchFilter
    ? `/api/staff/reports/export.csv?branchId=${encodeURIComponent(state.overviewBranchFilter)}`
    : "/api/staff/reports/export.csv";

  const headControls = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
    filterSelect,
    el("button", {
      type: "button",
      className: "staff-btn staff-btn--secondary",
      textContent: "Refresh",
      onClick: () => loadActiveTab()
    }),
    el("a", {
      href: exportHref,
      download: "menuburger-sales-report.csv",
      className: "staff-btn staff-btn--accent",
      textContent: "Export Sales CSV"
    })
  ]);

  const kpiCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Chain-Wide Performance Overview" }),
        el("p", {
          className: "staff-muted",
          textContent: state.overviewBranchFilter
            ? `Showing operational metrics for ${branchNameById(state.overviewBranchFilter)}.`
            : "Consolidated sales, fulfillment, VAT, and stock health across all MenuBurger branches."
        })
      ]),
      headControls
    ]),
    el("div", { className: "staff-kpi-grid" }, [
      makeKpi("Net Sales", formatPeso(totals.netSalesPhp || 0), `Gross subtotal ${formatPeso(totals.grossSubtotalPhp || 0)}`),
      makeKpi("Completed Revenue", formatPeso(totals.completedRevenuePhp || 0), `${totals.completedOrderCount || 0} completed orders`),
      makeKpi("Active / Total Orders", `${totals.activeOrderCount || 0} / ${totals.orderCount || 0}`, `${totals.cancelledOrderCount || 0} cancelled`),
      makeKpi("Discounts Granted", formatPeso(totals.discountsPhp || 0), `${totals.promoCount || 0} promo code orders`),
      makeKpi("VAT Included (12%)", formatPeso(totals.vatIncludedPhp || 0), "Philippine VAT inclusive"),
      makeKpi("Delivery Fees", formatPeso(totals.deliveryFeesPhp || 0), "Delivery channel fees"),
      makeKpi("Low Stock Alerts", String(report.lowStockCount || 0), "Ingredients at or below reorder level"),
      makeKpi("Procurement Spend", formatPeso(proc.approvedOrReceivedPhp || 0), `${formatPeso(proc.receivedPhp || 0)} received (${proc.totalCount || 0} POs)`)
    ])
  ]);

  const branchRows = byBranch.map((b) => [
    branchNameById(b.branchId),
    String(b.orderCount || 0),
    el("span", { className: "staff-mono", textContent: formatPeso(b.netSalesPhp || 0) }),
    el("span", { className: "staff-mono", textContent: formatPeso(b.discountsPhp || 0) }),
    el("span", { className: "staff-mono", textContent: formatPeso(b.vatIncludedPhp || 0) })
  ]);

  const branchCard = el("section", { className: "staff-card" }, [
    el("h2", { className: "staff-card__title", textContent: "Branch Breakdown" }),
    buildTable(["Branch", "Active Orders", "Net Sales", "Discounts", "VAT Included"], branchRows, "No active branch orders recorded yet.")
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
      el("h2", { className: "staff-card__title", textContent: "Fulfillment Channel Split" }),
      el("p", { className: "staff-muted", textContent: "MenuBurger fulfills Delivery and Pick-up orders." }),
      buildTable(["Order Type", "Orders", "Revenue"], channelRows)
    ]),
    el("section", { className: "staff-card" }, [
      el("h2", { className: "staff-card__title", textContent: "Payment Method Split" }),
      el("p", { className: "staff-muted", textContent: "Delivery uses Cash; Pick-up uses Pay at the Counter." }),
      buildTable(["Payment Method", "Orders", "Revenue"], paymentRows)
    ])
  ]);

  panel.appendChild(kpiCard);
  panel.appendChild(branchCard);
  panel.appendChild(splitsGrid);
}

function openEditUserModal(u, roles, branches) {
  const wrap = el("div", { style: { display: "grid", gap: "12px" } });
  const roleSelect = el(
    "select",
    { id: "modal-edit-role", className: "staff-select" },
    Object.values(STAFF_ROLES).map((r) =>
      el("option", { value: r.code, textContent: r.label, selected: r.code === u.role_code })
    )
  );
  const branchSelect = el(
    "select",
    { id: "modal-edit-branch", className: "staff-select" },
    [
      el("option", { value: "", textContent: "Chain-Wide (No Branch)" }),
      ...branches.map((b) =>
        el("option", { value: b.id, textContent: b.name, selected: b.id === u.branch_id })
      )
    ]
  );
  const statusArea = el("div");

  function syncBranchRequirement() {
    const roleMeta = STAFF_ROLES[roleSelect.value];
    const scoped = Boolean(roleMeta?.branchScoped);
    branchSelect.disabled = !scoped;
    if (!scoped) {
      branchSelect.value = "";
    } else if (!branchSelect.value && branches.length) {
      branchSelect.value = branches[0].id;
    }
  }
  roleSelect.addEventListener("change", syncBranchRequirement);
  syncBranchRequirement();

  wrap.appendChild(
    el("p", {
      className: "staff-muted",
      textContent: `Updating access for ${u.full_name} (@${u.username}). Role and branch updates are recorded in the security audit log.`
    })
  );
  wrap.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { htmlFor: "modal-edit-role", textContent: "Role" }),
      roleSelect
    ])
  );
  wrap.appendChild(
    el("div", { className: "staff-field" }, [
      el("label", { htmlFor: "modal-edit-branch", textContent: "Assigned Branch" }),
      branchSelect
    ])
  );
  wrap.appendChild(statusArea);

  showStaffModal({
    title: "Change Role & Branch",
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Save Access",
        className: "staff-btn",
        onClick: async () => {
          statusArea.textContent = "";
          const roleMeta = STAFF_ROLES[roleSelect.value];
          if (roleMeta?.branchScoped && !branchSelect.value) {
            statusArea.appendChild(el("div", { className: "staff-alert", textContent: "Select a branch for this branch-scoped role." }));
            return true;
          }
          try {
            await staffApi.updateUser(u.id, {
              roleCode: roleSelect.value,
              branchId: roleMeta?.branchScoped ? branchSelect.value : null
            });
            showBanner(`Updated role and branch for @${u.username}.`, true);
            await loadActiveTab();
            return false;
          } catch (err) {
            statusArea.appendChild(el("div", { className: "staff-alert", textContent: err.message }));
            return true;
          }
        }
      }
    ]
  });
}

async function renderEmployeesTab(panel) {
  const [usersRes, branchesRes] = await Promise.all([staffApi.getUsers(), staffApi.getBranches()]);
  const users = usersRes.users || [];
  const roles = usersRes.roles || [];
  state.branches = branchesRes.branches || [];

  const rows = users.map((u) => {
    const locked = isUserLocked(u);
    const roleLabel = u.roles?.name || STAFF_ROLES[u.role_code]?.label || u.role_code;
    const branchLabel = u.branches?.name || (STAFF_ROLES[u.role_code]?.branchScoped ? branchNameById(u.branch_id) : "Chain-Wide");
    const statusNodes = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, [
      el("span", {
        className: u.is_active ? "staff-chip staff-chip--success" : "staff-chip staff-chip--danger",
        textContent: u.is_active ? "Active" : "Inactive"
      }),
      locked ? el("span", { className: "staff-chip staff-chip--flame", textContent: "Locked" }) : null,
      !locked && Number(u.failed_login_attempts || 0) > 0
        ? el("span", { className: "staff-chip", textContent: `${u.failed_login_attempts} failed` })
        : null
    ]);

    const actions = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } });

    actions.appendChild(
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
        textContent: "Role / Branch",
        onClick: () => openEditUserModal(u, roles, state.branches)
      })
    );

    const isSelf = state.user && u.id === state.user.id;
    const toggleBtn = el("button", {
      type: "button",
      className: u.is_active ? "staff-btn staff-btn--danger" : "staff-btn staff-btn--accent",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
      disabled: isSelf,
      textContent: u.is_active ? "Deactivate" : "Reactivate",
      onClick: () => {
        const nextActive = !u.is_active;
        showStaffModal({
          title: nextActive ? "Reactivate Staff Account" : "Deactivate Staff Account",
          bodyNode: el("p", {
            className: "staff-muted",
            textContent: nextActive
              ? `Restore sign-in access for ${u.full_name} (@${u.username})?`
              : `Deactivate ${u.full_name} (@${u.username}) and immediately revoke active sessions?`
          }),
          actions: [
            { label: "Cancel", className: "staff-btn staff-btn--secondary" },
            {
              label: nextActive ? "Reactivate" : "Deactivate",
              className: nextActive ? "staff-btn" : "staff-btn staff-btn--danger",
              onClick: async () => {
                try {
                  await staffApi.updateUser(u.id, { isActive: nextActive });
                  showBanner(`Account @${u.username} ${nextActive ? "reactivated" : "deactivated"}.`, true);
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
    actions.appendChild(toggleBtn);

    if (locked || Number(u.failed_login_attempts || 0) > 0) {
      actions.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--accent",
          style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
          textContent: "Unlock",
          onClick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await staffApi.updateUser(u.id, { unlock: true });
              showBanner(`Unlocked account @${u.username} and reset failed login attempts.`, true);
              await loadActiveTab();
            } catch (err) {
              showBanner(err.message, false);
              btn.disabled = false;
            }
          }
        })
      );
    }

    return [
      el("span", { className: "staff-mono", textContent: u.username }),
      u.full_name,
      u.email,
      roleLabel,
      branchLabel,
      statusNodes,
      actions
    ];
  });

  const rosterCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Staff Accounts" }),
        el("p", { className: "staff-muted", textContent: `${users.length} staff accounts across MenuBurger.` })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadActiveTab()
      })
    ]),
    buildTable(["Username", "Full Name", "Email", "Role", "Branch", "Status", "Actions"], rows, "No staff accounts found.")
  ]);

  const usernameInput = el("input", { id: "new-staff-username", className: "staff-input", type: "text", required: true, placeholder: "e.g. cashier_tunasan2" });
  const emailInput = el("input", { id: "new-staff-email", className: "staff-input", type: "email", required: true, placeholder: "staff@menuburger.ph" });
  const fullNameInput = el("input", { id: "new-staff-fullname", className: "staff-input", type: "text", required: true, placeholder: "Full legal name" });
  const roleSelect = el(
    "select",
    { id: "new-staff-role", className: "staff-select" },
    Object.values(STAFF_ROLES).map((r) => el("option", { value: r.code, textContent: r.label }))
  );
  const branchSelect = el(
    "select",
    { id: "new-staff-branch", className: "staff-select" },
    [
      el("option", { value: "", textContent: "Chain-Wide (Not Branch-Scoped)" }),
      ...state.branches.map((b) => el("option", { value: b.id, textContent: b.name }))
    ]
  );
  const pwInput = el("input", {
    id: "new-staff-password",
    className: "staff-input",
    type: "password",
    autocomplete: "new-password",
    required: true,
    placeholder: "Min 12 chars, upper/lower/number/symbol"
  });
  const pwPolicyStatus = el("p", {
    className: "staff-muted",
    textContent: "Password policy: 12+ characters with uppercase, lowercase, number, and symbol (no spaces)."
  });
  const submitBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Create Staff Account" });

  function syncNewBranchState() {
    const meta = STAFF_ROLES[roleSelect.value];
    const scoped = Boolean(meta?.branchScoped);
    branchSelect.disabled = !scoped;
    branchSelect.required = scoped;
    if (!scoped) {
      branchSelect.value = "";
    } else if (!branchSelect.value && state.branches.length) {
      branchSelect.value = state.branches[0].id;
    }
  }
  roleSelect.addEventListener("change", syncNewBranchState);
  syncNewBranchState();

  pwInput.addEventListener("input", () => {
    const val = pwInput.value;
    if (!val) {
      pwPolicyStatus.className = "staff-muted";
      pwPolicyStatus.textContent = "Password policy: 12+ characters with uppercase, lowercase, number, and symbol (no spaces).";
      return;
    }
    const res = validatePasswordPolicy(val);
    if (res.valid) {
      pwPolicyStatus.className = "staff-alert staff-alert--ok";
      pwPolicyStatus.textContent = "Password meets MenuBurger 12-character complexity policy.";
    } else {
      pwPolicyStatus.className = "staff-alert";
      pwPolicyStatus.textContent = res.error;
    }
  });

  const createForm = el(
    "form",
    {
      style: { display: "grid", gap: "14px" },
      onSubmit: async (e) => {
        e.preventDefault();
        const roleMeta = STAFF_ROLES[roleSelect.value];
        const pwCheck = validatePasswordPolicy(pwInput.value);
        if (!pwCheck.valid) {
          showBanner(pwCheck.error, false);
          return;
        }
        if (roleMeta?.branchScoped && !branchSelect.value) {
          showBanner("Select a branch for this branch-scoped role.", false);
          return;
        }
        submitBtn.disabled = true;
        try {
          await staffApi.createUser({
            username: usernameInput.value.trim(),
            email: emailInput.value.trim(),
            fullName: fullNameInput.value.trim(),
            roleCode: roleSelect.value,
            branchId: roleMeta?.branchScoped ? branchSelect.value : null,
            password: pwInput.value
          });
          showBanner(`Created staff account @${usernameInput.value.trim()}.`, true);
          await loadActiveTab();
        } catch (err) {
          showBanner(err.message, false);
          submitBtn.disabled = false;
        }
      }
    },
    [
      el("div", { className: "staff-form-grid" }, [
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-username", textContent: "Username" }), usernameInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-email", textContent: "Email" }), emailInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-fullname", textContent: "Full Name" }), fullNameInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-role", textContent: "Role" }), roleSelect]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-branch", textContent: "Branch (Branch-Scoped Roles)" }), branchSelect]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "new-staff-password", textContent: "Initial Password" }), pwInput])
      ]),
      pwPolicyStatus,
      el("div", {}, [submitBtn])
    ]
  );

  const createCard = el("section", { className: "staff-card" }, [
    el("h2", { className: "staff-card__title", textContent: "Create Staff Account" }),
    createForm
  ]);

  panel.appendChild(createCard);
  panel.appendChild(rosterCard);
}

async function renderBranchesTab(panel) {
  const res = await staffApi.getBranches();
  state.branches = res.branches || [];

  const headerCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Branch Directory & Delivery Fees" }),
        el("p", { className: "staff-muted", textContent: "Manage branch street address, contact phone number, and delivery fee in Philippine Pesos." })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadActiveTab()
      })
    ])
  ]);
  panel.appendChild(headerCard);

  for (const b of state.branches) {
    const addrId = `branch-addr-${b.id}`;
    const phoneId = `branch-phone-${b.id}`;
    const feeId = `branch-fee-${b.id}`;
    const addrInput = el("input", { id: addrId, className: "staff-input", type: "text", required: true, value: b.address || "" });
    const phoneInput = el("input", { id: phoneId, className: "staff-input", type: "text", value: b.phone || "" });
    const feeInput = el("input", { id: feeId, className: "staff-input", type: "number", min: "0", max: "500", step: "1", required: true, value: String(b.delivery_fee_php ?? 0) });
    const saveBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Save Branch" });

    const form = el(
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
            await staffApi.updateBranch(b.id, {
              address: addrInput.value.trim(),
              phone: phoneInput.value.trim(),
              delivery_fee_php: fee
            });
            showBanner(`Updated ${b.name} details.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            saveBtn.disabled = false;
          }
        }
      },
      [
        el("div", { className: "staff-field" }, [el("label", { htmlFor: addrId, textContent: "Address" }), addrInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: phoneId, textContent: "Phone Number" }), phoneInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: feeId, textContent: "Delivery Fee (PHP)" }), feeInput]),
        el("div", { className: "staff-field" }, [saveBtn])
      ]
    );

    const card = el("section", { className: "staff-card" }, [
      el("div", { className: "staff-card__head" }, [
        el("div", {}, [
          el("h3", { className: "staff-card__title", textContent: b.name }),
          el("span", { className: "staff-mono staff-muted", textContent: `Branch ID: ${b.id}` })
        ]),
        el("span", {
          className: b.is_active ? "staff-chip staff-chip--success" : "staff-chip staff-chip--danger",
          textContent: b.is_active ? "Active" : "Inactive"
        })
      ]),
      form
    ]);
    panel.appendChild(card);
  }
}

async function renderMenuTab(panel) {
  const [menuRes, branchesRes] = await Promise.all([staffApi.getMenu(), staffApi.getBranches()]);
  const categories = menuRes.categories || [];
  const items = menuRes.items || [];
  const variants = menuRes.variants || [];
  const branchMenuItems = menuRes.branchMenuItems || [];
  state.branches = branchesRes.branches || [];
  if (!state.menuSelectedBranch && state.branches.length) {
    state.menuSelectedBranch = state.branches[0].id;
  }

  const catMap = Object.fromEntries(categories.map((c) => [c.id, c.label]));
  const variantsByItem = {};
  for (const v of variants) {
    if (!variantsByItem[v.menu_item_id]) variantsByItem[v.menu_item_id] = [];
    variantsByItem[v.menu_item_id].push(v);
  }

  const auditNote = el("div", { className: "staff-alert staff-alert--ok" }, [
    el("span", {
      textContent: "Price Governance: Every base price, variant price, and branch override price update is automatically recorded in the Price Change Audit log."
    })
  ]);
  panel.appendChild(auditNote);

  const catFilterSelect = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter menu items by category",
      style: { inlineSize: "auto", minInlineSize: "180px" },
      onChange: (e) => {
        state.menuCategoryFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "all", textContent: "All Categories", selected: state.menuCategoryFilter === "all" }),
      ...categories.map((c) =>
        el("option", { value: c.id, textContent: c.label, selected: state.menuCategoryFilter === c.id })
      )
    ]
  );

  const searchInput = el("input", {
    className: "staff-input",
    type: "search",
    placeholder: "Filter by name or code...",
    value: state.menuSearch,
    style: { inlineSize: "auto", minInlineSize: "220px" }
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

  const baseRows = filteredItems.map((item) => {
    const itemVars = variantsByItem[item.id] || [];
    const priceInput = el("input", {
      className: "staff-input",
      type: "number",
      min: "0",
      step: "1",
      style: { inlineSize: "104px", minBlockSize: "38px", paddingInline: "10px" },
      value: item.base_price_php !== null && item.base_price_php !== undefined ? String(item.base_price_php) : "",
      placeholder: itemVars.length ? "Variants" : "0",
      disabled: itemVars.length > 0 && item.base_price_php === null
    });

    const activeCb = el("input", { type: "checkbox", checked: Boolean(item.is_active) });
    const featCb = el("input", { type: "checkbox", checked: Boolean(item.is_featured) });
    const newCb = el("input", { type: "checkbox", checked: Boolean(item.is_new) });

    const flagsWrap = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
      el("label", { style: { display: "inline-flex", gap: "5px", alignItems: "center", fontWeight: "700", fontSize: "0.82rem" } }, [activeCb, "Active"]),
      el("label", { style: { display: "inline-flex", gap: "5px", alignItems: "center", fontWeight: "700", fontSize: "0.82rem" } }, [featCb, "Featured"]),
      el("label", { style: { display: "inline-flex", gap: "5px", alignItems: "center", fontWeight: "700", fontSize: "0.82rem" } }, [newCb, "New"])
    ]);

    const saveBtn = el("button", {
      type: "button",
      className: "staff-btn",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
      textContent: "Save",
      onClick: async () => {
        saveBtn.disabled = true;
        try {
          const payload = {
            is_active: activeCb.checked,
            is_featured: featCb.checked,
            is_new: newCb.checked
          };
          if (!priceInput.disabled && priceInput.value !== "") {
            payload.base_price_php = Number.parseInt(priceInput.value, 10);
          }
          await staffApi.updateMenuItem(item.id, payload);
          showBanner(`Saved ${item.name}.`, true);
          await loadActiveTab();
        } catch (err) {
          showBanner(err.message, false);
          saveBtn.disabled = false;
        }
      }
    });

    const variantCell = el("div", { style: { display: "grid", gap: "6px" } });
    if (itemVars.length) {
      for (const v of itemVars) {
        const vInput = el("input", {
          className: "staff-input",
          type: "number",
          min: "0",
          step: "1",
          style: { inlineSize: "90px", minBlockSize: "34px", paddingInline: "8px", fontSize: "0.88rem" },
          value: String(v.price_php ?? 0)
        });
        const vBtn = el("button", {
          type: "button",
          className: "staff-btn staff-btn--accent",
          style: { minBlockSize: "34px", paddingInline: "10px", fontSize: "0.75rem" },
          textContent: `Save ${v.label}`,
          onClick: async () => {
            vBtn.disabled = true;
            try {
              await staffApi.updateVariant(v.id, { price_php: Number.parseInt(vInput.value, 10) });
              showBanner(`Updated ${item.name} (${v.label}) price.`, true);
              await loadActiveTab();
            } catch (err) {
              showBanner(err.message, false);
              vBtn.disabled = false;
            }
          }
        });
        variantCell.appendChild(
          el("div", { style: { display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" } }, [
            el("span", { className: "staff-chip", textContent: v.label }),
            vInput,
            vBtn
          ])
        );
      }
    } else {
      variantCell.appendChild(el("span", { className: "staff-muted", textContent: "—" }));
    }

    return [
      el("div", {}, [
        el("div", { style: { fontWeight: "800" }, textContent: item.name }),
        el("span", { className: "staff-mono staff-muted", textContent: `${item.code} · ${catMap[item.category_id] || item.category_id}` })
      ]),
      priceInput,
      variantCell,
      flagsWrap,
      saveBtn
    ];
  });

  const baseCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Master Menu Catalog & Variants" }),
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
    buildTable(["Item", "Base Price (PHP)", "Variant Prices", "Catalog Flags", "Action"], baseRows, "No menu items match the filter.")
  ]);

  const branchSelect = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Select branch for availability and price override",
      style: { inlineSize: "auto", minInlineSize: "220px" },
      onChange: (e) => {
        state.menuSelectedBranch = e.target.value;
        loadActiveTab();
      }
    },
    state.branches.map((b) =>
      el("option", { value: b.id, textContent: b.name, selected: b.id === state.menuSelectedBranch })
    )
  );

  const bmiMap = {};
  for (const row of branchMenuItems) {
    if (row.branch_id === state.menuSelectedBranch) {
      bmiMap[row.menu_item_id] = row;
    }
  }

  const branchItemRows = filteredItems.map((item) => {
    const bmi = bmiMap[item.id] || { is_available: true, is_sold_out: false, price_override_php: null };
    const hasVariants = (variantsByItem[item.id] || []).length > 0;
    const availCb = el("input", { type: "checkbox", checked: Boolean(bmi.is_available) });
    const soldCb = el("input", { type: "checkbox", checked: Boolean(bmi.is_sold_out) });
    const overrideInput = hasVariants
      ? null
      : el("input", {
          className: "staff-input",
          type: "number",
          min: "0",
          step: "1",
          placeholder: "Base price",
          style: { inlineSize: "120px", minBlockSize: "38px", paddingInline: "10px" },
          value: bmi.price_override_php !== null && bmi.price_override_php !== undefined ? String(bmi.price_override_php) : ""
        });

    const saveBtn = el("button", {
      type: "button",
      className: "staff-btn",
      style: { minBlockSize: "36px", paddingInline: "12px", fontSize: "0.78rem" },
      textContent: "Update",
      onClick: async () => {
        saveBtn.disabled = true;
        try {
          const payload = {
            branchId: state.menuSelectedBranch,
            menuItemId: item.id,
            is_available: availCb.checked,
            is_sold_out: soldCb.checked
          };
          if (!hasVariants && overrideInput) {
            payload.price_override_php = overrideInput.value.trim() === "" ? null : Number.parseInt(overrideInput.value, 10);
          }
          await staffApi.updateBranchItem(payload);
          showBanner(`Updated ${item.name} for ${branchNameById(state.menuSelectedBranch)}.`, true);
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
        el("span", { className: "staff-mono staff-muted", textContent: item.code })
      ]),
      el("span", { className: "staff-mono", textContent: baseDisplay }),
      el("label", { style: { display: "inline-flex", gap: "6px", alignItems: "center", fontWeight: "700" } }, [availCb, "Available"]),
      el("label", { style: { display: "inline-flex", gap: "6px", alignItems: "center", fontWeight: "700" } }, [soldCb, "Sold Out"]),
      hasVariants ? el("span", { className: "staff-muted", textContent: "Priced by variant" }) : overrideInput,
      saveBtn
    ];
  });

  const branchMenuCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Per-Branch Availability & Price Overrides" }),
        el("p", { className: "staff-muted", textContent: "Control item availability, sold-out flags, and optional branch override prices." })
      ]),
      branchSelect
    ]),
    buildTable(
      ["Item", "Base Price", "Available", "Sold Out", "Override Price (PHP)", "Action"],
      branchItemRows,
      "No branch menu items available."
    )
  ]);

  panel.appendChild(baseCard);
  panel.appendChild(branchMenuCard);
}

async function renderDiscountsTab(panel) {
  const [discRes, branchesRes] = await Promise.all([staffApi.getDiscounts(), staffApi.getBranches()]);
  const discounts = discRes.discounts || [];
  state.branches = branchesRes.branches || [];

  const codeInput = el("input", { id: "promo-code", className: "staff-input", type: "text", required: true, placeholder: "e.g. BURGER20" });
  const labelInput = el("input", { id: "promo-label", className: "staff-input", type: "text", required: true, placeholder: "20% Off Promo" });
  const typeSelect = el("select", { id: "promo-type", className: "staff-select" }, [
    el("option", { value: "percent", textContent: "Percent (%)" }),
    el("option", { value: "fixed", textContent: "Fixed Amount (PHP)" })
  ]);
  const valInput = el("input", { id: "promo-value", className: "staff-input", type: "number", min: "1", step: "1", required: true, placeholder: "10" });
  const minInput = el("input", { id: "promo-min", className: "staff-input", type: "number", min: "0", step: "1", value: "0" });
  const branchSelect = el("select", { id: "promo-branch", className: "staff-select" }, [
    el("option", { value: "", textContent: "All Branches (Chain-Wide)" }),
    ...state.branches.map((b) => el("option", { value: b.id, textContent: b.name }))
  ]);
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
  const createBtn = el("button", { type: "submit", className: "staff-btn", textContent: "Create Promo" });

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
            branch_id: branchSelect.value || null
          });
          showBanner(`Created promo code ${codeInput.value.trim().toUpperCase()}.`, true);
          await loadActiveTab();
        } catch (err) {
          showBanner(err.message, false);
          createBtn.disabled = false;
        }
      }
    },
    [
      el("div", { className: "staff-form-grid" }, [
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-code", textContent: "Promo Code" }), codeInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-label", textContent: "Label" }), labelInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-type", textContent: "Discount Type" }), typeSelect]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-value", textContent: "Value" }), valInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-min", textContent: "Min Spend (PHP)" }), minInput]),
        el("div", { className: "staff-field" }, [el("label", { htmlFor: "promo-branch", textContent: "Branch Scope" }), branchSelect])
      ]),
      previewLine,
      el("div", {}, [createBtn])
    ]
  );

  const createCard = el("section", { className: "staff-card" }, [
    el("h2", { className: "staff-card__title", textContent: "Create Promo Discount" }),
    createForm
  ]);

  const rows = discounts.map((d) => {
    const valDisplay = d.discount_type === "fixed" ? formatPeso(d.discount_value) : `${d.discount_value}%`;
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
          title: "Delete Promo Code",
          bodyNode: el("p", {
            className: "staff-muted",
            textContent: `Permanently delete promo code ${d.code} (${d.label})?`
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

    return [
      el("span", { className: "staff-mono", style: { fontWeight: "800" }, textContent: d.code }),
      d.label,
      el("span", { className: "staff-mono", textContent: valDisplay }),
      el("span", { className: "staff-mono", textContent: formatPeso(d.min_spend_php || 0) }),
      branchNameById(d.branch_id),
      el("span", {
        className: d.is_active ? "staff-chip staff-chip--success" : "staff-chip",
        textContent: d.is_active ? "Active" : "Inactive"
      }),
      el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, [toggleBtn, delBtn])
    ];
  });

  const listCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("h2", { className: "staff-card__title", textContent: "Active & Inactive Promo Codes" }),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadActiveTab()
      })
    ]),
    buildTable(["Code", "Label", "Discount", "Min Spend", "Scope", "Status", "Actions"], rows, "No promo codes configured.")
  ]);

  panel.appendChild(createCard);
  panel.appendChild(listCard);
}

async function renderApprovalsTab(panel) {
  const [invRes, branchesRes] = await Promise.all([staffApi.getInventory(), staffApi.getBranches()]);
  state.branches = branchesRes.branches || [];
  const adjustments = invRes.adjustments || [];
  const pending = adjustments.filter((a) => a.status === "pending_approval");
  const reviewed = adjustments.filter((a) => a.status !== "pending_approval");

  const pendingCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Pending Large Inventory Adjustments" }),
        el("p", {
          className: "staff-muted",
          textContent: `${pending.length} adjustment request${pending.length === 1 ? "" : "s"} awaiting approval.`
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
    pendingCard.appendChild(el("p", { className: "staff-muted", textContent: "No large inventory adjustments are currently pending review." }));
  } else {
    const grid = el("div", { className: "staff-queue-grid" });
    for (const adj of pending) {
      const notesInput = el("input", {
        className: "staff-input",
        type: "text",
        placeholder: "Review notes (optional)",
        "aria-label": `Review notes for adjustment ${adj.id}`
      });
      const ingLabel = adj.ingredients?.name ? `${adj.ingredients.name} (${adj.ingredients.sku || adj.ingredient_id})` : adj.ingredient_id;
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
            el("span", { className: "staff-chip staff-chip--flame", textContent: branchNameById(adj.branch_id) })
          ]),
          el("div", {}, [
            el("div", { style: { fontWeight: "800" }, textContent: ingLabel }),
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

  const historyRows = reviewed.map((a) => {
    const unit = a.ingredients?.unit || "";
    const delta = `${Number(a.delta_qty) > 0 ? "+" : ""}${a.delta_qty} ${unit}`.trim();
    const chipClass = a.status === "approved" ? "staff-chip staff-chip--success" : "staff-chip staff-chip--danger";
    return [
      `#${a.id}`,
      branchNameById(a.branch_id),
      a.ingredients?.name || a.ingredient_id,
      el("span", { className: "staff-mono", textContent: delta }),
      a.reason,
      el("span", { className: chipClass, textContent: a.status }),
      a.review_notes || "—",
      formatTimestamp(a.reviewed_at || a.created_at)
    ];
  });

  const historyCard = el("section", { className: "staff-card" }, [
    el("h2", { className: "staff-card__title", textContent: "Adjustment Review History" }),
    buildTable(["ID", "Branch", "Ingredient", "Delta", "Reason", "Status", "Review Notes", "Timestamp"], historyRows, "No reviewed adjustments yet.")
  ]);

  panel.appendChild(pendingCard);
  panel.appendChild(historyCard);
}

function openCancelOrderModal(order) {
  const wrap = el("div", { style: { display: "grid", gap: "10px" } });
  const reasonArea = el("textarea", {
    id: "cancel-order-reason",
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
      el("label", { htmlFor: "cancel-order-reason", textContent: "Cancellation Reason (Required)" }),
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
  const { wrap, errorBox, lockedTendered, changeDue } = buildLockedSettlementModalBody(order, "admin-locked-tender");

  showStaffModal({
    title: `Complete & Settle ${order.order_number}`,
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
        label: "Complete & Settle",
        className: "staff-btn staff-btn--accent",
        onClick: async () => {
          errorBox.textContent = "";
          try {
            await staffApi.advanceOrder(order.id, {
              nextStatus: "completed",
              note: "Settled and handed off",
              amountTenderedPhp: lockedTendered
            });
            showBanner(
              `Order ${order.order_number} settled (${formatPeso(lockedTendered)} tendered, ${formatPeso(changeDue)} change).`,
              true
            );
            await loadActiveTab();
            return false;
          } catch (err) {
            errorBox.appendChild(el("div", { className: "staff-alert", textContent: err.message }));
            return true;
          }
        }
      }
    ]
  });
}

async function renderOrdersTab(panel) {
  const qsParts = [];
  if (state.ordersBranchFilter) qsParts.push(`branchId=${encodeURIComponent(state.ordersBranchFilter)}`);
  if (state.ordersStatusFilter !== "all" && state.ordersStatusFilter !== "active") {
    qsParts.push(`status=${encodeURIComponent(state.ordersStatusFilter)}`);
  }
  if (state.ordersTypeFilter !== "all") {
    qsParts.push(`orderType=${encodeURIComponent(state.ordersTypeFilter)}`);
  }

  const [ordersRes, branchesRes] = await Promise.all([
    staffApi.getOrders(qsParts.join("&")),
    staffApi.getBranches()
  ]);
  state.branches = branchesRes.branches || [];
  let orders = ordersRes.orders || [];
  if (state.ordersStatusFilter === "active") {
    orders = orders.filter((o) => o.status !== "completed" && o.status !== "cancelled");
  }

  const branchFilter = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter orders by branch",
      style: { inlineSize: "auto", minInlineSize: "170px" },
      onChange: (e) => {
        state.ordersBranchFilter = e.target.value;
        loadActiveTab();
      }
    },
    [
      el("option", { value: "", textContent: "All Branches", selected: !state.ordersBranchFilter }),
      ...state.branches.map((b) => el("option", { value: b.id, textContent: b.name, selected: state.ordersBranchFilter === b.id }))
    ]
  );

  const statusFilter = el(
    "select",
    {
      className: "staff-select",
      "aria-label": "Filter orders by status",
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
      "aria-label": "Filter orders by fulfillment channel",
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

  const headerCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Chain-Wide Orders" }),
        el("p", { className: "staff-muted", textContent: `${orders.length} order${orders.length === 1 ? "" : "s"} matching filters.` })
      ]),
      el("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" } }, [
        branchFilter,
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
  ]);
  panel.appendChild(headerCard);

  if (!orders.length) {
    panel.appendChild(
      el("section", { className: "staff-card" }, [
        el("p", { className: "staff-muted", textContent: "No orders found for the current filters." })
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
            showBanner(`Order ${order.order_number} moved to ${ORDER_STATUS_LABELS[nextStatus] || nextStatus}.`, true);
            await loadActiveTab();
          } catch (err) {
            showBanner(err.message, false);
            advBtn.disabled = false;
          }
        }
      });
      actions.appendChild(advBtn);
    }

    if (order.status === "placed") {
      actions.appendChild(
        el("button", {
          type: "button",
          className: "staff-btn staff-btn--danger",
          textContent: "Cancel Order",
          onClick: () => openCancelOrderModal(order)
        })
      );
    }

    const ticket = el("article", { className: order.status === "placed" ? "staff-ticket staff-ticket--urgent" : "staff-ticket" }, [
      el("div", { className: "staff-ticket__head" }, [
        el("div", {}, [
          el("div", { className: "staff-ticket__num", textContent: order.order_number }),
          el("span", { className: "staff-muted", textContent: `${branchNameById(order.branch_id)} · ${formatTimestamp(order.created_at)}` })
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
        el("div", { style: { fontWeight: "800" }, textContent: `${formatCustomerName(order.customer_name)} · ${order.customer_mobile}` }),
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
      buildOrderSettledRow(order),
      actions.childNodes.length ? actions : null
    ]);

    grid.appendChild(ticket);
  }
  panel.appendChild(grid);
}

async function renderLogsTab(panel) {
  const [priceRes, auditRes, branchesRes, backupRes] = await Promise.all([
    staffApi.getPriceLogs(),
    staffApi.getAuditLogs(),
    staffApi.getBranches(),
    staffApi.getBackupRuns().catch(() => ({ runs: [], policy: null }))
  ]);
  state.branches = branchesRes.branches || [];
  const priceLogs = priceRes.logs || [];
  const auditLogs = auditRes.logs || [];
  const backupRuns = backupRes.runs || [];
  const backupPolicy = backupRes.policy || {};

  const latestVerified = backupRuns.find((r) => r.restore_verified);
  const latestRun = backupRuns.find((r) => r.status !== "failed") || backupRuns[0] || null;
  const backupSummaryGrid = el("div", { className: "staff-kpi-grid" }, [
    el("div", { className: "staff-kpi" }, [
      el("span", { className: "staff-kpi__label", textContent: "Latest Encrypted Backup" }),
      el("span", {
        className: "staff-kpi__value",
        style: { fontSize: "1rem" },
        textContent: latestRun ? `${String(latestRun.backup_type || "full").toUpperCase()} · ${latestRun.total_rows} rows` : "None recorded"
      })
    ]),
    el("div", { className: "staff-kpi" }, [
      el("span", { className: "staff-kpi__label", textContent: "Last Verified Restore Drill" }),
      el("span", {
        className: "staff-kpi__value",
        style: { fontSize: "1rem" },
        textContent: latestVerified ? `${latestVerified.restore_verified_rows ?? latestVerified.total_rows} rows verified` : "Pending drill"
      })
    ]),
    el("div", { className: "staff-kpi" }, [
      el("span", { className: "staff-kpi__label", textContent: "RPO / RTO Target" }),
      el("span", {
        className: "staff-kpi__value",
        style: { fontSize: "1rem" },
        textContent: "24h RPO · <30m RTO"
      })
    ])
  ]);

  const backupRows = backupRuns.map((run) => [
    formatTimestamp(run.created_at),
    el("span", { className: "staff-chip", textContent: String(run.backup_type || "").toUpperCase() }),
    el("span", { className: "staff-mono", textContent: `${run.table_count} tables / ${run.total_rows} rows` }),
    el("span", { className: "staff-mono", textContent: String(run.bundle_sha256 || "").slice(0, 14) }),
    el("span", { className: "staff-mono", style: { whiteSpace: "nowrap" }, textContent: run.encryption_alg || "aes-256-gcm" }),
    run.status === "failed"
      ? el("span", { className: "staff-chip staff-chip--danger", style: { whiteSpace: "nowrap" }, textContent: "Failed" })
      : run.restore_verified
        ? el("span", { className: "staff-chip staff-chip--success", style: { whiteSpace: "nowrap" }, textContent: `Verified (${run.restore_verified_rows ?? run.total_rows} rows)` })
        : el("span", { className: "staff-chip staff-chip--gold", style: { whiteSpace: "nowrap" }, textContent: "Snapshot Only" }),
    el("span", { className: "staff-muted", textContent: run.notes || "—" })
  ]);

  const backupCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Backup & Recovery Status (Read-Only)" }),
        el("p", {
          className: "staff-muted",
          textContent: `${backupPolicy.schedule || "Daily incremental and weekly full encrypted backups"}. ${backupPolicy.retention || "14 daily incrementals and 8 weekly full snapshots"}.`
        })
      ]),
      el("button", {
        type: "button",
        className: "staff-btn staff-btn--secondary",
        textContent: "Refresh",
        onClick: () => loadActiveTab()
      })
    ]),
    backupSummaryGrid,
    el("div", { className: "staff-alert staff-alert--ok", style: { marginBlockEnd: "14px" } }, [
      el("span", {
        textContent:
          "Backups are encrypted with AES-256-GCM and kept in an operator vault outside the web server and Supabase. Restores run only from the operator CLI with the offline encryption key so a compromised browser session cannot wipe or overwrite production data."
      })
    ]),
    buildTable(
      ["Timestamp", "Type", "Coverage", "SHA-256 Prefix", "Cipher", "Restore Drill", "Notes"],
      backupRows,
      "No encrypted backup runs recorded yet."
    )
  ]);

  const priceRows = priceLogs.map((p) => [
    formatTimestamp(p.created_at),
    el("span", { className: "staff-mono", textContent: p.menu_item_id }),
    p.variant_key || "Base",
    p.branch_id ? branchNameById(p.branch_id) : "Chain Base",
    el("span", { className: "staff-mono", textContent: p.old_price_php !== null && p.old_price_php !== undefined ? formatPeso(p.old_price_php) : "—" }),
    el("span", { className: "staff-mono", textContent: p.new_price_php !== null && p.new_price_php !== undefined ? formatPeso(p.new_price_php) : "Base" }),
    p.reason || "—"
  ]);

  const auditRows = auditLogs.map((a) => [
    formatTimestamp(a.created_at),
    el("span", { className: "staff-chip", textContent: a.event_type }),
    a.actor_role || "system",
    a.branch_id ? branchNameById(a.branch_id) : "Chain-Wide",
    `${a.entity_type}${a.entity_id ? ` #${a.entity_id}` : ""}`,
    el("span", { className: "staff-muted", textContent: formatDetailsSummary(a.details) })
  ]);

  const priceCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Price Change Audit Log" }),
        el("p", { className: "staff-muted", textContent: `Showing latest ${priceLogs.length} automated price change entries.` })
      ])
    ]),
    buildTable(["Timestamp", "Menu Item", "Variant", "Scope", "Old Price", "New Price", "Reason"], priceRows, "No price changes logged yet.")
  ]);

  const auditCard = el("section", { className: "staff-card" }, [
    el("div", { className: "staff-card__head" }, [
      el("div", {}, [
        el("h2", { className: "staff-card__title", textContent: "Security & Operations Audit Log" }),
        el("p", { className: "staff-muted", textContent: `Showing latest ${auditLogs.length} system audit entries.` })
      ])
    ]),
    buildTable(["Timestamp", "Event", "Actor Role", "Branch", "Entity", "Details"], auditRows, "No audit events recorded yet.")
  ]);

  panel.appendChild(backupCard);
  panel.appendChild(priceCard);
  panel.appendChild(auditCard);
}

async function loadActiveTab() {
  const panel = document.getElementById("staff-panel");
  if (!panel) return;
  panel.textContent = "";
  panel.style.display = "grid";
  panel.style.gap = "20px";

  const loading = el("section", { className: "staff-card" }, [
    el("p", { className: "staff-muted", textContent: "Loading workspace data..." })
  ]);
  panel.appendChild(loading);

  try {
    const temp = document.createDocumentFragment();
    const container = el("div", { style: { display: "grid", gap: "20px" } });
    if (state.activeTab === "overview") await renderOverviewTab(container);
    else if (state.activeTab === "employees") await renderEmployeesTab(container);
    else if (state.activeTab === "branches") await renderBranchesTab(container);
    else if (state.activeTab === "menu") await renderMenuTab(container);
    else if (state.activeTab === "discounts") await renderDiscountsTab(container);
    else if (state.activeTab === "approvals") await renderApprovalsTab(container);
    else if (state.activeTab === "orders") await renderOrdersTab(container);
    else if (state.activeTab === "feedback") {
      if (!state.branches.length) {
        try {
          const bRes = await staffApi.getBranches();
          state.branches = Array.isArray(bRes?.branches) ? bRes.branches : [];
        } catch {}
      }
      await renderStaffFeedbackTab(container, {
        isAdmin: true,
        branches: state.branches,
        filterState: state.feedbackFilters,
        setBanner: (msg, kind) => showBanner(msg, kind !== "error")
      });
    } else if (state.activeTab === "logs") await renderLogsTab(container);

    temp.appendChild(container);
    panel.textContent = "";
    panel.appendChild(temp);
  } catch (err) {
    panel.textContent = "";
    panel.appendChild(
      el("section", { className: "staff-card" }, [
        el("div", { className: "staff-alert", textContent: err.message || "Failed to load workspace section." }),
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
  const user = await initStaffWorkspace("administrator");
  if (!user) return;
  state.user = user;
  renderTabs();
  await loadActiveTab();
}

boot();
