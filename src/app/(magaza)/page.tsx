import Link from "next/link";
import { ProductPhoto } from "@/components/product-photo";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { productVisual } from "@/domain/product-image";
import { HomeSlider, type HomeSlide } from "@/components/home-slider";
import { NeighborhoodBar } from "@/components/neighborhood";

function storedPhoto(path: unknown, fallback: string) {
  const value = String(path || "");
  if (!value || value.startsWith("/art/")) return fallback;
  return value;
}

function slideHref(href: unknown) {
  const value = String(href || "/vitrin");
  if (value === "/kategori/canli") return "/vitrin?line=live";
  if (value === "/kategori/yapay") return "/vitrin?line=artificial";
  return value;
}

export default async function HomePage() {
  const db = await getDb();
  const slides = await db.query("SELECT * FROM slides WHERE published = true ORDER BY sort, title");
  const products = await db.query(`
    SELECT p.slug, p.name, p.line, v.price_kurus,
      NULLIF(v.image_path, '') AS variant_image,
      (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY sort LIMIT 1) AS product_image
    FROM products p
    JOIN LATERAL (SELECT * FROM product_variants WHERE product_id = p.id AND active = true ORDER BY price_kurus LIMIT 1) v ON true
    WHERE p.active = true ORDER BY p.sort, p.name LIMIT 8`);
  const projects = await db.query("SELECT * FROM gallery_items WHERE published = true ORDER BY sort LIMIT 3");
  const neighborhoods = await db.query(`SELECT n.id, n.name, d.name AS district FROM neighborhoods n JOIN districts d ON d.id = n.district_id WHERE n.active = true ORDER BY d.name, n.name`);
  const homeSlides: HomeSlide[] = slides.map((slide) => ({
    image: storedPhoto(slide.image_path, "/photos/hero-warm.jpg"),
    title: String(slide.title || "Konya’da çiçek ve mekân düzeni"),
    href: slideHref(slide.href),
    button: String(slide.button_text || "Vitrine git"),
  }));
  return (
    <div className="shell py-6">
      <HomeSlider slides={homeSlides} />
      <section className="lanes mt-5" aria-label="Ana bölümler">
        <Link href="/vitrin?line=live"><img src="/photos/card-live.jpg" alt="" /><span>Canlı Çiçek</span></Link>
        <Link href="/vitrin?line=artificial"><img src="/photos/card-artificial.jpg" alt="" /><span>Yapay Çiçek</span></Link>
        <Link href="/dekorasyon"><img src="/photos/card-decor.jpg" alt="" /><span>Dekorasyon & Peyzaj</span></Link>
      </section>
      <NeighborhoodBar neighborhoods={neighborhoods.map((row) => ({ id: String(row.id), label: `${row.district} / ${row.name}` }))} />
      <section className="mt-10">
        <div className="mb-4 flex items-end justify-between">
          <h2 className="text-4xl">Çiçekleri keşfet</h2>
          <Link href="/vitrin">Tüm vitrin</Link>
        </div>
        <div className="grid-cards">
          {products.map((product) => (
            <Link key={String(product.slug)} href={`/urun/${product.slug}`} className="card overflow-hidden">
              <ProductPhoto visual={productVisual({ slug: String(product.slug), variantImage: product.variant_image, productImage: product.product_image })} className="h-48 w-full" />
              <div className="p-4">
                <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">{product.line === "live" ? "Canlı" : "Yapay"}</div>
                <div className="mt-1 text-lg">{String(product.name)}</div>
                <div className="price mt-2">{formatTry(bi(product.price_kurus))}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <section className="mt-12">
        <h2 className="text-4xl">Projelerimiz</h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">Mekânlara değer katan çiçek ve peyzaj örnekleri. Fotoğraflar panelden yönetilir.</p>
        <div className="trio mt-4">
          {projects.map((item) => (
            <Link key={String(item.id)} href="/dekorasyon" className="min-h-[180px]">
              <img src={storedPhoto(item.image_path, "/photos/card-decor.jpg")} alt="" />
              <span className="!text-xl">{String(item.caption)}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
