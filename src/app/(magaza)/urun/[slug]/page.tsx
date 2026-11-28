import { notFound } from "next/navigation";
import { ProductPhoto } from "@/components/product-photo";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { productVisual } from "@/domain/product-image";
import { addToCart } from "@/app/magaza/actions";

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await getDb();
  const products = await db.query("SELECT * FROM products WHERE slug = $1 AND active = true", [slug]);
  const product = products[0];
  if (!product) notFound();
  const images = await db.query("SELECT path FROM product_images WHERE product_id = $1 ORDER BY sort", [product.id]);
  const variants = await db.query("SELECT * FROM product_variants WHERE product_id = $1 AND active = true ORDER BY sort, price_kurus", [product.id]);
  const image = productVisual({ slug: String(product.slug), variantImage: variants[0]?.image_path, productImage: images[0]?.path });
  return (
    <div className="shell grid gap-8 py-8 md:grid-cols-2">
      <ProductPhoto visual={image} className="card h-[460px] w-full" />
      <div>
        <div className="text-sm text-[var(--color-muted)]">{product.line === "live" ? "Canlı çiçek" : "Yapay çiçek"}{product.cargo_eligible ? " · kargoya uygun" : ""}</div>
        <h1 className="mt-2 text-5xl">{String(product.name)}</h1>
        <p className="mt-3 text-[var(--color-muted)]">{String(product.description)}</p>
        <div className="mt-6 grid gap-3">
          {variants.map((variant) => (
            <form key={String(variant.id)} action={addToCart.bind(null, String(variant.id))} className="card flex items-center justify-between gap-3 p-4">
              <div>
                <div className="font-medium">{String(variant.name)}</div>
                <div className="text-sm text-[var(--color-muted)]">{[variant.size_label, variant.color_label, variant.stem_count ? `${variant.stem_count} dal` : ""].filter(Boolean).join(" · ")}</div>
                <div className="price">{formatTry(bi(variant.price_kurus))}</div>
              </div>
              <button className="btn" type="submit">Sepete ekle</button>
            </form>
          ))}
        </div>
      </div>
    </div>
  );
}
