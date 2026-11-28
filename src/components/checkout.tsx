"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { loadSlots, placeCheckout } from "@/app/magaza/actions";

type Line = { variantId: string; qty: number };
type Area = { id: string; label: string; fee: string };
type Service = { id: string; name: string; price: string; local: boolean; cargo: boolean; upload: boolean; text: boolean; kind: string };

export function CheckoutForm({ lines, neighborhoods, services, cargoOnly, hasLive }: { lines: Line[]; neighborhoods: Area[]; services: Service[]; cargoOnly: boolean; hasLive: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"self" | "gift" | "event">("self");
  const [delivery, setDelivery] = useState<"local" | "cargo">(cargoOnly && !hasLive ? "cargo" : "local");
  const [area, setArea] = useState(neighborhoods[0]?.id || "");
  const [fee, setFee] = useState(neighborhoods[0]?.fee || "");
  const [slots, setSlots] = useState<Array<{ start: string; end: string; label: string }>>([]);
  const [slot, setSlot] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [fileId, setFileId] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const visibleServices = useMemo(() => services.filter((service) => (delivery === "cargo" ? service.cargo : service.local)), [services, delivery]);

  async function refresh(neighborhoodId: string, event: boolean) {
    const info = await loadSlots(neighborhoodId, event);
    setFee(info.feeLabel);
    setSlots(info.slots);
    setSlot(info.slots[0] ? `${info.slots[0].start}|${info.slots[0].end}` : "");
  }

  async function onPhoto(file: File) {
    const image = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const side = Math.min(image.width, image.height, 1600);
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, side, side);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return;
    setPreview(URL.createObjectURL(blob));
    const body = new FormData();
    body.set("file", new File([blob], "baski.jpg", { type: "image/jpeg" }));
    const response = await fetch("/api/dosya", { method: "POST", body });
    const json = await response.json();
    if (!response.ok) setMessage(json.message || "Fotoğraf yüklenemedi");
    else setFileId(json.id);
  }

  return (
    <form className="mt-6 grid gap-4" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setMessage("");
      const data = new FormData(event.currentTarget);
      const [start, end] = slot.split("|");
      const chosen = visibleServices.filter((service) => picked.includes(service.id)).map((service) => ({
        serviceId: service.id,
        qty: 1,
        text: String(data.get(`text-${service.id}`) || ""),
        fileId: service.upload ? fileId : null,
      }));
      const result = await placeCheckout({
        lines,
        services: chosen,
        recipientMode: mode,
        hideSender: data.get("hide") === "on",
        senderName: String(data.get("senderName") || ""),
        senderPhone: String(data.get("senderPhone") || ""),
        senderEmail: String(data.get("senderEmail") || ""),
        recipientName: String(data.get("recipientName") || ""),
        recipientPhone: String(data.get("recipientPhone") || ""),
        cardMessage: String(data.get("card") || ""),
        venueName: String(data.get("venue") || ""),
        venueContact: String(data.get("venueContact") || ""),
        venueAcceptAt: String(data.get("venueAccept") || "") || null,
        deliveryMode: delivery,
        neighborhoodId: delivery === "local" ? area : null,
        addressLine: String(data.get("address") || ""),
        city: delivery === "cargo" ? String(data.get("city") || "") : "Konya",
        windowStart: delivery === "cargo" ? String(data.get("cargoDay") || "") : mode === "event" ? null : start || null,
        windowEnd: delivery === "local" && mode !== "event" ? end || null : null,
        eventDeadline: mode === "event" ? String(data.get("deadline") || "") || null : null,
        allowSubstitution: data.get("sub") === "on",
        whatsappOptIn: data.get("wa") === "on",
        couponCode: String(data.get("coupon") || "") || null,
        instagramCode: null,
      });
      setBusy(false);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      router.push(`/odeme/sonuc?oid=${result.merchantOid}&t=${result.token}`);
    }}>
      <fieldset className="card grid gap-3 p-4">
        <legend className="px-2">Kime</legend>
        {(["self", "gift", "event"] as const).map((value) => (
          <label key={value} className="flex gap-2"><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} />{value === "self" ? "Kendime" : value === "gift" ? "Başkasına" : "Etkinlik"}</label>
        ))}
        <label className="label">Gönderen adı<input className="field" name="senderName" required /></label>
        <label className="label">Telefon<input className="field" name="senderPhone" required /></label>
        <label className="label">E-posta<input className="field" name="senderEmail" type="email" required /></label>
        {mode !== "self" ? (
          <>
            <label className="label">Alıcı adı<input className="field" name="recipientName" required /></label>
            <label className="label">Alıcı telefon<input className="field" name="recipientPhone" required /></label>
            <label className="flex gap-2"><input type="checkbox" name="hide" /> Gönderen adını gizle</label>
            <label className="label">Kart mesajı<textarea className="field" name="card" /></label>
          </>
        ) : null}
        {mode === "event" ? (
          <>
            <label className="label">Mekân adı<input className="field" name="venue" required /></label>
            <label className="label">Mekân irtibatı<input className="field" name="venueContact" required /></label>
            <label className="label">Mekân teslimat kabul saati<input className="field" name="venueAccept" type="datetime-local" /></label>
            <label className="label">En geç teslim<input className="field" name="deadline" type="datetime-local" required /></label>
          </>
        ) : null}
      </fieldset>
      <fieldset className="card grid gap-3 p-4">
        <legend className="px-2">Teslimat</legend>
        <label className="flex gap-2"><input type="radio" checked={delivery === "local"} onChange={() => setDelivery("local")} /> Konya içi</label>
        <label className="flex gap-2"><input type="radio" checked={delivery === "cargo"} disabled={hasLive} onChange={() => setDelivery("cargo")} /> Şehir dışı kargo {hasLive ? "(sepette canlı veya kargoya kapalı ürün var)" : ""}</label>
        {delivery === "local" ? (
          <>
            <label className="label">Mahalle
              <select className="field" value={area} onChange={(event) => { setArea(event.target.value); void refresh(event.target.value, mode === "event"); }}>
                <option value="">Seçin</option>
                {neighborhoods.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            {fee ? <p>Teslimat ücreti sepete eklenmeden: <strong>{fee}</strong></p> : null}
            {mode !== "event" ? (
              <button className="btn light" type="button" onClick={() => void refresh(area, false)}>Uygun saatleri getir</button>
            ) : null}
            {mode !== "event" && slots.length ? (
              <label className="label">Gün ve saat
                <select className="field" value={slot} onChange={(event) => setSlot(event.target.value)}>
                  {slots.map((item) => <option key={item.start} value={`${item.start}|${item.end}`}>{item.label}</option>)}
                </select>
              </label>
            ) : null}
          </>
        ) : (
          <>
            <p>Kargo ücreti teslimatta alıcı tarafından kargo firmasına ödenir. Ürün ve ek hizmetler PayTR ile tahsil edilir.</p>
            <label className="label">Şehir<input className="field" name="city" required /></label>
            <label className="label">Kargo günü<input className="field" name="cargoDay" type="date" required /></label>
          </>
        )}
        <label className="label">Adres<textarea className="field" name="address" required /></label>
        <label className="flex gap-2"><input type="checkbox" name="sub" /> Yeşillik veya yardımcı çiçek yetmezse ekip değiştirebilir. Ana çiçek değişmez.</label>
      </fieldset>
      <fieldset className="card grid gap-3 p-4">
        <legend className="px-2">Ek hizmetler</legend>
        {visibleServices.map((service) => (
          <div key={service.id}>
            <label className="flex gap-2"><input type="checkbox" checked={picked.includes(service.id)} onChange={(event) => setPicked((current) => event.target.checked ? [...current, service.id] : current.filter((id) => id !== service.id))} /> {service.name} · {service.price}</label>
            {picked.includes(service.id) && service.text ? <textarea className="field mt-2" name={`text-${service.id}`} placeholder={service.kind === "ribbon" ? "Şerit metni" : "Not"} /> : null}
            {picked.includes(service.id) && service.upload ? (
              <div className="mt-2">
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void onPhoto(file); }} />
                {preview ? <img src={preview} alt="Baskı kadrajı" className="mt-2 h-40 w-40 rounded-2xl object-cover" /> : null}
              </div>
            ) : null}
          </div>
        ))}
        <label className="label">Kupon<input className="field" name="coupon" /></label>
        <label className="flex gap-2"><input type="checkbox" name="wa" /> WhatsApp bildirimi istiyorum. Meta onayı tamamlanana kadar gönderim kapalı kalır.</label>
      </fieldset>
      {message ? <p className="text-red-800">{message}</p> : null}
      <button className="btn" disabled={busy} type="submit">{busy ? "Hesaplanıyor" : "Siparişi oluştur ve ödemeye geç"}</button>
    </form>
  );
}
