import { redirect } from "next/navigation";

export default async function TrackLookup({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  if (t) redirect(`/takip/${t}`);
  return (
    <div className="shell py-10">
      <h1 className="text-5xl">Sipariş takibi</h1>
      <p className="mt-2">Bağlantı siparişe özeldir ve tahmin edilemez. Üyelik gerekmez.</p>
      <form className="mt-6 flex gap-3" action="/takip">
        <input className="field" name="t" placeholder="Takip kodu" required />
        <button className="btn" type="submit">Göster</button>
      </form>
    </div>
  );
}
