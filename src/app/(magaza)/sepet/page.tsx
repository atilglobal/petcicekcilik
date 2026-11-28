import Link from "next/link";
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { hashToken } from "@/services/common";

export default async function CartPage() {
  const db = await getDb();
  const jar = await cookies();
  const token = jar.get("pet_cart")?.value;
  const rows = token
    ? await db.query(`
      SELECT ci.qty, v.name AS variant_name, v.price_kurus, p.name AS product_name, p.slug
      FROM carts c
      JOIN cart_items ci ON ci.cart_id = c.id
      JOIN product_variants v ON v.id = ci.variant_id
      JOIN products p ON p.id = v.product_id
      WHERE c.token_hash = $1`, [hashToken(token)])
    : [];
  const total = rows.reduce((sum, row) => sum + bi(row.price_kurus) * bi(row.qty), 0n);
  return (
    <div className="shell page">
      <h1 className="text-5xl">Sepet</h1>
      <div className="mt-6 grid gap-3">
        {rows.map((row, index) => (
          <div key={index} className="card flex items-center justify-between p-4">
            <div>
              <Link href={`/urun/${row.slug}`}>{String(row.product_name)}</Link>
              <div className="text-sm text-[var(--color-muted)]">{String(row.variant_name)} · {String(row.qty)} adet</div>
            </div>
            <div className="price">{formatTry(bi(row.price_kurus) * bi(row.qty))}</div>
          </div>
        ))}
      </div>
      {rows.length === 0 ? <p className="mt-6">Sepet boş.</p> : (
        <div className="mt-6 flex items-center justify-between">
          <div>Ürün ara toplamı {formatTry(total)}. Teslimat ve indirim ödeme adımında yeniden hesaplanır.</div>
          <Link className="btn" href="/odeme">Ödemeye geç</Link>
        </div>
      )}
    </div>
  );
}
