import { ORDER_TYPE_DELIVERY } from "./config.js";

export const ORDER_STATUS_PLACED = "placed";
export const ORDER_STATUS_RECEIVED = "received";
export const ORDER_STATUS_PREPARING = "preparing";
export const ORDER_STATUS_READY_PICKUP = "ready_for_pickup";
export const ORDER_STATUS_READY_DELIVERY = "ready_for_delivery";
export const ORDER_STATUS_OUT_FOR_DELIVERY = "out_for_delivery";
export const ORDER_STATUS_COMPLETED = "completed";
export const ORDER_STATUS_CANCELLED = "cancelled";

export const PICKUP_STATUS_FLOW = [
  ORDER_STATUS_PLACED,
  ORDER_STATUS_RECEIVED,
  ORDER_STATUS_PREPARING,
  ORDER_STATUS_READY_PICKUP,
  ORDER_STATUS_COMPLETED
];

export const DELIVERY_STATUS_FLOW = [
  ORDER_STATUS_PLACED,
  ORDER_STATUS_RECEIVED,
  ORDER_STATUS_PREPARING,
  ORDER_STATUS_READY_DELIVERY,
  ORDER_STATUS_OUT_FOR_DELIVERY,
  ORDER_STATUS_COMPLETED
];

export const ALL_ORDER_STATUSES = [
  ORDER_STATUS_PLACED,
  ORDER_STATUS_RECEIVED,
  ORDER_STATUS_PREPARING,
  ORDER_STATUS_READY_PICKUP,
  ORDER_STATUS_READY_DELIVERY,
  ORDER_STATUS_OUT_FOR_DELIVERY,
  ORDER_STATUS_COMPLETED,
  ORDER_STATUS_CANCELLED
];

export const ORDER_STATUS_LABELS = {
  placed: "Order Placed",
  received: "Received",
  preparing: "Preparing",
  ready_for_pickup: "Ready for Pick-up",
  ready_for_delivery: "Ready for Delivery",
  out_for_delivery: "Out for Delivery",
  completed: "Completed",
  cancelled: "Cancelled"
};

export const ORDER_STATUS_DESCRIPTIONS = {
  placed: "Order submitted to the branch counter and awaiting confirmation.",
  received: "Confirmed by the branch cashier and queued for the kitchen.",
  preparing: "Kitchen staff are grilling and packing your order.",
  ready_for_pickup: "Your order is packed and ready for pick-up at the branch counter.",
  ready_for_delivery: "Your order is packed and awaiting dispatch from the branch.",
  out_for_delivery: "Your order is on the way to your delivery address.",
  completed: "Order fulfilled and settled. Thank you for ordering with MenuBurger.",
  cancelled: "This order was cancelled and deducted branch inventory was restored."
};

export function getStatusFlowForOrderType(orderType) {
  return orderType === ORDER_TYPE_DELIVERY ? DELIVERY_STATUS_FLOW : PICKUP_STATUS_FLOW;
}

export function getNextStatusForOrder(orderType, currentStatus) {
  const flow = getStatusFlowForOrderType(orderType);
  const idx = flow.indexOf(currentStatus);
  if (idx < 0 || idx >= flow.length - 1) return null;
  return flow[idx + 1];
}

export function canCustomerCancel(status) {
  return status === ORDER_STATUS_PLACED;
}

export function canStaffTransition(roleCode, orderType, currentStatus, nextStatus) {
  if (!roleCode || !currentStatus || !nextStatus) return false;
  if (currentStatus === ORDER_STATUS_COMPLETED || currentStatus === ORDER_STATUS_CANCELLED) return false;
  if (nextStatus === ORDER_STATUS_CANCELLED) {
    return (
      currentStatus === ORDER_STATUS_PLACED &&
      (roleCode === "cashier" || roleCode === "branch_manager" || roleCode === "administrator")
    );
  }
  const expectedNext = getNextStatusForOrder(orderType, currentStatus);
  if (expectedNext !== nextStatus) return false;
  if (roleCode === "administrator" || roleCode === "branch_manager") return true;
  if (roleCode === "kitchen_staff") {
    return (
      (currentStatus === ORDER_STATUS_RECEIVED && nextStatus === ORDER_STATUS_PREPARING) ||
      (currentStatus === ORDER_STATUS_PREPARING && (nextStatus === ORDER_STATUS_READY_PICKUP || nextStatus === ORDER_STATUS_READY_DELIVERY))
    );
  }
  if (roleCode === "cashier") {
    return (
      (currentStatus === ORDER_STATUS_PLACED && nextStatus === ORDER_STATUS_RECEIVED) ||
      (currentStatus === ORDER_STATUS_READY_DELIVERY && nextStatus === ORDER_STATUS_OUT_FOR_DELIVERY) ||
      ((currentStatus === ORDER_STATUS_READY_PICKUP || currentStatus === ORDER_STATUS_OUT_FOR_DELIVERY) && nextStatus === ORDER_STATUS_COMPLETED)
    );
  }
  return false;
}
