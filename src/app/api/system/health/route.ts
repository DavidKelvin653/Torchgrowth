import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { audit } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { tellOwner } from "@/ops/alerts";
import { markFixed } from "@/ops/errors";
import { solveIncident, tellEveryone } from "@/ops/health";
import { addDevice, pushKeys } from "@/ops/push";

/** Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "health", 120, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "fixed": return void (await markFixed(z.string().regex(/^[0-9a-f]{24}$/).parse(b.id)));
    case "tell": return tellEveryone(user.id, b.message);
    case "solve": return solveIncident(user.id, z.string().uuid().parse(b.id), b.solution);
    case "phone.key": return { key: (await pushKeys()).public };
    case "phone.has": return { on: Boolean(await q1(`SELECT 1 FROM alert_devices WHERE user_id=$1 AND endpoint=$2`, [user.id, z.string().max(1000).parse(b.endpoint)])) };
    case "phone.add": await addDevice(user.id, b.device); await audit({ actor: `user:${user.id}`, action: "alerts.phone_added" }); return;
    case "phone.remove": await q(`DELETE FROM alert_devices WHERE user_id=$1 AND endpoint=$2`, [user.id, z.string().max(1000).parse(b.endpoint)]); return;
    case "test": return { phones: await tellOwner("This is a test alert. Everything is fine.", "info") };
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
