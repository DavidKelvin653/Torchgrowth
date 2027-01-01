import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { Birthday, ContactInput, eraseContact, exportContact, getContact, logInteraction, recordConsent, setBirthday } from "@/domain/customers";
import { audit } from "@/lib/audit";

// GET = full export of the person's data (portability); DELETE = erasure.
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const data = await exportContact(ws.id, z.string().uuid().parse(params.id));
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "contact.export", entityType: "contact", entityId: params.id });
  return new Response(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="contact-${params.id.slice(0, 8)}.json"`, "cache-control": "no-store" } });
});
export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const id = z.string().uuid().parse(params.id);
  const cur = await getContact(ws.id, id);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const i = ContactInput.parse({ email: cur.email, phone: cur.phone, ...b });
  await q(`UPDATE contacts SET name=$3, company=$4, lifecycle=COALESCE($5,lifecycle), tags=COALESCE($6,tags), notes=$7, email=$8, phone=$9, updated_at=now() WHERE workspace_id=$1 AND id=$2`,
    [ws.id, id, i.name, i.company, i.lifecycle ?? null, i.tags ?? null, i.notes ?? null, i.email, i.phone]);
  return { ok: true };
});
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const id = z.string().uuid().parse(params.id);
  const b = z.discriminatedUnion("action", [
    z.object({ action: z.literal("consent"), consent: z.unknown() }).strict(),
    z.object({ action: z.literal("birthday"), birthday: Birthday.nullable() }).strict(),
    z.object({ action: z.literal("note"), note: z.string().trim().min(1).max(500) }).strict(),
  ]).parse(await req.json().catch(() => null));
  if (b.action === "consent") await recordConsent(ws.id, `user:${user.id}`, id, b.consent);
  else if (b.action === "birthday") await setBirthday(ws.id, `user:${user.id}`, id, b.birthday);
  else { await getContact(ws.id, id); await logInteraction(ws.id, id, "note", b.note); }
  return { ok: true };
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await eraseContact(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id));
  return { ok: true };
});
