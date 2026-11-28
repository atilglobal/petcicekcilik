import { randomBytes } from "crypto";
import type { Db, Row } from "@/db/client";
import { daysBetween, eventFeasible, normalSlots, todayIso, type ShopHours, type TimeWindow } from "@/domain/delivery";
import { bi, formatTry } from "@/domain/money";
import { CARGO_NOTICE, priceLines, type CampaignInput, type CouponInput } from "@/domain/pricing";
import { dec } from "@/domain/money";
import { primaryCanSell, reserveOnPayment, stockQty, type MaterialNeed } from "@/domain/stock";
import { AppError, getSettings, hashToken, id, newToken, type Settings } from "@/services/common";
import { holdMaterial, releaseExpiredHolds } from "@/services/stock";

export type DraftLine = { variantId: string; qty: number };
export type DraftService = { serviceId: string; qty: number; text: string; fileId: string | null };

export type CheckoutDraft = {
  lines: DraftLine[];
  services: DraftService[];
  recipientMode: "self" | "gift" | "event";
  hideSender: boolean;
  senderName: string;
  senderPhone: string;
  senderEmail: string;
  recipientName: string;
  recipientPhone: string;
  cardMessage: string;
  venueName: string;
  venueContact: string;
  venueAcceptAt: string | null;
  deliveryMode: "local" | "cargo";
  neighborhoodId: string | null;
  addressLine: string;
  city: string;
  windowStart: string | null;
  windowEnd: string | null;
  eventDeadline: string | null;
  allowSubstitution: boolean;
  whatsappOptIn: boolean;
  couponCode: string | null;
  instagramCode: string | null;
  expectedTotal: bigint;
};

export async function quoteDraft(db: Db, draft: CheckoutDraft, now = new Date()) {
  const settings = await getSettings(db);
  const built = await loadDraft(db, draft, settings, now);
  return {
    ...built.money,
    deliveryFeeKurus: built.deliveryFee,
    serviceKurus: built.serviceKurus,
    totalKurus: built.total,
    cargoNotice: draft.deliveryMode === "cargo" ? CARGO_NOTICE : null,
    neighborhoodName: built.neighborhood?.name ?? null,
    totalLabel: formatTry(built.total),
  };
}

export async function placeInternetOrder(db: Db, draft: CheckoutDraft, now = new Date()) {
  const settings = await getSettings(db);
  return db.transaction(async (tx) => {
    const built = await loadDraft(tx, draft, settings, now);
    if (built.total !== draft.expectedTotal) throw new AppError("Sepet tutarı değişti. Ödeme öncesi yeniden hesaplandı.", "conflict");
    assertIdentity(draft);
    assertWindow(draft, built, settings, now);
    const orderId = id();
    const token = newToken();
    const publicNo = `P${todayIso(now).replaceAll("-", "")}${randomBytes(3).toString("hex").toUpperCase()}`;
    const dates = deliveryDates(draft);
    await tx.query(
      `INSERT INTO orders (
        id, public_no, tracking_token, channel, source, status, payment_status, delivery_mode, recipient_mode,
        hide_sender, sender_name, sender_phone, sender_email, recipient_name, recipient_phone, card_message,
        venue_name, venue_contact, venue_accept_at, neighborhood_id, address_line, city, delivery_date,
        window_start, window_end, event_deadline, subtotal_kurus, discount_kurus, service_kurus, delivery_fee_kurus,
        total_kurus, allow_substitution, whatsapp_opt_in, instagram_code, coupon_code
      ) VALUES (
        $1,$2,$3,'internet',$4,'pending_payment','pending',$5,$6,
        $7,$8,$9,$10,$11,$12,$13,
        $14,$15,$16,$17,$18,$19,$20,
        $21,$22,$23,$24,$25,$26,$27,
        $28,$29,$30,$31,$32
      )`,
      [
        orderId, publicNo, token, built.source, draft.deliveryMode, draft.recipientMode,
        draft.hideSender, draft.senderName.trim(), draft.senderPhone.trim(), draft.senderEmail.trim(),
        names(draft).recipientName, names(draft).recipientPhone, draft.cardMessage.trim(),
        draft.venueName.trim(), draft.venueContact.trim(), draft.venueAcceptAt, draft.neighborhoodId,
        draft.addressLine.trim(), draft.city.trim(), dates.date, dates.windowStart, dates.windowEnd, dates.deadline,
        built.money.subtotalKurus.toString(), built.money.discountKurus.toString(), built.serviceKurus.toString(),
        built.deliveryFee.toString(),         built.total.toString(), draft.allowSubstitution, draft.whatsappOptIn, built.instagramCode, (draft.couponCode || "").trim(),
      ],
    );
    for (const line of built.pricedLines) {
      const itemId = id();
      await tx.query(
        `INSERT INTO order_items (id, order_id, product_id, variant_id, name_snapshot, variant_snapshot, qty, unit_price_kurus, discount_kurus, line_total_kurus, labor_price_kurus)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [itemId, orderId, line.productId, line.variantId, line.productName, line.variantName, line.qty, line.unitPriceKurus.toString(), line.discountKurus.toString(), line.lineTotalKurus.toString(), line.laborKurus.toString()],
      );
      for (const component of line.components) {
        await tx.query(
          `INSERT INTO order_components (id, order_item_id, order_id, material_id, name_snapshot, unit, component_role, reusable, perishable, recipe_qty)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::numeric)`,
          [id(), itemId, orderId, component.materialId, component.name, component.unit, component.role, component.reusable, component.perishable, component.qty.toFixed(4)],
        );
      }
    }
    for (const service of built.services) {
      await tx.query(
        `INSERT INTO order_services (id, order_id, service_id, name_snapshot, price_kurus, qty, text_value, file_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id(), orderId, service.id, service.name, service.price.toString(), service.qty, service.text, service.fileId],
      );
      if (service.fileId) await tx.query("UPDATE stored_files SET order_id = $2 WHERE id = $1", [service.fileId, orderId]);
    }
    await allocateStock(tx, orderId, built, settings, now);
    const merchantOid = `M${randomBytes(8).toString("hex").toUpperCase()}`;
    const paymentId = id();
    await tx.query(
      `INSERT INTO payments (id, order_id, merchant_oid, amount_kurus, status) VALUES ($1,$2,$3,$4,'pending')`,
      [paymentId, orderId, merchantOid, built.total.toString()],
    );
    return { orderId, paymentId, merchantOid, trackingToken: token, publicNo, total: built.total };
  });
}

async function allocateStock(db: Db, orderId: string, built: Loaded, settings: Settings, now: Date) {
  const today = todayIso(now);
  const delivery = built.deliveryDate;
  const days = daysBetween(today, delivery);
  const grouped = new Map<string, { qty: ReturnType<typeof stockQty>; perishable: boolean; role: MaterialNeed["role"] }>();
  for (const line of built.pricedLines) {
    for (const component of line.components) {
      const current = grouped.get(component.materialId) ?? { qty: stockQty(0), perishable: component.perishable, role: component.role };
      current.qty = current.qty.plus(component.qty);
      grouped.set(component.materialId, current);
    }
  }
  const needs: MaterialNeed[] = [];
  for (const materialId of grouped.keys()) await releaseExpiredHolds(db, materialId, now);
  for (const [materialId, item] of grouped) {
    const rows = await db.query("SELECT stock_qty, reserved_qty FROM materials WHERE id = $1", [materialId]);
    const available = dec(String(rows[0].stock_qty)).minus(dec(String(rows[0].reserved_qty)));
    needs.push({ perishable: item.perishable, role: item.role, required: item.qty, available });
  }
  if (!primaryCanSell(needs, days, settings.perishableReserveLeadDays)) {
    throw new AppError("Ana çiçek bu teslimat için yetersiz. Seçenek satışa kapandı.", "conflict");
  }
  const expires = new Date(now.getTime() + settings.reservationMinutes * 60_000);
  for (const [materialId, item] of grouped) {
    const locks = reserveOnPayment(item.perishable, days, settings.perishableReserveLeadDays);
    const substitutable = (item.role === "secondary" || item.role === "greenery") && built.allowSubstitution;
    if (!locks) {
      await db.query(
        `INSERT INTO procurement_needs (id, order_id, material_id, qty, needed_on) VALUES ($1,$2,$3,$4::numeric,$5)`,
        [id(), orderId, materialId, item.qty.toFixed(4), delivery],
      );
      continue;
    }
    if (substitutable) {
      const available = needs.find((need) => need.required.eq(item.qty) && need.role === item.role)?.available;
      if (available && available.lt(item.qty)) continue;
    }
    const ok = await holdMaterial(db, { materialId, orderId, qty: item.qty, status: "held", expiresAt: expires });
    if (!ok) throw new AppError("Son stok başka bir işleme ayrıldı", "conflict");
  }
}

type Loaded = {
  money: ReturnType<typeof priceLines>;
  pricedLines: Array<{
    productId: string;
    variantId: string;
    productName: string;
    variantName: string;
    qty: number;
    unitPriceKurus: bigint;
    discountKurus: bigint;
    lineTotalKurus: bigint;
    laborKurus: bigint;
    components: Array<{ materialId: string; name: string; unit: string; role: MaterialNeed["role"]; reusable: boolean; perishable: boolean; qty: ReturnType<typeof stockQty> }>;
  }>;
  services: Array<{ id: string; name: string; price: bigint; qty: number; text: string; fileId: string | null }>;
  serviceKurus: bigint;
  deliveryFee: bigint;
  total: bigint;
  neighborhood: { id: string; name: string; fee: bigint; travel: number } | null;
  source: "direct" | "instagram";
  instagramCode: string;
  deliveryDate: string;
  allowSubstitution: boolean;
  slots: TimeWindow[];
};

async function loadDraft(db: Db, draft: CheckoutDraft, settings: Settings, now: Date): Promise<Loaded> {
  if (draft.lines.length === 0) throw new AppError("Sepet boş");
  const pricedInput: { key: string; qty: number; unitPriceKurus: bigint; campaign: CampaignInput | null; row: Row; variant: Row }[] = [];
  for (const line of draft.lines) {
    if (line.qty < 1) throw new AppError("Adet geçersiz");
    const variants = await db.query(
      `SELECT v.*, p.name AS product_name, p.line, p.cargo_eligible, p.active AS product_active, p.id AS product_id
       FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = $1`,
      [line.variantId],
    );
    const variant = variants[0];
    if (!variant || !variant.active || !variant.product_active) throw new AppError("Ürün satışta değil");
    if (draft.deliveryMode === "cargo" && (variant.line !== "artificial" || !variant.cargo_eligible)) {
      throw new AppError("Şehir dışına yalnız kargoya uygun yapay çiçek gönderilir");
    }
    const campaigns = await db.query(
      `SELECT * FROM campaigns WHERE product_id = $1 AND active = true AND starts_at <= $2 AND ends_at >= $2`,
      [variant.product_id, now.toISOString()],
    );
    pricedInput.push({
      key: line.variantId,
      qty: line.qty,
      unitPriceKurus: bi(variant.price_kurus),
      campaign: bestCampaign(campaigns, bi(variant.price_kurus) * BigInt(line.qty)),
      row: variant,
      variant,
    });
  }
  const coupon = await loadCoupon(db, draft.couponCode, now);
  const money = priceLines(pricedInput.map((item) => ({ key: item.key, qty: item.qty, unitPriceKurus: item.unitPriceKurus, campaign: item.campaign })), coupon);
  const pricedLines = [];
  for (let index = 0; index < pricedInput.length; index += 1) {
    const item = pricedInput[index];
    const priced = money.lines[index];
    const recipe = await db.query(
      `SELECT r.qty, r.component_role, m.id, m.name, m.unit, m.reusable, m.perishable
       FROM recipe_lines r JOIN materials m ON m.id = r.material_id WHERE r.variant_id = $1`,
      [item.key],
    );
    pricedLines.push({
      productId: String(item.variant.product_id),
      variantId: item.key,
      productName: String(item.variant.product_name),
      variantName: String(item.variant.name),
      qty: item.qty,
      unitPriceKurus: priced.unitPriceKurus,
      discountKurus: priced.discountKurus,
      lineTotalKurus: priced.lineTotalKurus,
      laborKurus: bi(item.variant.labor_price_kurus),
      components: recipe.map((row) => ({
        materialId: String(row.id),
        name: String(row.name),
        unit: String(row.unit),
        role: row.component_role as MaterialNeed["role"],
        reusable: Boolean(row.reusable),
        perishable: Boolean(row.perishable),
        qty: stockQty(dec(String(row.qty)).mul(item.qty)),
      })),
    });
  }
  const services = [];
  let serviceKurus = 0n;
  const productIds = new Set(pricedLines.map((line) => line.productId));
  for (const chosen of draft.services) {
    const rows = await db.query("SELECT * FROM services WHERE id = $1 AND active = true", [chosen.serviceId]);
    const service = rows[0];
    if (!service) throw new AppError("Ek hizmet bulunamadı");
    if (draft.deliveryMode === "local" && !service.local_ok) throw new AppError("Hizmet yerel teslimata uygun değil");
    if (draft.deliveryMode === "cargo" && !service.cargo_ok) throw new AppError("Hizmet kargoya uygun değil");
    const limits = await db.query("SELECT product_id FROM service_products WHERE service_id = $1", [chosen.serviceId]);
    if (limits.length && !limits.some((row) => productIds.has(String(row.product_id)))) throw new AppError("Hizmet bu ürünle satılmıyor");
    if (service.requires_text && !chosen.text.trim()) throw new AppError("Bu hizmet için metin gerekli");
    if (service.requires_upload && !chosen.fileId) throw new AppError("Bu hizmet için fotoğraf gerekli");
    const line = bi(service.price_kurus) * BigInt(chosen.qty);
    serviceKurus += line;
    services.push({ id: String(service.id), name: String(service.name), price: bi(service.price_kurus), qty: chosen.qty, text: chosen.text.trim(), fileId: chosen.fileId });
  }
  let neighborhood: Loaded["neighborhood"] = null;
  let deliveryFee = 0n;
  if (draft.deliveryMode === "local") {
    if (!draft.neighborhoodId) throw new AppError("Mahalle seçin");
    const rows = await db.query(
      `SELECT n.*, d.name AS district_name FROM neighborhoods n JOIN districts d ON d.id = n.district_id
       WHERE n.id = $1 AND n.active = true AND d.active = true`,
      [draft.neighborhoodId],
    );
    if (!rows[0]) throw new AppError("Mahalle teslimata kapalı");
    neighborhood = { id: String(rows[0].id), name: `${rows[0].district_name} / ${rows[0].name}`, fee: bi(rows[0].fee_kurus), travel: Number(rows[0].travel_minutes) };
    deliveryFee = neighborhood.fee;
  } else if (!draft.city.trim()) throw new AppError("Kargo için şehir gerekli");
  const link = draft.instagramCode ? await db.query("SELECT code FROM instagram_links WHERE code = $1 AND active = true", [draft.instagramCode]) : [];
  const hours = hoursFor(settings, draft.recipientMode === "event" ? settings.maxDaysEvent : settings.maxDaysNormal);
  const closed = await closedRanges(db);
  const slots = neighborhood ? normalSlots({ now, hours, travelMinutes: neighborhood.travel, closed }) : [];
  return {
    money,
    pricedLines,
    services,
    serviceKurus,
    deliveryFee,
    total: money.goodsKurus + serviceKurus + deliveryFee,
    neighborhood,
    source: link.length ? "instagram" : "direct",
    instagramCode: link.length ? String(link[0].code) : "",
    deliveryDate: deliveryDates(draft).date || todayIso(now),
    allowSubstitution: draft.allowSubstitution,
    slots,
  };
}

function bestCampaign(rows: Row[], gross: bigint): CampaignInput | null {
  let best: { input: CampaignInput; amount: bigint } | null = null;
  for (const row of rows) {
    const input = { discountBps: row.discount_bps == null ? null : Number(row.discount_bps), discountKurus: row.discount_kurus == null ? null : bi(row.discount_kurus), allowCoupon: Boolean(row.allow_coupon) };
    const amount = input.discountBps != null ? (gross * BigInt(input.discountBps)) / 10_000n : input.discountKurus ?? 0n;
    if (!best || amount > best.amount) best = { input, amount };
  }
  return best?.input ?? null;
}

async function loadCoupon(db: Db, code: string | null, now: Date): Promise<CouponInput | null> {
  if (!code) return null;
  const rows = await db.query("SELECT * FROM coupons WHERE lower(code) = lower($1) AND active = true AND starts_at <= $2 AND ends_at >= $2", [code.trim(), now.toISOString()]);
  const coupon = rows[0];
  if (!coupon) throw new AppError("Kupon geçersiz");
  if (coupon.max_uses != null && Number(coupon.used_count) >= Number(coupon.max_uses)) throw new AppError("Kuponun kullanım hakkı doldu");
  return {
    discountBps: coupon.discount_bps == null ? null : Number(coupon.discount_bps),
    discountKurus: coupon.discount_kurus == null ? null : bi(coupon.discount_kurus),
    minSubtotalKurus: bi(coupon.min_subtotal_kurus),
  };
}

export function hoursFor(settings: Settings, maxDays: number): ShopHours {
  return {
    openMinute: settings.openMinute,
    closeMinute: settings.closeMinute,
    openDays: settings.openDays,
    prepMinutes: settings.prepMinutes,
    slotMinutes: settings.slotMinutes,
    maxDays,
    courierBufferMinutes: settings.courierBufferMinutes,
    eventBufferMinutes: settings.eventBufferMinutes,
  };
}

async function closedRanges(db: Db): Promise<TimeWindow[]> {
  const rows = await db.query("SELECT starts_at, ends_at FROM closed_slots");
  return rows.map((row) => ({ start: new Date(String(row.starts_at)), end: new Date(String(row.ends_at)) }));
}

export async function slotsFor(db: Db, neighborhoodId: string, event: boolean, now = new Date()) {
  const settings = await getSettings(db);
  const rows = await db.query("SELECT * FROM neighborhoods WHERE id = $1 AND active = true", [neighborhoodId]);
  if (!rows[0]) throw new AppError("Mahalle bulunamadı");
  const hours = hoursFor(settings, event ? settings.maxDaysEvent : settings.maxDaysNormal);
  const slots = normalSlots({ now, hours, travelMinutes: Number(rows[0].travel_minutes), closed: await closedRanges(db) });
  return { feeKurus: bi(rows[0].fee_kurus), feeLabel: formatTry(bi(rows[0].fee_kurus)), travelMinutes: Number(rows[0].travel_minutes), slots };
}

function assertIdentity(draft: CheckoutDraft) {
  if (!draft.senderName.trim() || !draft.senderEmail.includes("@") || draft.senderPhone.replace(/\D/g, "").length < 10) {
    throw new AppError("Gönderen adı, telefon ve e-posta gerekli");
  }
  if (draft.recipientMode !== "self" && (!draft.recipientName.trim() || draft.recipientPhone.replace(/\D/g, "").length < 10)) {
    throw new AppError("Alıcı bilgisi gerekli");
  }
  if (draft.recipientMode === "event" && (!draft.venueName.trim() || !draft.venueContact.trim())) {
    throw new AppError("Mekân adı ve irtibat gerekli");
  }
  if (!draft.addressLine.trim()) throw new AppError("Adres gerekli");
}

function names(draft: CheckoutDraft) {
  if (draft.recipientMode === "self") return { recipientName: draft.senderName.trim(), recipientPhone: draft.senderPhone.trim() };
  return { recipientName: draft.recipientName.trim(), recipientPhone: draft.recipientPhone.trim() };
}

function deliveryDates(draft: CheckoutDraft) {
  if (draft.deliveryMode === "cargo") {
    return { date: draft.windowStart ? todayIso(new Date(draft.windowStart)) : "", windowStart: null, windowEnd: null, deadline: null };
  }
  if (draft.recipientMode === "event") {
    return { date: draft.eventDeadline ? todayIso(new Date(draft.eventDeadline)) : "", windowStart: null, windowEnd: null, deadline: draft.eventDeadline };
  }
  return {
    date: draft.windowStart ? todayIso(new Date(draft.windowStart)) : "",
    windowStart: draft.windowStart,
    windowEnd: draft.windowEnd,
    deadline: null,
  };
}

function assertWindow(draft: CheckoutDraft, built: Loaded, settings: Settings, now: Date) {
  if (draft.deliveryMode === "cargo") {
    if (!draft.windowStart) throw new AppError("Kargo günü seçin");
    const day = todayIso(new Date(draft.windowStart));
    const last = daysBetween(todayIso(now), day);
    if (last < 0 || last > settings.maxDaysNormal) throw new AppError("Kargo günü aralık dışında");
    return;
  }
  if (!built.neighborhood) throw new AppError("Mahalle gerekli");
  if (draft.recipientMode === "event") {
    if (!draft.eventDeadline) throw new AppError("En geç teslim saati seçin");
    const decision = eventFeasible({
      now,
      hours: hoursFor(settings, settings.maxDaysEvent),
      travelMinutes: built.neighborhood.travel,
      deadline: new Date(draft.eventDeadline),
      venueAccept: draft.venueAcceptAt ? new Date(draft.venueAcceptAt) : null,
    });
    if (!decision.ok) throw new AppError(decision.reason || "Etkinlik teslimatı uygun değil");
    return;
  }
  const match = built.slots.some((slot) => slot.start.toISOString() === new Date(draft.windowStart || "").toISOString() && slot.end.toISOString() === new Date(draft.windowEnd || "").toISOString());
  if (!match) throw new AppError("Seçilen saat aralığı artık uygun değil");
}

export async function ensureCart(db: Db, token: string | null): Promise<{ id: string; token: string }> {
  if (token) {
    const rows = await db.query("SELECT id FROM carts WHERE token_hash = $1", [hashToken(token)]);
    if (rows[0]) return { id: String(rows[0].id), token };
  }
  const created = newToken();
  const cartId = id();
  await db.query("INSERT INTO carts (id, token_hash) VALUES ($1,$2)", [cartId, hashToken(created)]);
  return { id: cartId, token: created };
}

export async function addCartItem(db: Db, cartId: string, variantId: string, qty: number) {
  const existing = await db.query("SELECT id, qty FROM cart_items WHERE cart_id = $1 AND variant_id = $2", [cartId, variantId]);
  if (existing[0]) await db.query("UPDATE cart_items SET qty = qty + $2 WHERE id = $1", [existing[0].id, qty]);
  else await db.query("INSERT INTO cart_items (id, cart_id, variant_id, qty) VALUES ($1,$2,$3,$4)", [id(), cartId, variantId, qty]);
}

export async function rememberInstagram(db: Db, code: string): Promise<boolean> {
  const rows = await db.query("SELECT code FROM instagram_links WHERE code = $1 AND active = true", [code]);
  return rows.length > 0;
}
