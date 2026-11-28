import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { can } from "@/domain/permissions";
import { requireCan } from "@/services/common";
import { requireUser } from "@/app/session";
import { counterSaleAction } from "@/app/panel/actions";

export default async function CounterPage({ searchParams }: { searchParams: Promise<{ hata?: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "orders.operate")) redirect("/panel");
  requireCan(user, "orders.operate");
  const { hata } = await searchParams;
  const materials = await (await getDb()).query("SELECT id, name, unit, stock_qty, reserved_qty FROM materials WHERE active = true ORDER BY name");
  return (
    <form className="grid gap-3" action={counterSaleAction}>
      <h1 className="text-4xl">Tezgah ve Instagram DM</h1>
      {hata ? <p className="text-red-800">{hata}</p> : null}
      <select className="field" name="channel"><option value="shop">Dükkân</option><option value="instagram_dm">Instagram DM</option></select>
      <select className="field" name="method"><option value="cash">Nakit</option><option value="pos">POS</option><option value="bank">Banka</option></select>
      <input className="field" name="name" placeholder="Müşteri adı" />
      <input className="field" name="phone" placeholder="Telefon" />
      {materials.map((material) => (
        <label key={String(material.id)} className="card flex items-center gap-3 p-3">
          <input type="checkbox" name={`m-${material.id}`} />
          <span className="flex-1">{String(material.name)} · stok {String(material.stock_qty)} · ayrılan {String(material.reserved_qty)}</span>
          <input className="field w-28" name={`q-${material.id}`} placeholder={String(material.unit)} />
        </label>
      ))}
      <input className="field" name="labor" placeholder="İşçilik bedeli ₺" defaultValue="0" />
      <input className="field" name="final" placeholder="Gerçekleşen satış ₺" required />
      <button className="btn" type="submit">Tahsilatı kaydet</button>
    </form>
  );
}
