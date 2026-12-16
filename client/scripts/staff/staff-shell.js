import {
  BROADCAST_CHANNEL_NAME,
  CUSTOMER_UI_PREFS_KEY,
  formatPeso,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_LABELS,
  PAYMENT_METHOD_LABELS
} from "/shared/config.js";
import { formatCustomerName, validatePasswordPolicy } from "/shared/validation.js";
export { formatCustomerName };
import { createIcon, ensureIconSprite } from "../core/icons.js";
import { changeStaffPassword, fetchAuthMe, logoutStaff } from "./staff-api.js";

const VALID_THEMES = ["default", "liquid-glass", "dark"];
const VALID_MOTIONS = ["system", "reduce", "no-preference"];
let staffModalSeq = 0;
let staffGlassMod = null;
let staffGlassPromise = null;
let staffGlassGen = 0;

function readStaffUiPrefs() {
  let loc = null;
  let ck = null;
  try {
    const raw = window.localStorage.getItem(CUSTOMER_UI_PREFS_KEY);
    if (raw) loc = JSON.parse(raw);
  } catch {}
  try {
    const rawCookie = document.cookie || "";
    for (const part of rawCookie.split(";")) {
      const seg = part.trim();
      if (seg.startsWith("mb_ui_prefs=")) {
        ck = JSON.parse(decodeURIComponent(seg.slice("mb_ui_prefs=".length)));
        break;
      }
    }
  } catch {}
  const toTs = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const lTheme = VALID_THEMES.includes(loc?.themePref) ? loc.themePref : null;
  const cThemeRaw = ck?.t ?? ck?.themePref;
  const cTheme = VALID_THEMES.includes(cThemeRaw) ? cThemeRaw : null;
  const lTu = toTs(loc?.themeUpdatedAt || (lTheme && lTheme !== "default" ? 1 : 0));
  const cTu = toTs(ck?.tu ?? ck?.themeUpdatedAt ?? (cTheme && cTheme !== "default" ? 1 : 0));
  const lMotion = VALID_MOTIONS.includes(loc?.motionPref) ? loc.motionPref : null;
  const cMotionRaw = ck?.m ?? ck?.motionPref;
  const cMotion = VALID_MOTIONS.includes(cMotionRaw) ? cMotionRaw : null;
  const lMu = toTs(loc?.motionUpdatedAt || (lMotion && lMotion !== "system" ? 1 : 0));
  const cMu = toTs(ck?.mu ?? ck?.motionUpdatedAt ?? (cMotion && cMotion !== "system" ? 1 : 0));

  const themePref = lTheme && (!cTheme || lTu >= cTu) ? lTheme : (cTheme || "default");
  const motionPref = lMotion && (!cMotion || lMu >= cMu) ? lMotion : (cMotion || "system");
  return { themePref, motionPref };
}

function upsertStaffMeta(name, content) {
  if (typeof document === "undefined" || !document.head) return;
  let el = document.querySelector(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", name);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function syncStaffGlass(theme) {
  if (typeof document === "undefined") return;
  if (theme !== "liquid-glass") {
    staffGlassGen += 1;
    if (staffGlassMod) {
      try {
        staffGlassMod.destroyLiquidGlassEngine();
      } catch {}
    }
    return;
  }
  const gen = ++staffGlassGen;
  if (staffGlassMod) {
    try {
      staffGlassMod.initLiquidGlassEngine(document);
    } catch {}
    return;
  }
  if (!staffGlassPromise) {
    staffGlassPromise = import("../core/liquid-glass-engine.js")
      .then((mod) => {
        staffGlassMod = mod;
        return mod;
      })
      .catch(() => null)
      .finally(() => {
        staffGlassPromise = null;
      });
  }
  staffGlassPromise.then((mod) => {
    if (!mod || gen !== staffGlassGen) return;
    if (document.documentElement?.dataset?.theme !== "liquid-glass") return;
    try {
      mod.initLiquidGlassEngine(document);
    } catch {}
  });
}

function applyStaffUiPrefs(prefs) {
  if (typeof document === "undefined") return;
  const theme = VALID_THEMES.includes(prefs?.themePref) ? prefs.themePref : "default";
  const motion = VALID_MOTIONS.includes(prefs?.motionPref) ? prefs.motionPref : "system";
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.motionPref = motion;
  const isDark = theme === "dark";
  upsertStaffMeta("color-scheme", isDark ? "dark" : "light");
  upsertStaffMeta("theme-color", isDark ? "#1c0c04" : "#f6e6c8");
  syncStaffGlass(theme);
}

if (typeof window !== "undefined") {
  applyStaffUiPrefs(readStaffUiPrefs());
  window.addEventListener("storage", (ev) => {
    if (ev.key === CUSTOMER_UI_PREFS_KEY || ev.key === null) {
      applyStaffUiPrefs(readStaffUiPrefs());
    }
  });
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const staffBc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      staffBc.onmessage = (ev) => {
        if (ev?.data?.type === "ui-prefs-changed") {
          applyStaffUiPrefs(ev?.data?.prefs || readStaffUiPrefs());
        }
      };
    } catch {}
  }
}

function getModalFocusables(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export function showStaffModal({ title, bodyNode, actions = [], dismissible = true }) {
  const prevFocus = document.activeElement;
  const titleId = `staff-modal-title-${++staffModalSeq}`;

  const backdrop = document.createElement("div");
  backdrop.className = "staff-modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", titleId);

  const modal = document.createElement("div");
  modal.className = "staff-modal";
  modal.setAttribute("tabindex", "-1");

  const h = document.createElement("h2");
  h.id = titleId;
  h.className = "staff-card__title";
  h.textContent = title;
  modal.appendChild(h);

  if (bodyNode) modal.appendChild(bodyNode);

  const actBar = document.createElement("div");
  actBar.className = "staff-modal__actions";

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKeyDown);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) {
      try {
        prevFocus.focus();
      } catch {}
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (dismissible) close();
      return;
    }
    if (e.key === "Tab") {
      const focusables = getModalFocusables(modal);
      if (focusables.length === 0) {
        e.preventDefault();
        modal.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  for (const act of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = act.className || "staff-btn";
    btn.textContent = act.label;
    btn.addEventListener("click", async () => {
      if (act.onClick) {
        btn.disabled = true;
        try {
          const keepOpen = await act.onClick({ close });
          if (keepOpen !== true) close();
        } finally {
          btn.disabled = false;
        }
      } else {
        close();
      }
    });
    actBar.appendChild(btn);
  }
  modal.appendChild(actBar);
  backdrop.appendChild(modal);

  let pointerDownOnBackdrop = false;
  backdrop.addEventListener("pointerdown", (e) => {
    pointerDownOnBackdrop = e.target === backdrop;
  });
  backdrop.addEventListener("pointerup", (e) => {
    const shouldClose = pointerDownOnBackdrop && e.target === backdrop;
    pointerDownOnBackdrop = false;
    if (shouldClose && dismissible) close();
  });
  backdrop.addEventListener("pointercancel", () => {
    pointerDownOnBackdrop = false;
  });

  window.addEventListener("keydown", onKeyDown);
  document.body.appendChild(backdrop);

  const initialFocusables = getModalFocusables(modal);
  if (initialFocusables.length > 0) {
    initialFocusables[0].focus();
  } else {
    modal.focus();
  }

  return { close };
}

function openChangePasswordModal({ forced = false } = {}) {
  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "12px";

  const hint = document.createElement("p");
  hint.className = "staff-muted";
  hint.textContent = forced
    ? "Change your temporary password before using this workspace. Minimum 12 characters with uppercase, lowercase, number, and symbol."
    : "Minimum 12 characters with uppercase, lowercase, number, and symbol. Cannot reuse your last 5 passwords.";
  wrap.appendChild(hint);

  const currField = document.createElement("div");
  currField.className = "staff-field";
  const currLbl = document.createElement("label");
  currLbl.htmlFor = "staff-current-pw";
  currLbl.textContent = "Current password";
  const currInput = document.createElement("input");
  currInput.id = "staff-current-pw";
  currInput.type = "password";
  currInput.className = "staff-input";
  currInput.autocomplete = "current-password";
  currField.appendChild(currLbl);
  currField.appendChild(currInput);
  wrap.appendChild(currField);

  const field = document.createElement("div");
  field.className = "staff-field";
  const lbl = document.createElement("label");
  lbl.htmlFor = "staff-new-pw";
  lbl.textContent = "New password";
  const input = document.createElement("input");
  input.id = "staff-new-pw";
  input.type = "password";
  input.className = "staff-input";
  input.autocomplete = "new-password";
  field.appendChild(lbl);
  field.appendChild(input);
  wrap.appendChild(field);

  const statusBox = document.createElement("div");
  wrap.appendChild(statusBox);

  const actions = [];
  if (forced) {
    actions.push({
      label: "Sign out",
      className: "staff-btn staff-btn--secondary",
      onClick: async () => {
        try {
          await logoutStaff();
        } finally {
          window.location.href = "/staff/login";
        }
        return true;
      }
    });
  } else {
    actions.push({ label: "Cancel", className: "staff-btn staff-btn--secondary" });
  }
  actions.push({
    label: "Update Password",
    className: "staff-btn",
    onClick: async () => {
      statusBox.textContent = "";
      if (!currInput.value) {
        const alert = document.createElement("div");
        alert.className = "staff-alert";
        alert.textContent = "Enter your current password.";
        statusBox.appendChild(alert);
        return true;
      }
      const check = validatePasswordPolicy(input.value);
      if (!check.valid) {
        const alert = document.createElement("div");
        alert.className = "staff-alert";
        alert.textContent = check.error;
        statusBox.appendChild(alert);
        return true;
      }
      try {
        const res = await changeStaffPassword(currInput.value, input.value);
        if (res?.reauthRequired) {
          window.location.href = "/staff/login";
        } else if (forced) {
          window.location.reload();
        }
        return false;
      } catch (err) {
        const alert = document.createElement("div");
        alert.className = "staff-alert";
        alert.textContent = err.message;
        statusBox.appendChild(alert);
        return true;
      }
    }
  });

  showStaffModal({
    title: forced ? "Password Change Required" : "Change Password",
    bodyNode: wrap,
    actions,
    dismissible: !forced
  });
}

export async function initStaffWorkspace(expectedRole) {
  ensureIconSprite();
  const me = await fetchAuthMe();
  if (!me.authenticated || !me.user) {
    window.location.href = "/staff/login";
    return null;
  }
  if (expectedRole && me.user.roleCode !== expectedRole) {
    const safeHome = typeof me.user.homePath === "string" && me.user.homePath.startsWith("/staff/")
      ? me.user.homePath
      : "/staff/login";
    window.location.href = safeHome;
    return null;
  }

  const host = document.getElementById("staff-topbar-host");
  if (host) {
    host.textContent = "";
    const bar = document.createElement("header");
    bar.className = "staff-topbar";

    const inner = document.createElement("div");
    inner.className = "staff-topbar__inner";

    const brand = document.createElement("div");
    brand.className = "staff-topbar__brand";
    brand.appendChild(createIcon("icon-mb-symbol-amber", { size: 30 }));
    const title = document.createElement("span");
    title.className = "staff-topbar__title";
    title.textContent = "MenuBurger Operations";
    brand.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "staff-topbar__meta";

    const roleChip = document.createElement("span");
    roleChip.className = "staff-chip staff-chip--gold";
    roleChip.textContent = me.user.roleLabel || me.user.roleCode;
    meta.appendChild(roleChip);

    const scopeChip = document.createElement("span");
    scopeChip.className = "staff-chip staff-chip--flame";
    scopeChip.textContent = me.user.branchName ? me.user.branchName : "Chain-Wide";
    meta.appendChild(scopeChip);

    const userSpan = document.createElement("span");
    userSpan.style.fontSize = "0.85rem";
    userSpan.style.fontWeight = "700";
    userSpan.textContent = `${me.user.fullName} (@${me.user.username})`;
    meta.appendChild(userSpan);

    const actions = document.createElement("div");
    actions.className = "staff-topbar__actions";

    const pwBtn = document.createElement("button");
    pwBtn.type = "button";
    pwBtn.className = "staff-topbtn";
    pwBtn.appendChild(createIcon("ico-key", { size: 16 }));
    const pwLbl = document.createElement("span");
    pwLbl.textContent = "Password";
    pwBtn.appendChild(pwLbl);
    pwBtn.addEventListener("click", () => openChangePasswordModal());
    actions.appendChild(pwBtn);

    const outBtn = document.createElement("button");
    outBtn.type = "button";
    outBtn.className = "staff-topbtn";
    outBtn.appendChild(createIcon("ico-logout", { size: 16 }));
    const outLbl = document.createElement("span");
    outLbl.textContent = "Sign out";
    outBtn.appendChild(outLbl);
    outBtn.addEventListener("click", async () => {
      outBtn.disabled = true;
      try {
        await logoutStaff();
      } finally {
        window.location.href = "/staff/login";
      }
    });
    actions.appendChild(outBtn);

    inner.appendChild(brand);
    inner.appendChild(meta);
    inner.appendChild(actions);
    bar.appendChild(inner);
    host.appendChild(bar);
  }

  if (me.user.mustChangePassword) {
    openChangePasswordModal({ forced: true });
    return null;
  }

  return me.user;
}

export function formatTimestamp(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("en-PH", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  } catch {
    return String(iso);
  }
}

export function getOrderPaymentRecord(order) {
  if (!order || !order.payments) return null;
  if (Array.isArray(order.payments)) return order.payments[0] || null;
  return order.payments;
}

export function computeLockedSettlement(order) {
  const totalDue = Number(order?.total_php) || 0;
  const hasBillRequest =
    order?.order_type === ORDER_TYPE_DELIVERY &&
    Boolean(order?.cash_change_for_php) &&
    Number(order.cash_change_for_php) >= totalDue;
  const lockedTendered = hasBillRequest ? Number(order.cash_change_for_php) : totalDue;
  const changeDue = Math.max(0, lockedTendered - totalDue);
  return { totalDue, hasBillRequest, lockedTendered, changeDue };
}

function makeSettlementSummaryRow(labelText, valueText, options = {}) {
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

export function buildLockedSettlementModalBody(order, idPrefix = "settle-tendered") {
  const { totalDue, hasBillRequest, lockedTendered, changeDue } = computeLockedSettlement(order);
  const paymentLabel = PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method;
  const customerName = formatCustomerName(order.customer_name);

  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "14px";

  const summary = document.createElement("div");
  summary.style.display = "grid";
  summary.style.gap = "8px";
  summary.style.padding = "12px 14px";
  summary.style.borderRadius = "var(--radius-s)";
  summary.style.backgroundColor = "var(--cart-well)";

  summary.appendChild(makeSettlementSummaryRow("Order", `${order.order_number} · ${customerName}`, { bold: true }));
  summary.appendChild(
    makeSettlementSummaryRow(
      "Fulfillment & Payment",
      `${ORDER_TYPE_LABELS[order.order_type] || order.order_type} · ${paymentLabel}`
    )
  );
  summary.appendChild(makeSettlementSummaryRow("Total Due", formatPeso(totalDue), { bold: true, large: true }));
  if (order.cash_change_for_php) {
    summary.appendChild(
      makeSettlementSummaryRow("Customer Change Request", `Bill of ${formatPeso(order.cash_change_for_php)}`)
    );
  }
  wrap.appendChild(summary);

  const lockedField = document.createElement("div");
  lockedField.className = "staff-locked-field";

  const head = document.createElement("div");
  head.className = "staff-locked-field__head";

  const labelId = `${idPrefix}-label-${order.id}`;
  const lbl = document.createElement("span");
  lbl.id = labelId;
  lbl.className = "staff-locked-field__label";
  lbl.textContent = "Amount Tendered";

  const badge = document.createElement("span");
  badge.className = "staff-locked-badge";
  badge.appendChild(createIcon("ico-lock", { size: 12 }));
  const badgeText = document.createElement("span");
  badgeText.textContent = "Locked";
  badge.appendChild(badgeText);

  head.appendChild(lbl);
  head.appendChild(badge);

  const output = document.createElement("output");
  output.id = `${idPrefix}-${order.id}`;
  output.className = "staff-locked-value staff-mono";
  output.setAttribute("aria-labelledby", labelId);

  const amountWrap = document.createElement("span");
  amountWrap.className = "staff-locked-value__amount";
  amountWrap.appendChild(createIcon("ico-lock", { size: 17 }));
  const amountVal = document.createElement("span");
  amountVal.textContent = formatPeso(lockedTendered);
  amountWrap.appendChild(amountVal);
  output.appendChild(amountWrap);

  const note = document.createElement("p");
  note.className = "staff-locked-note";
  note.textContent = hasBillRequest
    ? `Locked to customer's ${formatPeso(lockedTendered)} bill request.`
    : "Locked to exact order total.";

  lockedField.appendChild(head);
  lockedField.appendChild(output);
  lockedField.appendChild(note);
  wrap.appendChild(lockedField);

  const changeBox = document.createElement("div");
  changeBox.style.padding = "12px 14px";
  changeBox.style.borderRadius = "var(--radius-s)";
  changeBox.style.display = "flex";
  changeBox.style.justifyContent = "space-between";
  changeBox.style.alignItems = "center";
  changeBox.style.fontWeight = "800";
  changeBox.style.backgroundColor = "var(--cart-success-surface)";
  changeBox.style.color = "var(--cart-success)";

  const changeLabel = document.createElement("span");
  changeLabel.textContent = "Change to Return";
  const changeValue = document.createElement("span");
  changeValue.className = "staff-mono";
  changeValue.style.fontSize = "1.15rem";
  changeValue.textContent = formatPeso(changeDue);
  changeBox.appendChild(changeLabel);
  changeBox.appendChild(changeValue);
  wrap.appendChild(changeBox);

  const errorBox = document.createElement("div");
  wrap.appendChild(errorBox);

  return {
    wrap,
    errorBox,
    lockedTendered,
    changeDue
  };
}

export function buildOrderSettledRow(order) {
  const paymentRecord = getOrderPaymentRecord(order);
  if (
    order?.status !== "completed" ||
    !paymentRecord ||
    paymentRecord.amount_tendered_php === null ||
    paymentRecord.amount_tendered_php === undefined
  ) {
    return null;
  }
  return makeSettlementSummaryRow(
    "Settled (Tendered / Change)",
    `${formatPeso(paymentRecord.amount_tendered_php)} / ${formatPeso(paymentRecord.change_given_php || 0)}`,
    { bold: true, color: "var(--cart-success)" }
  );
}
