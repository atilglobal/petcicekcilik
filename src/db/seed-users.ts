import { getDb } from "@/db/client";
import { createUser } from "@/services/common";
import type { Role } from "@/domain/permissions";

async function main() {
  const db = await getDb();
  const accounts: Array<[string, string, Role, 1 | 2 | null]> = [
    ["SEED_SUPER_ADMIN_EMAIL", "SEED_SUPER_ADMIN_PASSWORD", "super_admin", null],
    ["SEED_PARTNER1_EMAIL", "SEED_PARTNER1_PASSWORD", "partner", 1],
    ["SEED_PARTNER2_EMAIL", "SEED_PARTNER2_PASSWORD", "partner", 2],
    ["SEED_STAFF_EMAIL", "SEED_STAFF_PASSWORD", "staff", null],
    ["SEED_MEDIA_EMAIL", "SEED_MEDIA_PASSWORD", "media", null],
    ["SEED_COURIER_EMAIL", "SEED_COURIER_PASSWORD", "courier", null],
  ];
  for (const [emailKey, passwordKey, role, slot] of accounts) {
    const email = process.env[emailKey];
    const password = process.env[passwordKey];
    if (!email || !password) continue;
    const existing = await db.query("SELECT id FROM users WHERE lower(email) = lower($1)", [email]);
    if (existing.length) continue;
    await createUser(db, { email, name: role, password, role, partnerSlot: slot });
    console.log(`Hesap hazır: ${role}`);
  }
  console.log("Tohum tamam");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
