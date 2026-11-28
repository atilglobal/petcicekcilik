import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { can } from "@/domain/permissions";
import { requireCan } from "@/services/common";
import { requireUser } from "@/app/session";

export default async function SlipPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "orders.operate")) redirect("/panel");
  requireCan(user, "orders.operate");
  const { id } = await params;
  const db = await getDb();
  const orders = await db.query("SELECT * FROM orders WHERE id = $1", [id]);
  const order = orders[0];
  if (!order) notFound();
  const items = await db.query("SELECT * FROM order_items WHERE order_id = $1", [id]);
  const components = await db.query("SELECT * FROM order_components WHERE order_id = $1", [id]);
  const services = await db.query("SELECT * FROM order_services WHERE order_id = $1", [id]);
  return (
    <article>
      <h1 className="text-3xl">Hazırlama fişi {String(order.public_no)}</h1>
      <p>Teslimat: {String(order.window_start || order.event_deadline || order.delivery_date || "")}</p>
      <p>Alıcı: {order.hide_sender ? "Gönderen adı gizli" : String(order.recipient_name)}</p>
      <h2 className="mt-4 text-xl">Ürün</h2>
      {items.map((item) => <p key={String(item.id)}>{String(item.name_snapshot)} / {String(item.variant_snapshot)} · {String(item.qty)}</p>)}
      <h2 className="mt-4 text-xl">Malzemeler</h2>
      {components.map((component) => <p key={String(component.id)}>{String(component.name_snapshot)} · {String(component.actual_qty ?? component.recipe_qty)} {String(component.unit)}</p>)}
      <h2 className="mt-4 text-xl">Ek hizmetler</h2>
      {services.map((service) => <p key={String(service.id)}>{String(service.name_snapshot)} {service.text_value ? `· ${service.text_value}` : ""}</p>)}
      {services.filter((service) => service.file_id).map((service) => <img key={String(service.file_id)} src={`/api/dosya/${service.file_id}`} alt="Baskı" className="mt-4 h-48" />)}
    </article>
  );
}
