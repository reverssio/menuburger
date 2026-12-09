const branchMenuCache = new Map();
let bootstrapCache = null;

async function requestJson(url, options = {}) {
  let res;
  try {
    res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: {
        accept: "application/json",
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...(options.headers || {})
      }
    });
  } catch {
    const err = new Error("Unable to reach MenuBurger server. Check your connection and try again.");
    err.offline = true;
    throw err;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `Request failed (${res.status}).`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export async function fetchBootstrap({ force = false } = {}) {
  if (bootstrapCache && !force) return bootstrapCache;
  const data = await requestJson("/api/public/bootstrap");
  bootstrapCache = data;
  return data;
}

export async function fetchBranches({ force = false } = {}) {
  const boot = await fetchBootstrap({ force });
  return boot.branches || [];
}

export async function fetchBranchMenu(branchId, { force = false } = {}) {
  if (!branchId) throw new Error("Choose a branch first.");
  if (branchMenuCache.has(branchId) && !force) {
    return branchMenuCache.get(branchId);
  }
  const data = await requestJson(`/api/public/branches/${encodeURIComponent(branchId)}/menu`);
  branchMenuCache.set(branchId, data);
  return data;
}

export function clearMenuCache() {
  branchMenuCache.clear();
  bootstrapCache = null;
}

export async function validatePromoOnServer({ code, branchId, subtotal }) {
  return requestJson("/api/public/discounts/validate", {
    method: "POST",
    body: JSON.stringify({ code, branchId, subtotal })
  });
}

export async function submitCustomerOrder(payload) {
  return requestJson("/api/public/orders", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchOrderStatus(orderNumber, trackingToken) {
  const qs = new URLSearchParams({ token: trackingToken || "" }).toString();
  return requestJson(`/api/public/orders/${encodeURIComponent(orderNumber)}?${qs}`);
}

export async function lookupSavedOrders(tokens) {
  return requestJson("/api/public/orders/lookup", {
    method: "POST",
    body: JSON.stringify({ tokens })
  });
}

export async function cancelCustomerOrder(orderNumber, trackingToken, reason = "Cancelled by customer") {
  return requestJson(`/api/public/orders/${encodeURIComponent(orderNumber)}/cancel`, {
    method: "POST",
    body: JSON.stringify({ trackingToken, reason })
  });
}
