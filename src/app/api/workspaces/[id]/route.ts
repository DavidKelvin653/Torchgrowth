import { IANAZone } from "luxon";
import { z } from "zod";
import { authed, body } from "@/lib/api";
import { q, tx } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { audit } from "@/lib/audit";
import { bumpPolicy } from "@/domain/campaigns";
import { deleteWorkspace } from "@/domain/workspaces";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Patch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().refine((t) => IANAZone.isValidZone(t), "Unknown timezone").optional(),
  dailyPostCap: z.number().int().min(1).max(10).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
  brand: z.object({
    brandName: z.string().trim().max(80).optional(),
    audience: z.string().max(300).optional(),
    tone: z.string().max(120).optional(),
    defaultCta: z.string().max(40).optional(),
    defaultHashtags: z.array(z.string().max(40)).max(5).optional(),
    forbiddenClaims: z.array(z.string().max(80)).max(50).optional(),
    approvedTips: z.array(z.string().max(300)).max(50).optional(),
    accentColor: hex.optional(),
    spelling: z.enum(["en-GB", "en-US"]).optional(),
    secondaryColor: hex.optional(),
    fontStyle: z.enum(["modern", "classic", "playful", "technical"]).optional(),
    logoAssetId: z.string().uuid().optional(),
    visualDos: z.array(z.string().max(120)).max(15).optional(),
    visualDonts: z.array(z.string().max(120)).max(15).optional(),
  }).optional(),
});

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await requireWorkspace(user.id, params.id);
  const b = await body(req, Patch);
  await tx(async (c) => {
    await q(
      `UPDATE workspaces SET name=COALESCE($2,name), timezone=COALESCE($3,timezone), daily_post_cap=COALESCE($4,daily_post_cap),
         brand_settings = brand_settings || $5::jsonb, status=COALESCE($6,status), updated_at=now() WHERE id=$1`,
      [ws.id, b.name ?? null, b.timezone ?? null, b.dailyPostCap ?? null, JSON.stringify(b.brand ?? {}), b.status ?? null],
      c,
    );
    // Raising the posting frequency cap changes what campaigns may do: require re-authorization.
    if (b.dailyPostCap && b.dailyPostCap > ws.daily_post_cap) {
      const camps = await q<{ id: string }>(`SELECT id FROM campaigns WHERE workspace_id=$1 AND status IN ('ACTIVE','PAUSED')`, [ws.id], c);
      for (const cp of camps) await bumpPolicy(c, cp.id, "account-wide daily cap increased");
    }
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "workspace.update", entityType: "workspace", entityId: ws.id, metadata: { fields: Object.keys(b) } }, c);
  });
  return { ok: true };
});

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const b = await body(req, z.object({ confirmName: z.string().max(200) }));
  return { deleted: await deleteWorkspace(user.id, params.id, b.confirmName) };
});
