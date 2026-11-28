import { redirect } from "next/navigation";
import { requireUser } from "@/app/session";
import { getDb } from "@/db/client";
import { formatTry } from "@/domain/money";
import { listCommissions } from "@/services/commission";

export default async function MediaPage() {
  const user = await requireUser();
  if (user.role !== "media") redirect("/panel");
  const rows = await listCommissions(await getDb(), user);
  const open = rows.filter((row) => !row.superseded);
  const total = open.reduce((sum, row) => sum + BigInt(String(row.amount_kurus)), 0n);
  return (
    <div>
      <h1 className="text-4xl">Hak edişim</h1>
      <p className="mt-2">Kalan görünür tutar {formatTry(total)}. Başka hesapların verisi bu ekranda yoktur.</p>
      <div className="mt-4 grid gap-2">
        {open.map((row) => <div key={String(row.id)} className="card p-3">{String(row.kind)} · {formatTry(BigInt(String(row.amount_kurus)))}</div>)}
      </div>
    </div>
  );
}
