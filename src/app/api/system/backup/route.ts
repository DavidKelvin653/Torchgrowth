import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { audit } from "@/lib/audit";
import { verifyPassword } from "@/lib/auth";
import { pool, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { enqueue } from "@/domain/queue";
import { fileOf, keyIsSaved, recoveryKey, resume, setAway } from "@/ops/backup";

/** Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "now": await limit(user, "backup", 6, 3600); return enqueue(pool(), "backup_now", {}, { jobKey: "backup_now" });
    case "key": {
      // The key opens the data of every business, so a phone left unlocked is not enough.
      await limit(user, "recovery key", 8, 3600);
      const u = await q1<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id=$1`, [user.id]);
      if (!u || !(await verifyPassword(u.password_hash, z.string().max(200).parse(b.password ?? "")))) throw new AppError("WRONG_PASSWORD", "That password is not right", 422);
      return { key: await recoveryKey(user.id) };
    }
    case "saved": return keyIsSaved(user.id);
    case "resume": return resume(user.id);
    case "away": await limit(user, "outside storage", 20, 3600); return setAway(user.id, b.storage);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});

/** The encrypted file. Without the recovery key it is of no use to anyone. */
export const GET = authed(async ({ req, user }) => {
  if (user.role !== "owner") throw new AppError("FORBIDDEN_ROLE", "Only the owner of this installation can do this", 403);
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") === "cross-site") throw new AppError("CSRF_REJECTED", "Open this from Torch", 403);
  await limit(user, "backup download", 20, 3600);
  const f = await fileOf(z.string().uuid().parse(req.nextUrl.searchParams.get("id"))); if (!f) throw notFound("Backup");
  if (!(await fs.stat(f.path).catch(() => null))) throw new AppError("NOT_HERE", "The website cannot reach this file. Copy it from the server where the worker runs, or add outside storage.", 409);
  await audit({ actor: `user:${user.id}`, action: "backup.download" });
  return new Response(Readable.toWeb(createReadStream(f.path)) as ReadableStream, { headers: { "content-type": "application/octet-stream", "content-length": String(f.bytes), "content-disposition": `attachment; filename="${f.name}"`, "cache-control": "no-store" } });
});
