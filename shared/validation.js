import {
  CURRENCY_SYMBOL,
  MAX_DELIVERY_ADDRESS_LENGTH,
  MAX_DELIVERY_LANDMARK_LENGTH,
  MAX_ORDER_NOTE_LENGTH,
  MAX_SPECIAL_REQUEST_LENGTH,
  ORDER_TYPES,
  ORDER_TYPE_DELIVERY,
  ORDER_TYPE_PICKUP,
  PASSWORD_MIN_LENGTH,
  PAYMENT_METHODS_BY_TYPE,
  PAYMENT_METHOD_CASH
} from "./config.js";

const NAME_ALLOWED_RE = /^[\p{L}\p{M} .'\u2019-]+$/u;
const HAS_LETTER_RE = /\p{L}/u;
const PH_LOCAL_MOBILE_RE = /^09\d{9}$/;
const PH_INTL_MOBILE_RE = /^\+639\d{9}$/;

export function validateCustomerName(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { valid: false, value, error: "Enter your name." };
  if (value.length < 2) return { valid: false, value, error: "Name must be at least 2 characters." };
  if (value.length > 40) return { valid: false, value, error: "Name must be 40 characters or fewer." };
  if (!NAME_ALLOWED_RE.test(value) || !HAS_LETTER_RE.test(value)) {
    return { valid: false, value, error: "Use letters, spaces, apostrophes, dots, or hyphens only." };
  }
  return { valid: true, value, error: "" };
}

export function normalizePhilippineMobile(raw) {
  if (typeof raw !== "string") return "";
  const compact = raw.trim().replace(/[\s()-]+/g, "");
  if (PH_LOCAL_MOBILE_RE.test(compact)) return `+63${compact.slice(1)}`;
  if (PH_INTL_MOBILE_RE.test(compact)) return compact;
  return "";
}

export function validatePhilippineMobile(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return { valid: false, value: "", error: "Enter your mobile number." };
  const normalized = normalizePhilippineMobile(trimmed);
  if (!normalized) {
    return { valid: false, value: trimmed, error: "Use a Philippine mobile number like 09171234567 or +639171234567." };
  }
  return { valid: true, value: normalized, error: "" };
}

export function validateOrderType(raw) {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!ORDER_TYPES.includes(value)) {
    return { valid: false, value: "", error: "Choose Delivery or Pick-up." };
  }
  return { valid: true, value, error: "" };
}

export function validatePaymentMethod(raw, orderType) {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const allowed = PAYMENT_METHODS_BY_TYPE[orderType] || [];
  if (!allowed.includes(value)) {
    const msg = orderType === ORDER_TYPE_DELIVERY
      ? "Delivery orders use Cash payment only."
      : "Choose Cash or Pay at the Counter for Pick-up.";
    return { valid: false, value: "", error: msg };
  }
  return { valid: true, value, error: "" };
}

export function validateDeliveryAddress(raw, orderType) {
  if (orderType !== ORDER_TYPE_DELIVERY) {
    return { valid: true, value: "", error: "" };
  }
  const value = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!value) {
    return { valid: false, value: "", error: "Enter your complete delivery address." };
  }
  if (value.length < 10) {
    return { valid: false, value, error: "Include house/unit number, street, barangay, and city (at least 10 characters)." };
  }
  if (value.length > MAX_DELIVERY_ADDRESS_LENGTH) {
    return { valid: false, value, error: `Delivery address must be ${MAX_DELIVERY_ADDRESS_LENGTH} characters or fewer.` };
  }
  return { valid: true, value, error: "" };
}

export function validateDeliveryLandmark(raw, orderType) {
  if (orderType !== ORDER_TYPE_DELIVERY) {
    return { valid: true, value: "", error: "" };
  }
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length > MAX_DELIVERY_LANDMARK_LENGTH) {
    return { valid: false, value, error: `Landmark or delivery instructions must be ${MAX_DELIVERY_LANDMARK_LENGTH} characters or fewer.` };
  }
  return { valid: true, value, error: "" };
}

export function validateCashChangeFor(raw, paymentMethod, orderTotal = 0) {
  if (paymentMethod !== PAYMENT_METHOD_CASH) {
    return { valid: true, value: null, error: "" };
  }
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return { valid: true, value: null, error: "" };
  }
  const cleaned = String(raw).trim().replace(/[₱,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) {
    return { valid: false, value: null, error: "Enter a whole peso amount (for example, 500 or 1000)." };
  }
  const amount = Number.parseInt(cleaned, 10);
  if (!Number.isFinite(amount) || amount > 100000) {
    return { valid: false, value: null, error: "Enter a realistic cash amount." };
  }
  if (orderTotal > 0 && amount < orderTotal) {
    return {
      valid: false,
      value: amount,
      error: `Cash amount must be at least the order total (${CURRENCY_SYMBOL}${Math.round(orderTotal).toLocaleString("en-PH")}).`
    };
  }
  return { valid: true, value: amount, error: "" };
}

export function validateOrderNote(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length > MAX_ORDER_NOTE_LENGTH) {
    return { valid: false, value, error: `Order note must be ${MAX_ORDER_NOTE_LENGTH} characters or fewer.` };
  }
  return { valid: true, value, error: "" };
}

export function validateSpecialRequest(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length > MAX_SPECIAL_REQUEST_LENGTH) {
    return { valid: false, value, error: `Special request must be ${MAX_SPECIAL_REQUEST_LENGTH} characters or fewer.` };
  }
  return { valid: true, value, error: "" };
}

export function validateCheckoutDetails(details, orderTotal = 0) {
  const input = details && typeof details === "object" ? details : {};
  const typeRes = validateOrderType(input.orderType || ORDER_TYPE_PICKUP);
  const orderType = typeRes.valid ? typeRes.value : ORDER_TYPE_PICKUP;
  const paymentRes = validatePaymentMethod(input.paymentMethod, orderType);
  const nameRes = validateCustomerName(input.customerName);
  const mobileRes = validatePhilippineMobile(input.mobile);
  const addressRes = validateDeliveryAddress(input.deliveryAddress, orderType);
  const landmarkRes = validateDeliveryLandmark(input.deliveryLandmark, orderType);
  const cashRes = validateCashChangeFor(input.cashChangeFor, paymentRes.value, orderTotal);
  const noteRes = validateOrderNote(input.orderNote);

  const errors = {};
  if (!typeRes.valid) errors.orderType = typeRes.error;
  if (!paymentRes.valid) errors.paymentMethod = paymentRes.error;
  if (!nameRes.valid) errors.customerName = nameRes.error;
  if (!mobileRes.valid) errors.mobile = mobileRes.error;
  if (!addressRes.valid) errors.deliveryAddress = addressRes.error;
  if (!landmarkRes.valid) errors.deliveryLandmark = landmarkRes.error;
  if (!cashRes.valid) errors.cashChangeFor = cashRes.error;
  if (!noteRes.valid) errors.orderNote = noteRes.error;

  const fieldOrder = [
    "orderType",
    "deliveryAddress",
    "deliveryLandmark",
    "customerName",
    "mobile",
    "paymentMethod",
    "cashChangeFor",
    "orderNote"
  ];
  const firstErrorField = fieldOrder.find((key) => Boolean(errors[key])) || null;

  return {
    valid: !firstErrorField,
    firstErrorField,
    errors,
    normalized: {
      orderType,
      paymentMethod: paymentRes.value,
      customerName: nameRes.value,
      mobile: mobileRes.value,
      deliveryAddress: addressRes.value,
      deliveryLandmark: landmarkRes.value,
      cashChangeFor: cashRes.value,
      orderNote: noteRes.value
    }
  };
}

export function validatePasswordPolicy(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return { valid: false, error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.` };
  }
  if (/\s/.test(password)) {
    return { valid: false, error: "Password must not contain spaces." };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: "Password must include at least one uppercase letter." };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: "Password must include at least one lowercase letter." };
  }
  if (!/\d/.test(password)) {
    return { valid: false, error: "Password must include at least one number." };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, error: "Password must include at least one symbol." };
  }
  return { valid: true, error: "" };
}
