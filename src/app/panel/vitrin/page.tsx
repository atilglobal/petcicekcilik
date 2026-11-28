import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { can } from "@/domain/permissions";
import { requireCan } from "@/services/common";
import { requireUser } from "@/app/session";
import { galleryAction, slideAction } from "@/app/panel/actions";

export default async function ShowcaseAdmin() {
  const user = await requireUser();
  if (!can(user.role, "catalog.manage")) redirect("/panel");
  requireCan(user, "catalog.manage");
  const db = await getDb();
  const slides = await db.query("SELECT * FROM slides ORDER BY sort");
  const gallery = await db.query("SELECT * FROM gallery_items ORDER BY sort");
  return (
    <div className="grid gap-6">
      <h1 className="text-4xl">Vitrin yönetimi</h1>
      {slides.map((slide) => <p key={String(slide.id)}>{slide.published ? "Yayında" : "Taslak"} · {String(slide.title)}</p>)}
      <form className="card grid gap-2 p-4" action={slideAction}>
        <h2 className="text-2xl">Slider</h2>
        <input className="field" name="image" placeholder="Görsel yolu" defaultValue="/photos/hero-shop.jpg" />
        <input className="field" name="title" placeholder="Başlık" required />
        <input className="field" name="description" placeholder="Kısa açıklama" />
        <input className="field" name="button" placeholder="Birinci buton" required />
        <input className="field" name="href" placeholder="Birinci bağlantı" defaultValue="/vitrin" />
        <input className="field" name="button2" placeholder="İkinci buton" />
        <input className="field" name="href2" placeholder="İkinci bağlantı" defaultValue="/dekorasyon" />
        <input className="field" name="sort" type="number" defaultValue="10" />
        <label><input type="checkbox" name="published" /> Yayında</label>
        <button className="btn" type="submit">Ekle</button>
      </form>
      {gallery.map((item) => <p key={String(item.id)}>{String(item.category)} · {String(item.caption)}</p>)}
      <form className="card grid gap-2 p-4" action={galleryAction}>
        <h2 className="text-2xl">Proje galerisi</h2>
        <input className="field" name="category" placeholder="Kategori" required />
        <input className="field" name="image" placeholder="Görsel yolu" defaultValue="/art/decor.svg" />
        <input className="field" name="caption" placeholder="Kısa açıklama" required />
        <input className="field" name="sort" type="number" defaultValue="10" />
        <label><input type="checkbox" name="published" /> Yayında</label>
        <button className="btn" type="submit">Ekle</button>
      </form>
    </div>
  );
}
