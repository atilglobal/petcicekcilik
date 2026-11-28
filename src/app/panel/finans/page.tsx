import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { formatTry } from "@/domain/money";
import { can } from "@/domain/permissions";
import { requireCan } from "@/services/common";
import { financeSnapshot } from "@/services/finance";
import { listCommissions } from "@/services/commission";
import { requireUser } from "@/app/session";
import { advanceAction, budgetAction, closeAction, commissionPayAction, expenseAction, partnerPayAction, settleAction } from "@/app/panel/actions";

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ hata?: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "finance.read")) redirect("/panel");
  requireCan(user, "finance.read");
  const { hata } = await searchParams;
  const db = await getDb();
  const book = await financeSnapshot(db, user);
  const commissions = await listCommissions(db, user);
  const closes = await db.query("SELECT year, month, distributable_kurus FROM month_closes ORDER BY year DESC, month DESC LIMIT 12");
  const superAdmin = can(user.role, "close.month");
  return (
    <div className="grid gap-4">
      <h1 className="text-4xl">Finans</h1>
      {hata ? <p className="text-red-800">{hata}</p> : null}
      <div className="grid gap-3 md:grid-cols-3">
        <Card title="Nakit" value={formatTry(book.cash)} />
        <Card title="Banka" value={formatTry(book.bank)} />
        <Card title="PayTR bekleyen" value={formatTry(book.paytr)} />
        <Card title="Günlük bütçe" value={formatTry(book.budgetDaily)} />
        <Card title="Yedek" value={formatTry(book.budgetReserve)} />
        <Card title="Ortak 1 ödenebilir" value={formatTry(book.p1Payable)} />
        <Card title="Ortak 2 ödenebilir" value={formatTry(book.p2Payable)} />
      </div>
      <p className="text-sm">Rapor salt okunurdur. Ortaklar kasa, gider ve iki payı görür. Kapanış, iade, avans ve toplu ödeme Süper Admin işlemidir.</p>
      {can(user.role, "expense.write") ? (
        <form className="card grid gap-2 p-4" action={expenseAction}>
          <h2 className="text-2xl">Gider</h2>
          <select className="field" name="kind"><option value="rent">Kira</option><option value="salary">Maaş</option><option value="general">Genel</option><option value="supplier_payment">Tedarikçi ödemesi</option></select>
          <input className="field" name="amount" placeholder="Tutar ₺" />
          <select className="field" name="source"><option value="cash">Nakit</option><option value="bank">Banka</option></select>
          <input className="field" name="date" type="date" />
          <input className="field" name="note" placeholder="Not" />
          <button className="btn" type="submit">Kaydet</button>
        </form>
      ) : null}
      {superAdmin ? (
        <>
          <form className="card grid gap-2 p-4 md:grid-cols-3" action={closeAction}>
            <h2 className="text-2xl md:col-span-3">Ay kapanışı</h2>
            <input className="field" name="year" type="number" defaultValue={new Date().getFullYear()} />
            <input className="field" name="month" type="number" min="1" max="12" defaultValue={new Date().getMonth() + 1} />
            <button className="btn" type="submit">Kesinleştir</button>
          </form>
          <form className="card grid gap-2 p-4" action={advanceAction}>
            <h2 className="text-2xl">Ortak avansı</h2>
            <select className="field" name="partner"><option value="1">Ortak 1</option><option value="2">Ortak 2</option></select>
            <input className="field" name="amount" placeholder="Tutar ₺" />
            <select className="field" name="source"><option value="cash">Nakit</option><option value="bank">Banka</option></select>
            <select className="field" name="budget"><option value="daily">Günlük bütçe</option><option value="reserve">Yedek</option></select>
            <button className="btn" type="submit">Avans ver</button>
          </form>
          <form className="card grid gap-2 p-4" action={partnerPayAction}>
            <h2 className="text-2xl">Kâr payı ödemesi</h2>
            <select className="field" name="partner"><option value="1">Ortak 1</option><option value="2">Ortak 2</option></select>
            <input className="field" name="amount" placeholder="Tutar ₺" />
            <select className="field" name="source"><option value="bank">Banka</option><option value="cash">Nakit</option></select>
            <button className="btn" type="submit">Öde</button>
          </form>
          <form className="card grid gap-2 p-4" action={budgetAction}>
            <h2 className="text-2xl">Bütçe aktarımı</h2>
            <select className="field" name="from"><option value="daily">Günlükten yedeğe</option><option value="reserve">Yedekten günlüğe</option></select>
            <input className="field" name="amount" placeholder="Tutar ₺" />
            <button className="btn" type="submit">Aktar</button>
          </form>
          <form className="card grid gap-2 p-4" action={settleAction}>
            <h2 className="text-2xl">PayTR’den bankaya</h2>
            <input className="field" name="amount" placeholder="Tutar ₺" />
            <button className="btn" type="submit">Aktarımı kaydet</button>
          </form>
          <form className="card grid gap-2 p-4" action={commissionPayAction}>
            <h2 className="text-2xl">Medyacı toplu ödeme</h2>
            {commissions.filter((row) => !row.superseded && (row.kind === "final" || row.kind === "adjustment")).map((row) => (
              <label key={String(row.id)}><input type="checkbox" name="commission" value={String(row.id)} /> {formatTry(BigInt(String(row.amount_kurus)))} · {String(row.kind)}</label>
            ))}
            <input className="field" name="date" type="date" required />
            <select className="field" name="source"><option value="bank">Banka</option><option value="cash">Nakit</option></select>
            <button className="btn" type="submit">Seçilenleri öde</button>
          </form>
        </>
      ) : null}
      <section>
        <h2 className="text-2xl">Kapanışlar</h2>
        {closes.map((row) => <p key={`${row.year}-${row.month}`}>{String(row.year)}-{String(row.month)} · dağıtılan {formatTry(BigInt(String(row.distributable_kurus || 0)))}</p>)}
      </section>
    </div>
  );
}

function Card({ title, value }: { title: string; value: string }) {
  return <div className="card p-4"><div className="text-sm text-[var(--color-muted)]">{title}</div><div className="text-2xl">{value}</div></div>;
}
