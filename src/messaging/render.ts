import { AppError } from "@/lib/errors";

/** Template variables available for personalisation. Unknown variables are refused when a template is saved. */
export const VARIABLES = ["first_name", "name", "company", "brand", "invoice", "amount", "due", "link", "order", "booking", "when"] as const;
/** These have a value only in invoice messages, so a template that uses them cannot be sent to an audience. */
export const INVOICE_VARIABLES = ["invoice", "amount", "due", "link", "order", "booking", "when"];
const RX = /\{\{\s*([a-z_]+)(?:\|([^}]{0,40}))?\s*\}\}/g;

export function templateVariables(body: string, subject = ""): string[] {
  const found: string[] = [];
  for (const m of `${subject}\n${body}`.matchAll(RX)) {
    if (!(VARIABLES as readonly string[]).includes(m[1]!)) throw new AppError("UNKNOWN_VARIABLE", `Unknown variable {{${m[1]}}}. Use: ${VARIABLES.join(", ")}`, 422);
    if (!found.includes(m[1]!)) found.push(m[1]!);
  }
  return found;
}

export type Recipient = { name: string | null; company: string | null };
export function values(r: Recipient, brand: string): Record<string, string> {
  return { first_name: (r.name ?? "").trim().split(/\s+/)[0] ?? "", name: r.name ?? "", company: r.company ?? "", brand };
}
export const fill = (text: string, v: Record<string, string>) => text.replace(RX, (_m, k: string, fb?: string) => v[k] || fb || "");

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const URL_RX = /https?:\/\/[^\s<>"')]+/g;

/** Email body: text + HTML with tracked links (click tracking only; no open-tracking pixel) and a compliant footer. */
export function renderEmail(i: { body: string; subject: string; values: Record<string, string>; base: string; token: string; marketing: boolean; brand: string; postalAddress: string | null; consentSource: string | null }) {
  const text0 = fill(i.body, i.values).trim();
  const links = [...new Set(text0.match(URL_RX) ?? [])].slice(0, 20);
  const tracked = (u: string) => `${i.base}/m/${i.token}/${links.indexOf(u)}`;
  const unsub = `${i.base}/u/${i.token}`;
  const footerText = [i.marketing ? `You receive this because ${i.consentSource ? `you subscribed (${i.consentSource})` : "you subscribed"}. Unsubscribe: ${unsub}` : null, `${i.brand}${i.postalAddress ? `, ${i.postalAddress}` : ""}`].filter(Boolean).join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px;margin:auto">${esc(text0).replace(URL_RX, (u) => `<a href="${esc(tracked(u.replace(/&amp;/g, "&")))}">${u}</a>`).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("")}<hr style="border:0;border-top:1px solid #ddd"><p style="font-size:12px;color:#666">${esc(footerText).replace(/\n/g, "<br>").replace(esc(unsub), `<a href="${esc(unsub)}">Unsubscribe</a>`)}</p></body></html>`;
  const text = `${text0.replace(URL_RX, (u) => tracked(u))}\n\n--\n${footerText}`;
  const headers: Record<string, string> = i.marketing ? { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {};
  return { subject: fill(i.subject, i.values).slice(0, 150), text, html, headers, links };
}

/** WhatsApp template: named variables become positional {{1}}… parameters in declaration order. */
export function renderWhatsApp(body: string, vars: string[], v: Record<string, string>) {
  return { text: fill(body, v), params: vars.map((k) => v[k] || "there") };
}
export function toPositional(body: string, vars: string[]) {
  return body.replace(RX, (_m, k: string) => `{{${vars.indexOf(k) + 1}}}`);
}
