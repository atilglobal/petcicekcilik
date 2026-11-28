"use client";

import Link from "next/link";
import { useState } from "react";

export type HomeSlide = {
  image: string;
  title: string;
  description: string;
  href: string;
  button: string;
  href2: string;
  button2: string;
};

const fallback: HomeSlide = {
  image: "/photos/hero-shop.jpg",
  title: "Buketler, çelenkler ve mekân çiçekleri",
  description: "Canlı ve yapay çiçek, tek vitrinde",
  href: "/vitrin",
  button: "Çiçekleri gör",
  href2: "/dekorasyon",
  button2: "Dekorasyon",
};

export function HomeSlider({ slides }: { slides: HomeSlide[] }) {
  const items = slides.length ? slides : [fallback];
  const [index, setIndex] = useState(0);
  const slide = items[index] ?? items[0];
  return (
    <section className="hero-bleed" aria-roledescription="carousel" aria-label="Vitrin slaytları">
      <div className="hero-copy">
        <h1>{slide.title}</h1>
        {slide.description ? <p>{slide.description}</p> : null}
        <div className="hero-actions">
          <Link href={slide.href || "/vitrin"} className="btn">{slide.button || "Vitrine git"}</Link>
          {slide.button2 ? <Link href={slide.href2 || "/dekorasyon"} className="btn light">{slide.button2}</Link> : null}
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
      </div>
      <div className="hero-photo">
        <img src={slide.image} alt="" />
      </div>
    </section>
  );
}
