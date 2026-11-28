"use client";

import { useEffect, useState } from "react";

export function Flourish() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (sessionStorage.getItem("pet-flourish")) return;
    sessionStorage.setItem("pet-flourish", "1");
    setShow(true);
    const timer = window.setTimeout(() => setShow(false), 2800);
    return () => window.clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div className="flourish" aria-hidden="true">
      {Array.from({ length: 8 }, (_, index) => (
        <span key={index} className="petal" style={{ left: `${8 + index * 11}%`, animationDelay: `${index * 0.12}s`, fontSize: 22 }}>✿</span>
      ))}
      <svg className="bird" width="64" height="32" viewBox="0 0 64 32">
        <path d="M4 20c12-10 18-10 28-4 6 8 14 6 28-8-10 10-16 12-28 8C20 12 12 14 4 20z" fill="#1c3328" />
      </svg>
    </div>
  );
}
