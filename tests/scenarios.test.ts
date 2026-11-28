import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type Db } from "@/db/client";
import { migrate } from "@/db/migrate";
import { bi, dec } from "@/domain/money";
import { AppError, createUser, type SessionUser } from "@/services/common";
import { purchaseMaterial, returnComponent, wasteMaterial } from "@/services/stock";
import { placeInternetOrder, quoteDraft, slotsFor, type CheckoutDraft } from "@/services/storefront";
import { applyPaytrNotification, requestRefund, resolveUnknownRefund, simulateSignedNotification } from "@/services/payments";
import { addComponent, attachInvoice, cancelOrder, consumeComponent, createCounterSale, markDelivery, setCourierCost, updateComponent } from "@/services/fulfillment";
import { closeMonth, correctFinance, financeSnapshot, giveAdvance, orderProfit, payMedia, payPartner, recordOperatingExpense, settlePaytr } from "@/services/finance";
import { listCommissions } from "@/services/commission";
import { assertFileAccess } from "@/services/files";
import { id } from "@/services/common";
import { remindTomorrow, upcomingAlerts } from "@/services/maintenance";
import { callbackToken } from "@/domain/paytr";
import { CARGO_NOTICE } from "@/domain/pricing";

beforeAll(() => {
  process.env.PAYTR_MERCHANT_ID = "000001";
  process.env.PAYTR_MERCHANT_KEY = "test-key";
  process.env.PAYTR_MERCHANT_SALT = "test-salt";
  process.env.PAYTR_SIMULATOR = "1";
  process.env.PAYTR_MODE = "test";
  vi.stubEnv("NODE_ENV", "test");
  delete process.env.SMTP_HOST;
  delete process.env.META_WHATSAPP_ENABLED;
});

async function fresh() {
  const db = await createTestDb();
  await migrate(db);
  return db;
}

async function person(db: Db, role: SessionUser["role"], slot?: 1 | 2) {
  return createUser(db, { email: `${role}-${crypto.randomUUID()}@pet.test`, name: role, password: "deneme-sifre-123", role, partnerSlot: slot ?? null });
}

async function zone(db: Db, fee = 0, travel = 30) {
  const districtId = crypto.randomUUID();
  const neighborhoodId = crypto.randomUUID();
  await db.query("INSERT INTO districts (id, name) VALUES ($1,$2)", [districtId, `İlçe ${districtId.slice(0, 6)}`]);
  await db.query("INSERT INTO neighborhoods (id, district_id, name, fee_kurus, travel_minutes) VALUES ($1,$2,'Merkez',$3,$4)", [neighborhoodId, districtId, String(fee), travel]);
  return neighborhoodId;
}

async function rose(db: Db, user: SessionUser, perishable = true) {
  const materialId = crypto.randomUUID();
  await db.query(
    `INSERT INTO materials (id, name, unit, perishable, reusable, component_role, suggested_sale_kurus) VALUES ($1,'Gül','stem',$2,true,'primary',1500)`,
    [materialId, perishable],
  );
  return materialId;
}

async function variantOf(db: Db, materialId: string, price: bigint, recipeQty: string, line: "live" | "artificial", cargo = false) {
  const productId = crypto.randomUUID();
  const variantId = crypto.randomUUID();
  await db.query("INSERT INTO products (id, slug, name, line, cargo_eligible) VALUES ($1,$2,$3,$4,$5)", [productId, `p-${productId.slice(0, 8)}`, "Buket", line, cargo]);
  await db.query("INSERT INTO product_variants (id, product_id, name, sku, price_kurus, labor_price_kurus) VALUES ($1,$2,'Standart',$3,$4,0)", [variantId, productId, `SKU-${variantId.slice(0, 8)}`, price.toString()]);
  await db.query("INSERT INTO recipe_lines (id, variant_id, material_id, qty, component_role) VALUES ($1,$2,$3,$4::numeric,'primary')", [crypto.randomUUID(), variantId, materialId, recipeQty]);
  return variantId;
}

function draft(partial: Partial<CheckoutDraft> & Pick<CheckoutDraft, "lines" | "neighborhoodId" | "windowStart" | "windowEnd" | "expectedTotal">): CheckoutDraft {
  return {
    services: [],
    recipientMode: "self",
    hideSender: false,
    senderName: "Ayşe Demir",
    senderPhone: "05550001122",
    senderEmail: "ayse@example.com",
    recipientName: "",
    recipientPhone: "",
    cardMessage: "",
    venueName: "",
    venueContact: "",
    venueAcceptAt: null,
    deliveryMode: "local",
    addressLine: "Test sokak 1",
    city: "Konya",
    eventDeadline: null,
    allowSubstitution: false,
    whatsappOptIn: true,
    couponCode: null,
    instagramCode: null,
    ...partial,
  };
}

describe("kabul senaryoları", () => {
  it("1. mahalle ücreti, ödeme bildirimi, tüketim ve kâr", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db, 9000, 30);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "10", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 25_000n, "5", "live");
    const slots = await slotsFor(db, neighborhoodId, false, now);
    expect(slots.feeKurus).toBe(9000n);
    const slot = slots.slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    expect(quote.deliveryFeeKurus).toBe(9000n);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    const pending = await db.query("SELECT status FROM payments WHERE merchant_oid = $1", [placed.merchantOid]);
    expect(pending[0].status).toBe("pending");
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const repeat = await simulateSignedNotification(db, placed.merchantOid, "success", now);
    expect(repeat.duplicate).toBe(true);
    expect(repeat.paid).toBe(true);
    expect(Number((await db.query("SELECT count(*) AS n FROM payment_events WHERE merchant_oid = $1", [placed.merchantOid]))[0].n)).toBe(1);
    expect(Number((await db.query("SELECT count(*) AS n FROM financial_events WHERE kind = 'paytr_collection' AND ref_id = (SELECT id FROM payments WHERE merchant_oid = $1)", [placed.merchantOid]))[0].n)).toBe(1);
    const notices = await db.query("SELECT count(*) AS n FROM notifications WHERE order_id = $1 AND template = 'payment_ok' AND channel = 'email'", [placed.orderId]);
    expect(Number(notices[0].n)).toBe(1);
    const component = await db.query("SELECT id FROM order_components WHERE order_id = $1", [placed.orderId]);
    await consumeComponent(db, staff, String(component[0].id));
    await consumeComponent(db, staff, String(component[0].id));
    await setCourierCost(db, staff, { orderId: placed.orderId, amountKurus: 2000n, source: "cash" });
    await markDelivery(db, staff, { orderId: placed.orderId, step: "delivered" }, now);
    const profit = await orderProfit(db, placed.orderId);
    expect(profit.materialCostKurus).toBe(5000n);
    expect(profit.profitKurus).toBe(quote.totalKurus - 5000n - 2000n);
    const stock = await db.query("SELECT stock_qty FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].stock_qty)).toFixed(0)).toBe("5");
  });

  it("2. son gül aynı anda tek işleme ayrılır", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "1", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 15_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const make = async () => {
      const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
      const quote = await quoteDraft(db, base, now);
      return placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    };
    const results = await Promise.allSettled([
      make(),
      make(),
      createCounterSale(db, staff, { channel: "shop", components: [{ materialId, qty: "1" }], laborKurus: 0n, finalKurus: 15_000n, method: "cash", senderName: "Tezgah", senderPhone: "05551112233", deliveredNow: false }, now),
    ]);
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const stock = await db.query("SELECT stock_qty, reserved_qty FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].stock_qty)).toFixed(4)).toBe("1.0000");
    expect(dec(String(stock[0].reserved_qty)).toFixed(4)).toBe("1.0000");
  });

  it("3. ileri tarihli canlı stok kilitlenmez, uyarı ve sınır çalışır", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    await db.query("UPDATE settings SET team_notify_phone = '905550000000'");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db, 0, 20);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "8", unitCostTry: "20" });
    const variantId = await variantOf(db, materialId, 40_000n, "4", "live");
    const deadline = new Date(now.getTime() + 10 * 86_400_000);
    const base = draft({
      lines: [{ variantId, qty: 1 }],
      neighborhoodId,
      recipientMode: "event",
      recipientName: "Mehmet Kaya",
      recipientPhone: "05553334455",
      venueName: "Salon",
      venueContact: "05553334455",
      eventDeadline: deadline.toISOString(),
      windowStart: null,
      windowEnd: null,
      expectedTotal: 0n,
    });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const stock = await db.query("SELECT reserved_qty FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].reserved_qty)).toFixed(0)).toBe("0");
    const needs = await db.query("SELECT count(*) AS n FROM procurement_needs WHERE order_id = $1", [placed.orderId]);
    expect(Number(needs[0].n)).toBeGreaterThan(0);
    const soon = new Date(now.getTime() + 60 * 60_000);
    await expect(placeInternetOrder(db, { ...base, eventDeadline: soon.toISOString(), expectedTotal: quote.totalKurus }, now)).rejects.toBeInstanceOf(AppError);
    await db.query("UPDATE orders SET delivery_date = '2026-06-21', materials_ready = false WHERE id = $1", [placed.orderId]);
    expect((await upcomingAlerts(db, now)).some((order) => order.id === placed.orderId)).toBe(true);
    await db.query("UPDATE orders SET delivery_date = '2026-06-24' WHERE id = $1", [placed.orderId]);
    expect((await upcomingAlerts(db, now)).some((order) => order.id === placed.orderId)).toBe(false);
    const edge = new Date(now.getTime() + 130 * 60_000);
    const edgeQuote = await quoteDraft(db, { ...base, eventDeadline: edge.toISOString() }, now);
    const edged = await placeInternetOrder(db, { ...base, eventDeadline: edge.toISOString(), expectedTotal: edgeQuote.totalKurus }, now);
    expect(edged.orderId).toBeTruthy();
    await expect(placeInternetOrder(db, { ...base, eventDeadline: new Date(now.getTime() + 129 * 60_000).toISOString(), expectedTotal: edgeQuote.totalKurus }, now)).rejects.toBeInstanceOf(AppError);
    await db.query("UPDATE orders SET delivery_date = '2026-06-16', materials_ready = false, status = 'paid' WHERE id = $1", [placed.orderId]);
    await remindTomorrow(db, now);
    await remindTomorrow(db, now);
    const reminders = await db.query("SELECT count(*) AS n FROM notifications WHERE template = 'team_reminder' AND order_id = $1", [placed.orderId]);
    expect(Number(reminders[0].n)).toBe(1);
    expect((await db.query("SELECT status FROM notifications WHERE template = 'team_reminder'"))[0].status).toBe("skipped_disabled");
  });

  it("4. kısmi iade, malzeme dönüşü ve belirsiz iade ikinci kez para çıkarmaz", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const admin = await person(db, "super_admin");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "10", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 20_000n, "4", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const componentId = String((await db.query("SELECT id FROM order_components WHERE order_id = $1", [placed.orderId]))[0].id);
    await consumeComponent(db, staff, componentId);
    const gateway = { refund: async () => ({ status: "success" as const }), query: async () => ({ ok: true as const, references: [] as string[], refundedKurus: 0n }) };
    await requestRefund(db, admin, { orderId: placed.orderId, amountKurus: 5_000n, reason: "Kısmi iade" }, gateway, now);
    const unknownGateway = { refund: async () => ({ status: "unknown" as const }), query: async () => ({ ok: false as const }) };
    const unknown = await requestRefund(db, admin, { orderId: placed.orderId, amountKurus: 1_000n, reason: "Kesinti" }, unknownGateway, now);
    expect(unknown.status).toBe("unknown");
    await expect(requestRefund(db, admin, { orderId: placed.orderId, amountKurus: 1_000n, reason: "Tekrar" }, gateway, now)).rejects.toThrow(/belirsiz/);
    const refunds = await db.query("SELECT status FROM refunds WHERE order_id = $1 ORDER BY created_at", [placed.orderId]);
    expect(refunds.map((row) => row.status)).toEqual(["success", "unknown"]);
    await returnComponent(db, staff, { componentId, qty: "1", idempotencyKey: "geri-1" });
    await returnComponent(db, staff, { componentId, qty: "1", idempotencyKey: "geri-1" });
    const stock = await db.query("SELECT stock_qty, stock_value_try FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].stock_qty)).toFixed(0)).toBe("7");
    const book = await financeSnapshot(db, admin);
    expect(book.paytr).toBe(quote.totalKurus - 5_000n);
    await cancelOrder(db, staff, placed.orderId, now);
  });

  it("5. fire birim maliyeti günceller, geçmiş sipariş maliyeti durur", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "50", unitCostTry: "10" });
    await purchaseMaterial(db, staff, { materialId, qty: "50", unitCostTry: "12" });
    const variantId = await variantOf(db, materialId, 10_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const componentId = String((await db.query("SELECT id FROM order_components WHERE order_id = $1", [placed.orderId]))[0].id);
    await consumeComponent(db, staff, componentId);
    const before = await db.query("SELECT unit_cost_try FROM order_components WHERE id = $1", [componentId]);
    const wasted = await wasteMaterial(db, staff, { materialId, qty: "10", reason: "Solma" });
    expect(wasted.qty).toBe("89.0000");
    expect(dec(wasted.value).toFixed(2)).toBe("1089.00");
    const after = await db.query("SELECT unit_cost_try FROM order_components WHERE id = $1", [componentId]);
    expect(String(after[0].unit_cost_try)).toBe(String(before[0].unit_cost_try));
    const full = await wasteMaterial(db, staff, { materialId, qty: "89", reason: "Tamamı soldu" });
    expect(full.qty).toBe("0.0000");
    expect(Number(full.wasteExpense)).toBeGreaterThan(1000);
  });

  it("6. Instagram hak edişi bir kez 9 TL olur, komisyon ve sonraki iade onu bozmaz", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const admin = await person(db, "super_admin");
    const media = await person(db, "media");
    await db.query("UPDATE settings SET paytr_fee_bps = 1000, paytr_fee_flat_kurus = 1000");
    await db.query("INSERT INTO instagram_links (id, code, label, media_user_id) VALUES ($1,'ig1','Vitrin',$2)", [crypto.randomUUID(), media.id]);
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db, 0, 20);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "10", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 30_000n, "10", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n, instagramCode: "ig1" });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const componentId = String((await db.query("SELECT id FROM order_components WHERE order_id = $1", [placed.orderId]))[0].id);
    await consumeComponent(db, staff, componentId);
    await setCourierCost(db, staff, { orderId: placed.orderId, amountKurus: 2_000n, source: "bank" });
    await markDelivery(db, staff, { orderId: placed.orderId, step: "delivered" }, now);
    const rows = await db.query("SELECT * FROM commissions WHERE order_id = $1 AND superseded = false", [placed.orderId]);
    expect(rows).toHaveLength(1);
    expect(bi(rows[0].amount_kurus)).toBe(900n);
    const beforeRefund = await orderProfit(db, placed.orderId);
    expect(beforeRefund.materialCostKurus).toBe(10_000n);
    expect(beforeRefund.courier).toBe(2_000n);
    expect(beforeRefund.paytrFee).toBe(1_000n);
    expect(beforeRefund.commissionKurus).toBe(900n);
    expect(beforeRefund.profitKurus).toBe(16_100n);
    await correctFinance(db, admin, { reason: "Test banka bakiyesi", bankDelta: 50_000n });
    const paid = await payMedia(db, admin, { commissionIds: [String(rows[0].id)], source: "bank", paidOn: "2026-06-16", note: "Haziran" });
    expect(paid.total).toBe(900n);
    await requestRefund(db, admin, { orderId: placed.orderId, amountKurus: 5_000n, reason: "Kısmi" }, { refund: async () => ({ status: "success" }), query: async () => ({ ok: true, references: [], refundedKurus: 0n }) }, now);
    const after = await db.query("SELECT kind, amount_kurus FROM commissions WHERE order_id = $1 AND superseded = false ORDER BY created_at", [placed.orderId]);
    expect(bi(after[0].amount_kurus)).toBe(900n);
    const adjustment = after.find((row) => row.kind === "adjustment");
    expect(bi(adjustment?.amount_kurus)).toBe(-250n);
    const afterRefund = await orderProfit(db, placed.orderId);
    expect(afterRefund.materialCostKurus).toBe(10_000n);
    expect(afterRefund.courier).toBe(2_000n);
    expect(afterRefund.commissionKurus).toBe(650n);
    expect(afterRefund.profitKurus).toBe(11_350n);
    const allocation = await db.query("SELECT amount_kurus FROM commission_allocations WHERE commission_id = $1", [rows[0].id]);
    expect(bi(allocation[0].amount_kurus)).toBe(900n);
    await expect(payMedia(db, admin, { commissionIds: [String(rows[0].id)], source: "bank", paidOn: "2026-06-17", note: "Tekrar" })).rejects.toThrow(/daha önce/);
  });

  it("7. avans mahsubu ikinci nakit çıkarmaz, zarar ve PayTR bekleyen kapanışı etkiler", async () => {
    const db = await fresh();
    const admin = await person(db, "super_admin");
    const now = new Date("2026-06-30T12:00:00.000Z");
    await correctFinance(db, admin, { reason: "Açılış kasası", cashDelta: 5_000_00n });
    await giveAdvance(db, admin, { partner: 1, amountKurus: 5_000_00n, source: "cash", budget: "daily", note: "Avans" }, now);
    const staff = await person(db, "staff");
    await createCounterSale(db, staff, { channel: "shop", components: [], laborKurus: 0n, finalKurus: 100_000_00n, method: "bank", senderName: "Satış", senderPhone: "05550000000", deliveredNow: true }, now).catch(() => null);
    const materialId = await rose(db, staff, false);
    await purchaseMaterial(db, staff, { materialId, qty: "1", unitCostTry: "0" });
    await createCounterSale(db, staff, { channel: "shop", components: [{ materialId, qty: "1" }], laborKurus: 0n, finalKurus: 100_000_00n, method: "bank", senderName: "Satış", senderPhone: "05550000000", deliveredNow: true }, now);
    const before = await financeSnapshot(db, admin);
    const closed = await closeMonth(db, admin, 2026, 6, now);
    expect(closed.shares.p1).toBe(30_000_00n);
    expect(closed.p1PayableKurus).toBe(25_000_00n);
    const after = await financeSnapshot(db, admin);
    expect(after.cash).toBe(before.cash);
    expect(after.p1Payable).toBe(25_000_00n);
    await expect(payPartner(db, admin, { partner: 1, amountKurus: 25_000_00n, source: "cash", note: "PayTR değil kasa" }, now)).rejects.toThrow(/yetersiz|aşıyor/);
    await payPartner(db, admin, { partner: 1, amountKurus: 25_000_00n, source: "bank", note: "Ortak ödemesi" }, now);
    const paid = await financeSnapshot(db, admin);
    expect(paid.p1Payable).toBe(0n);
    expect(paid.paytr).toBe(0n);
  });

  it("7b. zarar, avans, kısmi pay, bekleyen PayTR ve kapanış sonrası iade", async () => {
    const db = await fresh();
    const admin = await person(db, "super_admin");
    const staff = await person(db, "staff");
    const may = new Date("2026-05-20T09:00:00.000Z");
    await correctFinance(db, admin, { reason: "Açılış kasası", cashDelta: 20_000n });
    await recordOperatingExpense(db, admin, { kind: "general", amountKurus: 10_000n, source: "cash", note: "Mayıs gideri", occurredOn: "2026-05-15" });
    const mayClose = await closeMonth(db, admin, 2026, 5, may);
    expect(mayClose.newLossCarryKurus).toBe(10_000n);
    expect(mayClose.distributableKurus).toBe(0n);
    const june = new Date("2026-06-30T12:00:00.000Z");
    const beforeAdvance = await financeSnapshot(db, admin);
    await giveAdvance(db, admin, { partner: 1, amountKurus: 5_000n, source: "cash", budget: "daily", note: "Haziran avansı" }, june);
    expect((await financeSnapshot(db, admin)).cash).toBe(beforeAdvance.cash - 5_000n);
    const materialId = await rose(db, staff, false);
    await purchaseMaterial(db, staff, { materialId, qty: "10", unitCostTry: "0" });
    await createCounterSale(db, staff, { channel: "shop", components: [{ materialId, qty: "1" }], laborKurus: 0n, finalKurus: 100_000n, method: "bank", senderName: "Tezgah", senderPhone: "05550000000", deliveredNow: true }, june);
    const neighborhoodId = await zone(db, 0, 20);
    const deliveredVariant = await variantOf(db, materialId, 20_000n, "1", "live");
    const pendingVariant = await variantOf(db, materialId, 50_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, june)).slots[0];
    const deliveredDraft = draft({ lines: [{ variantId: deliveredVariant, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const deliveredQuote = await quoteDraft(db, deliveredDraft, june);
    const delivered = await placeInternetOrder(db, { ...deliveredDraft, expectedTotal: deliveredQuote.totalKurus }, june);
    await simulateSignedNotification(db, delivered.merchantOid, "success", june);
    const componentId = String((await db.query("SELECT id FROM order_components WHERE order_id = $1", [delivered.orderId]))[0].id);
    await consumeComponent(db, staff, componentId);
    await setCourierCost(db, staff, { orderId: delivered.orderId, amountKurus: 0n, source: "bank" });
    await markDelivery(db, staff, { orderId: delivered.orderId, step: "delivered" }, june);
    const pendingDraft = draft({ lines: [{ variantId: pendingVariant, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const pendingQuote = await quoteDraft(db, pendingDraft, june);
    const pending = await placeInternetOrder(db, { ...pendingDraft, expectedTotal: pendingQuote.totalKurus }, june);
    await simulateSignedNotification(db, pending.merchantOid, "success", june);
    const closed = await closeMonth(db, admin, 2026, 6, june);
    expect(closed.lossAppliedKurus).toBe(10_000n);
    expect(closed.distributableKurus).toBe(110_000n);
    expect(closed.shares).toEqual({ daily: 22_000n, reserve: 22_000n, p1: 33_000n, p2: 33_000n });
    expect(closed.p1PayableKurus).toBe(28_000n);
    const book = await financeSnapshot(db, admin);
    expect(book.cash).toBe(5_000n);
    expect(book.paytr).toBe(70_000n);
    const paytrByStatus = await db.query(
      `SELECT o.status, COALESCE(SUM(p.amount_kurus - COALESCE(p.paytr_fee_kurus,0)),0) AS net
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE p.status = 'paid' GROUP BY o.status`,
    );
    const netByStatus = Object.fromEntries(paytrByStatus.map((row) => [String(row.status), bi(row.net)]));
    expect(netByStatus.delivered).toBe(20_000n);
    expect(netByStatus.paid).toBe(50_000n);
    expect(bi((await db.query("SELECT revenue_kurus FROM month_closes WHERE year = 2026 AND month = 6"))[0].revenue_kurus)).toBe(120_000n);
    expect(Number((await db.query("SELECT count(*) AS n FROM financial_events WHERE kind = 'partner_advance'"))[0].n)).toBe(1);
    expect(bi((await db.query("SELECT COALESCE(SUM(cash_delta),0) AS total FROM financial_events WHERE kind = 'month_close'"))[0].total)).toBe(0n);
    await payPartner(db, admin, { partner: 1, amountKurus: 10_000n, source: "bank", note: "Kısmi pay" }, june);
    expect((await financeSnapshot(db, admin)).p1Payable).toBe(18_000n);
    const juneRow = await db.query("SELECT refund_kurus, distributable_kurus FROM month_closes WHERE year = 2026 AND month = 6");
    const july = new Date("2026-07-15T09:00:00.000Z");
    await requestRefund(db, admin, { orderId: delivered.orderId, amountKurus: 5_000n, reason: "Kapanış sonrası" }, { refund: async () => ({ status: "success" }), query: async () => ({ ok: true, references: [], refundedKurus: 0n }) }, july);
    const juneAfter = await db.query("SELECT refund_kurus, distributable_kurus FROM month_closes WHERE year = 2026 AND month = 6");
    expect(bi(juneAfter[0].refund_kurus)).toBe(bi(juneRow[0].refund_kurus));
    expect(bi(juneAfter[0].distributable_kurus)).toBe(bi(juneRow[0].distributable_kurus));
    const julyClose = await closeMonth(db, admin, 2026, 7, new Date("2026-07-31T12:00:00.000Z"));
    expect(julyClose.refundKurus).toBe(5_000n);
    expect(julyClose.newLossCarryKurus).toBe(5_000n);
    expect((await financeSnapshot(db, admin)).p1Payable).toBe(18_000n);
    expect((await db.query("SELECT status FROM orders WHERE id = $1", [pending.orderId]))[0].status).not.toBe("delivered");
  });

  it("ödeme doğrulandı, teslimat yok: tahsilat kaydı var, dönem kârı yok", async () => {
    const db = await fresh();
    const admin = await person(db, "super_admin");
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T12:00:00.000Z");
    const materialId = await rose(db, staff, false);
    await purchaseMaterial(db, staff, { materialId, qty: "4", unitCostTry: "10" });
    const neighborhoodId = await zone(db, 0, 20);
    const variantId = await variantOf(db, materialId, 30_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const order = (await db.query("SELECT status, payment_status FROM orders WHERE id = $1", [placed.orderId]))[0];
    expect(order.payment_status).toBe("paid");
    expect(order.status).toBe("paid");
    expect(Number((await db.query("SELECT count(*) AS n FROM financial_events WHERE kind = 'paytr_collection'"))[0].n)).toBe(1);
    const closed = await closeMonth(db, admin, 2026, 6, now);
    expect(closed.revenueKurus).toBe(0n);
    expect(closed.cogsKurus).toBe(0n);
    expect(closed.distributableKurus).toBe(0n);
    const book = await financeSnapshot(db, admin);
    expect(book.paytr).toBe(quote.totalKurus);
    expect(book.bank).toBe(0n);
  });

  it("teslim edilmiş PayTR satışı kâra girer, bankaya geçmeden ortak ödemesi yapılamaz", async () => {
    const db = await fresh();
    const admin = await person(db, "super_admin");
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T12:00:00.000Z");
    const materialId = await rose(db, staff, false);
    await purchaseMaterial(db, staff, { materialId, qty: "4", unitCostTry: "10" });
    const neighborhoodId = await zone(db, 0, 20);
    const variantId = await variantOf(db, materialId, 30_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const placed = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    const componentId = String((await db.query("SELECT id FROM order_components WHERE order_id = $1", [placed.orderId]))[0].id);
    await consumeComponent(db, staff, componentId);
    await setCourierCost(db, staff, { orderId: placed.orderId, amountKurus: 0n, source: "bank" });
    await markDelivery(db, staff, { orderId: placed.orderId, step: "delivered" }, now);
    const closed = await closeMonth(db, admin, 2026, 6, now);
    expect(closed.revenueKurus).toBe(30_000n);
    expect(closed.cogsKurus).toBe(1_000n);
    expect(closed.distributableKurus).toBe(29_000n);
    expect(closed.shares.p1).toBe(8_700n);
    const beforeBank = await financeSnapshot(db, admin);
    expect(beforeBank.paytr).toBe(30_000n);
    expect(beforeBank.bank).toBe(0n);
    expect(beforeBank.p1Payable).toBe(8_700n);
    await expect(payPartner(db, admin, { partner: 1, amountKurus: 8_700n, source: "bank", note: "PayTR bakiyesinden ödenemez" }, now)).rejects.toThrow(/PayTR/);
    await settlePaytr(db, admin, 30_000n, "PayTR bankaya yattı", now);
    const afterBank = await financeSnapshot(db, admin);
    expect(afterBank.paytr).toBe(0n);
    expect(afterBank.bank).toBe(30_000n);
    expect(Number((await db.query("SELECT count(*) AS n FROM financial_events WHERE kind = 'paytr_collection'"))[0].n)).toBe(1);
    expect(Number((await db.query("SELECT count(*) AS n FROM orders"))[0].n)).toBe(1);
    const june = await db.query("SELECT revenue_kurus, cogs_kurus, distributable_kurus FROM month_closes WHERE year = 2026 AND month = 6");
    expect(bi(june[0].revenue_kurus)).toBe(30_000n);
    expect(bi(june[0].cogs_kurus)).toBe(1_000n);
    expect(bi(june[0].distributable_kurus)).toBe(29_000n);
    await payPartner(db, admin, { partner: 1, amountKurus: 8_700n, source: "bank", note: "Banka bakiyesinden" }, now);
    const juneAfterPay = await db.query("SELECT revenue_kurus, distributable_kurus FROM month_closes WHERE year = 2026 AND month = 6");
    expect(bi(juneAfterPay[0].revenue_kurus)).toBe(30_000n);
    expect(bi(juneAfterPay[0].distributable_kurus)).toBe(29_000n);
    const july = await closeMonth(db, admin, 2026, 7, new Date("2026-07-31T12:00:00.000Z"));
    expect(july.revenueKurus).toBe(0n);
    expect(july.distributableKurus).toBe(0n);
  });

  it("8. çalışan, medyacı, kurye ve müşteri başkasının kaydına erişemez", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const admin = await person(db, "super_admin");
    const mediaA = await person(db, "media");
    const mediaB = await person(db, "media");
    const courier = await person(db, "courier");
    await expect(closeMonth(db, staff, 2026, 6)).rejects.toBeInstanceOf(AppError);
    await expect(payMedia(db, staff, { commissionIds: [crypto.randomUUID()], source: "bank", paidOn: "2026-06-01", note: "Yetkisiz" })).rejects.toBeInstanceOf(AppError);
    await expect(financeSnapshot(db, staff)).rejects.toBeInstanceOf(AppError);
    await db.query("INSERT INTO commissions (id, order_id, media_user_id, kind, amount_kurus, base_kurus, rate_bps) VALUES ($1,$2,$3,'final',100,2000,500)", [crypto.randomUUID(), crypto.randomUUID(), mediaB.id]).catch(() => null);
    const orderId = crypto.randomUUID();
    await db.query(
      `INSERT INTO orders (id, public_no, tracking_token, channel, source, status, payment_status, delivery_mode, recipient_mode, subtotal_kurus, discount_kurus, total_kurus)
       VALUES ($1,'PX','token-a','shop','instagram','delivered','paid','local','self',100,0,100)`,
      [orderId],
    );
    const commissionId = crypto.randomUUID();
    await db.query("INSERT INTO commissions (id, order_id, media_user_id, kind, amount_kurus, base_kurus, rate_bps) VALUES ($1,$2,$3,'final',900,18000,500)", [commissionId, orderId, mediaB.id]);
    const visible = await listCommissions(db, mediaA);
    expect(visible.some((row) => row.id === commissionId)).toBe(false);
    await db.query("UPDATE settings SET own_couriers_enabled = true");
    await expect(markDelivery(db, courier, { orderId, step: "delivered" })).rejects.toThrow(/atanmadı|geçemez|kapalı/);
    const otherId = crypto.randomUUID();
    await db.query(
      `INSERT INTO orders (id, public_no, tracking_token, channel, source, status, payment_status, delivery_mode, recipient_mode, subtotal_kurus, discount_kurus, total_kurus)
       VALUES ($1,'PY','token-b','internet','direct','paid','paid','local','self',100,0,100)`,
      [otherId],
    );
    const fileId = crypto.randomUUID();
    const photoId = crypto.randomUUID();
    await db.query("INSERT INTO stored_files (id, storage, path, mime, size_bytes, order_id, purpose) VALUES ($1,'local','x','application/pdf',10,$2,'invoice')", [fileId, orderId]);
    await db.query("INSERT INTO stored_files (id, storage, path, mime, size_bytes, order_id, purpose) VALUES ($1,'local','baski.jpg','image/jpeg',10,$2,'customer_photo')", [photoId, orderId]);
    const file = (await db.query("SELECT * FROM stored_files WHERE id = $1", [fileId]))[0];
    const photo = (await db.query("SELECT * FROM stored_files WHERE id = $1", [photoId]))[0];
    await expect(assertFileAccess(db, file, null, "baska-jeton")).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, file, null, "token-b")).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, file, mediaA, null)).rejects.toBeInstanceOf(AppError);
    await assertFileAccess(db, file, null, "token-a");
    await assertFileAccess(db, file, staff, null);
    await expect(assertFileAccess(db, photo, null, "token-a")).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, photo, staff, "token-a")).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, photo, null, null)).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, photo, mediaA, null)).rejects.toBeInstanceOf(AppError);
    await expect(assertFileAccess(db, photo, courier, null)).rejects.toBeInstanceOf(AppError);
    await assertFileAccess(db, photo, staff, null);
    expect(admin.role).toBe("super_admin");
  });

  it("9. şehir dışına yalnız kargoya uygun yapay çiçek gider", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const liveId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId: liveId, qty: "5", unitCostTry: "8" });
    const liveVariant = await variantOf(db, liveId, 12_000n, "1", "live");
    const artificialId = crypto.randomUUID();
    await db.query("INSERT INTO materials (id, name, unit, perishable, reusable, component_role) VALUES ($1,'Orkide','piece',false,true,'primary')", [artificialId]);
    await purchaseMaterial(db, staff, { materialId: artificialId, qty: "3", unitCostTry: "40" });
    const artificial = await variantOf(db, artificialId, 18_000n, "1", "artificial", true);
    const cargo = draft({ lines: [{ variantId: liveVariant, qty: 1 }], neighborhoodId: null, deliveryMode: "cargo", city: "Ankara", windowStart: "2026-06-18T09:00:00.000Z", windowEnd: null, expectedTotal: 0n });
    await expect(quoteDraft(db, cargo, now)).rejects.toThrow(/kargoya uygun/);
    const ok = draft({ ...cargo, lines: [{ variantId: artificial, qty: 1 }] });
    const quote = await quoteDraft(db, ok, now);
    expect(quote.cargoNotice).toBe(CARGO_NOTICE);
    expect(quote.deliveryFeeKurus).toBe(0n);
    const placed = await placeInternetOrder(db, { ...ok, expectedTotal: quote.totalKurus }, now);
    await simulateSignedNotification(db, placed.merchantOid, "success", now);
    await markDelivery(db, staff, { orderId: placed.orderId, step: "shipped", cargoCompany: "Yurtiçi", cargoTracking: "TR123" }, now);
    const saved = await db.query("SELECT cargo_tracking FROM orders WHERE id = $1", [placed.orderId]);
    expect(saved[0].cargo_tracking).toBe("TR123");
    const fileId = id();
    await db.query("INSERT INTO stored_files (id, storage, path, mime, size_bytes, purpose) VALUES ($1,'local','fatura.pdf','application/pdf',20,'invoice')", [fileId]);
    await attachInvoice(db, staff, placed.orderId, fileId);
    const note = await db.query("SELECT status FROM notifications WHERE order_id = $1 AND template = 'invoice'", [placed.orderId]);
    expect(note[0].status).not.toBe("sent");
  });

  it("süresi dolan rezervasyondan sonra gelen ödeme stoğu eksiye düşürmez", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "1", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 10_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const first = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    const later = new Date(now.getTime() + 21 * 60_000);
    const { releaseExpiredReservations } = await import("@/services/maintenance");
    await releaseExpiredReservations(db, later);
    const second = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, later);
    await simulateSignedNotification(db, second.merchantOid, "success", later);
    const hash = callbackToken("test-key", "test-salt", first.merchantOid, "success", quote.totalKurus.toString());
    const late = await applyPaytrNotification(db, { merchantOid: first.merchantOid, status: "success", totalAmount: quote.totalKurus.toString(), hash }, later);
    expect(late.paid).toBe(true);
    const review = await db.query("SELECT review_required, payment_status FROM orders WHERE id = $1", [first.orderId]);
    expect(review[0].payment_status).toBe("paid");
    expect(review[0].review_required).toBe(true);
    const stock = await db.query("SELECT stock_qty, reserved_qty FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].reserved_qty)).lte(dec(String(stock[0].stock_qty)))).toBe(true);
    expect(dec(String(stock[0].stock_qty)).toFixed(0)).toBe("1");
    const again = await applyPaytrNotification(db, { merchantOid: first.merchantOid, status: "success", totalAmount: quote.totalKurus.toString(), hash }, later);
    expect(again.duplicate).toBe(true);
    expect(Number((await db.query("SELECT count(*) AS n FROM payment_events WHERE merchant_oid = $1", [first.merchantOid]))[0].n)).toBe(1);
    expect(Number((await db.query("SELECT count(*) AS n FROM financial_events WHERE kind = 'paytr_collection' AND ref_id IN (SELECT id FROM payments WHERE merchant_oid = $1)", [first.merchantOid]))[0].n)).toBe(1);
  });

  it("bakım çalışmadan süresi dolmuş rezervasyon yeni siparişi engellemez", async () => {
    const db = await fresh();
    const staff = await person(db, "staff");
    const now = new Date("2026-06-15T05:00:00.000Z");
    const neighborhoodId = await zone(db);
    const materialId = await rose(db, staff);
    await purchaseMaterial(db, staff, { materialId, qty: "1", unitCostTry: "10" });
    const variantId = await variantOf(db, materialId, 10_000n, "1", "live");
    const slot = (await slotsFor(db, neighborhoodId, false, now)).slots[0];
    const base = draft({ lines: [{ variantId, qty: 1 }], neighborhoodId, windowStart: slot.start.toISOString(), windowEnd: slot.end.toISOString(), expectedTotal: 0n });
    const quote = await quoteDraft(db, base, now);
    const first = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, now);
    const later = new Date(now.getTime() + 21 * 60_000);
    const second = await placeInternetOrder(db, { ...base, expectedTotal: quote.totalKurus }, later);
    const firstHold = await db.query("SELECT status FROM reservations WHERE order_id = $1", [first.orderId]);
    const secondHold = await db.query("SELECT status FROM reservations WHERE order_id = $1", [second.orderId]);
    expect(firstHold[0].status).toBe("released");
    expect(secondHold[0].status).toBe("held");
    await simulateSignedNotification(db, second.merchantOid, "success", later);
    const hash = callbackToken("test-key", "test-salt", first.merchantOid, "success", quote.totalKurus.toString());
    const late = await applyPaytrNotification(db, { merchantOid: first.merchantOid, status: "success", totalAmount: quote.totalKurus.toString(), hash }, later);
    expect(late.paid).toBe(true);
    const review = await db.query("SELECT review_required, payment_status, status FROM orders WHERE id = $1", [first.orderId]);
    expect(review[0].payment_status).toBe("paid");
    expect(review[0].review_required).toBe(true);
    const stock = await db.query("SELECT stock_qty, reserved_qty FROM materials WHERE id = $1", [materialId]);
    expect(dec(String(stock[0].stock_qty)).toFixed(4)).toBe("1.0000");
    expect(dec(String(stock[0].reserved_qty)).toFixed(4)).toBe("1.0000");
    const committed = await db.query("SELECT order_id FROM reservations WHERE material_id = $1 AND status = 'committed'", [materialId]);
    expect(committed.map((row) => String(row.order_id))).toEqual([second.orderId]);
  });

  it("migration eşzamanlı açılışta bir kez uygulanır", async () => {
    const db = await createTestDb();
    const results = await Promise.all([migrate(db), migrate(db)]);
    const applied = results.flatMap((result) => result.applied);
    expect(applied.filter((id) => id === "0001_init")).toHaveLength(1);
    expect(applied.filter((id) => id === "0002_paytr_fee_flat")).toHaveLength(1);
    expect((await migrate(db)).applied).toEqual([]);
  });
});
