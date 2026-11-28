import Link from "next/link";
import { currentUser } from "@/app/session";
import { logout } from "@/app/magaza/actions";
import { can } from "@/domain/permissions";
import { getDb } from "@/db/client";
import { upcomingAlerts } from "@/services/maintenance";
import { AlertBanner } from "@/components/alert-banner";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) return <div className="shell py-10">{children}</div>;
  const alerts = can(user.role, "orders.operate") ? await upcomingAlerts(await getDb()) : [];
  return (
    <div>
      <header className="noprint border-b border-[var(--color-line)] bg-white">
        <div className="shell flex flex-wrap items-center gap-4 py-3 text-sm">
          <Link href="/panel" className="serif text-2xl text-[var(--color-moss)]">Panel</Link>
          {can(user.role, "orders.operate") ? <Link href="/panel/siparisler">Siparişler</Link> : null}
          {can(user.role, "orders.operate") ? <Link href="/panel/satis">Tezgah</Link> : null}
          {can(user.role, "stock.operate") ? <Link href="/panel/malzeme">Malzeme</Link> : null}
          {can(user.role, "finance.read") || user.role === "super_admin" ? <Link href="/panel/finans">Finans</Link> : null}
          {user.role === "media" ? <Link href="/panel/medya">Hak ediş</Link> : null}
          {user.role === "courier" ? <Link href="/panel/kurye">Teslimatlar</Link> : null}
          {can(user.role, "catalog.manage") ? <><Link href="/panel/vitrin">Vitrin</Link><Link href="/panel/ayarlar">Ayarlar</Link></> : null}
          <span className="ml-auto">{user.name}</span>
          <form action={logout}><button type="submit">Çıkış</button></form>
        </div>
      </header>
      {alerts.length ? <AlertBanner orders={alerts.map((order) => ({ id: String(order.id), no: String(order.public_no), date: String(order.delivery_date).slice(0, 10) }))} /> : null}
      <div className="shell py-6">{children}</div>
    </div>
  );
}
