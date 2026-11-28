import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { can } from "@/domain/permissions";
import { requireUser } from "@/app/session";
import { requireCan } from "@/services/common";

export default async function OrdersPage() {
  const user = await requireUser();
  if (!can(user.role, "orders.operate")) redirect("/panel");
  requireCan(user, "orders.operate");
  const db = await getDb();
  const orders = await db.query("SELECT id, public_no, status, payment_status, channel, delivery_date, total_kurus FROM orders ORDER BY created_at DESC LIMIT 80");
  return (
    <div>
      <h1 className="text-4xl">Siparişler</h1>
      <div className="mt-4 grid gap-2">
        {orders.map((order) => (
          <Link key={String(order.id)} className="card grid grid-cols-2 gap-2 p-3 md:grid-cols-5" href={`/panel/siparis/${order.id}`}>
            <span>{String(order.public_no)}</span>
            <span>{String(order.channel)}</span>
            <span>{String(order.payment_status)}</span>
            <span>{String(order.status)}</span>
            <span>{String(order.delivery_date || "").slice(0, 10)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
