import { getDb } from "@/db/client";
import { getSettings } from "@/services/common";

export default async function DecorPage() {
  const db = await getDb();
  const settings = await getSettings(db);
  const items = await db.query("SELECT * FROM gallery_items WHERE published = true ORDER BY category, sort");
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const key = String(item.category);
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  const phone = settings.whatsapp.replace(/\D/g, "");
  const message = encodeURIComponent("Merhaba, dekorasyon / peyzaj teklifi istiyorum. Hizmet türü: \nKonum: \nÖlçü: ");
  return (
    <div className="shell py-8">
      <h1 className="text-5xl">Dekorasyon & Peyzaj</h1>
      <p className="mt-2 max-w-2xl text-[var(--color-muted)]">Kategori, fotoğraf ve kısa açıklama panelden yönetilir. Teklif, hizmet türü, konum ve ölçü için hazır mesaj açar.</p>
      {phone ? <a className="btn mt-4" href={`https://wa.me/${phone}?text=${message}`}>Teklif iste</a> : <p className="mt-4">Teklif düğmesi, panelde WhatsApp numarası girilince açılır.</p>}
      {[...groups.entries()].map(([category, rows]) => (
        <section key={category} className="mt-8">
          <h2 className="text-3xl">{category}</h2>
          <div className="grid-cards mt-3">
            {rows.map((item) => (
              <figure key={String(item.id)} className="card overflow-hidden">
                <img src={String(item.image_path)} alt="" className="h-52 w-full object-cover" />
                <figcaption className="p-3 text-sm">{String(item.caption)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
