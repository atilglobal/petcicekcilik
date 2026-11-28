import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { can } from "@/domain/permissions";
import { requireCan } from "@/services/common";
import { requireUser } from "@/app/session";
import { purchaseAction, wasteAction } from "@/app/panel/actions";

export default async function MaterialsPage({ searchParams }: { searchParams: Promise<{ hata?: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "stock.operate")) redirect("/panel");
  requireCan(user, "stock.operate");
  const { hata } = await searchParams;
  const materials = await (await getDb()).query("SELECT * FROM materials WHERE active = true ORDER BY name");
  return (
    <div>
      <h1 className="text-4xl">Malzeme</h1>
      {hata ? <p className="mt-3 text-red-800">{hata}</p> : null}
      <div className="mt-4 grid gap-3">
        {materials.map((material) => (
          <article key={String(material.id)} className="card p-4">
            <h2>{String(material.name)}</h2>
            <p>{String(material.stock_qty)} {String(material.unit)} · ayrılan {String(material.reserved_qty)} · değer {String(material.stock_value_try)} ₺ · satış {formatTry(bi(material.suggested_sale_kurus))}</p>
            <form className="mt-2 flex flex-wrap gap-2" action={purchaseAction}>
              <input type="hidden" name="materialId" value={String(material.id)} />
              <input className="field w-28" name="qty" placeholder="Adet" />
              <input className="field w-36" name="cost" placeholder="Alış birim ₺" />
              <button className="btn light" type="submit">Alım</button>
            </form>
            <form className="mt-2 flex flex-wrap gap-2" action={wasteAction}>
              <input type="hidden" name="materialId" value={String(material.id)} />
              <input className="field w-28" name="qty" placeholder="Fire" />
              <input className="field" name="reason" placeholder="Neden" />
              <button className="btn light" type="submit">Fire</button>
            </form>
          </article>
        ))}
      </div>
    </div>
  );
}
