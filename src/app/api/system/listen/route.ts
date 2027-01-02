import { z } from "zod";
import { authed, body } from "@/lib/api";
import { audit } from "@/lib/audit";
import { setListen } from "@/listen/listen";

/** The owner of the installation opens or closes Listening for everybody. */
export const POST = authed(async ({ req, user }) => { const f = await body(req, z.object({ on: z.boolean() }).strict()); await setListen(f.on); await audit({ actor: `user:${user.id}`, action: "system.listen", metadata: f }); return f; });
