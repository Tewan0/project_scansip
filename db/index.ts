import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Connection string for Supabase PostgreSQL (Transaction Pooler port 6543 in runtime).
const connectionString = process.env.DATABASE_URL || "";

// Keep per-instance pools compact so serverless concurrency does not exhaust Supavisor limits.
function resolvePoolMax() {
  const raw = process.env.DB_POOL_MAX?.trim();
  const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) return parsed;
  return 5;
}

// Reuse the same pool across module re-evaluations in both development HMR and production runtimes.
const globalForDb = globalThis as unknown as {
  conn?: postgres.Sql;
  db?: ReturnType<typeof drizzle<typeof schema>>;
  shutdownRegistered?: boolean;
};

const client =
  globalForDb.conn ??
  postgres(connectionString, {
    prepare: false,
    max: resolvePoolMax(),
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 30,
  });

globalForDb.conn = client;

if (!globalForDb.shutdownRegistered && typeof process !== "undefined" && typeof process.once === "function") {
  globalForDb.shutdownRegistered = true;
  process.once("SIGTERM", () => {
    void client.end({ timeout: 0.4 }).catch(() => undefined);
  });
}

export const db = globalForDb.db ?? drizzle(client, { schema });
globalForDb.db = db;

export * from "./schema";
