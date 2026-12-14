import pg from "pg";
import { env } from "./env";

// timestamptz -> Date (default); date -> keep as 'YYYY-MM-DD' string; numeric -> string
pg.types.setTypeParser(1082, (v) => v);

declare global {
  var __torchPool: pg.Pool | undefined;
}

export function pool(): pg.Pool {
  if (!globalThis.__torchPool) {
    globalThis.__torchPool = new pg.Pool({ connectionString: env().DATABASE_URL, max: 10 });
    globalThis.__torchPool.on("error", (err) => console.error("[db] idle client error", err.message));
    globalThis.__torchPool.on("connect", (client) => client.on("error", (err) => console.error("[db] client error", err.message)));
  }
  return globalThis.__torchPool;
}

export type Queryable = Pick<pg.PoolClient, "query">;

export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  client: Queryable = pool(),
): Promise<T[]> {
  const res = await client.query<T>(sql, params);
  return res.rows;
}

export async function q1<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  client: Queryable = pool(),
): Promise<T | null> {
  const rows = await q<T>(sql, params, client);
  return rows[0] ?? null;
}

/** Runs fn inside a transaction. Never perform slow network calls inside fn. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (globalThis.__torchPool) {
    await globalThis.__torchPool.end();
    globalThis.__torchPool = undefined;
  }
}
