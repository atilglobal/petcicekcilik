import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { bi, formatTry } from "@/domain/money";
import { can } from "@/domain/permissions";
import { getSettings, requireCan } from "@/services/common";
import { requireUser } from "@/app/session";
import { neighborhoodAction, settingsAction } from "@/app/panel/actions";

export default async function SettingsPage() {
  const user = await requireUser();
  if (!can(user.role, "catalog.manage")) redirect("/panel");
  requireCan(user, "catalog.manage");
  const db = await getDb();
  const settings = await getSettings(db);
  const areas = await db.query("SELECT n.*, d.name AS district FROM neighborhoods n JOIN districts d ON d.id = n.district_id ORDER BY d.name, n.name");
  return (
    <div className="grid gap-6">
      <h1 className="text-4xl">Ayarlar</h1>
      <form className="card grid gap-2 p-4" action={settingsAction}>
        <input className="field" name="phone" defaultValue={settings.phone} placeholder="Telefon" />
        <input className="field" name="whatsapp" defaultValue={settings.whatsapp} placeholder="WhatsApp" />
        <input className="field" name="email" defaultValue={settings.email} placeholder="E-posta" />
        <input className="field" name="address" defaultValue={settings.address} placeholder="Adres" />
        <input className="field" name="team" defaultValue={settings.teamNotifyPhone} placeholder="Ekip bildirim numarası" />
        <label><input type="checkbox" name="couriers" defaultChecked={settings.ownCouriersEnabled} /> Kendi kurye ekranı</label>
        <label><input type="checkbox" name="meta" defaultChecked={settings.metaWhatsappEnabled} /> Meta WhatsApp (anahtarlar da gerekir)</label>
        <button className="btn" type="submit">Kaydet</button>
      </form>
      {areas.map((area) => (
        <form key={String(area.id)} className="card grid gap-2 p-4 md:grid-cols-4" action={neighborhoodAction}>
          <input type="hidden" name="id" value={String(area.id)} />
          <strong>{String(area.district)} / {String(area.name)}</strong>
          <input className="field" name="fee" defaultValue={(Number(bi(area.fee_kurus)) / 100).toFixed(2)} />
          <input className="field" name="travel" type="number" defaultValue={Number(area.travel_minutes)} />
          <button className="btn light" type="submit">Ücret ve yol</button>
        </form>
      ))}
      <p className="text-sm">Görünen ücretler başlangıç ayarıdır, {formatTry(0n)} referans fiyat değildir.</p>
    </div>
  );
}
