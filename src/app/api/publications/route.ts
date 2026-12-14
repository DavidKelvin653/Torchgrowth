import { authed, wsOf } from "@/lib/api";
import { publications } from "@/lib/queries";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { publications: await publications(ws.id) };
});
