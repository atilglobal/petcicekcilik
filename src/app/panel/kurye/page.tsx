import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { getSettings } from "@/services/common";
import { requireUser } from "@/app/session";

export default async function CourierPage() {
  const user = await requireUser();
  if (user.role !== "courier") redirect("/panel");
  const db = await getDb();
  const settings = await getSettings(db);
  if (!settings.ownCouriersEnabled) return <p>Kurye ekranı, kendi kuryeler işe başlayınca açılır.</p>;
  const rows = await db.query(`
    SELECT o.id, o.public_no, o.status, o.address_line, o.window_start, o.event_deadline
    FROM courier_assignments a JOIN orders o ON o.id = a.order_id
    WHERE a.courier_id = $1`, [user.id]);
  return (
    <div>
      <h1 className="text-4xl">Atanan teslimatlar</h1>
      {rows.map((row) => (
        <article key={String(row.id)} className="card mt-3 p-4">
          <div>{String(row.public_no)} · {String(row.status)}</div>
          <div>{String(row.address_line)}</div>
          <div>{String(row.window_start || row.event_deadline || "")}</div>
        </article>
      ))}
    </div>
  );
}
