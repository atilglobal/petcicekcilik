import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import type { Role } from "@/domain/permissions";
import { can, type Action } from "@/domain/permissions";
import { bi, dec } from "@/domain/money";
import type { StockState } from "@/domain/stock";
import type { Db, Row } from "@/db/client";

export class AppError extends Error {
  constructor(
    message: string,
    readonly code: "forbidden" | "validation" | "conflict" | "not_configured" | "payment" = "validation",
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function id(): string {
  return crypto.randomUUID();
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const actual = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  partnerSlot: 1 | 2 | null;
  active: boolean;
};

export function requireCan(user: SessionUser | null, action: Action): SessionUser {
  if (!user?.active) throw new AppError("Oturum gerekli", "forbidden");
  if (!can(user.role, action)) throw new AppError("Bu işlem için yetkiniz yok", "forbidden");
  return user;
}

export type Settings = {
  shopName: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  instagramUrl: string;
  openMinute: number;
  closeMinute: number;
  openDays: number;
  prepMinutes: number;
  courierBufferMinutes: number;
  eventBufferMinutes: number;
  slotMinutes: number;
  reservationMinutes: number;
  maxDaysNormal: number;
  maxDaysEvent: number;
  perishableReserveLeadDays: number;
  paytrFeeBps: number;
  paytrFeeFlatKurus: bigint | null;
  mediaCommissionBps: number;
  ownCouriersEnabled: boolean;
  metaWhatsappEnabled: boolean;
  teamNotifyPhone: string;
};

export function mapSettings(row: Row): Settings {
  return {
    shopName: String(row.shop_name),
    phone: String(row.phone ?? ""),
    whatsapp: String(row.whatsapp ?? ""),
    email: String(row.email ?? ""),
    address: String(row.address ?? ""),
    instagramUrl: String(row.instagram_url ?? ""),
    openMinute: Number(row.open_minute),
    closeMinute: Number(row.close_minute),
    openDays: Number(row.open_days),
    prepMinutes: Number(row.prep_minutes),
    courierBufferMinutes: Number(row.courier_buffer_minutes),
    eventBufferMinutes: Number(row.event_buffer_minutes),
    slotMinutes: Number(row.slot_minutes),
    reservationMinutes: Number(row.reservation_minutes),
    maxDaysNormal: Number(row.max_days_normal),
    maxDaysEvent: Number(row.max_days_event),
    perishableReserveLeadDays: Number(row.perishable_reserve_lead_days),
    paytrFeeBps: Number(row.paytr_fee_bps),
    paytrFeeFlatKurus: row.paytr_fee_flat_kurus == null ? null : bi(row.paytr_fee_flat_kurus),
    mediaCommissionBps: Number(row.media_commission_bps),
    ownCouriersEnabled: Boolean(row.own_couriers_enabled),
    metaWhatsappEnabled: Boolean(row.meta_whatsapp_enabled),
    teamNotifyPhone: String(row.team_notify_phone ?? ""),
  };
}

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await db.query("SELECT * FROM settings WHERE id = 1");
  if (!rows[0]) throw new AppError("Ayar satırı yok");
  return mapSettings(rows[0]);
}

export function readStock(row: Row): StockState {
  return {
    qty: dec(String(row.stock_qty)),
    reserved: dec(String(row.reserved_qty)),
    value: dec(String(row.stock_value_try)),
  };
}

export async function syncReserved(db: Db, materialId: string) {
  await db.query(
    `UPDATE materials SET reserved_qty = COALESCE((
       SELECT SUM(qty) FROM reservations
       WHERE material_id = $1 AND status IN ('held', 'committed')
     ), 0) WHERE id = $1`,
    [materialId],
  );
}

export type MoneyEvent = {
  kind: string;
  amountKurus?: bigint;
  cashDelta?: bigint;
  bankDelta?: bigint;
  paytrDelta?: bigint;
  payableDelta?: bigint;
  budgetDailyDelta?: bigint;
  budgetReserveDelta?: bigint;
  p1Earned?: bigint;
  p1Offset?: bigint;
  p1Paid?: bigint;
  p1Advance?: bigint;
  p2Earned?: bigint;
  p2Offset?: bigint;
  p2Paid?: bigint;
  p2Advance?: bigint;
  reason: string;
  actorId?: string | null;
  refType?: string | null;
  refId?: string | null;
  correctsEventId?: string | null;
  meta?: Record<string, unknown>;
  at?: Date;
};

export async function postEvent(db: Db, event: MoneyEvent): Promise<string> {
  const eventId = id();
  await db.query(
    `INSERT INTO financial_events (
      id, at, actor_id, kind, amount_kurus, cash_delta, bank_delta, paytr_delta, payable_delta,
      budget_daily_delta, budget_reserve_delta,
      p1_earned_delta, p1_offset_delta, p1_paid_delta, p1_advance_delta,
      p2_earned_delta, p2_offset_delta, p2_paid_delta, p2_advance_delta,
      reason, ref_type, ref_id, corrects_event_id, meta
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9,
      $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
      $20, $21, $22, $23, $24::jsonb
    )`,
    [
      eventId,
      (event.at ?? new Date()).toISOString(),
      event.actorId ?? null,
      event.kind,
      (event.amountKurus ?? 0n).toString(),
      (event.cashDelta ?? 0n).toString(),
      (event.bankDelta ?? 0n).toString(),
      (event.paytrDelta ?? 0n).toString(),
      (event.payableDelta ?? 0n).toString(),
      (event.budgetDailyDelta ?? 0n).toString(),
      (event.budgetReserveDelta ?? 0n).toString(),
      (event.p1Earned ?? 0n).toString(),
      (event.p1Offset ?? 0n).toString(),
      (event.p1Paid ?? 0n).toString(),
      (event.p1Advance ?? 0n).toString(),
      (event.p2Earned ?? 0n).toString(),
      (event.p2Offset ?? 0n).toString(),
      (event.p2Paid ?? 0n).toString(),
      (event.p2Advance ?? 0n).toString(),
      event.reason,
      event.refType ?? null,
      event.refId ?? null,
      event.correctsEventId ?? null,
      JSON.stringify(event.meta ?? {}),
    ],
  );
  return eventId;
}

export type Balances = {
  cash: bigint;
  bank: bigint;
  paytr: bigint;
  payable: bigint;
  budgetDaily: bigint;
  budgetReserve: bigint;
  p1Earned: bigint;
  p1Offset: bigint;
  p1Paid: bigint;
  p1Advance: bigint;
  p2Earned: bigint;
  p2Offset: bigint;
  p2Paid: bigint;
  p2Advance: bigint;
};

export async function balances(db: Db): Promise<Balances> {
  const rows = await db.query(`SELECT
    COALESCE(SUM(cash_delta), 0) AS cash,
    COALESCE(SUM(bank_delta), 0) AS bank,
    COALESCE(SUM(paytr_delta), 0) AS paytr,
    COALESCE(SUM(payable_delta), 0) AS payable,
    COALESCE(SUM(budget_daily_delta), 0) AS budget_daily,
    COALESCE(SUM(budget_reserve_delta), 0) AS budget_reserve,
    COALESCE(SUM(p1_earned_delta), 0) AS p1_earned,
    COALESCE(SUM(p1_offset_delta), 0) AS p1_offset,
    COALESCE(SUM(p1_paid_delta), 0) AS p1_paid,
    COALESCE(SUM(p1_advance_delta), 0) AS p1_advance,
    COALESCE(SUM(p2_earned_delta), 0) AS p2_earned,
    COALESCE(SUM(p2_offset_delta), 0) AS p2_offset,
    COALESCE(SUM(p2_paid_delta), 0) AS p2_paid,
    COALESCE(SUM(p2_advance_delta), 0) AS p2_advance
    FROM financial_events`);
  const row = rows[0] ?? {};
  return {
    cash: bi(row.cash ?? 0),
    bank: bi(row.bank ?? 0),
    paytr: bi(row.paytr ?? 0),
    payable: bi(row.payable ?? 0),
    budgetDaily: bi(row.budget_daily ?? 0),
    budgetReserve: bi(row.budget_reserve ?? 0),
    p1Earned: bi(row.p1_earned ?? 0),
    p1Offset: bi(row.p1_offset ?? 0),
    p1Paid: bi(row.p1_paid ?? 0),
    p1Advance: bi(row.p1_advance ?? 0),
    p2Earned: bi(row.p2_earned ?? 0),
    p2Offset: bi(row.p2_offset ?? 0),
    p2Paid: bi(row.p2_paid ?? 0),
    p2Advance: bi(row.p2_advance ?? 0),
  };
}

export function partnerPayable(book: Balances, slot: 1 | 2): bigint {
  return slot === 1 ? book.p1Earned - book.p1Offset - book.p1Paid : book.p2Earned - book.p2Offset - book.p2Paid;
}

export async function lockFinance(db: Db) {
  await db.query("LOCK TABLE financial_events IN SHARE ROW EXCLUSIVE MODE");
}

export async function createUser(db: Db, input: { email: string; name: string; password: string; role: Role; partnerSlot?: 1 | 2 | null }): Promise<SessionUser> {
  const userId = id();
  await db.query(
    `INSERT INTO users (id, email, name, password_hash, role, partner_slot) VALUES ($1,$2,$3,$4,$5,$6)`,
    [userId, input.email.toLowerCase(), input.name, hashPassword(input.password), input.role, input.partnerSlot ?? null],
  );
  return { id: userId, email: input.email.toLowerCase(), name: input.name, role: input.role, partnerSlot: input.partnerSlot ?? null, active: true };
}

export function mapUser(row: Row): SessionUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role as Role,
    partnerSlot: row.partner_slot == null ? null : (Number(row.partner_slot) as 1 | 2),
    active: Boolean(row.active),
  };
}
