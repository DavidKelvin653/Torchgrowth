import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { rateLimit } from "@/lib/auth";
import { SITE_HEADER } from "@/lib/domain-routing";
import { sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { submitForm } from "@/domain/pages";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
  if (!(await rateLimit(`page-form:${slug}:${sha256Hex(ip).slice(0, 24)}`, 10, 3600))) return NextResponse.json({ error: "Too many submissions. Try again later." }, { status: 429 });
  try { return NextResponse.json(await submitForm(slug, await req.json(), req.headers.get(SITE_HEADER))); }
  catch (e) { return NextResponse.json({ error: e instanceof ZodError ? e.issues[0]?.message : e instanceof AppError ? e.message : "Invalid request" }, { status: e instanceof AppError ? e.status : 422 }); }
}
