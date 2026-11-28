"use client";

import Link from "next/link";
import { useState } from "react";

export type HomeSlide = {
  image: string;
  title: string;
  href: string;
  button: string;
};

const fallback: HomeSlide = {
  image: "/photos/hero-warm.jpg",
  title: "Konya’da çiçek ve mekân düzeni",
  href: "/vitrin",
  button: "Vitrine git",
};

export function HomeSlider({ slides }: { slides: HomeSlide[] }) {
  const items = slides.length ? slides : [fallback];
  const [index, setIndex] = useState(0);
  const slide = items[index] ?? items[0];
  return (
    <section className="hero-slide" aria-roledescription="carousel" aria-label="Vitrin slaytları">
      <img src={slide.image} alt="" />
      <div className="hero-copy">
        <h1>{slide.title}</h1>
        <Link href={slide.href || "/vitrin"} className="btn gold mt-4 w-fit">{slide.button || "Vitrine git"}</Link>
      </div>
      {items.length > 1 ? (
        <div className="hero-dots">
          {items.map((item, dot) => (
            <button
              key={`${item.title}-${dot}`}
              type="button"
              aria-label={item.title}
              aria-current={dot === index ? "true" : undefined}
              onClick={() => setIndex(dot)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
