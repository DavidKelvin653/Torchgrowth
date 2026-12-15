import { q1, closePool } from "@/lib/db";

// Container health check for the worker: healthy if any worker heartbeat is newer than 2 minutes.
const r = await q1<{ age: number | null }>(`SELECT EXTRACT(EPOCH FROM now() - max(last_seen_at))::int AS age FROM worker_heartbeats`).catch(() => null);
await closePool();
process.exit(r && r.age !== null && r.age < 120 ? 0 : 1);
