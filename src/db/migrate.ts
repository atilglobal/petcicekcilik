import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import type { Db } from "@/db/client";

const LOCK = 81420126;

export async function migrate(db: Db): Promise<{ applied: string[] }> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    const applied: string[] = [];
    const dir = join(process.cwd(), "src", "db", "migrations");
    const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      const migrationId = file.replace(/\.sql$/, "");
      const ready = await tx.query<{ name: string | null }>("SELECT to_regclass('public.schema_migrations') AS name");
      if (ready[0]?.name) {
        const existing = await tx.query("SELECT id FROM schema_migrations WHERE id = $1", [migrationId]);
        if (existing.length > 0) continue;
      }
      await tx.exec(readFileSync(join(dir, file), "utf8"));
      await tx.query("INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [migrationId]);
      applied.push(migrationId);
    }
    return { applied };
  });
}
