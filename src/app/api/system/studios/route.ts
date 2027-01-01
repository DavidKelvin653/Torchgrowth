import { z } from "zod";
import { authed, body } from "@/lib/api";
import { audit } from "@/lib/audit";
import { switchStudios } from "@/domain/studios";

/** Shows or hides the two studios for everybody on this installation. It changes menus only. */
export const POST = authed(async ({ req, user }) => {
  const b = await body(req, z.object({ on: z.boolean() }).strict());
  await switchStudios(b.on); await audit({ actor: `user:${user.id}`, action: b.on ? "system.studios_on" : "system.studios_off" });
  return { on: b.on };
});
