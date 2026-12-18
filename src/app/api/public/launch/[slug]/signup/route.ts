import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { signup } from "@/domain/launches";

export const dynamic = "force-dynamic";

// Public waiting-list sign-up. Rate limited per (hashed, never stored) client address and per page.
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
  if (!(await rateLimit(`launch-signup:${slug}:${sha256Hex(ip).slice(0, 24)}`, 5, 3600)) || !(await rateLimit(`launch-signup:${slug}`, 1000, 3600)))
    return NextResponse.json({ error: "Too many sign-ups from here. Please try again later." }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 4000) return NextResponse.json({ error: "Too large" }, { status: 413 });
  try {
    return NextResponse.json(await signup(slug, JSON.parse(raw)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ZodError) return NextResponse.json({ error: e.issues[0]?.message ?? "Check the form" }, { status: 422 });
    if (e instanceof AppError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof SyntaxError) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    throw e;
  }
}
