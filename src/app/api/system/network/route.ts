import { z } from "zod";
import { authed, body } from "@/lib/api";
import { audit } from "@/lib/audit";
import { moderate, setFlags } from "@/network/network";

/** The owner of the installation opens the network and checks what people wrote. */
export const POST = authed(async ({ req, user }) => {
  const b = await body(req, z.looseObject({ op: z.string() })), { op, ...rest } = b; if (op !== "flags") return moderate(user.id, op, rest);
  const f = z.object({ members: z.boolean(), helpers: z.boolean(), groups: z.boolean().default(false), events: z.boolean().default(false), reviews: z.boolean().default(false) }).strict().parse(rest); await setFlags(f); await audit({ actor: `user:${user.id}`, action: "system.network", metadata: f }); return f;
});
