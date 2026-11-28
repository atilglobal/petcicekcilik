import Decimal from "decimal.js";
import type { Db } from "@/db/client";
import { lastCourierCall } from "@/domain/delivery";
import { bi, dec, toKurus } from "@/domain/money";
import { stockQty, stockValue } from "@/domain/stock";
import { assertDeliveryTransition, type DeliveryStatus } from "@/domain/states";
import { AppError, getSettings, id, postEvent, readStock, requireCan, syncReserved, type SessionUser } from "@/services/common";
import { recomputeCommission } from "@/services/commission";
import { queueOrderNotice, whatsappEnabled } from "@/services/notify";
import { safeDispatch } from "@/services/payments";
import { holdMaterial, releaseActive } from "@/services/stock";

export async function createCounterSale(
  db: Db,
  user: SessionUser,
  input: {
    channel: "shop" | "instagram_dm";
    components: { materialId: string; qty: string }[];
    laborKurus: bigint;
    finalKurus: bigint;
    method: "cash" | "pos" | "bank";
    senderName: string;
    senderPhone: string;
    deliveredNow: boolean;
    neighborhoodId?: string | null;
  },
  now = new Date(),
) {
  requireCan(user, "orders.operate");
  if (input.components.length === 0) throw new AppError("Malzeme seçin");
  if (input.finalKurus < 0n) throw new AppError("Satış tutarı geçersiz");
  return db.transaction(async (tx) => {
    let suggestedTry = dec(0);
    const lines = [];
    for (const component of input.components) {
      const rows = await tx.query("SELECT * FROM materials WHERE id = $1", [component.materialId]);
      if (!rows[0]) throw new AppError("Malzeme yok");
      const qty = stockQty(component.qty);
      if (qty.lte(0)) throw new AppError("Miktar geçersiz");
      suggestedTry = suggestedTry.plus(dec(bi(rows[0].suggested_sale_kurus).toString()).div(100).mul(qty));
      lines.push({ row: rows[0], qty });
    }
    suggestedTry = suggestedTry.plus(dec(input.laborKurus.toString()).div(100));
    const suggested = toKurus(suggestedTry);
    const orderId = id();
    const token = crypto.randomUUID().replaceAll("-", "");
    const status = input.deliveredNow ? "delivered" : "paid";
    await tx.query(
      `INSERT INTO orders (
        id, public_no, tracking_token, channel, source, status, payment_status, delivery_mode, recipient_mode,
        sender_name, sender_phone, neighborhood_id, subtotal_kurus, discount_kurus, service_kurus, delivery_fee_kurus,
        total_kurus, suggested_kurus, paid_at, delivered_at, created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,'paid','local','self',
        $7,$8,$9,$10,$11,0,0,$12,$13,$14,$15,$16
      )`,
      [
        orderId,
        `D${now.getTime().toString(36).toUpperCase()}`,
        token,
        input.channel,
        input.channel === "instagram_dm" ? "instagram" : "direct",
        status,
        input.senderName,
        input.senderPhone,
        input.neighborhoodId ?? null,
        (input.finalKurus > suggested ? input.finalKurus : suggested).toString(),
        (suggested > input.finalKurus ? suggested - input.finalKurus : 0n).toString(),
        input.finalKurus.toString(),
        suggested.toString(),
        now.toISOString(),
        input.deliveredNow ? now.toISOString() : null,
        user.id,
      ],
    );
    const itemId = id();
    await tx.query(
      `INSERT INTO order_items (id, order_id, name_snapshot, variant_snapshot, qty, unit_price_kurus, discount_kurus, line_total_kurus, labor_price_kurus)
       VALUES ($1,$2,'Tezgah satışı','',1,$3,0,$3,$4)`,
      [itemId, orderId, input.finalKurus.toString(), input.laborKurus.toString()],
    );
    for (const line of lines) {
      const componentId = id();
      await tx.query(
        `INSERT INTO order_components (id, order_item_id, order_id, material_id, name_snapshot, unit, component_role, reusable, perishable, recipe_qty)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::numeric)`,
        [componentId, itemId, orderId, line.row.id, line.row.name, line.row.unit, line.row.component_role, line.row.reusable, line.row.perishable, line.qty.toFixed(4)],
      );
      const ok = await holdMaterial(tx, { materialId: String(line.row.id), orderId, qty: line.qty, status: "committed", expiresAt: null, now });
      if (!ok) throw new AppError("Stok başka bir işleme ayrıldı", "conflict");
    }
    const bank = input.method === "cash" ? 0n : input.finalKurus;
    const cash = input.method === "cash" ? input.finalKurus : 0n;
    await postEvent(tx, {
      kind: "counter_collection",
      amountKurus: input.finalKurus,
      cashDelta: cash,
      bankDelta: bank,
      reason: input.channel === "shop" ? "Dükkân tahsilatı" : "Instagram DM tahsilatı",
      actorId: user.id,
      refType: "order",
      refId: orderId,
      at: now,
      meta: { method: input.method },
    });
    if (input.channel === "instagram_dm") await recomputeCommission(tx, orderId);
    return { orderId, trackingToken: token, suggestedKurus: suggested, finalKurus: input.finalKurus };
  });
}

export async function consumeComponent(db: Db, user: SessionUser, componentId: string) {
  requireCan(user, "orders.operate");
  const result = await db.transaction(async (tx) => {
    const rows = await tx.query("SELECT * FROM order_components WHERE id = $1 FOR UPDATE", [componentId]);
    const component = rows[0];
    if (!component) throw new AppError("Kalem yok");
    if (component.consumed) return { duplicate: true, orderId: String(component.order_id) };
    const dup = await tx.query("SELECT id FROM stock_movements WHERE idempotency_key = $1", [`consume:${componentId}`]);
    if (dup.length) {
      await tx.query("UPDATE order_components SET consumed = true WHERE id = $1", [componentId]);
      return { duplicate: true, orderId: String(component.order_id) };
    }
    const qty = stockQty(String(component.actual_qty ?? component.recipe_qty));
    if (qty.eq(0)) {
      await tx.query("UPDATE order_components SET consumed = true, actual_qty = 0, unit_cost_try = 0 WHERE id = $1", [componentId]);
      return { duplicate: false, orderId: String(component.order_id) };
    }
    const materialId = String(component.material_id);
    const locked = await tx.query("SELECT * FROM materials WHERE id = $1 FOR UPDATE", [materialId]);
    const state = readStock(locked[0]);
    let active = await tx.query("SELECT * FROM reservations WHERE order_id = $1 AND material_id = $2 AND status IN ('held','committed')", [component.order_id, materialId]);
    let heldQty = active.reduce((sum, row) => sum.plus(dec(String(row.qty))), dec(0));
    if (heldQty.lt(qty)) {
      const ok = await holdMaterial(tx, { materialId, orderId: String(component.order_id), qty: qty.minus(heldQty), status: "committed", expiresAt: null });
      if (!ok) throw new AppError("Stok yetersiz", "conflict");
      active = await tx.query("SELECT * FROM reservations WHERE order_id = $1 AND material_id = $2 AND status IN ('held','committed')", [component.order_id, materialId]);
      heldQty = active.reduce((sum, row) => sum.plus(dec(String(row.qty))), dec(0));
    }
    let left = qty;
    for (const reservation of active) {
      if (left.lte(0)) break;
      const have = dec(String(reservation.qty));
      if (have.lte(left)) {
        await tx.query("UPDATE reservations SET status = 'consumed' WHERE id = $1", [reservation.id]);
        left = left.minus(have);
      } else {
        await tx.query("UPDATE reservations SET qty = qty - $2::numeric WHERE id = $1", [reservation.id, left.toFixed(4)]);
        left = dec(0);
      }
    }
    await syncReserved(tx, materialId);
    const fresh = readStock((await tx.query("SELECT * FROM materials WHERE id = $1", [materialId]))[0]);
    const unit = fresh.qty.eq(0) ? dec(0) : fresh.value.div(fresh.qty);
    const unitStored = unit.toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
    const nextQty = stockQty(fresh.qty.minus(qty));
    const consumedValue = nextQty.eq(0) ? fresh.value : stockValue(unitStored.mul(qty));
    const nextValue = nextQty.eq(0) ? dec(0) : stockValue(fresh.value.minus(consumedValue));
    await tx.query("UPDATE materials SET stock_qty = $2::numeric, stock_value_try = $3::numeric WHERE id = $1", [materialId, nextQty.toFixed(4), nextValue.toFixed(6)]);
    await tx.query(
      `INSERT INTO stock_movements (id, actor_id, material_id, kind, qty, unit_cost_try, value_try, reason, ref_type, ref_id, idempotency_key)
       VALUES ($1,$2,$3,'consume',$4::numeric,$5::numeric,$6::numeric,'Fiili kullanim','order_component',$7,$8)`,
      [id(), user.id, materialId, qty.toFixed(4), unitStored.toFixed(6), consumedValue.toFixed(6), componentId, `consume:${componentId}`],
    );
    await tx.query("UPDATE order_components SET consumed = true, actual_qty = $2::numeric, unit_cost_try = $3::numeric WHERE id = $1", [componentId, qty.toFixed(4), unitStored.toFixed(6)]);
    await tx.query("UPDATE orders SET status = 'preparing' WHERE id = $1 AND status IN ('paid','ready')", [component.order_id]);
    return { duplicate: false, orderId: String(component.order_id) };
  });
  await recomputeCommission(db, result.orderId);
  return result;
}

export async function updateComponent(db: Db, user: SessionUser, input: { componentId: string; actualQty?: string; materialId?: string; remove?: boolean }) {
  requireCan(user, "orders.operate");
  const rows = await db.query("SELECT c.*, o.allow_substitution FROM order_components c JOIN orders o ON o.id = c.order_id WHERE c.id = $1", [input.componentId]);
  const component = rows[0];
  if (!component) throw new AppError("Kalem yok");
  if (component.consumed) throw new AppError("Tüketilen kalem değiştirilemez");
  if (input.remove) {
    await db.query("DELETE FROM order_components WHERE id = $1", [input.componentId]);
    return;
  }
  if (input.materialId && input.materialId !== component.material_id) {
    const role = String(component.component_role);
    if (role === "primary" || !component.allow_substitution) throw new AppError("Ana çiçek değiştirilemez. Yardımcı malzeme için müşteri izni gerekir.");
    const next = await db.query("SELECT * FROM materials WHERE id = $1", [input.materialId]);
    if (!next[0]) throw new AppError("Malzeme yok");
    await db.query("UPDATE order_components SET material_id = $2, name_snapshot = $3, unit = $4, reusable = $5, perishable = $6 WHERE id = $1", [
      input.componentId, input.materialId, next[0].name, next[0].unit, next[0].reusable, next[0].perishable,
    ]);
  }
  if (input.actualQty != null) {
    await db.query("UPDATE order_components SET actual_qty = $2::numeric WHERE id = $1", [input.componentId, stockQty(input.actualQty).toFixed(4)]);
  }
}

export async function addComponent(db: Db, user: SessionUser, input: { orderId: string; materialId: string; qty: string }) {
  requireCan(user, "orders.operate");
  const material = await db.query("SELECT * FROM materials WHERE id = $1", [input.materialId]);
  if (!material[0]) throw new AppError("Malzeme yok");
  const items = await db.query("SELECT id FROM order_items WHERE order_id = $1 LIMIT 1", [input.orderId]);
  if (!items[0]) throw new AppError("Sipariş satırı yok");
  await db.query(
    `INSERT INTO order_components (id, order_item_id, order_id, material_id, name_snapshot, unit, component_role, reusable, perishable, recipe_qty, actual_qty)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::numeric,$10::numeric)`,
    [id(), items[0].id, input.orderId, input.materialId, material[0].name, material[0].unit, material[0].component_role, material[0].reusable, material[0].perishable, stockQty(input.qty).toFixed(4)],
  );
}

export async function markMaterialsReady(db: Db, user: SessionUser, orderId: string, now = new Date()) {
  requireCan(user, "orders.operate");
  const open = await db.query("SELECT id FROM order_components WHERE order_id = $1 AND consumed = false", [orderId]);
  if (open.length) throw new AppError("Tüketilmemiş malzeme var");
  const orders = await db.query("SELECT status FROM orders WHERE id = $1", [orderId]);
  assertDeliveryTransition(String(orders[0].status) as DeliveryStatus, "ready");
  await db.query("UPDATE orders SET materials_ready = true, materials_ready_at = $2, status = 'ready' WHERE id = $1", [orderId, now.toISOString()]);
}

export async function setCourierCost(db: Db, user: SessionUser, input: { orderId: string; amountKurus: bigint; source: "cash" | "bank" }, now = new Date()) {
  requireCan(user, "orders.operate");
  if (input.amountKurus < 0n) throw new AppError("Kurye tutarı geçersiz");
  await db.transaction(async (tx) => {
    const orders = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [input.orderId]);
    if (!orders[0]) throw new AppError("Sipariş yok");
    if (orders[0].courier_cost_kurus != null) throw new AppError("Kurye gideri kayıtlı. Değişiklik düzeltme kaydıdır.");
    await tx.query("UPDATE orders SET courier_cost_kurus = $2 WHERE id = $1", [input.orderId, input.amountKurus.toString()]);
    if (input.amountKurus > 0n) {
      const eventId = await postEvent(tx, {
        kind: "courier_cost",
        amountKurus: input.amountKurus,
        cashDelta: input.source === "cash" ? -input.amountKurus : 0n,
        bankDelta: input.source === "bank" ? -input.amountKurus : 0n,
        reason: "Dış kurye gideri",
        actorId: user.id,
        refType: "order",
        refId: input.orderId,
        at: now,
      });
      await tx.query(
        `INSERT INTO expenses (id, kind, amount_kurus, occurred_on, note, order_id, financial_event_id, actor_id) VALUES ($1,'courier',$2,$3,'Dış kurye',$4,$5,$6)`,
        [id(), input.amountKurus.toString(), now.toISOString().slice(0, 10), input.orderId, eventId, user.id],
      );
    }
    await recomputeCommission(tx, input.orderId);
  });
}

export async function markDelivery(db: Db, user: SessionUser, input: { orderId: string; step: "courier_called" | "picked_up" | "delivered" | "shipped"; cargoCompany?: string; cargoTracking?: string }, now = new Date()) {
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [input.orderId]);
  const order = orders[0];
  if (!order) throw new AppError("Sipariş yok");
  if (user.role === "courier") {
    const settings = await getSettings(db);
    if (!settings.ownCouriersEnabled) throw new AppError("Kurye modülü kapalı", "forbidden");
    const assigned = await db.query("SELECT id FROM courier_assignments WHERE order_id = $1 AND courier_id = $2", [input.orderId, user.id]);
    if (!assigned.length) throw new AppError("Bu teslimat size atanmadı", "forbidden");
  } else requireCan(user, "orders.operate");
  assertDeliveryTransition(String(order.status) as DeliveryStatus, input.step);
  if (input.step === "courier_called") await db.query("UPDATE orders SET status = 'courier_called', courier_called_at = COALESCE(courier_called_at, $2) WHERE id = $1", [input.orderId, now.toISOString()]);
  if (input.step === "picked_up") await db.query("UPDATE orders SET status = 'picked_up', picked_up_at = COALESCE(picked_up_at, $2) WHERE id = $1", [input.orderId, now.toISOString()]);
  if (input.step === "shipped") {
    if (!input.cargoCompany || !input.cargoTracking) throw new AppError("Kargo firması ve takip numarası gerekli");
    await db.query("UPDATE orders SET status = 'shipped', cargo_company = $2, cargo_tracking = $3 WHERE id = $1", [input.orderId, input.cargoCompany, input.cargoTracking]);
  }
  if (input.step === "delivered") await db.query("UPDATE orders SET status = 'delivered', delivered_at = $2 WHERE id = $1", [input.orderId, now.toISOString()]);
  const settings = await getSettings(db);
  const template = input.step === "delivered" ? "delivered" : input.step === "shipped" || input.step === "picked_up" ? "shipped" : null;
  if (template) {
    await queueOrderNotice(db, {
      orderId: input.orderId,
      template,
      email: String(order.sender_email),
      phone: String(order.sender_phone),
      whatsappOptIn: Boolean(order.whatsapp_opt_in),
      whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
      payload: {
        order: String(order.public_no),
        tracking: `/takip/${order.tracking_token}`,
        cargo: input.cargoTracking || "",
        company: input.cargoCompany || "",
      },
    });
    await safeDispatch(db);
  }
  await recomputeCommission(db, input.orderId);
}

export async function reportUnreachable(db: Db, user: SessionUser, orderId: string) {
  requireCan(user, "orders.operate");
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  const order = orders[0];
  if (!order) throw new AppError("Sipariş yok");
  assertDeliveryTransition(String(order.status) as DeliveryStatus, "contact_failed");
  await db.query("UPDATE orders SET status = 'contact_failed' WHERE id = $1", [orderId]);
  await db.query("INSERT INTO call_tasks (id, order_id, reason) VALUES ($1,$2,$3)", [id(), orderId, "Alıcıya ulaşılamadı"]);
  const settings = await getSettings(db);
  await queueOrderNotice(db, {
    orderId,
    template: "contact_failed",
    email: String(order.sender_email),
    phone: String(order.sender_phone),
    whatsappOptIn: Boolean(order.whatsapp_opt_in),
    whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
    payload: { order: String(order.public_no), tracking: `/takip/${order.tracking_token}` },
  });
}

export async function addAdjustment(db: Db, user: SessionUser, input: { orderId: string; amountKurus: bigint; note: string; method: "cash" | "pos" | "bank" }, now = new Date()) {
  requireCan(user, "orders.operate");
  if (!input.note.trim() || input.amountKurus === 0n) throw new AppError("Fark ve not gerekli");
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO order_adjustments (id, order_id, amount_kurus, note, method, actor_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id(), input.orderId, input.amountKurus.toString(), input.note.trim(), input.method, user.id, now.toISOString()],
    );
    await postEvent(tx, {
      kind: "order_adjustment",
      amountKurus: input.amountKurus,
      cashDelta: input.method === "cash" ? input.amountKurus : 0n,
      bankDelta: input.method === "cash" ? 0n : input.amountKurus,
      reason: input.note.trim(),
      actorId: user.id,
      refType: "order",
      refId: input.orderId,
      at: now,
    });
    await recomputeCommission(tx, input.orderId);
  });
}

export async function cancelOrder(db: Db, user: SessionUser, orderId: string, now = new Date()) {
  requireCan(user, "orders.operate");
  await db.transaction(async (tx) => {
    const orders = await tx.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!orders[0]) throw new AppError("Sipariş yok");
    if (orders[0].status === "delivered") throw new AppError("Teslim edilmiş sipariş iptal yerine iade sürecine girer");
    assertDeliveryTransition(String(orders[0].status) as DeliveryStatus, "cancelled");
    await releaseActive(tx, orderId, "held");
    await releaseActive(tx, orderId, "committed");
    await tx.query("UPDATE orders SET status = 'cancelled', cancelled_at = $2 WHERE id = $1", [orderId, now.toISOString()]);
  });
}

export async function assignCourier(db: Db, user: SessionUser, orderId: string, courierId: string) {
  requireCan(user, "orders.operate");
  const settings = await getSettings(db);
  if (!settings.ownCouriersEnabled) throw new AppError("Kurye modülü kapalı");
  const courier = await db.query("SELECT id FROM users WHERE id = $1 AND role = 'courier' AND active = true", [courierId]);
  if (!courier.length) throw new AppError("Kurye bulunamadı");
  await db.query(
    `INSERT INTO courier_assignments (id, order_id, courier_id) VALUES ($1,$2,$3)
     ON CONFLICT (order_id) DO UPDATE SET courier_id = EXCLUDED.courier_id`,
    [id(), orderId, courierId],
  );
}

export async function saveReview(db: Db, token: string, input: { productStars: number; deliveryStars: number; comment: string }) {
  const orders = await db.query("SELECT id, status FROM orders WHERE tracking_token = $1", [token]);
  if (!orders[0] || orders[0].status !== "delivered") throw new AppError("Yorum teslimattan sonra açılır");
  if (input.productStars < 1 || input.productStars > 5 || input.deliveryStars < 1 || input.deliveryStars > 5) throw new AppError("Puan 1 ile 5 arasında olmalı");
  await db.query(
    `INSERT INTO reviews (id, order_id, product_stars, delivery_stars, comment) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (order_id) DO NOTHING`,
    [id(), orders[0].id, input.productStars, input.deliveryStars, input.comment.slice(0, 1000)],
  );
}

export async function attachInvoice(db: Db, user: SessionUser, orderId: string, fileId: string) {
  requireCan(user, "orders.operate");
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  if (!orders[0]) throw new AppError("Sipariş yok");
  await db.query("UPDATE stored_files SET order_id = $2, purpose = 'invoice' WHERE id = $1", [fileId, orderId]);
  const settings = await getSettings(db);
  await queueOrderNotice(db, {
    orderId,
    template: "invoice",
    email: String(orders[0].sender_email),
    phone: String(orders[0].sender_phone),
    whatsappOptIn: Boolean(orders[0].whatsapp_opt_in),
    whatsappOn: whatsappEnabled(settings.metaWhatsappEnabled),
    payload: { order: String(orders[0].public_no), tracking: `/takip/${orders[0].tracking_token}` },
  });
}

export async function courierDeadline(db: Db, orderId: string): Promise<Date | null> {
  const rows = await db.query(
    `SELECT o.window_start, n.travel_minutes FROM orders o LEFT JOIN neighborhoods n ON n.id = o.neighborhood_id WHERE o.id = $1`,
    [orderId],
  );
  if (!rows[0]?.window_start) return null;
  const settings = await getSettings(db);
  return lastCourierCall(new Date(String(rows[0].window_start)), Number(rows[0].travel_minutes ?? 0), settings.courierBufferMinutes);
}
