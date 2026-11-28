export const DELIVERY_STATUSES = [
  "pending_payment",
  "paid",
  "review",
  "preparing",
  "ready",
  "courier_called",
  "picked_up",
  "shipped",
  "delivered",
  "contact_failed",
  "cancelled",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

const NEXT: Record<DeliveryStatus, DeliveryStatus[]> = {
  pending_payment: ["paid", "review", "cancelled"],
  paid: ["preparing", "ready", "review", "courier_called", "shipped", "delivered", "contact_failed", "cancelled"],
  review: ["paid", "preparing", "cancelled"],
  preparing: ["ready", "courier_called", "shipped", "delivered", "contact_failed", "cancelled"],
  ready: ["courier_called", "shipped", "delivered", "contact_failed", "cancelled"],
  courier_called: ["picked_up", "contact_failed", "cancelled"],
  picked_up: ["delivered", "contact_failed"],
  shipped: ["delivered", "contact_failed"],
  delivered: [],
  contact_failed: ["courier_called", "picked_up", "shipped", "delivered", "cancelled"],
  cancelled: [],
};

export function assertDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus) {
  if (from === to) return;
  if (!NEXT[from].includes(to)) {
    throw new Error(`Teslimat durumu ${from} → ${to} geçemez`);
  }
}
