let csrfToken = "";

export function setCsrfToken(token) {
  csrfToken = typeof token === "string" ? token : "";
}

export function getCsrfToken() {
  return csrfToken;
}

export async function staffFetch(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = {
    accept: "application/json",
    ...(options.body ? { "content-type": "application/json" } : {}),
    ...(options.headers || {})
  };
  if (method !== "GET" && method !== "HEAD" && csrfToken) {
    headers["x-csrf-token"] = csrfToken;
  }

  let res;
  try {
    res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      method,
      headers
    });
  } catch {
    throw new Error("Network error communicating with MenuBurger server.");
  }

  if (res.status === 401 && !url.startsWith("/api/auth/login")) {
    window.location.href = "/staff/login";
    throw new Error("Session expired.");
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `Request failed (${res.status}).`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export async function fetchAuthMe() {
  const data = await staffFetch("/api/auth/me");
  if (data.csrfToken) setCsrfToken(data.csrfToken);
  return data;
}

export async function loginStaff(identifier, password) {
  const data = await staffFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ identifier, password })
  });
  if (data.csrfToken) setCsrfToken(data.csrfToken);
  return data;
}

export async function logoutStaff() {
  await staffFetch("/api/auth/logout", { method: "POST" });
  setCsrfToken("");
}

export async function changeStaffPassword(currentPassword, newPassword) {
  const data = await staffFetch("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword })
  });
  if (data?.csrfToken) setCsrfToken(data.csrfToken);
  return data;
}

export async function logoutAllStaffSessions() {
  await staffFetch("/api/auth/logout-all", { method: "POST" });
  setCsrfToken("");
}

export const staffApi = {
  getOrders: (qs = "") => staffFetch(`/api/staff/orders${qs ? `?${qs}` : ""}`),
  advanceOrder: (id, body) => staffFetch(`/api/staff/orders/${id}/status`, { method: "POST", body: JSON.stringify(body) }),
  getMenu: () => staffFetch("/api/staff/menu"),
  updateMenuItem: (id, body) => staffFetch(`/api/staff/menu/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  updateVariant: (id, body) => staffFetch(`/api/staff/menu/variants/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  updateBranchItem: (body) => staffFetch("/api/staff/menu/branch-items", { method: "PATCH", body: JSON.stringify(body) }),
  getBranches: () => staffFetch("/api/staff/branches"),
  updateBranch: (id, body) => staffFetch(`/api/staff/branches/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  getDiscounts: () => staffFetch("/api/staff/discounts"),
  createDiscount: (body) => staffFetch("/api/staff/discounts", { method: "POST", body: JSON.stringify(body) }),
  updateDiscount: (id, body) => staffFetch(`/api/staff/discounts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteDiscount: (id) => staffFetch(`/api/staff/discounts/${id}`, { method: "DELETE" }),
  getInventory: (branchId = "") => staffFetch(`/api/staff/inventory${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ""}`),
  submitAdjustment: (body) => staffFetch("/api/staff/inventory/adjustments", { method: "POST", body: JSON.stringify(body) }),
  reviewAdjustment: (id, body) => staffFetch(`/api/staff/inventory/adjustments/${id}/review`, { method: "POST", body: JSON.stringify(body) }),
  getSuppliers: () => staffFetch("/api/staff/suppliers"),
  createSupplier: (body) => staffFetch("/api/staff/suppliers", { method: "POST", body: JSON.stringify(body) }),
  updateSupplier: (id, body) => staffFetch(`/api/staff/suppliers/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  getPurchaseOrders: (branchId = "") => staffFetch(`/api/staff/purchase-orders${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ""}`),
  createPurchaseOrder: (body) => staffFetch("/api/staff/purchase-orders", { method: "POST", body: JSON.stringify(body) }),
  updatePurchaseOrderStatus: (id, status) => staffFetch(`/api/staff/purchase-orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  receivePurchaseOrder: (id) => staffFetch(`/api/staff/purchase-orders/${id}/receive`, { method: "POST" }),
  requestPoPayment: (id, body) => staffFetch(`/api/staff/purchase-orders/${id}/request-payment`, { method: "POST", body: JSON.stringify(body || {}) }),
  settlePoPayment: (id, body) => staffFetch(`/api/staff/purchase-orders/${id}/pay`, { method: "POST", body: JSON.stringify(body || {}) }),
  getUsers: () => staffFetch("/api/staff/admin/users"),
  createUser: (body) => staffFetch("/api/staff/admin/users", { method: "POST", body: JSON.stringify(body) }),
  updateUser: (id, body) => staffFetch(`/api/staff/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  getAuditLogs: () => staffFetch("/api/staff/admin/audit-logs"),
  getPriceLogs: () => staffFetch("/api/staff/admin/price-logs"),
  getBackupRuns: () => staffFetch("/api/staff/admin/backup-runs"),
  getReportSummary: (branchId = "") => staffFetch(`/api/staff/reports/summary${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ""}`),
  getFeedback: (qs = "") => staffFetch(`/api/staff/feedback${qs ? `?${qs}` : ""}`),
  updateFeedbackTriage: (id, nextStatus) =>
    staffFetch(`/api/staff/feedback/${id}/triage`, { method: "PATCH", body: JSON.stringify({ nextStatus }) }),
  replyToFeedback: (id, replyText) =>
    staffFetch(`/api/staff/feedback/${id}/reply`, { method: "POST", body: JSON.stringify({ replyText }) })
};
