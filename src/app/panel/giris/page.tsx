import { login } from "@/app/magaza/actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ hata?: string }> }) {
  const { hata } = await searchParams;
  return (
    <form className="card mx-auto grid max-w-md gap-3 p-6" action={login}>
      <h1 className="text-4xl">Panele giriş</h1>
      {hata ? <p>E-posta veya şifre uyuşmuyor.</p> : null}
      <label className="label">E-posta<input className="field" name="email" type="email" required /></label>
      <label className="label">Şifre<input className="field" name="password" type="password" required /></label>
      <button className="btn" type="submit">Giriş</button>
    </form>
  );
}
