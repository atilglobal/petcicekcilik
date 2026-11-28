import type { Db } from "@/db/client";
import { daysBetween, todayIso } from "@/domain/delivery";
import { id } from "@/services/common";

type Channel = "email" | "whatsapp";

export async function enqueue(
  db: Db,
  input: {
    dedupeKey: string;
    channel: Channel;
    template: string;
    orderId?: string | null;
    recipient: string;
    payload: Record<string, unknown>;
    status?: "queued" | "skipped_disabled" | "skipped_no_provider";
  },
) {
  await db.query(
    `INSERT INTO notifications (id, dedupe_key, channel, template, status, order_id, recipient, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      id(),
      input.dedupeKey,
      input.channel,
      input.template,
      input.status ?? "queued",
      input.orderId ?? null,
      input.recipient,
      JSON.stringify(input.payload),
    ],
  );
}

export function whatsappEnabled(settingsFlag: boolean): boolean {
  return settingsFlag && process.env.META_WHATSAPP_ENABLED === "1" && Boolean(process.env.META_WHATSAPP_TOKEN && process.env.META_WHATSAPP_PHONE_ID && process.env.META_WHATSAPP_TEMPLATE);
}

export async function dispatchQueued(db: Db): Promise<{ sent: number; failed: number; skipped: number }> {
  const rows = await db.query("SELECT * FROM notifications WHERE status = 'queued' ORDER BY created_at LIMIT 50");
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of rows) {
    const claimed = await db.query("UPDATE notifications SET status = 'queued', attempts = attempts + 1 WHERE id = $1 AND status = 'queued' RETURNING id", [row.id]);
    if (!claimed.length) continue;
    try {
      const outcome = row.channel === "email" ? await sendEmail(String(row.recipient), String(row.template), row.payload) : await sendWhatsapp(String(row.recipient), row.payload);
      if (outcome === "sent") {
        sent += 1;
        await db.query("UPDATE notifications SET status = 'sent', sent_at = now(), last_error = '' WHERE id = $1", [row.id]);
      } else if (outcome === "skipped_no_provider" || outcome === "skipped_disabled") {
        skipped += 1;
        await db.query("UPDATE notifications SET status = $2, last_error = '' WHERE id = $1", [row.id, outcome]);
      } else {
        failed += 1;
        await db.query("UPDATE notifications SET status = 'failed', last_error = $2 WHERE id = $1", [row.id, "Sağlayıcı kabul etmedi"]);
      }
    } catch {
      failed += 1;
      await db.query("UPDATE notifications SET status = 'failed', last_error = $2 WHERE id = $1", [row.id, "Gönderim hatası"]);
    }
  }
  return { sent, failed, skipped };
}

async function sendEmail(to: string, template: string, payload: unknown): Promise<"sent" | "skipped_no_provider" | "failed"> {
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) return "skipped_no_provider";
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "1",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  const body = typeof payload === "object" && payload ? JSON.stringify(payload) : String(payload);
  await transport.sendMail({ from: process.env.SMTP_FROM, to, subject: subjectFor(template), text: body });
  return "sent";
}

async function sendWhatsapp(to: string, payload: unknown): Promise<"sent" | "skipped_disabled" | "failed"> {
  if (process.env.META_WHATSAPP_ENABLED !== "1" || !process.env.META_WHATSAPP_TOKEN || !process.env.META_WHATSAPP_PHONE_ID || !process.env.META_WHATSAPP_TEMPLATE) {
    return "skipped_disabled";
  }
  const response = await fetch(`https://graph.facebook.com/v23.0/${process.env.META_WHATSAPP_PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.META_WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: { name: process.env.META_WHATSAPP_TEMPLATE, language: { code: "tr" }, components: [] },
    }),
  });
  return response.ok ? "sent" : "failed";
}

function subjectFor(template: string): string {
  if (template === "payment_ok") return "PET Çiçekçilik ödeme onayı";
  if (template === "shipped") return "PET Çiçekçilik gönderiniz yola çıktı";
  if (template === "delivered") return "PET Çiçekçilik teslim edildi";
  if (template === "invoice") return "PET Çiçekçilik faturanız hazır";
  if (template === "contact_failed") return "PET Çiçekçilik teslimat için arama";
  return "PET Çiçekçilik";
}

export async function queueOrderNotice(db: Db, input: { orderId: string; template: "payment_ok" | "shipped" | "delivered" | "invoice" | "contact_failed"; email: string; phone: string; whatsappOptIn: boolean; whatsappOn: boolean; payload: Record<string, string> }) {
  await enqueue(db, { dedupeKey: `${input.template}:${input.orderId}:email`, channel: "email", template: input.template, orderId: input.orderId, recipient: input.email, payload: input.payload });
  if (input.whatsappOptIn && input.phone) {
    await enqueue(db, {
      dedupeKey: `${input.template}:${input.orderId}:whatsapp`,
      channel: "whatsapp",
      template: input.template,
      orderId: input.orderId,
      recipient: input.phone,
      payload: input.payload,
      status: input.whatsappOn ? "queued" : "skipped_disabled",
    });
  }
}

export async function queueTeamOrder(db: Db, input: { orderId: string; publicNo: string; when: string; total: string; channel: string; phone: string; whatsappOn: boolean }) {
  if (!input.phone) return;
  const payload = { order: input.publicNo, when: input.when, total: input.total, channel: input.channel, panel: `/panel/siparisler/${input.orderId}` };
  await enqueue(db, {
    dedupeKey: `team:${input.orderId}`,
    channel: "whatsapp",
    template: "team_order",
    orderId: input.orderId,
    recipient: input.phone,
    payload,
    status: input.whatsappOn ? "queued" : "skipped_disabled",
  });
}

export async function queueTeamReminder(db: Db, input: { orderId: string; delivery: string; phone: string; whatsappOn: boolean; publicNo: string }) {
  await enqueue(db, {
    dedupeKey: `team-reminder:${input.orderId}:${input.delivery}`,
    channel: "whatsapp",
    template: "team_reminder",
    orderId: input.orderId,
    recipient: input.phone,
    payload: { order: input.publicNo, delivery: input.delivery, panel: `/panel/siparisler/${input.orderId}` },
    status: input.whatsappOn ? "queued" : "skipped_disabled",
  });
}

export function days(today: string, delivery: string): number {
  return daysBetween(today, delivery);
}

export function istanbulToday(now = new Date()): string {
  return todayIso(now);
}
