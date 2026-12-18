import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { requestRender } from "@/domain/commercial";

// Queues an FFmpeg render on the worker (CPU, no paid service). Poll the project for status.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "commercial render", 20, 3600);
  const b = await body(req, z.object({ language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).nullable().default(null), preset: z.enum(["vertical", "square", "portrait", "landscape"]).optional() }).strict());
  return requestRender(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id), b);
});
