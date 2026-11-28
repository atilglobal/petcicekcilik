import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export function dec(value: Decimal.Value): Decimal {
  return new Decimal(value);
}

/** Müşteri parasını kuruşa yuvarlamanın tek yeri. */
export function toKurus(tryAmount: Decimal.Value): bigint {
  return BigInt(dec(tryAmount).mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));
}

export function kurusToTry(kurus: bigint): Decimal {
  return dec(kurus.toString()).div(100);
}

export function applyBps(kurus: bigint, bps: number): bigint {
  if (bps <= 0 || kurus === 0n) return 0n;
  return toKurus(kurusToTry(kurus).mul(bps).div(10_000));
}

export function formatTry(kurus: bigint): string {
  const negative = kurus < 0n;
  const abs = negative ? -kurus : kurus;
  const raw = kurusToTry(abs).toFixed(2);
  const [whole, frac] = raw.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}${grouped},${frac} ₺`;
}

export function bi(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Geçersiz tutar");
    return BigInt(Math.trunc(value));
  }
  if (typeof value === "string" && value.trim() !== "") {
    return BigInt(value.split(".")[0]);
  }
  throw new Error("Geçersiz tutar");
}

const SPLIT = [
  { key: "daily", bps: 2000 },
  { key: "reserve", bps: 2000 },
  { key: "p1", bps: 3000 },
  { key: "p2", bps: 3000 },
] as const;

export type ProfitSplit = { daily: bigint; reserve: bigint; p1: bigint; p2: bigint };

/** En büyük kalan. Eşit kesirde sıra: günlük, yedek, ortak 1, ortak 2. */
export function splitProfit(profitKurus: bigint): ProfitSplit {
  const empty = { daily: 0n, reserve: 0n, p1: 0n, p2: 0n };
  if (profitKurus <= 0n) return empty;
  const parts = SPLIT.map((share, index) => {
    const exact = dec(profitKurus.toString()).mul(share.bps).div(10_000);
    const floor = BigInt(exact.toDecimalPlaces(0, Decimal.ROUND_DOWN).toFixed(0));
    return { key: share.key, index, floor, frac: exact.minus(floor.toString()) };
  });
  let left = profitKurus - parts.reduce((sum, part) => sum + part.floor, 0n);
  const order = [...parts].sort((a, b) => {
    const cmp = b.frac.comparedTo(a.frac);
    return cmp !== 0 ? cmp : a.index - b.index;
  });
  for (const part of order) {
    if (left <= 0n) break;
    part.floor += 1n;
    left -= 1n;
  }
  const result = { ...empty };
  for (const part of parts) result[part.key] = part.floor;
  return result;
}
