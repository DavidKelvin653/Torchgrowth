/** Drafts of privacy notices, written from what is really switched on. They are a start for a qualified adviser, not legal advice. */
export type Section = { title: string | null; lines: { text: string; point: boolean }[] };
/** "# " starts a section, "- " a point. Nothing else has a meaning, so the text can be edited by anyone and never becomes HTML. */
export function sections(body: string): Section[] {
  const out: Section[] = [{ title: null, lines: [] }];
  for (const raw of body.replace(/\r/g, "").split("\n")) { const l = raw.trim(); if (!l) continue; if (l.startsWith("# ")) out.push({ title: l.slice(2).trim(), lines: [] }); else out.at(-1)!.lines.push(l.startsWith("- ") ? { text: l.slice(2).trim(), point: true } : { text: l, point: false }); }
  return out.filter((s) => s.title || s.lines.length);
}
const time = (m: number) => (m % 12 ? `${m} months` : m === 12 ? "1 year" : `${m / 12} years`);
export type Facts = { whatsapp: boolean; email: boolean; paystack: boolean; website: boolean; ai: string[]; rules: { on: boolean; files: number | null; chats: number | null; people: number | null } };

const RIGHTS = (who: string) => `You can ask ${who} at any time:
- what information about you is kept, and to get a copy of it
- to correct it
- to delete it, unless the law requires keeping it
- to stop using it for messages about offers. Replying STOP also works, at once
We answer within 30 days. If you are not satisfied, you can complain to the Nigeria Data Protection Commission (ndpc.gov.ng).`;

export function businessDraft(name: string, contact: string, f: Facts): string {
  const helpers = [f.whatsapp && "WhatsApp (Meta), which carries our messages", f.email && "an email service, which carries our emails", f.paystack && "Paystack, which takes payments by card and bank. We never see your full card number", "Torch Growth, the software we keep our orders, invoices and chats in", ...f.ai.map((a) => `${a}, which helps us write answers and understand messages`)].filter(Boolean);
  const keep = [f.rules.on && f.rules.files && `Pictures and voice notes you send us: ${time(f.rules.files)}`, f.rules.on && f.rules.chats && `Chats: ${time(f.rules.chats)} after each message`, f.rules.on && f.rules.people && `If you never bought from us: ${time(f.rules.people)} after our last contact`, "Orders, invoices and payments: as long as tax and business law requires", !f.rules.on && "Chats and contact details: as long as you are our customer, or until you ask us to delete them"].filter(Boolean);
  return `${name} keeps some information about its customers. This page says what, why and for how long.

# What we keep
- Your name, phone number, email, delivery address and birthday (day and month only), when you give them to us
- Your messages to us, with pictures and voice notes
- Your orders, invoices and payments${f.website ? "\n- What you write in forms on our website" : ""}

# Why
- To answer you, prepare your orders and take payment. This is needed for the agreement between us
- To keep the records that the law asks of a business
- To tell you about offers, only if you agreed to it

# Who else sees it
We do not sell your information. These services handle it for us:
${helpers.map((h) => `- ${h}`).join("\n")}
Some of them keep information outside Nigeria.

# How long
${keep.map((k) => `- ${k}`).join("\n")}
Deleted information can stay in locked safety copies for about two weeks more.

# What you can ask
${RIGHTS("us")}

# Contact
${name}, ${contact}`;
}

export function torchDraft(o: { company: string; contact: string; hosting: string }): string {
  return `Torch Growth is software for businesses: chats, orders, invoices and marketing. ${o.company} runs it. This page says what happens with information in Torch.

# If you are a customer of a business that uses Torch
That business decides what it keeps about you and why. Torch keeps it on behalf of that business. Ask the business first. If you do not know who to ask, write to us and we pass it on.

# If you have an account in Torch
We keep:
- your email, your password in a form nobody can read, and your settings
- the name of your business and what you enter: products, customers, orders, invoices, posts and files
- keys of the services you connect, encrypted
- a record of important actions, such as approvals, and of technical problems without names
We use it to run Torch for you, to keep it safe and to help when you ask. We do not sell it, and we do not use the data of your customers for our own advertising.

# What a business promises
- to put only information into Torch that it is allowed to have
- to tell its customers what it keeps. Torch prepares such a page
- to ask before it sends offers

# Who else handles information
- The company whose servers Torch runs on: ${o.hosting}
- Services that a business connects itself, such as WhatsApp, Paystack, social networks and AI services. They receive only what is needed for that task
Some of them keep information outside Nigeria.

# How long
- Your account and your business: until you delete them. You can do that yourself under Settings
- Customers of a business: as long as that business decides
- Safety copies: about two weeks

# How it is protected
- Encrypted connections, encrypted keys and encrypted safety copies
- Every business sees only its own data, and every person only what their role allows
If something goes wrong that puts you at risk, we tell you and the authority as the law requires.

# What you can ask
${RIGHTS("us")}

# Contact
${o.company}, ${o.contact}`;
}
