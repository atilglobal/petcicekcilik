import type { Db } from "@/db/client";
import { isoDateOnly, materialAlert, reminderDue, todayIso } from "@/domain/delivery";
import { reserveOnPayment, stockQty } from "@/domain/stock";
import { dec } from "@/domain/money";
import { getSettings } from "@/services/common";
import { queueTeamReminder, whatsappEnabled } from "@/services/notify";
import { releaseActive } from "@/services/stock";
import { holdMaterial } from "@/services/stock";

export async function releaseExpiredReservations(db: Db, now = new Date()) {
  const rows = await db.query("SELECT DISTINCT order_id FROM reservations WHERE status = 'held' AND expires_at IS NOT NULL AND expires_at < $1", [now.toISOString()]);
  for (const row of rows) {
    await db.transaction(async (tx) => {
      const payment = await tx.query("SELECT status FROM payments WHERE order_id = $1 AND status = 'paid'", [row.order_id]);
      if (payment.length) return;
      await releaseActive(tx, String(row.order_id), "held");
    });
  }
}

export async function remindTomorrow(db: Db, now = new Date()) {
  const settings = await getSettings(db);
  const today = todayIso(now);
  const orders = await db.query("SELECT id, public_no, delivery_date, materials_ready FROM orders WHERE status IN ('paid','preparing','ready','review') AND delivery_date IS NOT NULL");
  let queued = 0;
  for (const order of orders) {
    if (!reminderDue(today, isoDateOnly(order.delivery_date), Boolean(order.materials_ready))) continue;
    if (!settings.teamNotifyPhone) continue;
    await queueTeamReminder(db, {
      orderId: String(order.id),
      delivery: String(order.delivery_date),
      phone: settings.teamNotifyPhone,
      whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
      publicNo: String(order.public_no),
    });
    queued += 1;
  }
  return queued;
}

export async function upcomingAlerts(db: Db, now = new Date()) {
  const today = todayIso(now);
  const orders = await db.query("SELECT id, public_no, delivery_date, materials_ready, status FROM orders WHERE status NOT IN ('cancelled','delivered','pending_payment')");
  return orders.filter((order) => materialAlert(today, order.delivery_date ? isoDateOnly(order.delivery_date) : null, Boolean(order.materials_ready)));
}

export async function reserveDuePerishables(db: Db, now = new Date()) {
  const settings = await getSettings(db);
  const today = todayIso(now);
  const orders = await db.query("SELECT * FROM orders WHERE payment_status IN ('paid','partial_refund') AND status NOT IN ('cancelled','delivered')");
  for (const order of orders) {
    if (!order.delivery_date) continue;
    const { daysBetween } = await import("@/domain/delivery");
    const days = daysBetween(today, String(order.delivery_date));
    const components = await db.query("SELECT * FROM order_components WHERE order_id = $1 AND consumed = false AND perishable = true", [order.id]);
    for (const component of components) {
      if (!reserveOnPayment(true, days, settings.perishableReserveLeadDays)) continue;
      const existing = await db.query("SELECT id FROM reservations WHERE order_id = $1 AND material_id = $2 AND status IN ('held','committed')", [order.id, component.material_id]);
      if (existing.length) continue;
      await holdMaterial(db, { materialId: String(component.material_id), orderId: String(order.id), qty: stockQty(dec(String(component.recipe_qty))), status: "committed", expiresAt: null });
    }
  }
}
