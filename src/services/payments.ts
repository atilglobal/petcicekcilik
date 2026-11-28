import { randomBytes } from "crypto";
import type { Db, Row } from "@/db/client";
import { daysBetween, eventFeasible, isoDateOnly, todayIso } from "@/domain/delivery";
import { applyBps, bi, kurusToTry, toKurus } from "@/domain/money";
import { callbackAmountToKurus, callbackToken, kurusToPaytr, refundToken, safeEqual, statusToken } from "@/domain/paytr";
import { dec } from "@/domain/money";
import { reserveOnPayment, stockQty } from "@/domain/stock";
import { AppError, getSettings, id, postEvent, requireCan, type SessionUser } from "@/services/common";
import { recomputeCommission } from "@/services/commission";
import { queueOrderNotice, queueTeamOrder, whatsappEnabled } from "@/services/notify";
import { holdMaterial, releaseActive } from "@/services/stock";
import { hoursFor } from "@/services/storefront";

export type PaytrGateway = {
  refund(input: { merchantOid: string; amount: string; reference: string }): Promise<{ status: "success" } | { status: "failed"; message: string } | { status: "unknown" }>;
  query(merchantOid: string): Promise<{ ok: true; references: string[]; refundedKurus: bigint } | { ok: false }>;
};

export function paytrConfig() {
  const merchantId = process.env.PAYTR_MERCHANT_ID || "";
  const merchantKey = process.env.PAYTR_MERCHANT_KEY || "";
  const merchantSalt = process.env.PAYTR_MERCHANT_SALT || "";
  const live = process.env.PAYTR_MODE === "live";
  const simulator = process.env.PAYTR_SIMULATOR === "1" && process.env.NODE_ENV !== "production" && process.env.VERCEL_ENV !== "production";
  return { merchantId, merchantKey, merchantSalt, live, simulator, configured: Boolean(merchantId && merchantKey && merchantSalt) };
}

export function defaultGateway(): PaytrGateway {
  return {
    refund: async (input) => {
      const cfg = paytrConfig();
      if (!cfg.configured || cfg.simulator) return { status: "unknown" };
      try {
        const body = new URLSearchParams({
          merchant_id: cfg.merchantId,
          merchant_oid: input.merchantOid,
          return_amount: input.amount,
          reference_no: input.reference,
          paytr_token: refundToken(cfg.merchantKey, cfg.merchantSalt, cfg.merchantId, input.merchantOid, input.amount),
        });
        const response = await fetch("https://www.paytr.com/odeme/iade", { method: "POST", body, signal: AbortSignal.timeout(20_000) });
        const json = (await response.json()) as { status?: string; err_msg?: string };
        if (json.status === "success") return { status: "success" };
        if (!response.ok) return { status: "unknown" };
        return { status: "failed", message: json.err_msg || "İade reddedildi" };
      } catch {
        return { status: "unknown" };
      }
    },
    query: async (merchantOid) => {
      const cfg = paytrConfig();
      if (!cfg.configured || cfg.simulator) return { ok: false };
      try {
        const body = new URLSearchParams({
          merchant_id: cfg.merchantId,
          merchant_oid: merchantOid,
          paytr_token: statusToken(cfg.merchantKey, cfg.merchantSalt, cfg.merchantId, merchantOid),
        });
        const response = await fetch("https://www.paytr.com/odeme/durum-sorgu", { method: "POST", body, signal: AbortSignal.timeout(20_000) });
        if (!response.ok) return { ok: false };
        const json = (await response.json()) as { status?: string; returns?: Array<{ return_amount?: string; reference_no?: string; return_ref_num?: string }> };
        if (json.status !== "success" || !Array.isArray(json.returns)) return { ok: false };
        let refunded = 0n;
        const references: string[] = [];
        for (const item of json.returns) {
          if (item.return_amount) refunded += toKurus(item.return_amount);
          const ref = item.reference_no || item.return_ref_num;
          if (ref) references.push(ref);
        }
        return { ok: true, references, refundedKurus: refunded };
      } catch {
        return { ok: false };
      }
    },
  };
}

export async function applyPaytrNotification(db: Db, input: { merchantOid: string; status: string; totalAmount: string; hash: string }, now = new Date()) {
  const cfg = paytrConfig();
  if (!cfg.configured) throw new AppError("PayTR yapılandırılmadı", "not_configured");
  const expected = callbackToken(cfg.merchantKey, cfg.merchantSalt, input.merchantOid, input.status, input.totalAmount);
  if (!safeEqual(expected, input.hash)) throw new AppError("Bildirim imzası geçersiz", "payment");
  const eventKey = `${input.merchantOid}:${input.status}:${input.totalAmount}`;
  const result = await db.transaction(async (tx) => {
    const inserted = await tx.query(
      `INSERT INTO payment_events (id, merchant_oid, event_key, status, total_amount) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (event_key) DO NOTHING RETURNING id`,
      [id(), input.merchantOid, eventKey, input.status, input.totalAmount],
    );
    if (!inserted.length) {
      const current = await tx.query("SELECT status FROM payments WHERE merchant_oid = $1", [input.merchantOid]);
      return { duplicate: true as const, paid: current[0]?.status === "paid" };
    }
    const payments = await tx.query("SELECT * FROM payments WHERE merchant_oid = $1 FOR UPDATE", [input.merchantOid]);
    const payment = payments[0];
    if (!payment) throw new AppError("Ödeme kaydı yok", "payment");
    const orders = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [payment.order_id]);
    const order = orders[0];
    if (payment.status === "paid") return { duplicate: true as const, paid: true };
    if (input.status !== "success") {
      await tx.query("UPDATE payments SET status = 'failed', failed_reason = $2 WHERE id = $1 AND status = 'pending'", [payment.id, "Sağlayıcı başarısız bildirdi"]);
      await releaseActive(tx, String(order.id), "held");
      await tx.query("UPDATE orders SET payment_status = 'failed' WHERE id = $1 AND payment_status = 'pending'", [order.id]);
      return { duplicate: false as const, paid: false };
    }
    const providerTotal = callbackAmountToKurus(input.totalAmount);
    if (providerTotal < bi(payment.amount_kurus)) {
      await tx.query("UPDATE orders SET status = 'review', review_required = true, review_reason = $2 WHERE id = $1", [order.id, "Bildirilen tutar sipariş tutarının altında"]);
      return { duplicate: false as const, paid: false, review: true };
    }
    await capturePayment(tx, payment, order, providerTotal, cfg.simulator || !cfg.live, now);
    return { duplicate: false as const, paid: true, orderId: String(order.id) };
  });
  if (result.paid && result.orderId) await safeDispatch(db);
  return result;
}

async function capturePayment(tx: Db, payment: Row, order: Row, providerTotal: bigint, testMode: boolean, now: Date) {
  const settings = await getSettings(tx);
  const amount = bi(payment.amount_kurus);
  const flat = settings.paytrFeeFlatKurus;
  const fee = flat == null ? applyBps(amount, settings.paytrFeeBps) : flat > amount ? amount : flat;
  const net = amount - fee;
  await tx.query(
    `UPDATE payments SET status = 'paid', paid_at = $2, provider_total_kurus = $3, paytr_fee_kurus = $4, test_mode = $5 WHERE id = $1`,
    [payment.id, now.toISOString(), providerTotal.toString(), fee.toString(), testMode],
  );
  const stockOk = await commitStock(tx, order, settings, now);
  const timeOk = deliveryStillPossible(order, now);
  const review = !stockOk || !timeOk;
  await tx.query(
    `UPDATE orders SET payment_status = 'paid', paid_at = $2, status = $3, review_required = $4, review_reason = $5, test_payment = $6 WHERE id = $1`,
    [order.id, now.toISOString(), review ? "review" : "paid", review, review ? "Ödeme alındı; stok veya teslimat yeniden doğrulanamadı" : "", testMode],
  );
  await postEvent(tx, {
    kind: "paytr_collection",
    amountKurus: amount,
    paytrDelta: net,
    reason: "PayTR tahsilatı",
    refType: "payment",
    refId: String(payment.id),
    meta: { testMode },
    at: now,
  });
  if (fee > 0n) {
    const eventId = await postEvent(tx, { kind: "paytr_fee", amountKurus: fee, reason: "PayTR komisyonu", refType: "payment", refId: String(payment.id), at: now });
    await tx.query(
      `INSERT INTO expenses (id, kind, amount_kurus, occurred_on, note, order_id, financial_event_id) VALUES ($1,'paytr_fee',$2,$3,$4,$5,$6)`,
      [id(), fee.toString(), todayIso(now), "PayTR komisyonu", order.id, eventId],
    );
  }
  if (order.coupon_code) {
    await tx.query(
      `UPDATE coupons SET used_count = used_count + 1 WHERE lower(code) = lower($1) AND (max_uses IS NULL OR used_count < max_uses)`,
      [order.coupon_code],
    );
  }
  const payload = { order: String(order.public_no), tracking: `/takip/${order.tracking_token}`, total: kurusToTry(amount).toFixed(2) };
  await queueOrderNotice(tx, {
    orderId: String(order.id),
    template: "payment_ok",
    email: String(order.sender_email),
    phone: String(order.sender_phone),
    whatsappOptIn: Boolean(order.whatsapp_opt_in),
    whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
    payload,
  });
  await queueTeamOrder(tx, {
    orderId: String(order.id),
    publicNo: String(order.public_no),
    when: String(order.delivery_date ?? ""),
    total: kurusToTry(amount).toFixed(2),
    channel: String(order.channel),
    phone: settings.teamNotifyPhone,
    whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
  });
  await recomputeCommission(tx, String(order.id));
}

async function commitStock(tx: Db, order: Row, settings: Awaited<ReturnType<typeof getSettings>>, now: Date) {
  const holds = await tx.query("SELECT * FROM reservations WHERE order_id = $1 AND status = 'held'", [order.id]);
  const expired = holds.some((row) => row.expires_at && new Date(String(row.expires_at)).getTime() < now.getTime());
  if (holds.length > 0 && !expired) {
    await tx.query("UPDATE reservations SET status = 'committed', expires_at = NULL WHERE order_id = $1 AND status = 'held'", [order.id]);
    return true;
  }
  if (holds.length > 0 && expired) await releaseActive(tx, String(order.id), "held");
  const components = await tx.query("SELECT material_id, recipe_qty, perishable, component_role FROM order_components WHERE order_id = $1", [order.id]);
  const delivery = isoDateOnly(order.delivery_date);
  const days = daysBetween(todayIso(now), delivery);
  const grouped = new Map<string, { qty: ReturnType<typeof stockQty>; optional: boolean }>();
  for (const component of components) {
    const locks = reserveOnPayment(Boolean(component.perishable), days, settings.perishableReserveLeadDays);
    if (!locks) continue;
    const materialId = String(component.material_id);
    const optional = Boolean(order.allow_substitution) && (component.component_role === "secondary" || component.component_role === "greenery");
    const current = grouped.get(materialId) ?? { qty: stockQty(0), optional: true };
    current.qty = current.qty.plus(stockQty(String(component.recipe_qty)));
    current.optional = current.optional && optional;
    grouped.set(materialId, current);
  }
  for (const [materialId, item] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ok = await holdMaterial(tx, { materialId, orderId: String(order.id), qty: item.qty, status: "committed", expiresAt: null });
    if (!ok && !item.optional) return false;
  }
  return true;
}

function deliveryStillPossible(order: Row, now: Date) {
  if (order.delivery_mode === "cargo") return true;
  if (order.event_deadline && new Date(String(order.event_deadline)).getTime() < now.getTime()) return false;
  if (order.window_end && new Date(String(order.window_end)).getTime() < now.getTime()) return false;
  return true;
}

export async function simulateSignedNotification(db: Db, merchantOid: string, status: "success" | "failed", now = new Date()) {
  const cfg = paytrConfig();
  if (!cfg.simulator) throw new AppError("PayTR simülatörü yalnız test ortamında açılır", "forbidden");
  const payments = await db.query("SELECT amount_kurus FROM payments WHERE merchant_oid = $1", [merchantOid]);
  if (!payments[0]) throw new AppError("Ödeme yok");
  const totalAmount = bi(payments[0].amount_kurus).toString();
  const hash = callbackToken(cfg.merchantKey, cfg.merchantSalt, merchantOid, status, totalAmount);
  return applyPaytrNotification(db, { merchantOid, status, totalAmount, hash }, now);
}

export async function requestRefund(db: Db, user: SessionUser, input: { orderId: string; amountKurus: bigint; reason: string }, gateway: PaytrGateway = defaultGateway(), now = new Date()) {
  requireCan(user, "refund.paytr");
  if (!input.reason.trim()) throw new AppError("İade gerekçesi gerekli");
  if (input.amountKurus <= 0n) throw new AppError("İade tutarı geçersiz");
  const prepared = await db.transaction(async (tx) => {
    const pending = await tx.query("SELECT id FROM refunds WHERE order_id = $1 AND status IN ('pending','unknown')", [input.orderId]);
    if (pending.length) throw new AppError("Sonucu belirsiz bir iade var. Yeni iade tetiklenmedi.");
    const payments = await tx.query("SELECT * FROM payments WHERE order_id = $1 AND status = 'paid' ORDER BY paid_at DESC LIMIT 1 FOR UPDATE", [input.orderId]);
    const payment = payments[0];
    if (!payment) throw new AppError("Doğrulanmış PayTR tahsilatı yok");
    const done = await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM refunds WHERE payment_id = $1 AND status = 'success'", [payment.id]);
    if (bi(done[0].total) + input.amountKurus > bi(payment.amount_kurus)) throw new AppError("Toplam iade, tahsilatı geçemez");
    const reference = `R${randomBytes(8).toString("hex").toUpperCase()}`;
    const refundId = id();
    await tx.query(
      `INSERT INTO refunds (id, payment_id, order_id, amount_kurus, reason, status, reference_no, actor_id) VALUES ($1,$2,$3,$4,$5,'pending',$6,$7)`,
      [refundId, payment.id, input.orderId, input.amountKurus.toString(), input.reason.trim(), reference, user.id],
    );
    return { refundId, reference, merchantOid: String(payment.merchant_oid), amount: kurusToPaytr(input.amountKurus) };
  });
  let outcome: { status: "success" } | { status: "failed"; message: string } | { status: "unknown" };
  try {
    outcome = await gateway.refund(prepared);
  } catch {
    outcome = { status: "unknown" };
  }
  if (outcome.status === "success") {
    await finalizeRefund(db, prepared.refundId, now);
    return { status: "success" as const };
  }
  if (outcome.status === "failed") {
    await db.query("UPDATE refunds SET status = 'failed', provider_note = $2, resolved_at = $3 WHERE id = $1", [prepared.refundId, outcome.message, now.toISOString()]);
    return { status: "failed" as const, message: outcome.message };
  }
  await db.query("UPDATE refunds SET status = 'unknown', provider_note = $2 WHERE id = $1", [prepared.refundId, "Sağlayıcı sonucu belirsiz"]);
  return { status: "unknown" as const };
}

export async function resolveUnknownRefund(db: Db, user: SessionUser, refundId: string, gateway: PaytrGateway = defaultGateway(), now = new Date()) {
  requireCan(user, "refund.paytr");
  const rows = await db.query("SELECT r.*, p.merchant_oid FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE r.id = $1", [refundId]);
  const refund = rows[0];
  if (!refund || refund.status !== "unknown") throw new AppError("Doğrulanacak belirsiz iade yok");
  const queried = await gateway.query(String(refund.merchant_oid));
  if (!queried.ok) throw new AppError("Sağlayıcı durumu doğrulanamadı. İade yeniden tetiklenmedi.");
  if (queried.references.includes(String(refund.reference_no))) {
    await finalizeRefund(db, refundId, now);
    return { status: "success" as const };
  }
  await db.query("UPDATE refunds SET status = 'failed', provider_note = $2, resolved_at = $3 WHERE id = $1 AND status = 'unknown'", [refundId, "Durum sorgusunda bu iade yok", now.toISOString()]);
  return { status: "absent" as const };
}

async function finalizeRefund(db: Db, refundId: string, now: Date) {
  await db.transaction(async (tx) => {
    const rows = await tx.query("SELECT * FROM refunds WHERE id = $1 FOR UPDATE", [refundId]);
    const refund = rows[0];
    if (!refund || refund.status === "success") return;
    const amount = bi(refund.amount_kurus);
    const { balances, lockFinance } = await import("@/services/common");
    await lockFinance(tx);
    const book = await balances(tx);
    const fromPaytr = book.paytr >= amount ? amount : book.paytr > 0n ? book.paytr : 0n;
    const fromBank = amount - fromPaytr;
    await postEvent(tx, {
      kind: "paytr_refund",
      amountKurus: amount,
      paytrDelta: -fromPaytr,
      bankDelta: -fromBank,
      reason: String(refund.reason),
      actorId: String(refund.actor_id),
      refType: "refund",
      refId: refundId,
      at: now,
    });
    await tx.query("UPDATE refunds SET status = 'success', resolved_at = $2 WHERE id = $1", [refundId, now.toISOString()]);
    const paid = await tx.query("SELECT amount_kurus FROM payments WHERE id = $1", [refund.payment_id]);
    const refunded = await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM refunds WHERE payment_id = $1 AND status = 'success'", [refund.payment_id]);
    const full = bi(refunded[0].total) >= bi(paid[0].amount_kurus);
    await tx.query("UPDATE orders SET payment_status = $2 WHERE id = $1", [refund.order_id, full ? "refunded" : "partial_refund"]);
    await recomputeCommission(tx, String(refund.order_id));
  });
}

export async function safeDispatch(db: Db) {
  try {
    const { dispatchQueued } = await import("@/services/notify");
    await dispatchQueued(db);
  } catch {
    return;
  }
}

export function eventCheck(now: Date, settings: Awaited<ReturnType<typeof getSettings>>, travel: number, deadline: Date, venue: Date | null) {
  return eventFeasible({ now, hours: hoursFor(settings, settings.maxDaysEvent), travelMinutes: travel, deadline, venueAccept: venue });
}
