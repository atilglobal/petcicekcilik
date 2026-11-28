import type { Db } from "@/db/client";
import { commissionAmount, commissionBase } from "@/domain/commission";
import { bi, dec, toKurus } from "@/domain/money";
import { AppError, getSettings, id, mapUser, requireCan, type SessionUser } from "@/services/common";

export async function recomputeCommission(db: Db, orderId: string) {
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = orders[0];
  if (!order || order.source !== "instagram") return null;
  const settings = await getSettings(db);
  const payments = await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM payments WHERE order_id = $1 AND status = 'paid'", [orderId]);
  const refunds = await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM refunds WHERE order_id = $1 AND status = 'success'", [orderId]);
  const adjustments = await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM order_adjustments WHERE order_id = $1", [orderId]);
  const shopSale = bi(payments[0]?.total ?? 0) === 0n ? bi(order.total_kurus) : bi(payments[0]?.total ?? 0);
  const sale = (bi(payments[0]?.total ?? 0) > 0n ? bi(payments[0].total) : shopSale) - bi(refunds[0]?.total ?? 0) + bi(adjustments[0]?.total ?? 0);
  const components = await db.query("SELECT * FROM order_components WHERE order_id = $1", [orderId]);
  let cost = dec(0);
  let pending = false;
  for (const component of components) {
    if (!component.consumed) pending = true;
    else {
      const net = dec(String(component.actual_qty ?? 0)).minus(dec(String(component.returned_qty ?? 0)));
      cost = cost.plus(dec(String(component.unit_cost_try ?? 0)).mul(net));
    }
  }
  const costKurus = toKurus(cost);
  const cargo = order.delivery_mode === "cargo";
  const courierKnown = order.courier_cost_kurus != null || cargo;
  const courier = bi(order.courier_cost_kurus ?? 0);
  const complete = order.status === "delivered" && !pending && courierKnown && (order.payment_status === "paid" || order.payment_status === "partial_refund" || order.payment_status === "refunded");
  const base = commissionBase(sale, costKurus, courier);
  const desired = commissionAmount(base, settings.mediaCommissionBps);
  if (!complete && desired <= 0n) {
    await db.query("UPDATE commissions SET superseded = true WHERE order_id = $1 AND kind = 'estimate' AND superseded = false AND id NOT IN (SELECT commission_id FROM commission_allocations)", [orderId]);
    return null;
  }
  const rows = await db.query(
    `SELECT c.*, EXISTS(SELECT 1 FROM commission_allocations a WHERE a.commission_id = c.id) AS allocated
     FROM commissions c WHERE c.order_id = $1 AND c.superseded = false`,
    [orderId],
  );
  const locked = rows.filter((row) => row.allocated === true || row.allocated === "t" || row.allocated === 1);
  const basis = rows.reduce((sum, row) => sum + bi(row.amount_kurus), 0n);
  const mediaId = await mediaUser(db, String(order.instagram_code ?? ""));
  if (locked.length === 0) {
    await db.query("UPDATE commissions SET superseded = true WHERE order_id = $1 AND superseded = false", [orderId]);
    if (desired <= 0n) return null;
    const commissionId = id();
    await db.query(
      `INSERT INTO commissions (id, order_id, media_user_id, kind, amount_kurus, base_kurus, rate_bps)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [commissionId, orderId, mediaId, complete ? "final" : "estimate", desired.toString(), base.toString(), settings.mediaCommissionBps],
    );
    return commissionId;
  }
  const delta = desired - basis;
  if (delta === 0n) return null;
  const commissionId = id();
  await db.query(
    `INSERT INTO commissions (id, order_id, media_user_id, kind, amount_kurus, base_kurus, rate_bps)
     VALUES ($1,$2,$3,'adjustment',$4,$5,$6)`,
    [commissionId, orderId, mediaId, delta.toString(), base.toString(), settings.mediaCommissionBps],
  );
  return commissionId;
}

async function mediaUser(db: Db, code: string): Promise<string | null> {
  if (code) {
    const links = await db.query("SELECT media_user_id FROM instagram_links WHERE code = $1", [code]);
    if (links[0]?.media_user_id) return String(links[0].media_user_id);
  }
  const users = await db.query("SELECT id FROM users WHERE role = 'media' AND active = true ORDER BY created_at LIMIT 1");
  return users[0] ? String(users[0].id) : null;
}

export async function listCommissions(db: Db, user: SessionUser) {
  if (user.role === "media") return db.query("SELECT * FROM commissions WHERE media_user_id = $1 ORDER BY created_at", [user.id]);
  const { requireCan } = await import("@/services/common");
  requireCan(user, "finance.read");
  return db.query("SELECT * FROM commissions ORDER BY created_at");
}

export async function payCommissions(db: Db, userId: string, input: { commissionIds: string[]; source: "cash" | "bank"; paidOn: string; note: string }) {
  const actors = await db.query("SELECT * FROM users WHERE id = $1 AND active = true", [userId]);
  if (!actors[0]) throw new AppError("Yetkisiz", "forbidden");
  requireCan(mapUser(actors[0]), "commission.pay");
  if (input.commissionIds.length === 0) throw new AppError("Hak ediş seçilmedi");
  return db.transaction(async (tx) => {
    const rows = [];
    for (const commissionId of input.commissionIds) {
      const found = await tx.query("SELECT * FROM commissions WHERE id = $1 AND superseded = false AND kind IN ('final','adjustment') FOR UPDATE", [commissionId]);
      if (!found[0]) throw new AppError("Hak ediş bulunamadı veya henüz kesin değil");
      const taken = await tx.query("SELECT id FROM commission_allocations WHERE commission_id = $1", [commissionId]);
      if (taken.length) throw new AppError("Seçilen hak ediş daha önce ödemeye girmiş");
      rows.push(found[0]);
    }
    const total = rows.reduce((sum, row) => sum + bi(row.amount_kurus), 0n);
    if (total <= 0n) throw new AppError("Ödenecek net tutar yok");
    const { balances, postEvent, lockFinance } = await import("@/services/common");
    await lockFinance(tx);
    const book = await balances(tx);
    const pot = input.source === "cash" ? book.cash : book.bank;
    if (total > pot) throw new AppError("Kasada veya bankada yeterli para yok");
    const paymentId = id();
    const eventId = await postEvent(tx, {
      kind: "commission_payment",
      amountKurus: total,
      cashDelta: input.source === "cash" ? -total : 0n,
      bankDelta: input.source === "bank" ? -total : 0n,
      reason: input.note || "Medyacı toplu ödemesi",
      actorId: userId,
      refType: "commission_payment",
      refId: paymentId,
    });
    await tx.query(
      `INSERT INTO commission_payments (id, paid_on, total_kurus, source, actor_id, note) VALUES ($1,$2,$3,$4,$5,$6)`,
      [paymentId, input.paidOn, total.toString(), input.source, userId, input.note || ""],
    );
    for (const row of rows) {
      await tx.query("INSERT INTO commission_allocations (id, payment_id, commission_id, amount_kurus) VALUES ($1,$2,$3,$4)", [
        id(),
        paymentId,
        row.id,
        bi(row.amount_kurus).toString(),
      ]);
    }
    return { paymentId, total, eventId };
  });
}
