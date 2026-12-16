export const CART_STORAGE_KEY = "menuburger_cart_v3";
export const PREFS_STORAGE_KEY = "menuburger_prefs_v3";
export const ORDER_TOKENS_STORAGE_KEY = "menuburger_order_tokens_v3";
export const BRANCH_STORAGE_KEY = "menuburger_branch_v2";
export const CUSTOMER_CACHE_ORDERS_KEY = "menuburger_orders_cache_v1";
export const CUSTOMER_UI_PREFS_KEY = "menuburger_ui_prefs_v1";
export const CUSTOMER_PROFILE_CACHE_KEY = "menuburger_customer_cache_v1";
export const BROADCAST_CHANNEL_NAME = "menuburger_sync_v3";
export const CART_SCHEMA_VERSION = 4;

export const MIN_QTY = 1;
export const MAX_QTY = 20;
export const VAT_RATE_PERCENT = 12;

export const MAX_SPECIAL_REQUEST_LENGTH = 100;
export const SPECIAL_REQUEST_COUNTER_SHOW_AT = 75;
export const MAX_ORDER_NOTE_LENGTH = 200;
export const ORDER_NOTE_COUNTER_SHOW_AT = 160;
export const MAX_DELIVERY_ADDRESS_LENGTH = 240;
export const MAX_DELIVERY_LANDMARK_LENGTH = 120;

export const UNDO_WINDOW_MS = 5000;
export const MAX_SAVED_ORDER_TOKENS = 20;

export const CURRENCY_SYMBOL = "₱";
export const ORDER_NUMBER_PREFIX = "MB";

export const ORDER_TYPE_DELIVERY = "delivery";
export const ORDER_TYPE_PICKUP = "pickup";
export const ORDER_TYPES = [ORDER_TYPE_DELIVERY, ORDER_TYPE_PICKUP];
export const DEFAULT_ORDER_TYPE = ORDER_TYPE_PICKUP;

export const PAYMENT_METHOD_CASH = "cash";
export const PAYMENT_METHOD_COUNTER = "pay_at_counter";

export const PAYMENT_METHODS_BY_TYPE = {
  delivery: [PAYMENT_METHOD_CASH],
  pickup: [PAYMENT_METHOD_COUNTER]
};

export const PAYMENT_METHOD_LABELS = {
  cash: "Cash",
  pay_at_counter: "Pay at the Counter"
};

export const ORDER_TYPE_LABELS = {
  delivery: "Delivery",
  pickup: "Pick-up"
};

export const STAFF_ROLES = {
  administrator: { code: "administrator", label: "Administrator", branchScoped: false, homePath: "/staff/admin" },
  branch_manager: { code: "branch_manager", label: "Branch Manager", branchScoped: true, homePath: "/staff/manager" },
  cashier: { code: "cashier", label: "Cashier", branchScoped: true, homePath: "/staff/cashier" },
  kitchen_staff: { code: "kitchen_staff", label: "Kitchen Staff", branchScoped: true, homePath: "/staff/kitchen" },
  inventory_staff: { code: "inventory_staff", label: "Inventory Staff", branchScoped: true, homePath: "/staff/inventory" },
  procurement_officer: { code: "procurement_officer", label: "Procurement Officer", branchScoped: false, homePath: "/staff/procurement" },
  accountant: { code: "accountant", label: "Accountant", branchScoped: false, homePath: "/staff/accountant" }
};

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_HISTORY_DEPTH = 5;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export const EMAIL_OTP_LENGTH = 6;
export const EMAIL_OTP_MIN_LENGTH = EMAIL_OTP_LENGTH;
export const EMAIL_OTP_MAX_LENGTH = 10;
export const EMAIL_OTP_TTL_SECONDS = 600;
export const EMAIL_OTP_TTL_MINUTES = EMAIL_OTP_TTL_SECONDS / 60;
export const EMAIL_OTP_RESEND_COOLDOWN_SEC = 60;
export const MFA_RECOVERY_CODE_LENGTH = 8;

export function getFixedPaymentMethod(orderType) {
  return orderType === ORDER_TYPE_DELIVERY ? PAYMENT_METHOD_CASH : PAYMENT_METHOD_COUNTER;
}

export function formatPeso(amount) {
  const whole = Math.round(Number(amount) || 0);
  return `${CURRENCY_SYMBOL}${whole.toLocaleString("en-PH")}`;
}
