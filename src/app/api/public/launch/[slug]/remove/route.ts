import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { removeSignup } from "@/domain/launches";

export const dynamic = "force-dynamic";

// Self-service removal from a waiting list (POST, so link previews cannot trigger it).
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!(await rateLimit(`launch-remove:${slug}`, 300, 3600))) return NextResponse.json({ error: "Try again later" }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof b?.token === "string" && b.token.length <= 100 ? b.token : "";
  return NextResponse.json({ removed: token ? await removeSignup(slug, token) : false });
}
