import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { lastCourierCall } from "@/domain/delivery";
import { can } from "@/domain/permissions";
import { getSettings, requireCan } from "@/services/common";
import { orderProfit } from "@/services/finance";
import { requireUser } from "@/app/session";
import { componentAction, consumeAction, courierCostAction, deliveryAction, invoiceUploadAction, readyAction, refundAction, serviceMarkAction, unreachableAction } from "@/app/panel/actions";

export default async function OrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ hata?: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "orders.operate")) redirect("/panel");
  requireCan(user, "orders.operate");
  const { id } = await params;
  const { hata } = await searchParams;
  const db = await getDb();
  const orders = await db.query("SELECT o.*, n.name AS neighborhood, n.travel_minutes FROM orders o LEFT JOIN neighborhoods n ON n.id = o.neighborhood_id WHERE o.id = $1", [id]);
  const order = orders[0];
  if (!order) notFound();
  const items = await db.query("SELECT * FROM order_items WHERE order_id = $1", [id]);
  const components = await db.query("SELECT * FROM order_components WHERE order_id = $1", [id]);
  const services = await db.query("SELECT * FROM order_services WHERE order_id = $1", [id]);
  const materials = await db.query("SELECT id, name, unit, stock_qty, reserved_qty FROM materials WHERE active = true ORDER BY name");
  const settings = await getSettings(db);
  const profit = await orderProfit(db, id);
  const deadline = order.window_start ? lastCourierCall(new Date(String(order.window_start)), Number(order.travel_minutes || 0), settings.courierBufferMinutes) : null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-4xl">{String(order.public_no)}</h1>
          <p>{String(order.channel)} · {String(order.source)} · ödeme {String(order.payment_status)} · teslimat {String(order.status)}</p>
        </div>
        <Link className="btn" href={`/panel/siparis/${id}/fis`}>A4 fiş</Link>
      </div>
      {hata ? <p className="card p-3 text-red-800">{hata}</p> : null}
      {order.review_required ? <p className="card p-3">Acil inceleme: ödeme kaydı var, stok veya teslimat yeniden doğrulanamadı.</p> : null}
      <section className="card p-4">
        <h2 className="text-2xl">Teslimat</h2>
        <p>{String(order.recipient_name)} · {String(order.address_line)} · {String(order.neighborhood || order.city || "")}</p>
        <p>Pencere: {String(order.window_start || order.event_deadline || order.delivery_date || "")}</p>
        {order.delivery_mode === "cargo" ? <p>Şehir dışı kargo. Ücret alıcı tarafından kargo firmasına ödenir.</p> : deadline && order.recipient_mode !== "event" ? <p>Kurye çağrısı için son zaman: {deadline.toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</p> : <p>Etkinlik siparişinde kurye ekip planlar.</p>}
        <form className="mt-3 flex flex-wrap gap-2" action={deliveryAction}>
          <input type="hidden" name="orderId" value={id} />
          <button className="btn light" name="step" value="courier_called">Kurye çağrıldı</button>
          <button className="btn light" name="step" value="picked_up">Teslim aldı</button>
          <button className="btn" name="step" value="delivered">Teslim edildi</button>
        </form>
        {order.delivery_mode === "cargo" ? (
          <form className="mt-3 grid gap-2 md:grid-cols-3" action={deliveryAction}>
            <input type="hidden" name="orderId" value={id} />
            <input type="hidden" name="step" value="shipped" />
            <input className="field" name="company" placeholder="Kargo firması" />
            <input className="field" name="tracking" placeholder="Takip numarası" />
            <button className="btn" type="submit">Kargoya ver</button>
          </form>
        ) : null}
        <form className="mt-3" action={unreachableAction.bind(null, id)}><button className="btn light" type="submit">Alıcıya ulaşılamadı</button></form>
      </section>
      <section className="card p-4">
        <h2 className="text-2xl">Malzeme</h2>
        {components.map((component) => (
          <div key={String(component.id)} className="mt-3 border-t border-[var(--color-line)] pt-3">
            <div>{String(component.name_snapshot)} · reçete {String(component.recipe_qty)} {String(component.unit)} · {component.consumed ? "kullanıldı" : "açık"}</div>
            <form className="mt-2 flex gap-2" action={componentAction}>
              <input type="hidden" name="orderId" value={id} />
              <input type="hidden" name="componentId" value={String(component.id)} />
              <input className="field" name="qty" defaultValue={String(component.actual_qty ?? component.recipe_qty)} />
              <button className="btn light" name="mode" value="qty">Miktarı kaydet</button>
              <button className="btn light" name="mode" value="remove">Çıkar</button>
            </form>
            {!component.consumed ? <form action={consumeAction.bind(null, String(component.id), id)}><button className="btn mt-2" type="submit">Fiili kullanımı kaydet</button></form> : null}
          </div>
        ))}
        <form className="mt-4 flex flex-wrap gap-2" action={componentAction}>
          <input type="hidden" name="orderId" value={id} />
          <input type="hidden" name="mode" value="add" />
          <select className="field" name="materialId">{materials.map((material) => <option key={String(material.id)} value={String(material.id)}>{String(material.name)}</option>)}</select>
          <input className="field w-28" name="qty" defaultValue="1" />
          <button className="btn light" type="submit">Malzeme ekle</button>
        </form>
        <form className="mt-3" action={readyAction.bind(null, id)}><button className="btn" type="submit">Malzemeler hazır</button></form>
      </section>
      <section className="card p-4">
        <h2 className="text-2xl">Ek hizmet ve şerit</h2>
        {services.map((service) => (
          <form key={String(service.id)} className="mt-3" action={serviceMarkAction}>
            <input type="hidden" name="orderId" value={id} />
            <input type="hidden" name="serviceId" value={String(service.id)} />
            <div>{String(service.name_snapshot)} · {formatTry(bi(service.price_kurus))}</div>
            {service.text_value ? <p className="select-all rounded bg-[var(--color-foam)] p-2">{String(service.text_value)}</p> : null}
            {service.file_id ? <a href={`/api/dosya/${service.file_id}`}>Baskı fotoğrafı</a> : null}
            <label className="ml-3"><input type="checkbox" name="printed" defaultChecked={Boolean(service.printed)} /> Baskı yapıldı</label>
            <label className="ml-3"><input type="checkbox" name="enveloped" defaultChecked={Boolean(service.enveloped)} /> Zarfa kondu</label>
            <button className="btn light ml-3" type="submit">İşaretle</button>
          </form>
        ))}
        {items.map((item) => <p key={String(item.id)} className="mt-2">{String(item.name_snapshot)} / {String(item.variant_snapshot)}</p>)}
      </section>
      <section className="card p-4">
        <h2 className="text-2xl">Kâr</h2>
        <p>Tahsilat {formatTry(profit.collected)} · malzeme {formatTry(profit.materialCostKurus)} · kurye {formatTry(profit.courier)} · PayTR komisyonu {formatTry(profit.paytrFee)} · kâr {formatTry(profit.profitKurus)}</p>
        <form className="mt-3 flex gap-2" action={courierCostAction}>
          <input type="hidden" name="orderId" value={id} />
          <input className="field" name="amount" placeholder="Kurye gideri ₺" />
          <select className="field" name="source"><option value="cash">Nakit</option><option value="bank">Banka</option></select>
          <button className="btn light" type="submit">Kaydet</button>
        </form>
      </section>
      <section className="card p-4">
        <h2 className="text-2xl">Fatura</h2>
        <form action={invoiceUploadAction}>
          <input type="hidden" name="orderId" value={id} />
          <input type="file" name="file" accept="application/pdf" />
          <button className="btn mt-2" type="submit">PDF yükle ve gönderene haber ver</button>
        </form>
        {can(user.role, "refund.paytr") ? (
          <form className="mt-4 grid gap-2" action={refundAction}>
            <input type="hidden" name="orderId" value={id} />
            <input className="field" name="amount" placeholder="İade tutarı ₺" />
            <input className="field" name="reason" placeholder="Gerekçe" required />
            <button className="btn" type="submit">PayTR iadesi başlat</button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
