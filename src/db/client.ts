import { mkdirSync } from "fs";
import { join } from "path";
import { Pool, type PoolClient } from "pg";
import { PGlite } from "@electric-sql/pglite";

export type Row = Record<string, unknown>;

export type Db = {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
};

type DbGlobal = typeof globalThis & { __petDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  const g = globalThis as DbGlobal;
  if (!g.__petDb) {
    g.__petDb = openReady().catch((error) => {
      g.__petDb = undefined;
      throw error;
    });
  }
  return g.__petDb;
}

async function openReady(): Promise<Db> {
  const db = await openAppDb();
  const { migrate } = await import("@/db/migrate");
  const { ensureDemoCampaign, seedIfEmpty } = await import("@/db/seed");
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [81420126]);
    await migrate(tx);
    await seedIfEmpty(tx);
    await ensureDemoCampaign(tx);
  });
  return db;
}

export function createDatabase(connectionString: string): Db {
  return wrapPool(new Pool({ connectionString, max: 1 }));
}

async function openAppDb(): Promise<Db> {
  if (process.env.DATABASE_URL) return wrapPool(new Pool({ connectionString: process.env.DATABASE_URL }));
  if (process.env.VERCEL) throw new Error("Canlı ortam için DATABASE_URL zorunludur");
  const dataDir = join(process.cwd(), ".data", "pglite");
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  await client.waitReady;
  return wrapPglite(client);
}

export async function createTestDb(): Promise<Db> {
  const client = new PGlite();
  await client.waitReady;
  return wrapPglite(client);
}

export function wrapPglite(client: PGlite): Db {
  return {
    query: async <T = Row>(sql: string, params?: unknown[]) => (await client.query(sql, params as never[])).rows as T[],
    exec: async (sql) => {
      await client.exec(sql);
    },
    transaction: (fn) => client.transaction(async (tx) => fn(wrapQuery(tx))),
  };
}

function wrapQuery(source: { query: PGlite["query"]; exec: PGlite["exec"] }): Db {
  const db: Db = {
    query: async <T = Row>(sql: string, params?: unknown[]) => (await source.query(sql, params as never[])).rows as T[],
    exec: async (sql) => {
      await source.exec(sql);
    },
    transaction: (fn) => fn(db),
  };
  return db;
}

function wrapPool(pool: Pool): Db {
  return {
    query: async <T = Row>(sql: string, params?: unknown[]) => (await pool.query(sql, params as never[])).rows as T[],
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrapClient(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function wrapClient(client: PoolClient): Db {
  const db: Db = {
    query: async <T = Row>(sql: string, params?: unknown[]) => (await client.query(sql, params as never[])).rows as T[],
    exec: async (sql) => {
      await client.query(sql);
    },
    transaction: (fn) => fn(db),
  };
  return db;
}
