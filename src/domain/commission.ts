import { applyBps } from "./money";

export function commissionBase(saleKurus: bigint, materialCostKurus: bigint, courierKurus: bigint): bigint {
  const base = saleKurus - materialCostKurus - courierKurus;
  return base > 0n ? base : 0n;
}

export function commissionAmount(baseKurus: bigint, bps: number): bigint {
  if (baseKurus <= 0n) return 0n;
  return applyBps(baseKurus, bps);
}
