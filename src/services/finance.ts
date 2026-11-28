import type { Db } from "@/db/client";
import { closePeriod, type AdvanceCarry } from "@/domain/closing";
import { bi, dec, toKurus } from "@/domain/money";
import { todayIso, zonedToUtc } from "@/domain/delivery";
import { AppError, balances, id, lockFinance, partnerPayable, postEvent, requireCan, type SessionUser } from "@/services/common";
import { payCommissions } from "@/services/commission";

export async function recordOperatingExpense(db: Db, user: SessionUser, input: { kind: "rent" | "salary" | "general" | "supplier_payment"; amountKurus: bigint; source: "cash" | "bank"; note: string; occurredOn: string }) {
  requireCan(user, "expense.write");
  if (input.amountKurus <= 0n || !input.note.trim()) throw new AppError("Gider tutarı ve notu gerekli");
  return db.transaction(async (tx) => {
    await lockFinance(tx);
    const book = await balances(tx);
    const pot = input.source === "cash" ? book.cash : book.bank;
    if (input.amountKurus > pot) throw new AppError("Seçilen hesapta yeterli bakiye yok");
    const expenseId = id();
    const supplier = input.kind === "supplier_payment";
    const eventId = await postEvent(tx, {
      kind: supplier ? "supplier_payment" : "operating_expense",
      amountKurus: input.amountKurus,
      cashDelta: input.source === "cash" ? -input.amountKurus : 0n,
      bankDelta: input.source === "bank" ? -input.amountKurus : 0n,
      payableDelta: supplier ? -input.amountKurus : 0n,
      reason: input.note.trim(),
      actorId: user.id,
      refType: "expense",
      refId: expenseId,
    });
    await tx.query(
      `INSERT INTO expenses (id, kind, amount_kurus, occurred_on, note, financial_event_id, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [expenseId, input.kind, input.amountKurus.toString(), input.occurredOn, input.note.trim(), eventId, user.id],
    );
    return expenseId;
  });
}

export async function giveAdvance(db: Db, user: SessionUser, input: { partner: 1 | 2; amountKurus: bigint; source: "cash" | "bank"; budget: "daily" | "reserve"; note: string }, now = new Date()) {
  requireCan(user, "advance");
  if (input.amountKurus <= 0n || !input.note.trim()) throw new AppError("Avans tutarı ve notu gerekli");
  return db.transaction(async (tx) => {
    await lockFinance(tx);
    const book = await balances(tx);
    const pot = input.source === "cash" ? book.cash : book.bank;
    if (input.amountKurus > pot) throw new AppError("Avans, kullanılabilir parayı aşıyor");
    await postEvent(tx, {
      kind: "partner_advance",
      amountKurus: input.amountKurus,
      cashDelta: input.source === "cash" ? -input.amountKurus : 0n,
      bankDelta: input.source === "bank" ? -input.amountKurus : 0n,
      budgetDailyDelta: input.budget === "daily" ? -input.amountKurus : 0n,
      budgetReserveDelta: input.budget === "reserve" ? -input.amountKurus : 0n,
      p1Advance: input.partner === 1 ? input.amountKurus : 0n,
      p2Advance: input.partner === 2 ? input.amountKurus : 0n,
      reason: input.note.trim(),
      actorId: user.id,
      meta: { partner: input.partner, source: input.budget },
      at: now,
    });
  });
}

export async function transferBudget(db: Db, user: SessionUser, input: { from: "daily" | "reserve"; amountKurus: bigint; note: string }) {
  requireCan(user, "budget.transfer");
  if (input.amountKurus <= 0n || !input.note.trim()) throw new AppError("Aktarım tutarı ve notu gerekli");
  await db.transaction(async (tx) => {
    await lockFinance(tx);
    const book = await balances(tx);
    const pot = input.from === "daily" ? book.budgetDaily : book.budgetReserve;
    if (input.amountKurus > pot) throw new AppError("Kaynak bütçe yetersiz");
    await postEvent(tx, {
      kind: "budget_transfer",
      amountKurus: input.amountKurus,
      budgetDailyDelta: input.from === "daily" ? -input.amountKurus : input.amountKurus,
      budgetReserveDelta: input.from === "reserve" ? -input.amountKurus : input.amountKurus,
      reason: input.note.trim(),
      actorId: user.id,
    });
  });
}

export async function payPartner(db: Db, user: SessionUser, input: { partner: 1 | 2; amountKurus: bigint; source: "cash" | "bank"; note: string }, now = new Date()) {
  requireCan(user, "partner.pay");
  if (input.amountKurus <= 0n || !input.note.trim()) throw new AppError("Ödeme tutarı ve notu gerekli");
  await db.transaction(async (tx) => {
    await lockFinance(tx);
    const book = await balances(tx);
    const payable = partnerPayable(book, input.partner);
    const pot = input.source === "cash" ? book.cash : book.bank;
    if (input.amountKurus > payable) throw new AppError("Tutar ödenebilir payı aşıyor");
    if (input.amountKurus > pot) throw new AppError("Kullanılabilir para yetersiz. PayTR bekleyen tutar bu ödemeye dahil değil.");
    await postEvent(tx, {
      kind: "partner_payment",
      amountKurus: input.amountKurus,
      cashDelta: input.source === "cash" ? -input.amountKurus : 0n,
      bankDelta: input.source === "bank" ? -input.amountKurus : 0n,
      p1Paid: input.partner === 1 ? input.amountKurus : 0n,
      p2Paid: input.partner === 2 ? input.amountKurus : 0n,
      reason: input.note.trim(),
      actorId: user.id,
      at: now,
    });
  });
}

export async function settlePaytr(db: Db, user: SessionUser, amountKurus: bigint, note: string, now = new Date()) {
  requireCan(user, "paytr.settle");
  if (amountKurus <= 0n) throw new AppError("Aktarım tutarı geçersiz");
  await db.transaction(async (tx) => {
    await lockFinance(tx);
    const book = await balances(tx);
    if (amountKurus > book.paytr) throw new AppError("PayTR bakiyesinden fazla aktarım yapılamaz");
    await postEvent(tx, {
      kind: "paytr_settlement",
      amountKurus,
      paytrDelta: -amountKurus,
      bankDelta: amountKurus,
      reason: note || "PayTR banka aktarımı",
      actorId: user.id,
      at: now,
    });
  });
}

export async function correctFinance(db: Db, user: SessionUser, input: { correctsEventId?: string; reason: string; cashDelta?: bigint; bankDelta?: bigint; paytrDelta?: bigint; amountKurus?: bigint }) {
  requireCan(user, "finance.correct");
  if (!input.reason.trim()) throw new AppError("Düzeltme gerekçesi gerekli");
  await postEvent(db, {
    kind: "correction",
    amountKurus: input.amountKurus ?? 0n,
    cashDelta: input.cashDelta ?? 0n,
    bankDelta: input.bankDelta ?? 0n,
    paytrDelta: input.paytrDelta ?? 0n,
    reason: input.reason.trim(),
    actorId: user.id,
    correctsEventId: input.correctsEventId ?? null,
    refType: input.correctsEventId ? "financial_event" : null,
    refId: input.correctsEventId ?? null,
  });
}

export async function closeMonth(db: Db, user: SessionUser, year: number, month: number, now = new Date()) {
  requireCan(user, "close.month");
  return db.transaction(async (tx) => {
    await lockFinance(tx);
    const existing = await tx.query("SELECT id FROM month_closes WHERE year = $1 AND month = $2", [year, month]);
    if (existing.length) throw new AppError("Bu ay zaten kapanmış");
    const start = zonedToUtc(year, month, 1, 0, 0);
    const end = month === 12 ? zonedToUtc(year + 1, 1, 1, 0, 0) : zonedToUtc(year, month + 1, 1, 0, 0);
    const startIso = start.toISOString();
    const endIso = end.toISOString();
    const startDate = todayIso(start);
    const endDate = todayIso(end);
    const revenue = bi((await tx.query("SELECT COALESCE(SUM(total_kurus),0) AS total FROM orders WHERE status = 'delivered' AND delivered_at >= $1 AND delivered_at < $2", [startIso, endIso]))[0].total);
    const adjustments = bi((await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM order_adjustments WHERE created_at >= $1 AND created_at < $2", [startIso, endIso]))[0].total);
    const refunds = bi((await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM refunds WHERE status = 'success' AND resolved_at >= $1 AND resolved_at < $2", [startIso, endIso]))[0].total);
    const componentRows = await tx.query(
      `SELECT c.unit_cost_try, c.actual_qty, c.returned_qty FROM order_components c
       JOIN orders o ON o.id = c.order_id
       WHERE o.status = 'delivered' AND o.delivered_at >= $1 AND o.delivered_at < $2 AND c.consumed = true`,
      [startIso, endIso],
    );
    let cost = dec(0);
    for (const row of componentRows) cost = cost.plus(dec(String(row.unit_cost_try ?? 0)).mul(dec(String(row.actual_qty ?? 0)).minus(dec(String(row.returned_qty ?? 0)))));
    const courier = bi((await tx.query("SELECT COALESCE(SUM(courier_cost_kurus),0) AS total FROM orders WHERE status = 'delivered' AND delivered_at >= $1 AND delivered_at < $2", [startIso, endIso]))[0].total);
    const paytrFee = bi((await tx.query("SELECT COALESCE(SUM(paytr_fee_kurus),0) AS total FROM payments WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2", [startIso, endIso]))[0].total);
    const commission = bi((await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM commissions WHERE superseded = false AND kind IN ('final','adjustment') AND created_at >= $1 AND created_at < $2", [startIso, endIso]))[0].total);
    const operating = bi((await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM expenses WHERE kind IN ('rent','salary','general') AND occurred_on >= $1 AND occurred_on < $2", [startDate, endDate]))[0].total);
    const waste = bi((await tx.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM expenses WHERE kind = 'waste' AND occurred_on >= $1 AND occurred_on < $2", [startDate, endDate]))[0].total);
    const previous = await tx.query("SELECT new_loss_carry_kurus FROM month_closes ORDER BY year DESC, month DESC LIMIT 1");
    const advances = await advanceCarries(tx);
    const result = closePeriod(
      {
        revenueKurus: revenue + adjustments,
        refundKurus: refunds,
        cogsKurus: toKurus(cost),
        courierKurus: courier,
        paytrFeeKurus: paytrFee,
        commissionKurus: commission,
        operatingKurus: operating,
        wasteKurus: waste,
        lossCarryKurus: previous[0] ? bi(previous[0].new_loss_carry_kurus) : 0n,
      },
      advances,
    );
    const closeId = id();
    await tx.query(
      `INSERT INTO month_closes (
        id, year, month, revenue_kurus, refund_kurus, cogs_kurus, courier_kurus, paytr_fee_kurus, commission_kurus,
        operating_kurus, waste_kurus, loss_applied_kurus, distributable_kurus, new_loss_carry_kurus,
        share_daily_kurus, share_reserve_kurus, share_p1_kurus, share_p2_kurus, advance_offset_p1_kurus, advance_offset_p2_kurus, closed_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [
        closeId, year, month, result.revenueKurus.toString(), result.refundKurus.toString(), result.cogsKurus.toString(), result.courierKurus.toString(),
        result.paytrFeeKurus.toString(), result.commissionKurus.toString(), result.operatingKurus.toString(), result.wasteKurus.toString(),
        result.lossAppliedKurus.toString(), result.distributableKurus.toString(), result.newLossCarryKurus.toString(),
        result.shares.daily.toString(), result.shares.reserve.toString(), result.shares.p1.toString(), result.shares.p2.toString(),
        result.offsetP1.toString(), result.offsetP2.toString(), user.id,
      ],
    );
    await postEvent(tx, {
      kind: "month_close",
      amountKurus: result.distributableKurus,
      budgetDailyDelta: result.budgetDailyKurus,
      budgetReserveDelta: result.budgetReserveKurus,
      p1Earned: result.shares.p1,
      p2Earned: result.shares.p2,
      p1Offset: result.offsetP1,
      p2Offset: result.offsetP2,
      p1Advance: -result.offsetP1,
      p2Advance: -result.offsetP2,
      reason: `${year}-${month} ay kapanışı`,
      actorId: user.id,
      refType: "month_close",
      refId: closeId,
      at: now,
      meta: { year, month, offsets: result.offsetLines.map((line) => ({ partner: line.partner, source: line.source, amount: line.amount.toString() })) },
    });
    return result;
  });
}

async function advanceCarries(db: Db): Promise<AdvanceCarry[]> {
  const rows = await db.query("SELECT kind, meta, p1_advance_delta, p2_advance_delta FROM financial_events ORDER BY at");
  const buckets = new Map<string, bigint>();
  const add = (partner: number, source: string, amount: bigint) => {
    const key = `${partner}:${source}`;
    buckets.set(key, (buckets.get(key) ?? 0n) + amount);
  };
  for (const row of rows) {
    const meta = typeof row.meta === "string" ? JSON.parse(row.meta) : (row.meta ?? {});
    if (row.kind === "partner_advance") add(Number(meta.partner), String(meta.source), bi(row.p1_advance_delta) + bi(row.p2_advance_delta));
    if (row.kind === "month_close" && Array.isArray(meta.offsets)) {
      for (const line of meta.offsets as { partner: number; source: string; amount: string }[]) add(line.partner, line.source, -bi(line.amount));
    }
  }
  return [...buckets.entries()]
    .filter(([, amount]) => amount > 0n)
    .map(([key, amount]) => {
      const [partner, source] = key.split(":");
      return { partner: Number(partner) as 1 | 2, source: source === "reserve" ? "reserve" : "daily", remainingKurus: amount };
    });
}

export async function payMedia(db: Db, user: SessionUser, input: { commissionIds: string[]; source: "cash" | "bank"; paidOn: string; note: string }) {
  requireCan(user, "commission.pay");
  return payCommissions(db, user.id, input);
}

export async function financeSnapshot(db: Db, user: SessionUser) {
  requireCan(user, "finance.read");
  const book = await balances(db);
  return {
    ...book,
    availableKurus: (book.cash > 0n ? book.cash : 0n) + (book.bank > 0n ? book.bank : 0n),
    p1Payable: partnerPayable(book, 1),
    p2Payable: partnerPayable(book, 2),
  };
}

export async function orderProfit(db: Db, orderId: string) {
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = orders[0];
  if (!order) throw new AppError("Sipariş yok");
  const paid = bi((await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM payments WHERE order_id = $1 AND status = 'paid'", [orderId]))[0].total);
  const collected = paid > 0n ? paid : bi(order.total_kurus);
  const refunds = bi((await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM refunds WHERE order_id = $1 AND status = 'success'", [orderId]))[0].total);
  const adjustments = bi((await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM order_adjustments WHERE order_id = $1", [orderId]))[0].total);
  const components = await db.query("SELECT * FROM order_components WHERE order_id = $1 AND consumed = true", [orderId]);
  let cost = dec(0);
  for (const row of components) cost = cost.plus(dec(String(row.unit_cost_try ?? 0)).mul(dec(String(row.actual_qty ?? 0)).minus(dec(String(row.returned_qty ?? 0)))));
  const fee = bi((await db.query("SELECT COALESCE(SUM(paytr_fee_kurus),0) AS total FROM payments WHERE order_id = $1 AND status = 'paid'", [orderId]))[0].total);
  const courier = bi(order.courier_cost_kurus ?? 0);
  const commission = bi((await db.query("SELECT COALESCE(SUM(amount_kurus),0) AS total FROM commissions WHERE order_id = $1 AND superseded = false AND kind IN ('final','adjustment')", [orderId]))[0].total);
  return {
    collected,
    refunds,
    adjustments,
    materialCostKurus: toKurus(cost),
    materialCostTry: cost.toFixed(6),
    courier,
    paytrFee: fee,
    commissionKurus: commission,
    profitKurus: collected + adjustments - refunds - toKurus(cost) - courier - fee - commission,
  };
}
