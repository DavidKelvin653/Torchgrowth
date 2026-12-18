import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { tx } from "@/lib/db";
import { ConsentInput, recordConsent, searchContacts, upsertContact } from "@/domain/customers";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const p = req.nextUrl.searchParams;
  return { contacts: await searchContacts(ws.id, { query: p.get("q") ?? undefined, lifecycle: p.get("lifecycle") ?? undefined, tag: p.get("tag") ?? undefined }) };
});
// Owner adds a contact, optionally with consent evidence (how and when the person agreed).
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "contact create", 600, 3600);
  const b = z.object({ contact: z.unknown(), consents: z.array(ConsentInput).max(4).default([]) }).strict().parse(await req.json().catch(() => null));
  return tx(async (c) => {
    const { contact, created } = await upsertContact(ws.id, `user:${user.id}`, b.contact, "owner", c);
    for (const k of b.consents) await recordConsent(ws.id, `user:${user.id}`, contact.id, k, c);
    return { id: contact.id, created };
  });
});
