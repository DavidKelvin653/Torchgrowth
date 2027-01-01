import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { cvDocx, cvPdf, letterDocx, portfolioHtml } from "@/career/files";
import { load } from "@/career/store";

const Ask = z.object({ what: z.enum(["cv", "letter", "portfolio", "all"]), id: z.uuid().optional(), as: z.enum(["pdf", "docx"]).default("pdf") });
/** The person's own files. They stay available whatever plan, studio switch or credits there are. */
export const GET = authed(async ({ req, user }) => {
  await limit(user, "career files", 120, 3600); const a = Ask.parse(Object.fromEntries(req.nextUrl.searchParams)), me = await load(user.id, new Date().toISOString().slice(0, 10)); if (!me) throw notFound("Career");
  const name = (me.career.profile.name || "my").normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "my", file = (body: Buffer | string, type: string, ext: string) => new Response(typeof body === "string" ? body : new Uint8Array(body), { headers: { "content-type": type, "content-disposition": `attachment; filename="${name}-${a.what === "all" ? "career" : a.what}.${ext}"`, "cache-control": "no-store" } }), DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (a.what === "portfolio") return file(portfolioHtml(me.career.profile, me.items, true), "text/html; charset=utf-8", "html");
  if (a.what === "all") { const { user_id: _, ...career } = me.career; return file(JSON.stringify({ ...me, career }, null, 2), "application/json; charset=utf-8", "json"); }
  if (a.what === "letter") { const j = me.jobs.find((x) => x.id === a.id); if (!j?.letter) throw notFound("Letter"); return file(letterDocx(j.letter), DOCX, "docx"); }
  const v = me.cvs.find((x) => x.id === a.id); if (!v) throw notFound("CV"); return a.as === "docx" ? file(cvDocx(v.content), DOCX, "docx") : file(await cvPdf(v.content), "application/pdf", "pdf");
});
