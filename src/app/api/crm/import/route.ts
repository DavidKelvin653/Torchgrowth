import { authed, limit, wsOf } from "@/lib/api";
import { importLaunchSignups } from "@/domain/customers";

// Imports consented launch waiting-list sign-ups as contacts with their recorded email consent.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "contact import", 20, 3600);
  return importLaunchSignups(ws.id, `user:${user.id}`);
});
