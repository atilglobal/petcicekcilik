import { splitProfit, type ProfitSplit } from "./money";

export type CloseFigures = {
  revenueKurus: bigint;
  refundKurus: bigint;
  cogsKurus: bigint;
  courierKurus: bigint;
  paytrFeeKurus: bigint;
  commissionKurus: bigint;
  operatingKurus: bigint;
  wasteKurus: bigint;
  lossCarryKurus: bigint;
};

export type AdvanceCarry = { partner: 1 | 2; remainingKurus: bigint; source: "daily" | "reserve" };

export type CloseResult = CloseFigures & {
  periodResultKurus: bigint;
  lossAppliedKurus: bigint;
  distributableKurus: bigint;
  newLossCarryKurus: bigint;
  shares: ProfitSplit;
  offsetP1: bigint;
  offsetP2: bigint;
  offsetLines: { partner: 1 | 2; source: "daily" | "reserve"; amount: bigint }[];
  budgetDailyKurus: bigint;
  budgetReserveKurus: bigint;
  p1PayableKurus: bigint;
  p2PayableKurus: bigint;
  advanceLeftP1: bigint;
  advanceLeftP2: bigint;
};

export function closePeriod(figures: CloseFigures, advances: AdvanceCarry[]): CloseResult {
  const period =
    figures.revenueKurus -
    figures.refundKurus -
    figures.cogsKurus -
    figures.courierKurus -
    figures.paytrFeeKurus -
    figures.commissionKurus -
    figures.operatingKurus -
    figures.wasteKurus;
  let distributable = 0n;
  let lossApplied = 0n;
  let newLoss = figures.lossCarryKurus;
  if (period >= 0n) {
    if (period >= figures.lossCarryKurus) {
      distributable = period - figures.lossCarryKurus;
      lossApplied = figures.lossCarryKurus;
      newLoss = 0n;
    } else {
      lossApplied = period;
      newLoss = figures.lossCarryKurus - period;
    }
  } else {
    newLoss = figures.lossCarryKurus + -period;
  }
  const shares = splitProfit(distributable);
  const p1 = advances.filter((item) => item.partner === 1).reduce((sum, item) => sum + item.remainingKurus, 0n);
  const p2 = advances.filter((item) => item.partner === 2).reduce((sum, item) => sum + item.remainingKurus, 0n);
  const offsetP1 = p1 < shares.p1 ? p1 : shares.p1;
  const offsetP2 = p2 < shares.p2 ? p2 : shares.p2;
  const offsetLines = [
    ...offsetPieces(advances, 1, offsetP1).map((piece) => ({ ...piece, partner: 1 as const })),
    ...offsetPieces(advances, 2, offsetP2).map((piece) => ({ ...piece, partner: 2 as const })),
  ];
  let budgetDaily = shares.daily;
  let budgetReserve = shares.reserve;
  for (const piece of offsetLines) {
    if (piece.source === "daily") budgetDaily += piece.amount;
    else budgetReserve += piece.amount;
  }
  return {
    ...figures,
    periodResultKurus: period,
    lossAppliedKurus: lossApplied,
    distributableKurus: distributable,
    newLossCarryKurus: newLoss,
    shares,
    offsetP1,
    offsetP2,
    budgetDailyKurus: budgetDaily,
    budgetReserveKurus: budgetReserve,
    p1PayableKurus: shares.p1 - offsetP1,
    p2PayableKurus: shares.p2 - offsetP2,
    advanceLeftP1: p1 - offsetP1,
    advanceLeftP2: p2 - offsetP2,
    offsetLines,
  };
}

function offsetPieces(advances: AdvanceCarry[], partner: 1 | 2, offset: bigint): { source: "daily" | "reserve"; amount: bigint }[] {
  const rows = advances.filter((item) => item.partner === partner && item.remainingKurus > 0n);
  const total = rows.reduce((sum, item) => sum + item.remainingKurus, 0n);
  if (offset <= 0n || total <= 0n) return [];
  const pieces = rows.map((row) => ({ source: row.source, amount: (offset * row.remainingKurus) / total }));
  const used = pieces.reduce((sum, piece) => sum + piece.amount, 0n);
  if (pieces.length > 0 && used < offset) pieces[0].amount += offset - used;
  return pieces;
}
