import { publicStatus } from "@/ops/health";
export const dynamic = "force-dynamic";

/** For a free outside service that watches Torch: 200 when everything works, 503 when not. Says nothing else. */
export async function GET() {
  const s = await publicStatus().catch(() => null), ok = Boolean(s && Object.values(s.now).every((x) => x !== false));
  return Response.json({ status: ok ? "ok" : "problem" }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
