export type Role = "super_admin" | "partner" | "staff" | "media" | "courier";

export type Action =
  | "orders.operate"
  | "stock.operate"
  | "catalog.manage"
  | "expense.write"
  | "finance.read"
  | "finance.correct"
  | "close.month"
  | "refund.paytr"
  | "commission.pay"
  | "partner.pay"
  | "advance"
  | "budget.transfer"
  | "paytr.settle"
  | "media.self"
  | "courier.work";

const MATRIX: Record<Action, Role[]> = {
  "orders.operate": ["super_admin", "partner", "staff"],
  "stock.operate": ["super_admin", "partner", "staff"],
  "catalog.manage": ["super_admin", "partner"],
  "expense.write": ["super_admin", "partner"],
  "finance.read": ["super_admin", "partner"],
  "finance.correct": ["super_admin"],
  "close.month": ["super_admin"],
  "refund.paytr": ["super_admin"],
  "commission.pay": ["super_admin"],
  "partner.pay": ["super_admin"],
  advance: ["super_admin"],
  "budget.transfer": ["super_admin"],
  "paytr.settle": ["super_admin"],
  "media.self": ["media"],
  "courier.work": ["courier"],
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[action].includes(role);
}
