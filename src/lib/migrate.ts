import fs from "node:fs/promises";
import path from "node:path";
import { runMigrations } from "graphile-worker";
import { pool } from "./db";

/** Applies pending SQL migrations in order, each in its own transaction, then graphile-worker's schema. */
export async function migrate(dir = path.resolve(process.cwd(), "migrations")): Promise<string[]> {
  const p = pool();
  await p.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set((await p.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const done: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = await fs.readFile(path.join(dir, f), "utf8");
    const c = await p.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(727274)");
      const again = await c.query("SELECT 1 FROM schema_migrations WHERE name=$1", [f]);
      if (again.rowCount === 0) {
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations(name) VALUES ($1)", [f]);
        done.push(f);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`, { cause: e });
    } finally {
      c.release();
    }
  }
  // Install/upgrade graphile-worker schema without starting a runner.
  await runMigrations({ pgPool: p });
  return done;
}
