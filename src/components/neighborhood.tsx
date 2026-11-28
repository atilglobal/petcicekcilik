"use client";

import { useState } from "react";
import { chooseNeighborhood } from "@/app/magaza/actions";

export function NeighborhoodBar({ neighborhoods }: { neighborhoods: Array<{ id: string; label: string }> }) {
  const [fee, setFee] = useState("");
  const [travel, setTravel] = useState<number | null>(null);
  return (
    <form className="band band-overlap" action={async (formData) => {
      const id = String(formData.get("neighborhoodId") || "");
      if (!id) return;
      const info = await chooseNeighborhood(id);
      setFee(info.feeLabel);
      setTravel(info.travelMinutes);
    }}>
      <div className="band-title">Konya’da aynı gün teslimat</div>
      <div className="band-controls">
        <select name="neighborhoodId" className="field" defaultValue="" aria-label="Mahalle">
          <option value="">Mahalleni seç</option>
          {neighborhoods.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <button className="btn light" type="submit">Ücreti gör</button>
        {fee ? <strong>Teslimat {fee} · yol {travel} dk</strong> : null}
      </div>
    </form>
  );
}
