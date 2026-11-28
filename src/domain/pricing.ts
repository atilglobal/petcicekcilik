import { applyBps } from "./money";

export type CampaignInput = {
  discountBps: number | null;
  discountKurus: bigint | null;
  allowCoupon: boolean;
};

export type CouponInput = {
  discountBps: number | null;
  discountKurus: bigint | null;
  minSubtotalKurus: bigint;
};

export type PricedLine = {
  key: string;
  qty: number;
  unitPriceKurus: bigint;
  grossKurus: bigint;
  discountKurus: bigint;
  lineTotalKurus: bigint;
  campaignApplied: boolean;
  couponAllowed: boolean;
};

function lineDiscount(gross: bigint, campaign: CampaignInput | null): bigint {
  if (!campaign || gross <= 0n) return 0n;
  if (campaign.discountBps != null) return minBi(applyBps(gross, campaign.discountBps), gross);
  if (campaign.discountKurus != null) return minBi(campaign.discountKurus, gross);
  return 0n;
}

function minBi(a: bigint, b: bigint) {
  return a < b ? a : b;
}

export function priceLines(
  rows: { key: string; qty: number; unitPriceKurus: bigint; campaign: CampaignInput | null }[],
  coupon: CouponInput | null,
): { lines: PricedLine[]; subtotalKurus: bigint; discountKurus: bigint; goodsKurus: bigint } {
  const draft = rows.map((row) => {
    const gross = row.unitPriceKurus * BigInt(row.qty);
    const campaignDiscount = lineDiscount(gross, row.campaign);
    return {
      key: row.key,
      qty: row.qty,
      unitPriceKurus: row.unitPriceKurus,
      grossKurus: gross,
      campaignDiscount,
      campaignApplied: campaignDiscount > 0n,
      couponAllowed: !row.campaign || row.campaign.allowCoupon,
    };
  });
  const eligible = draft.reduce((sum, row) => {
    if (!row.couponAllowed) return sum;
    return sum + (row.grossKurus - row.campaignDiscount);
  }, 0n);
  let couponDiscount = 0n;
  if (coupon && eligible >= coupon.minSubtotalKurus && eligible > 0n) {
    if (coupon.discountBps != null) couponDiscount = minBi(applyBps(eligible, coupon.discountBps), eligible);
    else if (coupon.discountKurus != null) couponDiscount = minBi(coupon.discountKurus, eligible);
  }
  const weights = draft.map((row) => (row.couponAllowed ? row.grossKurus - row.campaignDiscount : 0n));
  const shares = allocate(couponDiscount, weights);
  const lines: PricedLine[] = draft.map((row, index) => {
    const discount = row.campaignDiscount + shares[index];
    return {
      key: row.key,
      qty: row.qty,
      unitPriceKurus: row.unitPriceKurus,
      grossKurus: row.grossKurus,
      discountKurus: discount,
      lineTotalKurus: row.grossKurus - discount,
      campaignApplied: row.campaignApplied,
      couponAllowed: row.couponAllowed,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.grossKurus, 0n);
  const discount = lines.reduce((sum, line) => sum + line.discountKurus, 0n);
  return { lines, subtotalKurus: subtotal, discountKurus: discount, goodsKurus: subtotal - discount };
}

function allocate(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (total <= 0n || sum <= 0n) return weights.map(() => 0n);
  const floors = weights.map((weight) => (total * weight) / sum);
  let left = total - floors.reduce((a, b) => a + b, 0n);
  const order = weights
    .map((weight, index) => ({ index, remainder: (total * weight) % sum }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  for (const item of order) {
    if (left <= 0n) break;
    floors[item.index] += 1n;
    left -= 1n;
  }
  return floors;
}

export const CARGO_NOTICE =
  "Şehir dışına yalnız kargoya uygun yapay çiçek gider. Kargo ücretini teslimatta alıcı, kargo firmasına öder. Bu tutar kart çekimine dahil değildir.";
