import Link from "next/link";
import { ProductPhoto } from "@/components/product-photo";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { productVisual } from "@/domain/product-image";

type Search = { line?: string; amac?: string; cicek?: string; min?: string; max?: string; sira?: string };

export default async function ShowcasePage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = await searchParams;
  const db = await getDb();
  const collections = await db.query("SELECT slug, name FROM collections WHERE active = true ORDER BY sort, name");
  const flowers = await db.query("SELECT slug, name FROM flower_types WHERE active = true ORDER BY sort, name");
  const params: unknown[] = [];
  const where = ["p.active = true"];
  if (query.line === "live" || query.line === "artificial") {
    params.push(query.line);
    where.push(`p.line = $${params.length}`);
  }
  if (query.amac) {
    params.push(query.amac);
    where.push(`EXISTS (SELECT 1 FROM product_collections pc JOIN collections c ON c.id = pc.collection_id WHERE pc.product_id = p.id AND c.slug = $${params.length})`);
  }
  if (query.cicek) {
    params.push(query.cicek);
    where.push(`EXISTS (SELECT 1 FROM product_flower_types pf JOIN flower_types f ON f.id = pf.flower_type_id WHERE pf.product_id = p.id AND f.slug = $${params.length})`);
  }
  const min = Number(query.min || 0);
  const max = Number(query.max || 0);
  if (min > 0) {
    params.push(Math.round(min * 100));
    where.push(`v.price_kurus >= $${params.length}`);
  }
  if (max > 0) {
    params.push(Math.round(max * 100));
    where.push(`v.price_kurus <= $${params.length}`);
  }
  const order = query.sira === "artan" ? "v.price_kurus ASC" : query.sira === "azalan" ? "v.price_kurus DESC" : "p.sort, p.name";
  const products = await db.query(`
    SELECT p.slug, p.name, p.line, v.price_kurus,
      NULLIF(v.image_path, '') AS variant_image,
      (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY sort LIMIT 1) AS product_image
    FROM products p
    JOIN LATERAL (SELECT * FROM product_variants WHERE product_id = p.id AND active = true ORDER BY price_kurus LIMIT 1) v ON true
    WHERE ${where.join(" AND ")}
    ORDER BY ${order}`, params);
  const href = (patch: Search) => {
    const next = new URLSearchParams();
    const merged = { ...query, ...patch };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    return `/vitrin?${next.toString()}`;
  };
  return (
    <div className="shell py-8">
      <h1 className="text-5xl">Vitrin</h1>
      <form className="card mt-4 grid gap-3 p-4 md:grid-cols-6" action="/vitrin">
        <select className="field" name="line" defaultValue={query.line || ""} aria-label="Ürün türü">
          <option value="">Tüm türler</option>
          <option value="live">Canlı çiçek</option>
          <option value="artificial">Yapay çiçek</option>
        </select>
        <select className="field" name="amac" defaultValue={query.amac || ""} aria-label="Gönderim amacı">
          <option value="">Tüm amaçlar</option>
          {collections.map((item) => <option key={String(item.slug)} value={String(item.slug)}>{String(item.name)}</option>)}
        </select>
        <select className="field" name="cicek" defaultValue={query.cicek || ""} aria-label="Çiçek türü">
          <option value="">Tüm çiçekler</option>
          {flowers.map((item) => <option key={String(item.slug)} value={String(item.slug)}>{String(item.name)}</option>)}
        </select>
        <input className="field" name="min" placeholder="En az ₺" defaultValue={query.min || ""} />
        <input className="field" name="max" placeholder="En çok ₺" defaultValue={query.max || ""} />
        <select className="field" name="sira" defaultValue={query.sira || ""} aria-label="Sıralama">
          <option value="">Önerilen</option>
          <option value="artan">Artan fiyat</option>
          <option value="azalan">Azalan fiyat</option>
        </select>
        <button className="btn md:col-span-6" type="submit">Filtrele</button>
      </form>
      <div className="mt-3 flex gap-2 text-sm">
        <Link href={href({ line: "live" })}>Canlı</Link>
        <Link href={href({ line: "artificial" })}>Yapay</Link>
      </div>
      <div className="grid-cards mt-6">
        {products.map((product) => (
          <Link key={String(product.slug)} href={`/urun/${product.slug}`} className="card overflow-hidden">
            <ProductPhoto visual={productVisual({ slug: String(product.slug), variantImage: product.variant_image, productImage: product.product_image })} className="h-48 w-full" />
            <div className="p-4">
              <div className="text-xs text-[var(--color-muted)]">{product.line === "live" ? "Canlı" : "Yapay"}</div>
              <div className="text-lg">{String(product.name)}</div>
              <div className="price">{formatTry(bi(product.price_kurus))}</div>
            </div>
          </Link>
        ))}
      </div>
      {products.length === 0 ? <p className="mt-6">Bu süzgeçte ürün yok.</p> : null}
    </div>
  );
}
