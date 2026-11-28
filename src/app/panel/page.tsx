import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/app/session";
import { can } from "@/domain/permissions";

export default async function PanelHome() {
  const user = await requireUser();
  const db = await getDb();
  if (user.role === "media") return <Link className="btn" href="/panel/medya">Hak edişlerim</Link>;
  if (user.role === "courier") return <Link className="btn" href="/panel/kurye">Atanan teslimatlar</Link>;
  const orders = can(user.role, "orders.operate")
    ? await db.query("SELECT id, public_no, status, payment_status, delivery_date FROM orders ORDER BY created_at DESC LIMIT 12")
    : [];
  return (
    <div>
      <h1 className="text-4xl">Bugün</h1>
      <div className="mt-4 grid gap-2">
        {orders.map((order) => (
          <Link key={String(order.id)} href={`/panel/siparis/${order.id}`} className="card flex justify-between p-3">
            <span>{String(order.public_no)}</span>
            <span>{String(order.payment_status)} · {String(order.status)} · {String(order.delivery_date || "").slice(0, 10)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
