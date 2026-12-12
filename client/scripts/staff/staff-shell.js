import { validatePasswordPolicy } from "/shared/validation.js";
import { createIcon, ensureIconSprite } from "../core/icons.js";
import { changeStaffPassword, fetchAuthMe, logoutStaff } from "./staff-api.js";

export function showStaffModal({ title, bodyNode, actions = [] }) {
  const backdrop = document.createElement("div");
  backdrop.className = "staff-modal-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");

  const modal = document.createElement("div");
  modal.className = "staff-modal";

  const h = document.createElement("h2");
  h.className = "staff-card__title";
  h.textContent = title;
  modal.appendChild(h);

  if (bodyNode) modal.appendChild(bodyNode);

  const actBar = document.createElement("div");
  actBar.className = "staff-modal__actions";

  const close = () => backdrop.remove();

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
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  document.body.appendChild(backdrop);
  return { close };
}

function openChangePasswordModal() {
  const wrap = document.createElement("div");
  wrap.style.display = "grid";
  wrap.style.gap = "12px";

  const hint = document.createElement("p");
  hint.className = "staff-muted";
  hint.textContent = "Minimum 12 characters with uppercase, lowercase, number, and symbol. Cannot reuse your last 5 passwords.";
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

  showStaffModal({
    title: "Change Password",
    bodyNode: wrap,
    actions: [
      { label: "Cancel", className: "staff-btn staff-btn--secondary" },
      {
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
      }
    ]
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
    pwBtn.addEventListener("click", openChangePasswordModal);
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
