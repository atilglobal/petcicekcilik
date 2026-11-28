import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { hashToken } from "@/services/common";
import { CheckoutForm } from "@/components/checkout";

export default async function CheckoutPage() {
  const db = await getDb();
  const jar = await cookies();
  const token = jar.get("pet_cart")?.value;
  if (!token) redirect("/sepet");
  const lines = await db.query(`
    SELECT ci.variant_id, ci.qty, v.name AS variant_name, v.price_kurus, p.name AS product_name, p.line, p.cargo_eligible
    FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
    JOIN product_variants v ON v.id = ci.variant_id
    JOIN products p ON p.id = v.product_id
    WHERE c.token_hash = $1`, [hashToken(token)]);
  if (!lines.length) redirect("/sepet");
  const neighborhoods = await db.query(`SELECT n.id, n.name, d.name AS district, n.fee_kurus FROM neighborhoods n JOIN districts d ON d.id = n.district_id WHERE n.active = true ORDER BY d.name, n.name`);
  const services = await db.query("SELECT id, name, price_kurus, local_ok, cargo_ok, kind, requires_upload, requires_text FROM services WHERE active = true ORDER BY name");
  const cargoOnly = lines.every((line) => line.line === "artificial" && line.cargo_eligible);
  return (
    <div className="shell py-8">
      <h1 className="text-5xl">Sipariş</h1>
      <p className="mt-2 text-sm text-[var(--color-muted)]">Üyelik gerekmez. Tutar ödeme başlamadan sunucuda yeniden hesaplanır.</p>
      <ul className="mt-4">
        {lines.map((line) => <li key={String(line.variant_id)}>{String(line.product_name)} / {String(line.variant_name)} · {String(line.qty)} · {formatTry(bi(line.price_kurus))}</li>)}
      </ul>
      <CheckoutForm
        lines={lines.map((line) => ({ variantId: String(line.variant_id), qty: Number(line.qty) }))}
        cargoOnly={cargoOnly}
        hasLive={lines.some((line) => line.line === "live" || !line.cargo_eligible)}
        neighborhoods={neighborhoods.map((row) => ({ id: String(row.id), label: `${row.district} / ${row.name}`, fee: formatTry(bi(row.fee_kurus)) }))}
        services={services.map((row) => ({ id: String(row.id), name: String(row.name), price: formatTry(bi(row.price_kurus)), local: Boolean(row.local_ok), cargo: Boolean(row.cargo_ok), upload: Boolean(row.requires_upload), text: Boolean(row.requires_text), kind: String(row.kind) }))}
      />
    </div>
  );
}
