import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { hashToken, mapUser, type SessionUser } from "@/services/common";

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get("pet_session")?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active = true`,
    [hashToken(token)],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/panel/giris");
  return user;
}
