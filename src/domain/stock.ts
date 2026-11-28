import Decimal from "decimal.js";
import { dec } from "./money";

export type StockState = { qty: Decimal; reserved: Decimal; value: Decimal };

export function stockQty(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

export function stockValue(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

export function emptyStock(): StockState {
  return { qty: dec(0), reserved: dec(0), value: dec(0) };
}

export function purchase(state: StockState, qty: Decimal.Value, costTry: Decimal.Value): StockState {
  const addQty = stockQty(qty);
  const addValue = stockValue(costTry);
  if (addQty.lte(0) || addValue.lt(0)) throw new Error("Alım miktarı ve tutarı geçersiz");
  return {
    qty: stockQty(state.qty.plus(addQty)),
    reserved: state.reserved,
    value: stockValue(state.value.plus(addValue)),
  };
}

export function unitCost(state: StockState): Decimal {
  if (state.qty.lte(0)) return dec(0);
  return state.value.div(state.qty);
}

/** Kısmi firede toplam değer durur. Stok biterse değer bir kez fire gideri olur. */
export function waste(state: StockState, qty: Decimal.Value): { state: StockState; wasteExpense: Decimal } {
  const wasted = stockQty(qty);
  const available = state.qty.minus(state.reserved);
  if (wasted.lte(0) || wasted.gt(available)) throw new Error("Fire, kullanılabilir stoku aşıyor");
  const remaining = stockQty(state.qty.minus(wasted));
  if (remaining.eq(0)) {
    return {
      state: { qty: dec(0), reserved: state.reserved, value: dec(0) },
      wasteExpense: state.value,
    };
  }
  return {
    state: { qty: remaining, reserved: state.reserved, value: state.value },
    wasteExpense: dec(0),
  };
}

export function consume(state: StockState, qty: Decimal.Value): { state: StockState; consumedValue: Decimal; unitCost: Decimal } {
  const used = stockQty(qty);
  if (used.lte(0) || used.gt(state.reserved) || used.gt(state.qty)) {
    throw new Error("Tüketim rezervasyonu aşıyor");
  }
  const currentUnit = unitCost(state);
  if (state.qty.eq(used)) {
    return {
      state: { qty: dec(0), reserved: stockQty(state.reserved.minus(used)), value: dec(0) },
      consumedValue: state.value,
      unitCost: currentUnit,
    };
  }
  const consumedValue = stockValue(currentUnit.mul(used));
  return {
    state: {
      qty: stockQty(state.qty.minus(used)),
      reserved: stockQty(state.reserved.minus(used)),
      value: stockValue(state.value.minus(consumedValue)),
    },
    consumedValue,
    unitCost: currentUnit,
  };
}

export function restock(state: StockState, qty: Decimal.Value, atUnitCost: Decimal.Value): StockState {
  const returned = stockQty(qty);
  if (returned.lte(0)) throw new Error("İade miktarı geçersiz");
  return {
    qty: stockQty(state.qty.plus(returned)),
    reserved: state.reserved,
    value: stockValue(state.value.plus(stockValue(dec(atUnitCost).mul(returned)))),
  };
}

export type MaterialNeed = {
  perishable: boolean;
  role: "primary" | "secondary" | "greenery" | "hardgood";
  required: Decimal;
  available: Decimal;
};

export function reserveOnPayment(perishable: boolean, daysUntilDelivery: number, leadDays: number): boolean {
  if (!perishable) return true;
  return daysUntilDelivery <= leadDays;
}

export function primaryCanSell(needs: MaterialNeed[], daysUntilDelivery: number, leadDays: number): boolean {
  for (const need of needs) {
    if (need.role !== "primary") continue;
    const locksNow = reserveOnPayment(need.perishable, daysUntilDelivery, leadDays);
    if (locksNow && need.available.lt(need.required)) return false;
  }
  return true;
}
