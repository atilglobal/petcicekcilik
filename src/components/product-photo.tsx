import type { ProductVisual } from "@/domain/product-image";

export function ProductPhoto({ visual, className }: { visual: ProductVisual; className: string }) {
  if (!visual.src) {
    return <div className={`${className} grid place-items-center bg-[var(--color-foam)] px-4 text-center text-sm text-[var(--color-muted)]`}>Fotoğraf gerekli</div>;
  }
  return <img src={visual.src} alt="" className={`${className} object-cover`} style={{ objectPosition: visual.position }} />;
}
