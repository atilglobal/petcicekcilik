import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { rememberInstagram } from "@/services/storefront";

export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const db = await getDb();
  const known = await rememberInstagram(db, code);
  if (known) {
    const jar = await cookies();
    jar.set("pet_ig", code, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  }
  redirect("/");
}
