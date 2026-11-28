"use client";

import { useEffect, useState } from "react";

const petals = [
  { left: "6%", delay: "0s", size: 18, depth: 0.7, hue: "#f6d5dc" },
  { left: "16%", delay: ".12s", size: 28, depth: 1.15, hue: "#e7a8ba" },
  { left: "28%", delay: ".04s", size: 16, depth: 0.55, hue: "#fff8f4" },
  { left: "41%", delay: ".2s", size: 24, depth: 1, hue: "#f0b7a2" },
  { left: "54%", delay: ".08s", size: 32, depth: 1.3, hue: "#f7d5c4" },
  { left: "67%", delay: ".16s", size: 18, depth: 0.8, hue: "#e8c4d4" },
  { left: "78%", delay: ".02s", size: 26, depth: 1.05, hue: "#fff" },
  { left: "90%", delay: ".18s", size: 14, depth: 0.6, hue: "#f3b7c6" },
];

function Bird({ id, className, hue }: { id: string; className: string; hue: string }) {
  return (
    <svg className={className} viewBox="0 0 160 80" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}-body`} cx="35%" cy="30%" r="70%">
          <stop offset="0" stopColor="#f4efe4" />
          <stop offset=".35" stopColor={hue} />
          <stop offset="1" stopColor="#10241c" />
        </radialGradient>
        <linearGradient id={`${id}-wing`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6f8f74" />
          <stop offset="1" stopColor="#163028" />
        </linearGradient>
      </defs>
      <ellipse cx="86" cy="62" rx="36" ry="7" fill="#10241c" opacity=".22" />
      <g className="wing">
        <path d="M48 40c18-26 42-22 58-6-18 2-36-2-58 6z" fill={`url(#${id}-wing)`} />
      </g>
      <ellipse cx="78" cy="40" rx="28" ry="12" fill={`url(#${id}-body)`} />
      <ellipse cx="70" cy="34" rx="10" ry="4" fill="#fff" opacity=".45" />
      <g className="wing wing-front">
        <path d="M52 42c16-8 34-2 46 8-16 4-32 2-46-8z" fill="#1c3328" />
      </g>
      <circle cx="108" cy="34" r="7" fill="#1c3328" />
      <circle cx="110" cy="33" r="1.4" fill="#f6f1e6" />
      <path d="M114 35h14" stroke="#9c7848" strokeWidth="2" />
    </svg>
  );
}

export function Flourish() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (sessionStorage.getItem("pet-flourish") === "done") return;
    sessionStorage.setItem("pet-flourish", "done");
    setShow(true);
    const timer = window.setTimeout(() => setShow(false), 2500);
    return () => window.clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div className="flourish" aria-hidden="true">
      {petals.map((petal) => (
        <span
          key={petal.left}
          className="petal"
          style={{
            left: petal.left,
            animationDelay: petal.delay,
            width: petal.size,
            height: petal.size * 1.45,
            background: `radial-gradient(circle at 32% 28%, #fff, ${petal.hue} 42%, #b97888)`,
            ["--depth" as string]: String(petal.depth),
          }}
        />
      ))}
      <Bird id="bird-a" className="bird bird-a" hue="#2f6a45" />
      <Bird id="bird-b" className="bird bird-b" hue="#9c7848" />
    </div>
  );
}
