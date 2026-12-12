import {
  CURRENCY_SYMBOL,
  VAT_RATE_PERCENT
} from "./config.js";

export function normalizePromoCode(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

export function validatePromoRule(promo, { subtotal = 0, branchId = null, now = new Date() } = {}) {
  const safeSub = Math.max(0, Math.trunc(Number(subtotal) || 0));
  if (!promo) {
    return { valid: false, discountAmount: 0, reason: "not-found", message: "Promo code is not recognized." };
  }
  if (promo.is_active === false || promo.active === false) {
    return { valid: false, discountAmount: 0, reason: "inactive", message: "This promo code is no longer active." };
  }
  const currentMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const validFrom = promo.valid_from || promo.validFrom || null;
  const validUntil = promo.valid_until || promo.validUntil || null;
  if (validFrom) {
    const startMs = new Date(validFrom).getTime();
    if (Number.isFinite(startMs) && currentMs < startMs) {
      return { valid: false, discountAmount: 0, reason: "not-started", message: "This promo code is not active yet." };
    }
  }
  if (validUntil) {
    const endMs = new Date(validUntil).getTime();
    if (Number.isFinite(endMs) && currentMs > endMs) {
      return { valid: false, discountAmount: 0, reason: "expired", message: "This promo code has expired." };
    }
  }
  const promoBranchId = promo.branch_id !== undefined ? promo.branch_id : promo.branchId || null;
  if (promoBranchId && branchId && promoBranchId !== branchId) {
    return { valid: false, discountAmount: 0, reason: "wrong-branch", message: "This promo code is not valid at the selected branch." };
  }
  const minSpend = Math.max(0, Math.trunc(Number(promo.min_spend_php ?? promo.minSpend ?? 0) || 0));
  if (safeSub < minSpend) {
    return {
      valid: false,
      discountAmount: 0,
      reason: "min-spend",
      message: `Minimum order of ${CURRENCY_SYMBOL}${minSpend.toLocaleString("en-PH")} is required for this promo code.`
    };
  }
  const type = promo.discount_type || promo.type;
  const value = Number(promo.discount_value ?? promo.value ?? 0) || 0;
  let discountAmount = 0;
  if (type === "percent") {
    const pct = Math.max(0, Math.min(100, value));
    discountAmount = Math.min(safeSub, Math.round((safeSub * pct) / 100));
  } else if (type === "fixed") {
    discountAmount = Math.max(0, Math.min(safeSub, Math.trunc(value)));
  } else {
    return { valid: false, discountAmount: 0, reason: "invalid-type", message: "Promo code is not recognized." };
  }
  return {
    valid: true,
    discountAmount,
    reason: null,
    message: promo.label || `Promo code ${normalizePromoCode(promo.code)} applied.`
  };
}

export function formatPromoLine({ code = "", label = "", ruleType = null, ruleValue = null } = {}) {
  const cleanCode = normalizePromoCode(code);
  const cleanLabel = typeof label === "string" ? label.trim() : "";
  let rateText = "";
  const numVal = Number(ruleValue);
  if (ruleType === "percent" && Number.isFinite(numVal) && numVal > 0) {
    rateText = `${Math.min(100, Math.trunc(numVal))}% off`;
  } else if (ruleType === "fixed" && Number.isFinite(numVal) && numVal > 0) {
    rateText = `${CURRENCY_SYMBOL}${Math.trunc(numVal).toLocaleString("en-PH")} off`;
  }
  const descParts = [];
  if (rateText) {
    const labelLower = cleanLabel.toLowerCase();
    const rateLower = rateText.toLowerCase();
    if (!cleanLabel) {
      descParts.push(rateText);
    } else if (labelLower.includes(rateLower)) {
      descParts.push(cleanLabel);
    } else {
      descParts.push(`${rateText} · ${cleanLabel}`);
    }
  } else if (cleanLabel) {
    descParts.push(cleanLabel);
  }
  return {
    code: cleanCode,
    rateText,
    description: descParts.join(" · ")
  };
}

export function computeOrderPricing({
  subtotal = 0,
  deliveryFeePhp = 0,
  promo = null,
  promoCode = "",
  branchId = null,
  now = new Date()
} = {}) {
  const safeSub = Math.max(0, Math.trunc(Number(subtotal) || 0));
  const safeFee = Math.max(0, Math.trunc(Number(deliveryFeePhp) || 0));
  const normalizedCode = normalizePromoCode(promoCode || (promo && promo.code) || "");

  if (normalizedCode && promo) {
    const res = validatePromoRule(promo, { subtotal: safeSub, branchId, now });
    if (res.valid) {
      const netFood = Math.max(0, safeSub - res.discountAmount);
      const vatIncluded = Math.round((netFood * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
      const ruleType = promo.discount_type || promo.type || null;
      const ruleValue = Number(promo.discount_value ?? promo.value ?? 0) || null;
      return {
        subtotal: safeSub,
        deliveryFeePhp: safeFee,
        discountType: "promo",
        discountLabel: promo.label || `Promo (${normalizedCode})`,
        discountCode: normalizedCode,
        discountRuleType: ruleType,
        discountRuleValue: ruleValue,
        discountAmount: res.discountAmount,
        promoWarning: null,
        vatRatePercent: VAT_RATE_PERCENT,
        vatIncluded,
        total: netFood + safeFee
      };
    }
    const vatIncluded = Math.round((safeSub * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
    return {
      subtotal: safeSub,
      deliveryFeePhp: safeFee,
      discountType: null,
      discountLabel: "",
      discountCode: normalizedCode,
      discountRuleType: null,
      discountRuleValue: null,
      discountAmount: 0,
      promoWarning: res.message,
      vatRatePercent: VAT_RATE_PERCENT,
      vatIncluded,
      total: safeSub + safeFee
    };
  }

  const vatIncluded = Math.round((safeSub * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
  return {
    subtotal: safeSub,
    deliveryFeePhp: safeFee,
    discountType: null,
    discountLabel: "",
    discountCode: "",
    discountRuleType: null,
    discountRuleValue: null,
    discountAmount: 0,
    promoWarning: null,
    vatRatePercent: VAT_RATE_PERCENT,
    vatIncluded,
    total: safeSub + safeFee
  };
}
