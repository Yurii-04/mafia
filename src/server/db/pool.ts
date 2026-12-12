import { Pool } from "pg";

declare global {
  // Reuse one pool across hot reloads in development.
  var __mafiaPgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new Pool({ connectionString, max: 10 });
}

export const pool: Pool = globalThis.__mafiaPgPool ?? createPool();
if (process.env.NODE_ENV !== "production") globalThis.__mafiaPgPool = pool;
