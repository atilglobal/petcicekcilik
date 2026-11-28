import Link from "next/link";
import { getDb } from "@/db/client";
import { getSettings } from "@/services/common";
import { Flourish } from "@/components/flourish";

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const db = await getDb();
  const settings = await getSettings(db);
  return (
    <>
      <Flourish />
      <header className="noprint border-b border-[var(--color-line)] bg-[var(--color-paper)]">
        <div className="shell flex items-center justify-between gap-4 py-4">
          <Link href="/" className="serif text-2xl text-[var(--color-moss)]">PET Çiçekçilik</Link>
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/vitrin?line=live">Canlı Çiçek</Link>
            <Link href="/vitrin?line=artificial">Yapay Çiçek</Link>
            <Link href="/dekorasyon">Dekorasyon & Peyzaj</Link>
            <Link href="/takip">Sipariş Takibi</Link>
            <Link href="/sepet" className="btn">Sepet</Link>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="noprint mt-16 bg-[var(--color-moss)] text-[#f4efe4]">
        <div className="shell grid gap-6 py-10 md:grid-cols-3">
          <div>
            <div className="serif text-3xl">PET Çiçekçilik</div>
            <p className="mt-2 text-sm opacity-80">{settings.address || "Adres panelden girilir."}</p>
          </div>
          <div className="text-sm leading-7">
            <div>{settings.phone || "Telefon panelden girilir."}</div>
            <div>{settings.email || "E-posta panelden girilir."}</div>
          </div>
          <div className="text-sm leading-7">
            <Link href="/vitrin?line=live">Canlı Çiçek</Link><br />
            <Link href="/vitrin?line=artificial">Yapay Çiçek</Link><br />
            <Link href="/dekorasyon">Dekorasyon & Peyzaj</Link><br />
            <Link href="/takip">Sipariş Takibi</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
