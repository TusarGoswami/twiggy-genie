import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export type Database = ReturnType<typeof createDb>;

export function createPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 60_000,
    keepAlive: true,
  });
  pool.on("error", (err) => {
    console.error("Postgres pool error:", err.message);
  });
  return pool;
}

export function createDb(connectionString: string) {
  const pool = createPool(connectionString);
  const db = drizzle(pool, { schema });
  return Object.assign(db, { $pool: pool });
}

let singletonDb: Database | null = null;

export function getDb(): Database {
  if (!singletonDb) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL environment variable is required");
    }
    singletonDb = createDb(url);
  }
  return singletonDb;
}
