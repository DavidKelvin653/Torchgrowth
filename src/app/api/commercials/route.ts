import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { listProjects, saveProject, timelineFromTemplate } from "@/domain/commercial";

export const GET = authed(async ({ req, user }) => ({ projects: await listProjects((await wsOf(req, user)).id) }));
// Create from a template ({ template, ... }) or from a full timeline ({ name, timeline }).
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "commercial create", 60, 3600);
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (raw && "template" in raw) {
    const t = await timelineFromTemplate(ws.id, raw);
    return saveProject(ws.id, `user:${user.id}`, { ...t, template: String(raw.template) });
  }
  const b = z.object({ name: z.string(), timeline: z.unknown() }).parse(raw);
  return saveProject(ws.id, `user:${user.id}`, b);
});
