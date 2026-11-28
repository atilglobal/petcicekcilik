import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { getSettings } from "@/services/common";
import { sendReview } from "@/app/magaza/actions";

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const orders = await db.query("SELECT * FROM orders WHERE tracking_token = $1", [token]);
  const order = orders[0];
  if (!order) notFound();
  const settings = await getSettings(db);
  const items = await db.query("SELECT * FROM order_items WHERE order_id = $1", [order.id]);
  const files = await db.query("SELECT id, purpose FROM stored_files WHERE order_id = $1 AND purpose = 'invoice'", [order.id]);
  const review = await db.query("SELECT id FROM reviews WHERE order_id = $1", [order.id]);
  const phone = settings.phone.replace(/\D/g, "");
  return (
    <div className="shell py-8">
      <h1 className="text-5xl">Sipariş {String(order.public_no)}</h1>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="card p-4"><div className="text-sm text-[var(--color-muted)]">Ödeme</div><div className="text-2xl">{String(order.payment_status)}</div></div>
        <div className="card p-4"><div className="text-sm text-[var(--color-muted)]">Teslimat</div><div className="text-2xl">{String(order.status)}</div></div>
      </div>
      <ul className="mt-6">
        {items.map((item) => <li key={String(item.id)}>{String(item.name_snapshot)} / {String(item.variant_snapshot)} · {formatTry(bi(item.line_total_kurus))}</li>)}
      </ul>
      {order.delivery_mode === "cargo" ? <p className="mt-3">Kargo: {String(order.cargo_company || "henüz yok")} {String(order.cargo_tracking || "")}. Kargo ücreti alıcı tarafından firmaya ödenir.</p> : null}
      <div className="mt-4 flex flex-wrap gap-3">
        {files.filter((file) => file.purpose === "invoice").map((file) => <a key={String(file.id)} className="btn light" href={`/api/dosya/${file.id}?t=${token}`}>Fatura PDF</a>)}
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        {phone ? <a className="btn" href={`tel:${phone}`}>Adres veya iptal için dükkânı ara</a> : <p>Dükkân telefonu panelden girilir.</p>}
        {settings.whatsapp ? <a className="btn light" href={`https://wa.me/${settings.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(`Sipariş ${order.public_no} için saat değişikliği sormak istiyorum.`)}`}>Saat değişikliği</a> : null}
      </div>
      {order.status === "delivered" && !review.length ? (
        <form className="card mt-6 grid gap-3 p-4" action={sendReview.bind(null, token)}>
          <h2 className="text-2xl">Teslimat sonrası</h2>
          <label className="label">Ürün 1–5<input className="field" name="product" type="number" min="1" max="5" required /></label>
          <label className="label">Teslimat 1–5<input className="field" name="delivery" type="number" min="1" max="5" required /></label>
          <textarea className="field" name="comment" placeholder="Yorum" />
          <button className="btn" type="submit">Gönder</button>
        </form>
      ) : null}
      <p className="mt-6 text-sm"><Link href="/takip">Başka sipariş</Link></p>
    </div>
  );
}
