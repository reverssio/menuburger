import {
  CURRENCY_SYMBOL,
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_MAX_LENGTH,
  EMAIL_OTP_MIN_LENGTH,
  MAX_DELIVERY_ADDRESS_LENGTH,
  MAX_DELIVERY_LANDMARK_LENGTH,
  MAX_ORDER_NOTE_LENGTH,
  MAX_SPECIAL_REQUEST_LENGTH,
  MFA_RECOVERY_CODE_LENGTH,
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
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const THEME_PREFS = ["default", "liquid-glass", "dark"];
const NAME_PARTICLES = new Set([
  "de",
  "del",
  "dela",
  "la",
  "las",
  "los",
  "da",
  "dos",
  "das",
  "van",
  "von",
  "der",
  "den",
  "y"
]);
const NAME_ROMANS = new Set(["ii", "iii", "iv", "vi", "vii", "viii"]);

function capitalizeNameAtom(atom) {
  if (!atom) return "";
  const chars = Array.from(atom);
  return chars[0].toUpperCase() + chars.slice(1).join("").toLowerCase();
}

export function formatCustomerName(raw, { preserveTrailingSpace = false } = {}) {
  if (typeof raw !== "string") return "";
  const hasTrailingSpace = preserveTrailingSpace && /\s$/.test(raw);
  const clean = raw.trim().replace(/\s+/g, " ");
  if (!clean) return "";

  const words = clean.split(" ");
  const out = words.map((word, idx) => {
    const lower = word.toLowerCase();
    if (idx > 0 && NAME_PARTICLES.has(lower)) {
      return lower;
    }
    if (idx > 0 && NAME_ROMANS.has(lower)) {
      return word.toUpperCase();
    }
    if (idx > 0 && (lower === "jr" || lower === "jr.")) {
      return word.endsWith(".") ? "Jr." : "Jr";
    }
    if (idx > 0 && (lower === "sr" || lower === "sr.")) {
      return word.endsWith(".") ? "Sr." : "Sr";
    }
    return word
      .split("-")
      .map((seg) =>
        seg
          .replace(/\u2019/g, "'")
          .split("'")
          .map(capitalizeNameAtom)
          .join("'")
      )
      .join("-");
  });

  let formatted = out.join(" ").slice(0, 80);
  if (hasTrailingSpace && formatted.length < 80) {
    formatted += " ";
  }
  return formatted;
}

function mapCaretPosition(raw, formatted, rawPos) {
  if (typeof rawPos !== "number" || rawPos <= 0) return 0;
  const before = raw.slice(0, rawPos);
  const nonSpaceBefore = before.replace(/\s+/g, "").length;
  if (nonSpaceBefore === 0) return 0;
  const endedWithSpace = /\s$/.test(before);
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (!/\s/.test(formatted[i])) {
      seen += 1;
      if (seen === nonSpaceBefore) {
        let pos = i + 1;
        if (endedWithSpace && pos < formatted.length && /\s/.test(formatted[pos])) {
          pos += 1;
        }
        return pos;
      }
    }
  }
  return formatted.length;
}

export function attachAutoCapitalizeNameInput(inputEl) {
  if (!inputEl || typeof inputEl.addEventListener !== "function") {
    return () => {};
  }
  let isComposing = false;

  const applyFormatting = (preserveTrailingSpace) => {
    const raw = inputEl.value;
    const next = formatCustomerName(raw, { preserveTrailingSpace });
    if (next === raw) return;
    const selStart = inputEl.selectionStart;
    const selEnd = inputEl.selectionEnd;
    const hasSelection = typeof selStart === "number" && typeof selEnd === "number";
    inputEl.value = next;
    if (
      preserveTrailingSpace &&
      hasSelection &&
      typeof document !== "undefined" &&
      document.activeElement === inputEl &&
      typeof inputEl.setSelectionRange === "function"
    ) {
      const nextStart = mapCaretPosition(raw, next, selStart);
      const nextEnd = selEnd === selStart ? nextStart : mapCaretPosition(raw, next, selEnd);
      inputEl.setSelectionRange(nextStart, nextEnd);
    }
  };

  const onCompositionStart = () => {
    isComposing = true;
  };

  const onCompositionEnd = () => {
    isComposing = false;
    applyFormatting(true);
  };

  const onInput = (e) => {
    if (isComposing || e?.isComposing) return;
    applyFormatting(true);
  };

  const onBlur = () => {
    isComposing = false;
    applyFormatting(false);
  };

  inputEl.addEventListener("compositionstart", onCompositionStart);
  inputEl.addEventListener("compositionend", onCompositionEnd);
  inputEl.addEventListener("input", onInput);
  inputEl.addEventListener("blur", onBlur);

  return () => {
    inputEl.removeEventListener("compositionstart", onCompositionStart);
    inputEl.removeEventListener("compositionend", onCompositionEnd);
    inputEl.removeEventListener("input", onInput);
    inputEl.removeEventListener("blur", onBlur);
  };
}

export function validateEmail(raw) {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!value) return { valid: false, value: "", error: "Enter your email address." };
  if (value.length > 160 || !EMAIL_RE.test(value)) {
    return { valid: false, value, error: "Enter a valid email address." };
  }
  const atIdx = value.indexOf("@");
  const local = value.slice(0, atIdx);
  const domain = value.slice(atIdx + 1);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return { valid: false, value, error: "Enter a valid email address." };
  }
  const tld = domain.split(".").pop() || "";
  if (!/^[a-z]{2,}$/.test(tld)) {
    return { valid: false, value, error: "Enter a valid email address." };
  }
  return { valid: true, value, error: "" };
}

export function validateCustomerName(raw) {
  const value = formatCustomerName(raw);
  if (!value) return { valid: false, value: "", error: "Enter your name." };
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
      : "Pick-up orders use Pay at the Counter only.";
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
  const cashRes = validateCashChangeFor(
    orderType === ORDER_TYPE_DELIVERY ? input.cashChangeFor : null,
    paymentRes.value,
    orderTotal
  );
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
      deliveryAddress: orderType === ORDER_TYPE_DELIVERY ? addressRes.value : "",
      deliveryLandmark: orderType === ORDER_TYPE_DELIVERY ? landmarkRes.value : "",
      cashChangeFor: orderType === ORDER_TYPE_DELIVERY ? cashRes.value : null,
      orderNote: noteRes.value
    }
  };
}

export function validateCustomerProfile(input = {}) {
  const errors = {};
  const out = {};

  if (input.fullName !== undefined) {
    const res = validateCustomerName(input.fullName);
    if (!res.valid) errors.fullName = res.error;
    else out.fullName = res.value;
  }

  if (input.contactNumber !== undefined) {
    const raw = typeof input.contactNumber === "string" ? input.contactNumber.trim() : "";
    if (!raw) {
      out.contactNumber = "";
    } else {
      const res = validatePhilippineMobile(raw);
      if (!res.valid) errors.contactNumber = res.error;
      else out.contactNumber = res.value;
    }
  }

  if (input.defaultDeliveryAddress !== undefined) {
    const raw = typeof input.defaultDeliveryAddress === "string" ? input.defaultDeliveryAddress.trim().replace(/\s+/g, " ") : "";
    if (!raw) {
      out.defaultDeliveryAddress = null;
    } else if (raw.length < 10) {
      errors.defaultDeliveryAddress = "Include house/unit number, street, barangay, and city (at least 10 characters).";
    } else if (raw.length > MAX_DELIVERY_ADDRESS_LENGTH) {
      errors.defaultDeliveryAddress = `Delivery address must be ${MAX_DELIVERY_ADDRESS_LENGTH} characters or fewer.`;
    } else {
      out.defaultDeliveryAddress = raw;
    }
  }

  if (input.defaultDeliveryLandmark !== undefined) {
    const raw = typeof input.defaultDeliveryLandmark === "string" ? input.defaultDeliveryLandmark.trim() : "";
    if (raw.length > MAX_DELIVERY_LANDMARK_LENGTH) {
      errors.defaultDeliveryLandmark = `Landmark must be ${MAX_DELIVERY_LANDMARK_LENGTH} characters or fewer.`;
    } else {
      out.defaultDeliveryLandmark = raw || null;
    }
  }

  if (input.preferredBranchId !== undefined) {
    const raw = input.preferredBranchId === null || input.preferredBranchId === "" ? null : String(input.preferredBranchId).trim();
    if (raw !== null && !/^[a-z0-9_-]{1,40}$/.test(raw)) {
      errors.preferredBranchId = "Choose a valid branch.";
    } else {
      out.preferredBranchId = raw;
    }
  }

  if (input.preferredServiceMode !== undefined) {
    const raw = String(input.preferredServiceMode || "").trim().toLowerCase();
    if (!ORDER_TYPES.includes(raw)) {
      errors.preferredServiceMode = "Choose Delivery or Pick-up.";
    } else {
      out.preferredServiceMode = raw;
    }
  }

  if (input.reducedMotionPref !== undefined) {
    const raw = String(input.reducedMotionPref || "").trim().toLowerCase();
    if (!["system", "reduce", "no-preference"].includes(raw)) {
      errors.reducedMotionPref = "Choose a valid motion preference.";
    } else {
      out.reducedMotionPref = raw;
    }
  }

  if (input.themePref !== undefined) {
    const raw = String(input.themePref || "").trim().toLowerCase();
    if (!THEME_PREFS.includes(raw)) {
      errors.themePref = "Choose a valid theme preference.";
    } else {
      out.themePref = raw;
    }
  }

  const firstErrorField = Object.keys(errors)[0] || null;
  return { valid: !firstErrorField, firstErrorField, errors, normalized: out };
}

export function evaluatePasswordStrength(pw) {
  const val = typeof pw === "string" ? pw : "";
  const lengthOk = val.length >= PASSWORD_MIN_LENGTH;
  const withinByteLimit = new TextEncoder().encode(val).length <= 72;
  const noSpaces = val.length > 0 && !/\s/.test(val);
  const hasUpper = /[A-Z]/.test(val);
  const hasLower = /[a-z]/.test(val);
  const hasDigit = /\d/.test(val);
  const hasSymbol = /[^A-Za-z0-9]/.test(val);
  const valid = lengthOk && withinByteLimit && noSpaces && hasUpper && hasLower && hasDigit && hasSymbol;
  return { valid, lengthOk, hasUpper, hasLower, hasDigit, hasSymbol };
}

export function validatePasswordPolicy(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return { valid: false, error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.` };
  }
  if (new TextEncoder().encode(password).length > 72) {
    return { valid: false, error: "Password must be 72 bytes or fewer." };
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

export const MAX_FEEDBACK_TEXT_LENGTH = 500;
export const FEEDBACK_TRIAGE_STATUSES = ["new", "acknowledged", "resolved"];

export function stripFeedbackMarkup(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseOptionalRating(raw, label) {
  if (raw === null || raw === undefined || raw === "") {
    return { valid: true, value: null, error: "" };
  }
  const num = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    return { valid: false, value: null, error: `${label} must be a whole number from 1 to 5.` };
  }
  return { valid: true, value: num, error: "" };
}

export function validateCustomerFeedback(input = {}) {
  const body = input && typeof input === "object" ? input : {};
  const errors = {};

  const rawOverall = body.overallRating;
  const overallNum = typeof rawOverall === "number" ? rawOverall : Number(String(rawOverall ?? "").trim());
  if (!Number.isInteger(overallNum) || overallNum < 1 || overallNum > 5) {
    errors.overallRating = "Choose an overall rating from 1 to 5.";
  }

  const foodRes = parseOptionalRating(body.foodQualityRating, "Food quality rating");
  if (!foodRes.valid) errors.foodQualityRating = foodRes.error;

  const speedRes = parseOptionalRating(body.speedRating, "Speed rating");
  if (!speedRes.valid) errors.speedRating = speedRes.error;

  const serviceRes = parseOptionalRating(body.serviceRating, "Service rating");
  if (!serviceRes.valid) errors.serviceRating = serviceRes.error;

  let wouldOrderAgain = null;
  if (body.wouldOrderAgain !== null && body.wouldOrderAgain !== undefined && body.wouldOrderAgain !== "") {
    if (typeof body.wouldOrderAgain === "boolean") {
      wouldOrderAgain = body.wouldOrderAgain;
    } else if (body.wouldOrderAgain === "yes" || body.wouldOrderAgain === "true") {
      wouldOrderAgain = true;
    } else if (body.wouldOrderAgain === "no" || body.wouldOrderAgain === "false") {
      wouldOrderAgain = false;
    } else {
      errors.wouldOrderAgain = "Choose yes or no for ordering again.";
    }
  }

  const comment = stripFeedbackMarkup(typeof body.comment === "string" ? body.comment : "");
  if (comment.length > MAX_FEEDBACK_TEXT_LENGTH) {
    errors.comment = `Comment must be ${MAX_FEEDBACK_TEXT_LENGTH} characters or fewer.`;
  }

  const followUpNote = stripFeedbackMarkup(typeof body.followUpNote === "string" ? body.followUpNote : "");
  if (followUpNote.length > MAX_FEEDBACK_TEXT_LENGTH) {
    errors.followUpNote = `Follow-up note must be ${MAX_FEEDBACK_TEXT_LENGTH} characters or fewer.`;
  }

  const allowPublicDisplay = Boolean(body.allowPublicDisplay);

  const normalizedItems = [];
  if (body.items !== undefined && body.items !== null) {
    if (!Array.isArray(body.items)) {
      errors.items = "Item ratings must be a list.";
    } else if (body.items.length > 50) {
      errors.items = "Too many item ratings were sent.";
    } else {
      const seen = new Set();
      for (const entry of body.items) {
        if (!entry || typeof entry !== "object") {
          errors.items = "Each item rating must include an item ID and sentiment.";
          break;
        }
        const rawId = entry.orderItemId ?? entry.order_item_id;
        const idNum = typeof rawId === "number" ? rawId : Number.parseInt(String(rawId ?? "").trim(), 10);
        const sentiment = typeof entry.sentiment === "string" ? entry.sentiment.trim().toLowerCase() : "";
        if (!Number.isSafeInteger(idNum) || idNum <= 0 || !["like", "dislike"].includes(sentiment)) {
          errors.items = "Each item rating needs a valid item and like or dislike.";
          break;
        }
        if (seen.has(idNum)) continue;
        seen.add(idNum);
        normalizedItems.push({ orderItemId: idNum, sentiment });
      }
    }
  }

  const firstErrorField = Object.keys(errors)[0] || null;
  return {
    valid: !firstErrorField,
    firstErrorField,
    errors,
    normalized: {
      overallRating: Number.isInteger(overallNum) ? overallNum : null,
      foodQualityRating: foodRes.value,
      speedRating: speedRes.value,
      serviceRating: serviceRes.value,
      wouldOrderAgain,
      comment: comment || null,
      followUpNote: followUpNote || null,
      allowPublicDisplay,
      items: normalizedItems
    }
  };
}

export function validateStaffFeedbackTriage(input = {}) {
  const body = input && typeof input === "object" ? input : {};
  const nextStatus = typeof body.nextStatus === "string" ? body.nextStatus.trim().toLowerCase() : "";
  if (!FEEDBACK_TRIAGE_STATUSES.includes(nextStatus)) {
    return { valid: false, value: "", error: "Choose new, acknowledged, or resolved." };
  }
  return { valid: true, value: nextStatus, error: "" };
}

export function validateStaffFeedbackReply(input = {}) {
  const body = input && typeof input === "object" ? input : {};
  const text = stripFeedbackMarkup(typeof body.replyText === "string" ? body.replyText : "");
  if (!text) {
    return { valid: false, value: "", error: "Write a reply before sending." };
  }
  if (text.length > MAX_FEEDBACK_TEXT_LENGTH) {
    return { valid: false, value: text, error: `Reply must be ${MAX_FEEDBACK_TEXT_LENGTH} characters or fewer.` };
  }
  return { valid: true, value: text, error: "" };
}

export function normalizeEmailOtpInput(raw) {
  return String(raw || "").replace(/\D/g, "").slice(0, EMAIL_OTP_MAX_LENGTH);
}

export function validateEmailOtp(raw) {
  const cleaned = String(raw || "").replace(/[\s-]+/g, "");
  if (
    !/^\d+$/.test(cleaned) ||
    cleaned.length < EMAIL_OTP_MIN_LENGTH ||
    cleaned.length > EMAIL_OTP_MAX_LENGTH
  ) {
    return {
      valid: false,
      value: cleaned,
      lengthMatchesExpected: false,
      error: `Enter the ${EMAIL_OTP_LENGTH}-digit verification code from your email.`
    };
  }
  return {
    valid: true,
    value: cleaned,
    lengthMatchesExpected: cleaned.length === EMAIL_OTP_LENGTH,
    error: ""
  };
}

export function attachEmailOtpInput(inputEl, onCleaned) {
  if (!inputEl) return () => {};
  inputEl.type = "text";
  inputEl.inputMode = "numeric";
  inputEl.autocomplete = "one-time-code";
  inputEl.spellcheck = false;
  inputEl.maxLength = EMAIL_OTP_MAX_LENGTH + 14;
  inputEl.pattern = `\\d{${EMAIL_OTP_MIN_LENGTH},${EMAIL_OTP_MAX_LENGTH}}`;
  inputEl.placeholder = "0".repeat(EMAIL_OTP_LENGTH);

  const notify = () => {
    if (typeof onCleaned === "function") onCleaned(inputEl.value);
  };

  const handleInput = () => {
    const next = normalizeEmailOtpInput(inputEl.value);
    if (inputEl.value !== next) inputEl.value = next;
    notify();
  };

  const handlePaste = (e) => {
    if (inputEl.disabled || inputEl.readOnly) return;
    const text = e.clipboardData?.getData("text");
    if (typeof text !== "string") return;
    e.preventDefault();
    const cleaned = normalizeEmailOtpInput(text);
    const start = typeof inputEl.selectionStart === "number" ? inputEl.selectionStart : inputEl.value.length;
    const end = typeof inputEl.selectionEnd === "number" ? inputEl.selectionEnd : inputEl.value.length;
    const before = inputEl.value.slice(0, start);
    const after = inputEl.value.slice(end);
    const merged = normalizeEmailOtpInput(`${before}${cleaned}${after}`);
    inputEl.value = merged;
    const nextCaret = Math.min(merged.length, normalizeEmailOtpInput(before).length + cleaned.length);
    if (typeof inputEl.setSelectionRange === "function") {
      try {
        inputEl.setSelectionRange(nextCaret, nextCaret);
      } catch {}
    }
    notify();
  };

  inputEl.addEventListener("input", handleInput);
  inputEl.addEventListener("paste", handlePaste);
  return () => {
    inputEl.removeEventListener("input", handleInput);
    inputEl.removeEventListener("paste", handlePaste);
  };
}

export function normalizeRecoveryCodeInput(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function validateRecoveryCode(raw) {
  const cleaned = normalizeRecoveryCodeInput(raw);
  if (cleaned.length !== MFA_RECOVERY_CODE_LENGTH) {
    return {
      valid: false,
      value: cleaned,
      error: `Enter your ${MFA_RECOVERY_CODE_LENGTH}-character recovery code (XXXX-XXXX).`
    };
  }
  return { valid: true, value: cleaned, error: "" };
}
