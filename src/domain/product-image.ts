const PLACEHOLDER = /^\/art\//;

export type ProductVisual = {
  src: string | null;
  position: string;
};

const demoBySlug: Record<string, ProductVisual> = {
  "kirmizi-gul-buketi": { src: "/photos/hero-warm.jpg", position: "center 42%" },
  "beyaz-zambak": { src: "/photos/card-live.jpg", position: "86% center" },
  "yapay-orkide": { src: "/photos/card-artificial.jpg", position: "82% 42%" },
  "yapay-sakayik": { src: "/photos/card-artificial.jpg", position: "30% 42%" },
};

export function isPlaceholderImage(path: unknown) {
  const value = String(path || "").trim();
  return !value || PLACEHOLDER.test(value);
}

export function productVisual(input: { slug: string; variantImage?: unknown; productImage?: unknown }): ProductVisual {
  const stored = [input.variantImage, input.productImage]
    .map((value) => String(value || "").trim())
    .find((value) => !isPlaceholderImage(value));
  if (stored) return { src: stored, position: "center" };
  return demoBySlug[input.slug] ?? { src: null, position: "center" };
}
