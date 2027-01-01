import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { atLeast } from "@/lib/roles";
import { studiosOn } from "@/domain/studios";
import { PostInput, resolveRevision } from "@/domain/post-input";
import { createPost } from "@/domain/posts";
import { coach } from "@/career/credits";

/** The two places where something of a person's career meets a business, each at their own tap: a post draft that the team will see, and the AI of a business they own. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "career business", 60, 3600); if (!(await studiosOn())) throw notFound("Page");
  const b = z.discriminatedUnion("op", [z.object({ op: z.literal("post"), id: z.uuid(), connectionId: z.uuid() }).strict(), z.object({ op: z.literal("coach"), id: z.uuid() }).strict()]).parse(await req.json().catch(() => null));
  // An employer's AI must never learn that somebody practises interviews, nor pay for it.
  if (b.op === "coach") { if (!atLeast(ws.role, "owner")) throw new AppError("NOT_YOURS", "The coach works only in a business that you own, so that no employer sees or pays for your practice. Everything else here works everywhere.", 403); return coach(ws.id, user.id, b.id); }
  const d = await q1<{ body: string }>(`SELECT body FROM career_drafts WHERE user_id=$1 AND id=$2`, [user.id, b.id]); if (!d) throw notFound("Draft");
  const revision = await resolveRevision(ws.id, PostInput.parse({ connectionId: b.connectionId, caption: d.body, includeProductUrl: false, source: "template" }));
  return { id: (await tx((c) => createPost(c, { workspaceId: ws.id, connectionId: b.connectionId, productId: null, userId: user.id, actor: `user:${user.id}`, revision }))).post.id };
});
