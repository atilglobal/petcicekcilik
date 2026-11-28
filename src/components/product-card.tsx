import Link from "next/link";
import { ProductPhoto } from "@/components/product-photo";
import type { ProductVisual } from "@/domain/product-image";
import { addToCart } from "@/app/magaza/actions";

export function ProductCard({
  slug,
  name,
  line,
  price,
  variantId,
  visual,
}: {
  slug: string;
  name: string;
  line: string;
  price: string;
  variantId: string;
  visual: ProductVisual;
}) {
  return (
    <article className="card product-card">
      <Link href={`/urun/${slug}`} className="product-media">
        <ProductPhoto visual={visual} className="h-full w-full" />
      </Link>
      <div className="product-body">
        <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">{line === "live" ? "Canlı" : "Yapay"}</div>
        <Link href={`/urun/${slug}`} className="product-name">{name}</Link>
        <div className="price">{price}</div>
        <form action={addToCart.bind(null, variantId)}>
          <button className="btn w-full" type="submit">Sepete ekle</button>
        </form>
      </div>
    </article>
  );
}
