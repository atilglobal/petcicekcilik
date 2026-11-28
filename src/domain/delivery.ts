export const TZ = "Europe/Istanbul";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type Clock = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

export function istanbulClock(date: Date): Clock {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((part) => [part.type, part.value]));
  const weekday = WEEK.indexOf(parts.weekday as (typeof WEEK)[number]);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === "24" ? "0" : parts.hour),
    minute: Number(parts.minute),
    weekday: weekday < 0 ? 0 : weekday,
  };
}

export function isoDate(clock: Pick<Clock, "year" | "month" | "day">): string {
  return `${clock.year}-${String(clock.month).padStart(2, "0")}-${String(clock.day).padStart(2, "0")}`;
}

export function todayIso(now: Date): string {
  return isoDate(istanbulClock(now));
}

export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 4; i += 1) {
    const seen = istanbulClock(new Date(utc));
    const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    const delta = wanted - seenUtc;
    if (delta === 0) break;
    utc += delta;
  }
  return new Date(utc);
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = zonedToUtc(year, month, day, 12, 0);
  return todayIso(new Date(utc.getTime() + days * 86_400_000));
}

export function isoDateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value ?? "");
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match ? match[1] : text.slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
}

export type ShopHours = {
  openMinute: number;
  closeMinute: number;
  openDays: number;
  prepMinutes: number;
  slotMinutes: number;
  maxDays: number;
  courierBufferMinutes: number;
  eventBufferMinutes: number;
};

export type TimeWindow = { start: Date; end: Date };

export function normalSlots(input: {
  now: Date;
  hours: ShopHours;
  travelMinutes: number;
  closed: TimeWindow[];
}): TimeWindow[] {
  const slots: TimeWindow[] = [];
  const today = todayIso(input.now);
  const earliest = input.now.getTime() + (input.hours.prepMinutes + input.travelMinutes) * 60_000;
  for (let offset = 0; offset <= input.hours.maxDays; offset += 1) {
    const date = addDays(today, offset);
    const [year, month, day] = date.split("-").map(Number);
    const noon = zonedToUtc(year, month, day, 12, 0);
    const weekday = istanbulClock(noon).weekday;
    if ((input.hours.openDays & (1 << weekday)) === 0) continue;
    for (let minute = input.hours.openMinute; minute + input.hours.slotMinutes <= input.hours.closeMinute; minute += input.hours.slotMinutes) {
      const start = zonedToUtc(year, month, day, Math.floor(minute / 60), minute % 60);
      const endMinute = minute + input.hours.slotMinutes;
      const end = zonedToUtc(year, month, day, Math.floor(endMinute / 60), endMinute % 60);
      if (start.getTime() < earliest) continue;
      const blocked = input.closed.some((range) => start < range.end && end > range.start);
      if (blocked) continue;
      slots.push({ start, end });
    }
  }
  return slots;
}

export function eventFeasible(input: {
  now: Date;
  hours: Pick<ShopHours, "prepMinutes" | "courierBufferMinutes" | "eventBufferMinutes" | "maxDays">;
  travelMinutes: number;
  deadline: Date;
  venueAccept: Date | null;
}): { ok: boolean; reason?: string; earliest: Date } {
  const minutes = input.hours.prepMinutes + input.travelMinutes + input.hours.courierBufferMinutes + input.hours.eventBufferMinutes;
  let earliest = new Date(input.now.getTime() + minutes * 60_000);
  if (input.venueAccept && input.venueAccept > earliest) earliest = input.venueAccept;
  const lastDate = addDays(todayIso(input.now), input.hours.maxDays);
  if (todayIso(input.deadline) > lastDate) {
    return { ok: false, reason: "Etkinlik tarihi izin verilen aralığın dışında", earliest };
  }
  if (input.deadline < earliest) {
    return { ok: false, reason: "Seçilen saat hazırlık, yol ve etkinlik payına yetmiyor", earliest };
  }
  return { ok: true, earliest };
}

export function lastCourierCall(windowStart: Date, travelMinutes: number, courierBufferMinutes: number): Date {
  return new Date(windowStart.getTime() - (travelMinutes + courierBufferMinutes) * 60_000);
}

export function materialAlert(today: string, delivery: string | null, materialsReady: boolean): boolean {
  if (!delivery || materialsReady) return false;
  const days = daysBetween(today, delivery);
  return days >= 1 && days <= 7;
}

export function reminderDue(today: string, delivery: string | null, materialsReady: boolean): boolean {
  if (!delivery || materialsReady) return false;
  return daysBetween(today, delivery) === 1;
}
