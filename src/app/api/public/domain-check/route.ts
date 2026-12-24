import type { NextRequest } from "next/server";
import { mayHaveCertificate } from "@/domain/domains";

export const dynamic = "force-dynamic";
/** Caddy's on-demand TLS "ask" address: 200 when a certificate may be requested, otherwise 404. */
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("domain") ?? "";
  return new Response(null, { status: d.length <= 253 && (await mayHaveCertificate(d)) ? 200 : 404 });
}
