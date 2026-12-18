import { authed, limit, wsOf } from "@/lib/api";
import { addExternalAgent, listExternal } from "@/agents/connect";

const safe = (a: Awaited<ReturnType<typeof listExternal>>[number]) => {
  const { secret_ciphertext, signing_ciphertext, ...rest } = a;
  return { ...rest, hasApiKey: Boolean(secret_ciphertext), hasSigningKey: Boolean(signing_ciphertext) };
};
export const GET = authed(async ({ req, user }) => ({ agents: (await listExternal((await wsOf(req, user)).id)).map(safe) }));
// Inspects an external agent; it is installed inactive and needs the owner's approval before it can run.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "agent connect add", 20, 3600);
  return addExternalAgent(ws.id, user.id, await req.json().catch(() => null));
});
