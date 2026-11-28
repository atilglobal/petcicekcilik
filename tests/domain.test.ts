import { describe, expect, it } from "vitest";
import { applyBps, splitProfit, toKurus } from "@/domain/money";
import { purchase, waste, emptyStock, unitCost } from "@/domain/stock";
import { dec } from "@/domain/money";
import { eventFeasible, materialAlert, normalSlots, reminderDue, zonedToUtc } from "@/domain/delivery";
import { priceLines } from "@/domain/pricing";
import { can } from "@/domain/permissions";
import { closePeriod } from "@/domain/closing";
import { commissionAmount, commissionBase } from "@/domain/commission";
import { callbackToken, safeEqual } from "@/domain/paytr";
import { productVisual } from "@/domain/product-image";

describe("para, stok, teslimat ve kapanış", () => {
  it("kuruşu tek yerde yuvarlar ve kârı kuruşu kuruşuna böler", () => {
    expect(toKurus("10.005")).toBe(1001n);
    expect(toKurus("10.004")).toBe(1000n);
    const split = splitProfit(101n);
    expect(split.daily + split.reserve + split.p1 + split.p2).toBe(101n);
    expect(splitProfit(10_000_000n)).toEqual({ daily: 2_000_000n, reserve: 2_000_000n, p1: 3_000_000n, p2: 3_000_000n });
  });

  it("kısmi firede değeri korur, bitince bir kez gider yazar", () => {
    let state = emptyStock();
    state = purchase(state, 50, 500);
    state = purchase(state, 50, 600);
    const partial = waste(state, 10);
    expect(partial.state.qty.toFixed(0)).toBe("90");
    expect(partial.state.value.toFixed(2)).toBe("1100.00");
    expect(unitCost(partial.state).toFixed(2)).toBe("12.22");
    expect(partial.wasteExpense.toFixed(2)).toBe("0.00");
    const all = waste(partial.state, 90);
    expect(all.state.qty.toFixed(0)).toBe("0");
    expect(all.wasteExpense.toFixed(2)).toBe("1100.00");
  });

  it("teslimat penceresi hazırlık, yol ve kapalı saati birlikte uygular", () => {
    const now = zonedToUtc(2026, 6, 15, 8, 0);
    const slots = normalSlots({
      now,
      hours: { openMinute: 9 * 60, closeMinute: 20 * 60, openDays: 127, prepMinutes: 60, slotMinutes: 120, maxDays: 2, courierBufferMinutes: 20, eventBufferMinutes: 30 },
      travelMinutes: 30,
      closed: [{ start: zonedToUtc(2026, 6, 15, 11, 0), end: zonedToUtc(2026, 6, 15, 13, 0) }],
    });
    expect(slots.some((slot) => slot.start.getTime() === zonedToUtc(2026, 6, 15, 11, 0).getTime())).toBe(false);
    expect(slots[0].start.getTime()).toBe(zonedToUtc(2026, 6, 15, 13, 0).getTime());
    const early = eventFeasible({
      now,
      hours: { prepMinutes: 60, courierBufferMinutes: 20, eventBufferMinutes: 30, maxDays: 30 },
      travelMinutes: 30,
      deadline: new Date(now.getTime() + 139 * 60_000),
      venueAccept: null,
    });
    expect(early.ok).toBe(false);
    const onTime = eventFeasible({
      now,
      hours: { prepMinutes: 60, courierBufferMinutes: 20, eventBufferMinutes: 30, maxDays: 30 },
      travelMinutes: 30,
      deadline: new Date(now.getTime() + 140 * 60_000),
      venueAccept: null,
    });
    expect(onTime.ok).toBe(true);
  });

  it("kampanyasız ürüne kupon uygulanır, izinsiz kampanyalı ürüne uygulanmaz", () => {
    const priced = priceLines(
      [
        { key: "a", qty: 1, unitPriceKurus: 10_000n, campaign: { discountBps: 1000, discountKurus: null, allowCoupon: false } },
        { key: "b", qty: 1, unitPriceKurus: 10_000n, campaign: null },
      ],
      { discountBps: 1000, discountKurus: null, minSubtotalKurus: 0n },
    );
    expect(priced.lines[0].discountKurus).toBe(1000n);
    expect(priced.lines[1].discountKurus).toBe(1000n);
    expect(priced.discountKurus).toBe(2000n);
  });

  it("uyarı, hatırlatma, hak ediş ve yetki kuralları", () => {
    expect(materialAlert("2026-06-01", "2026-06-07", false)).toBe(true);
    expect(materialAlert("2026-06-01", "2026-06-09", false)).toBe(false);
    expect(materialAlert("2026-06-01", "2026-06-07", true)).toBe(false);
    expect(reminderDue("2026-06-01", "2026-06-02", false)).toBe(true);
    expect(commissionAmount(commissionBase(30_000n, 10_000n, 2_000n), 500)).toBe(900n);
    expect(commissionAmount(commissionBase(30_000n, 10_000n, 2_000n), 500)).toBe(applyBps(18_000n, 500));
    expect(can("staff", "close.month")).toBe(false);
    expect(can("partner", "finance.read")).toBe(true);
    expect(can("partner", "refund.paytr")).toBe(false);
    expect(can("media", "orders.operate")).toBe(false);
    const closed = closePeriod(
      { revenueKurus: 4_000_000n, refundKurus: 0n, cogsKurus: 0n, courierKurus: 0n, paytrFeeKurus: 0n, commissionKurus: 0n, operatingKurus: 0n, wasteKurus: 0n, lossCarryKurus: 1_000_000n },
      [],
    );
    expect(closed.distributableKurus).toBe(3_000_000n);
    expect(closed.shares.p1).toBe(900_000n);
  });

  it("kayıtlı ürün fotoğrafı çizimin ve demo görselin önüne geçer", () => {
    expect(productVisual({ slug: "kirmizi-gul-buketi", variantImage: "/art/live.svg", productImage: "/art/live.svg" }).src).toBe("/photos/hero-warm.jpg");
    expect(productVisual({ slug: "beyaz-zambak", variantImage: "/art/live.svg" }).src).toBe("/photos/card-live.jpg");
    expect(productVisual({ slug: "yapay-orkide", variantImage: "/art/live.svg", productImage: "/art/artificial.svg" }).src).toBe("/photos/card-artificial.jpg");
    expect(productVisual({ slug: "toren-celengi", variantImage: "/art/live.svg", productImage: "/art/live.svg" }).src).toBeNull();
    expect(productVisual({ slug: "toren-celengi", variantImage: "/panel/celenk.jpg", productImage: "/art/live.svg" })).toEqual({ src: "/panel/celenk.jpg", position: "center" });
    expect(productVisual({ slug: "kirmizi-gul-buketi", variantImage: "", productImage: "/panel/gul.jpg" }).src).toBe("/panel/gul.jpg");
  });

  it("hash karşılaştırması sabit süreli ve tekrar üretilebilir", () => {
    const hash = callbackToken("anahtar", "tuz", "OID", "success", "30000");
    expect(safeEqual(hash, callbackToken("anahtar", "tuz", "OID", "success", "30000"))).toBe(true);
    expect(safeEqual(hash, callbackToken("anahtar", "tuz", "OID", "failed", "30000"))).toBe(false);
  });
});
