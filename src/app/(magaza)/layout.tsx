import Link from "next/link";
import { getDb } from "@/db/client";
import { getSettings } from "@/services/common";
import { Flourish } from "@/components/flourish";

const links = [
  ["/vitrin?line=live", "Canlı Çiçek"],
  ["/vitrin?line=artificial", "Yapay Çiçek"],
  ["/dekorasyon", "Dekorasyon & Peyzaj"],
  ["/takip", "Sipariş Takibi"],
] as const;

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const db = await getDb();
  const settings = await getSettings(db);
  return (
    <>
      <Flourish />
      <header className="store-nav noprint">
        <div className="shell flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <Link href="/" className="serif text-2xl text-[var(--color-moss)]">PET Çiçekçilik</Link>
          <nav className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 text-sm">
            {links.map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}
            <Link href="/sepet" className="btn">Sepet</Link>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="store-foot noprint">
        <div className="shell grid gap-6 py-10 md:grid-cols-3">
          <div>
            <div className="serif text-3xl">PET Çiçekçilik</div>
            {settings.address ? <p className="mt-2 text-sm opacity-80">{settings.address}</p> : null}
          </div>
          <div className="text-sm leading-7">
            {settings.phone ? <div>{settings.phone}</div> : null}
            {settings.email ? <div>{settings.email}</div> : null}
          </div>
          <div className="text-sm leading-7">
            {links.map(([href, label]) => <div key={href}><Link href={href}>{label}</Link></div>)}
            <Link href="/sepet">Sepet</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
