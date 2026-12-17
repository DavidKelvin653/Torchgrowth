import { NextResponse, type NextRequest } from "next/server";
import { resolveClick } from "@/domain/conversions";

export const dynamic = "force-dynamic";

// Public short link: records an anonymous click (time, referrer host, device class) and redirects to the stored destination.
export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const dest = await resolveClick((await ctx.params).code, req.headers.get("referer"), req.headers.get("user-agent"));
  if (!dest) return new NextResponse("Link not found", { status: 404 });
  return NextResponse.redirect(dest, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "strict-origin-when-cross-origin" } });
}
