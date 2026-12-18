import { NextResponse, type NextRequest } from "next/server";
import { recordClick } from "@/messaging/core";

export const dynamic = "force-dynamic";

// Tracked link in an email: counts the click (no IP stored) and redirects to the link recorded when the message was built.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token) || !/^\d{1,2}$/.test(n)) return new NextResponse("Not found", { status: 404 });
  const url = await recordClick(token, Number(n));
  if (!url) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(url, { status: 302, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
