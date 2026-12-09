import {
  CURRENCY_SYMBOL,
  SC_PWD_DISCOUNT_PERCENT,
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

export function computeSeniorPwdDiscount(subtotal) {
  const safeSub = Math.max(0, Math.trunc(Number(subtotal) || 0));
  const vatExemptSales = safeSub / (1 + VAT_RATE_PERCENT / 100);
  const roundedVatExemptSales = Math.round(vatExemptSales);
  const netFoodPayable = Math.round(vatExemptSales * (1 - SC_PWD_DISCOUNT_PERCENT / 100));
  const vatExemption = safeSub - roundedVatExemptSales;
  const statutoryDiscount = roundedVatExemptSales - netFoodPayable;
  const totalDiscount = safeSub - netFoodPayable;

  return {
    subtotal: safeSub,
    vatExemptSales: roundedVatExemptSales,
    vatExemption,
    statutoryDiscount,
    totalDiscount,
    netFoodPayable,
    vatIncluded: 0
  };
}

export function computeOrderPricing({
  subtotal = 0,
  deliveryFeePhp = 0,
  promo = null,
  promoCode = "",
  seniorPwdType = "",
  branchId = null,
  now = new Date()
} = {}) {
  const safeSub = Math.max(0, Math.trunc(Number(subtotal) || 0));
  const safeFee = Math.max(0, Math.trunc(Number(deliveryFeePhp) || 0));
  const normalizedCode = normalizePromoCode(promoCode || (promo && promo.code) || "");
  const normalizedScPwd = seniorPwdType === "senior" || seniorPwdType === "pwd" ? seniorPwdType : "";

  if (normalizedScPwd) {
    const sc = computeSeniorPwdDiscount(safeSub);
    return {
      subtotal: safeSub,
      deliveryFeePhp: safeFee,
      discountType: normalizedScPwd,
      discountLabel: normalizedScPwd === "senior"
        ? `Senior Citizen (${SC_PWD_DISCOUNT_PERCENT}% + VAT-exempt)`
        : `PWD (${SC_PWD_DISCOUNT_PERCENT}% + VAT-exempt)`,
      discountCode: "",
      discountAmount: sc.totalDiscount,
      vatExemptSales: sc.vatExemptSales,
      vatExemption: sc.vatExemption,
      statutoryDiscount: sc.statutoryDiscount,
      promoWarning: normalizedCode ? "Senior Citizen / PWD discounts cannot be combined with promo codes." : null,
      vatRatePercent: VAT_RATE_PERCENT,
      vatIncluded: 0,
      vatExempt: true,
      total: sc.netFoodPayable + safeFee,
      counterVerificationNote: "Senior Citizen / PWD ID verified upon hand-off or counter payment"
    };
  }

  if (normalizedCode && promo) {
    const res = validatePromoRule(promo, { subtotal: safeSub, branchId, now });
    if (res.valid) {
      const netFood = Math.max(0, safeSub - res.discountAmount);
      const vatIncluded = Math.round((netFood * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
      return {
        subtotal: safeSub,
        deliveryFeePhp: safeFee,
        discountType: "promo",
        discountLabel: promo.label || `Promo (${normalizedCode})`,
        discountCode: normalizedCode,
        discountAmount: res.discountAmount,
        vatExemptSales: 0,
        vatExemption: 0,
        statutoryDiscount: 0,
        promoWarning: null,
        vatRatePercent: VAT_RATE_PERCENT,
        vatIncluded,
        vatExempt: false,
        total: netFood + safeFee,
        counterVerificationNote: null
      };
    }
    const vatIncluded = Math.round((safeSub * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
    return {
      subtotal: safeSub,
      deliveryFeePhp: safeFee,
      discountType: null,
      discountLabel: "",
      discountCode: normalizedCode,
      discountAmount: 0,
      vatExemptSales: 0,
      vatExemption: 0,
      statutoryDiscount: 0,
      promoWarning: res.message,
      vatRatePercent: VAT_RATE_PERCENT,
      vatIncluded,
      vatExempt: false,
      total: safeSub + safeFee,
      counterVerificationNote: null
    };
  }

  const vatIncluded = Math.round((safeSub * VAT_RATE_PERCENT) / (100 + VAT_RATE_PERCENT));
  return {
    subtotal: safeSub,
    deliveryFeePhp: safeFee,
    discountType: null,
    discountLabel: "",
    discountCode: "",
    discountAmount: 0,
    vatExemptSales: 0,
    vatExemption: 0,
    statutoryDiscount: 0,
    promoWarning: null,
    vatRatePercent: VAT_RATE_PERCENT,
    vatIncluded,
    vatExempt: false,
    total: safeSub + safeFee,
    counterVerificationNote: null
  };
}
