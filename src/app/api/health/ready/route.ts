import { q1 } from "@/lib/db";
export const dynamic = "force-dynamic";

// Minimal, non-sensitive readiness: database reachable and worker heartbeat age.
export async function GET() {
  try {
    const r = await q1<{ age: number | null }>(`SELECT EXTRACT(EPOCH FROM now() - max(last_seen_at))::int AS age FROM worker_heartbeats`);
    const workerOk = r?.age !== null && r?.age !== undefined && r.age < 120;
    return Response.json({ status: "ok", database: "ok", worker: workerOk ? "ok" : "stale" }, { status: 200 });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
