import Decimal from "decimal.js";
import type { Db } from "@/db/client";
import { dec, toKurus } from "@/domain/money";
import { purchase, restock, stockQty, waste, type StockState } from "@/domain/stock";
import { AppError, id, readStock, requireCan, syncReserved, postEvent, type SessionUser } from "@/services/common";

async function lockMaterial(db: Db, materialId: string): Promise<{ row: Record<string, unknown>; state: StockState }> {
  const rows = await db.query("SELECT * FROM materials WHERE id = $1 FOR UPDATE", [materialId]);
  if (!rows[0]) throw new AppError("Malzeme bulunamadı");
  return { row: rows[0], state: readStock(rows[0]) };
}

async function writeQtyValue(db: Db, materialId: string, state: StockState) {
  await db.query("UPDATE materials SET stock_qty = $2::numeric, stock_value_try = $3::numeric WHERE id = $1", [
    materialId,
    state.qty.toFixed(4),
    state.value.toFixed(6),
  ]);
}

export async function releaseExpiredHolds(db: Db, materialId: string, now: Date) {
  await db.query("SELECT id FROM materials WHERE id = $1 FOR UPDATE", [materialId]);
  const expired = await db.query(
    `UPDATE reservations SET status = 'released'
     WHERE material_id = $1 AND status = 'held' AND expires_at IS NOT NULL AND expires_at < $2
     RETURNING id`,
    [materialId, now.toISOString()],
  );
  if (expired.length) await syncReserved(db, materialId);
}

export async function holdMaterial(
  db: Db,
  input: { materialId: string; orderId: string; qty: Decimal; status: "held" | "committed"; expiresAt: Date | null; now?: Date },
) {
  await releaseExpiredHolds(db, input.materialId, input.now ?? new Date());
  const locked = await lockMaterial(db, input.materialId);
  const available = locked.state.qty.minus(locked.state.reserved);
  if (input.qty.gt(available)) return false;
  await db.query(
    `INSERT INTO reservations (id, order_id, material_id, qty, status, expires_at)
     VALUES ($1,$2,$3,$4::numeric,$5,$6)`,
    [id(), input.orderId, input.materialId, input.qty.toFixed(4), input.status, input.expiresAt?.toISOString() ?? null],
  );
  await syncReserved(db, input.materialId);
  return true;
}

export async function releaseActive(db: Db, orderId: string, status: "held" | "committed") {
  const rows = await db.query(
    "SELECT id, material_id FROM reservations WHERE order_id = $1 AND status = $2 ORDER BY material_id",
    [orderId, status],
  );
  for (const row of rows) {
    await lockMaterial(db, String(row.material_id));
    await db.query("UPDATE reservations SET status = 'released' WHERE id = $1", [row.id]);
    await syncReserved(db, String(row.material_id));
  }
}

export async function purchaseMaterial(
  db: Db,
  user: SessionUser,
  input: { materialId: string; qty: string; unitCostTry: string; reason?: string },
) {
  requireCan(user, "stock.operate");
  const qty = stockQty(input.qty);
  const unit = dec(input.unitCostTry);
  if (qty.lte(0) || unit.lt(0)) throw new AppError("Alım miktarı geçersiz");
  const cost = unit.mul(qty).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
  return db.transaction(async (tx) => {
    const locked = await lockMaterial(tx, input.materialId);
    const next = purchase(locked.state, qty, cost);
    await writeQtyValue(tx, input.materialId, next);
    const movementId = id();
    await tx.query(
      `INSERT INTO stock_movements (id, actor_id, material_id, kind, qty, unit_cost_try, value_try, reason)
       VALUES ($1,$2,$3,'purchase',$4::numeric,$5::numeric,$6::numeric,$7)`,
      [movementId, user.id, input.materialId, qty.toFixed(4), unit.toFixed(6), cost.toFixed(6), input.reason || "Mal alımı"],
    );
    const eventId = await postEvent(tx, {
      kind: "stock_purchase",
      amountKurus: toKurus(cost),
      payableDelta: toKurus(cost),
      reason: input.reason || "Mal alımı tedarikçi borcu",
      actorId: user.id,
      refType: "stock_movement",
      refId: movementId,
    });
    return { movementId, eventId, qty: next.qty.toFixed(4), value: next.value.toFixed(6), unitCost: next.qty.eq(0) ? "0" : next.value.div(next.qty).toFixed(6) };
  });
}

export async function wasteMaterial(db: Db, user: SessionUser, input: { materialId: string; qty: string; reason: string }) {
  requireCan(user, "stock.operate");
  if (!input.reason.trim()) throw new AppError("Fire nedeni gerekli");
  return db.transaction(async (tx) => {
    const locked = await lockMaterial(tx, input.materialId);
    const result = waste(locked.state, input.qty);
    await writeQtyValue(tx, input.materialId, result.state);
    const movementId = id();
    const unit = locked.state.qty.eq(0) ? dec(0) : locked.state.value.div(locked.state.qty);
    await tx.query(
      `INSERT INTO stock_movements (id, actor_id, material_id, kind, qty, unit_cost_try, value_try, reason)
       VALUES ($1,$2,$3,'waste',$4::numeric,$5::numeric,$6::numeric,$7)`,
      [movementId, user.id, input.materialId, stockQty(input.qty).toFixed(4), unit.toFixed(6), result.wasteExpense.toFixed(6), input.reason.trim()],
    );
    if (result.wasteExpense.gt(0)) {
      const amount = toKurus(result.wasteExpense);
      const eventId = await postEvent(tx, {
        kind: "waste_expense",
        amountKurus: amount,
        reason: input.reason.trim(),
        actorId: user.id,
        refType: "stock_movement",
        refId: movementId,
      });
      await tx.query(
        `INSERT INTO expenses (id, kind, amount_kurus, occurred_on, note, financial_event_id, actor_id)
         VALUES ($1,'waste',$2, CURRENT_DATE, $3, $4, $5)`,
        [id(), amount.toString(), input.reason.trim(), eventId, user.id],
      );
    }
    return {
      qty: result.state.qty.toFixed(4),
      value: result.state.value.toFixed(6),
      unitCost: result.state.qty.eq(0) ? "0" : result.state.value.div(result.state.qty).toFixed(6),
      wasteExpense: result.wasteExpense.toFixed(6),
    };
  });
}

export async function returnComponent(db: Db, user: SessionUser, input: { componentId: string; qty: string; idempotencyKey: string }) {
  requireCan(user, "orders.operate");
  const qty = stockQty(input.qty);
  if (qty.lte(0)) throw new AppError("İade adedi geçersiz");
  return db.transaction(async (tx) => {
    const rows = await tx.query("SELECT * FROM order_components WHERE id = $1 FOR UPDATE", [input.componentId]);
    const component = rows[0];
    if (!component) throw new AppError("Kalem bulunamadı");
    if (!component.consumed) throw new AppError("Tüketilmemiş kalem iade edilmez; rezervasyon bırakılır");
    if (!component.reusable) throw new AppError("Yeniden kullanılamayan malzeme iptal maliyetinde kalır");
    const actual = dec(String(component.actual_qty ?? component.recipe_qty));
    const returned = dec(String(component.returned_qty));
    if (returned.plus(qty).gt(actual)) throw new AppError("İade, kullanılan adedi aşıyor");
    const unit = dec(String(component.unit_cost_try ?? 0));
    const existing = await tx.query("SELECT id FROM stock_movements WHERE idempotency_key = $1", [input.idempotencyKey]);
    if (existing.length) return { duplicate: true, unitCost: String(component.unit_cost_try ?? "0") };
    const locked = await lockMaterial(tx, String(component.material_id));
    const next = restock(locked.state, qty, unit);
    await writeQtyValue(tx, String(component.material_id), next);
    await tx.query("UPDATE order_components SET returned_qty = returned_qty + $2::numeric WHERE id = $1", [input.componentId, qty.toFixed(4)]);
    await tx.query(
      `INSERT INTO stock_movements (id, actor_id, material_id, kind, qty, unit_cost_try, value_try, reason, ref_type, ref_id, idempotency_key)
       VALUES ($1,$2,$3,'return',$4::numeric,$5::numeric,$6::numeric,$7,'order_component',$8,$9)`,
      [id(), user.id, component.material_id, qty.toFixed(4), unit.toFixed(6), unit.mul(qty).toFixed(6), "İptal iadesi", input.componentId, input.idempotencyKey],
    );
    return { unitCost: unit.toFixed(6) };
  });
}

export async function correctStock(
  db: Db,
  user: SessionUser,
  input: { materialId: string; qtyDelta: string; valueDeltaTry: string; reason: string; correctsMovementId?: string },
) {
  requireCan(user, "finance.correct");
  if (!input.reason.trim()) throw new AppError("Düzeltme gerekçesi gerekli");
  return db.transaction(async (tx) => {
    const locked = await lockMaterial(tx, input.materialId);
    const nextQty = stockQty(locked.state.qty.plus(input.qtyDelta));
    const nextValue = locked.state.value.plus(dec(input.valueDeltaTry)).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
    if (nextQty.lt(locked.state.reserved) || nextQty.lt(0) || nextValue.lt(0)) throw new AppError("Düzeltme stoğu eksiye düşürüyor");
    await writeQtyValue(tx, input.materialId, { ...locked.state, qty: nextQty, value: nextValue });
    await tx.query(
      `INSERT INTO stock_movements (id, actor_id, material_id, kind, qty, unit_cost_try, value_try, reason, ref_type, ref_id)
       VALUES ($1,$2,$3,'correction',$4::numeric,$5::numeric,$6::numeric,$7,'stock_movement',$8)`,
      [id(), user.id, input.materialId, dec(input.qtyDelta).toFixed(4), "0", dec(input.valueDeltaTry).toFixed(6), input.reason.trim(), input.correctsMovementId ?? null],
    );
  });
}
