import Link from "next/link";
import { ProductCard } from "@/components/product-card";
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

function textOr(value: unknown, fallback: string) {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function customerProject(item: { image_path: unknown; caption: unknown }) {
  const caption = String(item.caption || "");
  const path = String(item.image_path || "");
  if (!path || path.startsWith("/art/")) return "";
  if (/panelden|başlangıç galerisi|işletme arşivi/i.test(caption)) return "";
  return path;
}

function slideHref(href: unknown) {
  const value = String(href || "").trim();
  if (!value || value === "/kategori/canli") return "/vitrin";
  if (value === "/kategori/yapay") return "/vitrin?line=artificial";
  return value;
}

export default async function HomePage() {
  const db = await getDb();
  const slides = await db.query("SELECT * FROM slides WHERE published = true ORDER BY sort, title");
  const collections = await db.query("SELECT slug, name FROM collections WHERE active = true ORDER BY sort, name");
  const flowers = await db.query("SELECT slug, name FROM flower_types WHERE active = true ORDER BY sort, name");
  const products = await db.query(`
    SELECT p.slug, p.name, p.line, v.id AS variant_id, v.price_kurus,
      NULLIF(v.image_path, '') AS variant_image,
      (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY sort LIMIT 1) AS product_image
    FROM products p
    JOIN LATERAL (SELECT * FROM product_variants WHERE product_id = p.id AND active = true ORDER BY price_kurus LIMIT 1) v ON true
    WHERE p.active = true ORDER BY p.sort, p.name LIMIT 8`);
  const projects = await db.query("SELECT * FROM gallery_items WHERE published = true ORDER BY sort LIMIT 3");
  const neighborhoods = await db.query(`SELECT n.id, n.name, d.name AS district FROM neighborhoods n JOIN districts d ON d.id = n.district_id WHERE n.active = true ORDER BY d.name, n.name`);
  const homeSlides: HomeSlide[] = slides.map((slide) => ({
    image: storedPhoto(slide.image_path, "/photos/hero-shop.jpg"),
    title: textOr(slide.title, ""),
    description: String(slide.description || "").trim(),
    href: slideHref(slide.href) || "/vitrin",
    button: textOr(slide.button_text, "Vitrine git"),
    href2: String(slide.button2_href || "").trim() ? slideHref(slide.button2_href) : "",
    button2: String(slide.button2_text || "").trim(),
  }));
  const projectCards = projects.flatMap((item) => {
    const photo = customerProject(item);
    return photo ? [{ id: String(item.id), photo, caption: String(item.caption || "") }] : [];
  }).filter((item, index, list) => list.findIndex((other) => other.photo === item.photo) === index);
  return (
    <>
      <HomeSlider slides={homeSlides} />
      <div className="shell home-stack">
        <div className="home-intro">
        <NeighborhoodBar neighborhoods={neighborhoods.map((row) => ({ id: String(row.id), label: `${row.district} / ${row.name}` }))} />
        <section className="lanes" aria-label="Ana bölümler">
          <Link href="/vitrin?line=live"><img src="/photos/card-live.jpg" alt="" /><span>Canlı Çiçek</span></Link>
          <Link href="/vitrin?line=artificial"><img src="/photos/card-artificial.jpg" alt="" /><span>Yapay Çiçek</span></Link>
          <Link href="/dekorasyon"><img src="/photos/card-decor.jpg" alt="" /><span>Dekorasyon & Peyzaj</span></Link>
        </section>
        </div>
        <section>
          <h2 className="text-4xl">Kategoriler</h2>
          <div className="cat-row mt-4">
            {collections.map((item) => <Link key={String(item.slug)} href={`/vitrin?amac=${item.slug}`}>{String(item.name)}</Link>)}
            {flowers.map((item) => <Link key={String(item.slug)} href={`/vitrin?cicek=${item.slug}`}>{String(item.name)}</Link>)}
          </div>
        </section>
        <section>
          <div className="mb-4 flex items-end justify-between gap-3">
            <h2 className="text-4xl">Vitrin</h2>
            <Link href="/vitrin">Tüm vitrin</Link>
          </div>
          <div className="grid-cards">
            {products.map((product) => (
              <ProductCard
                key={String(product.slug)}
                slug={String(product.slug)}
                name={String(product.name)}
                line={String(product.line)}
                price={formatTry(bi(product.price_kurus))}
                variantId={String(product.variant_id)}
                visual={productVisual({ slug: String(product.slug), variantImage: product.variant_image, productImage: product.product_image })}
              />
            ))}
          </div>
        </section>
        <section>
          <h2 className="text-4xl">Dekorasyon ve peyzaj</h2>
          {projectCards.length ? (
            <div className="trio mt-4">
              {projectCards.map((item) => (
                <Link key={item.id} href="/dekorasyon">
                  <img src={item.photo} alt="" />
                  <span className="!text-xl">{item.caption}</span>
                </Link>
              ))}
            </div>
          ) : (
            <Link href="/dekorasyon" className="decor-single mt-4">
              <img src="/photos/card-decor.jpg" alt="" />
              <span>Dekorasyon & Peyzaj</span>
            </Link>
          )}
        </section>
      </div>
    </>
  );
}
