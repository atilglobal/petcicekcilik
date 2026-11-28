import { getDb } from "@/db/client";
import { getSettings } from "@/services/common";

function customerPhoto(item: { image_path: unknown; caption: unknown }) {
  const caption = String(item.caption || "");
  const path = String(item.image_path || "");
  if (!path || path.startsWith("/art/")) return "";
  if (/panelden|başlangıç galerisi|işletme arşivi/i.test(caption)) return "";
  return path;
}

export default async function DecorPage() {
  const db = await getDb();
  const settings = await getSettings(db);
  const items = await db.query("SELECT * FROM gallery_items WHERE published = true ORDER BY category, sort");
  const real = items.flatMap((item) => {
    const photo = customerPhoto(item);
    return photo ? [{ ...item, photo }] : [];
  }).filter((item, index, list) => list.findIndex((other) => other.photo === item.photo) === index);
  const groups = new Map<string, typeof real>();
  for (const item of real) {
    const key = String(item.category);
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  const phone = settings.whatsapp.replace(/\D/g, "");
  const message = encodeURIComponent("Merhaba, dekorasyon / peyzaj teklifi istiyorum. Hizmet türü: \nKonum: \nÖlçü: ");
  return (
    <div className="shell page">
      <h1 className="text-5xl">Dekorasyon & Peyzaj</h1>
      <p className="mt-2 max-w-2xl text-[var(--color-muted)]">Düğün, davet ve bahçe düzenleri için teklif alın.</p>
      {phone ? <a className="btn mt-4" href={`https://wa.me/${phone}?text=${message}`}>Teklif iste</a> : null}
      {real.length ? [...groups.entries()].map(([category, rows]) => (
        <section key={category} className="mt-8">
          <h2 className="text-3xl">{category}</h2>
          <div className="grid-cards mt-3">
            {rows.map((item) => (
              <figure key={String(item.id)} className="card overflow-hidden">
                <img src={item.photo} alt="" className="aspect-[4/5] w-full object-cover" />
                <figcaption className="p-3 text-sm">{String(item.caption)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )) : (
        <img src="/photos/card-decor.jpg" alt="" className="mt-6 aspect-[16/9] w-full rounded-lg object-cover object-[center_42%]" />
      )}
    </div>
  );
}
