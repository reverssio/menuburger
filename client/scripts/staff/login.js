import { createIcon, ensureIconSprite } from "../core/icons.js";
import { fetchAuthMe, loginStaff } from "./staff-api.js";
import "./staff-shell.js";

ensureIconSprite();

const brandHost = document.getElementById("login-brand-icon");
if (brandHost) {
  brandHost.appendChild(createIcon("icon-mb-symbol", { size: 42 }));
}

function safeStaffHome(candidate) {
  return typeof candidate === "string" && candidate.startsWith("/staff/") ? candidate : "/staff/login";
}

fetchAuthMe()
  .then((me) => {
    if (me.authenticated && me.user?.homePath) {
      window.location.href = safeStaffHome(me.user.homePath);
    }
  })
  .catch(() => {});

const form = document.getElementById("staff-login-form");
const idInput = document.getElementById("staff-identifier");
const pwInput = document.getElementById("staff-password");
const submitBtn = document.getElementById("staff-login-submit");
const errHost = document.getElementById("login-error");

function showError(message) {
  errHost.textContent = "";
  if (!message) return;
  const box = document.createElement("div");
  box.className = "staff-alert";
  box.appendChild(createIcon("ico-alert", { size: 18 }));
  const span = document.createElement("span");
  span.textContent = message;
  box.appendChild(span);
  errHost.appendChild(box);
}

form?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showError("");
  const identifier = idInput.value.trim();
  const password = pwInput.value;
  if (!identifier || !password) {
    showError("Enter both your username or email and your password.");
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = "Verifying credentials...";
  try {
    const res = await loginStaff(identifier, password);
    window.location.href = safeStaffHome(res.homePath);
  } catch (err) {
    showError(err.message || "Sign-in failed.");
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign in to workspace";
  }
});
