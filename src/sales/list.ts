import { itemOf, MAX_ROWS, tableOf } from "@/lib/intake";
import { plainText } from "@/messaging/questions";
import type { Field, Settings } from "./presets";
import { readWish } from "./read";

/**
 * Reads a whole list of items with the details this business saves. No AI and no guessing: a value that does not clearly fit its
 * detail is left empty and shown with the original, and a column nobody recognises is asked about once. Runs in the browser.
 */
export type Availability = "available" | "reserved" | "sold";
export type ListRow = { name: string; option: string; price: number | null; /** The currency written beside the price, if any. */ currency: string | null; quantity: number | null; availability: Availability | null; details: Record<string, string>; line: string; notes: string[] };
export type Column = { at: number; head: string; sample: string; numbers: boolean };
export type Read = { rows: ListRow[]; /** Columns that no detail matches. */ unknown: Column[] };
/** What to do with a column: a detail's key, or "" to leave it out. */
export type Use = Record<number, string>;

const HEAD = {
  name: /^(name|item|items|product|products|product name|item name|description|style|service|title|model name)$/, option: /^(option|size|colour|color|variant|variation)$/,
  price: /^((selling|unit|sale|asking|list|total) )?(price|amount|cost|rate|fee|rent)( (ngn|n|naira|usd|ghs|kes|zar|per \w+|a year|yearly|monthly))?$/, quantity: /^(qty|quantity|stock|in stock|on hand|how many|units|how many left)$/, status: /^(status|availability|available)$/,
};
const PLACE = /^(location|area|address|neighbourhood|neighborhood|city|town|where|district)$/, NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const SIGN: [RegExp, string][] = [[/₦|\bngn\b|\bnaira\b|\bn(?=\s?\d)/i, "NGN"], [/gh₵|₵|\bghs\b|\bcedis?\b/i, "GHS"], [/\bksh\b|\bkes\b/i, "KES"], [/\bzar\b|\brand\b|\bR(?=\s?\d)/, "ZAR"], [/\$|\busd\b|\bdollars?\b/i, "USD"]];
const signOf = (s: string) => SIGN.find(([r]) => r.test(s))?.[1] ?? null;

/** The detail a column belongs to: the same words, or one clearly inside the other ("Make" and "Make and model"). */
function fieldOf(head: string, fields: Field[]): Field | null {
  const w = (s: string) => plainText(s).split(" ").filter((x) => x && !["of", "and", "or", "the", "no", "number", "in"].includes(x)).map((x) => x.replace(/(?<=\w{3})s$/, "")), h = w(head); if (!h.length) return null;
  const names = (f: Field) => [f.label, f.key.replace(/_/g, " "), ...f.words].map(w).filter((x) => x.length), all = (a: string[], b: string[]) => a.every((x) => b.includes(x));
  const same = fields.filter((f) => names(f).some((n) => n.length === h.length && all(n, h))), near = same.length ? same : fields.filter((f) => names(f).some((n) => all(h, n) || all(n, h)));
  if (near.length === 1) return near[0]!;
  return PLACE.test(plainText(head)) ? fields.find((f) => f.place) ?? null : null;
}
/** One cell for one detail. `note` says why it was left empty. */
export function cellOf(f: Field, raw: string): { v: string; note?: string } {
  const t = raw.trim(); if (!t || /^(-|–|n\/?a|nil|none|\?)$/i.test(t)) return { v: "" };
  const no = (why: string) => ({ v: "", note: `${f.label}: “${t.slice(0, 40)}” ${why}` });
  if (f.type === "text") return { v: t.slice(0, 200) };
  if (f.type === "choice") {
    const p = plainText(t), hit = (l: string) => f.options.filter((o) => [o.v, ...o.words].some((x) => (l === "same" ? plainText(x) === p : ` ${p} `.includes(` ${plainText(x)} `)))), l = hit("same").length ? hit("same") : hit("inside");
    return l.length === 1 ? { v: l[0]!.v } : no("is not one of your choices");
  }
  const word = NUM.indexOf(plainText(t).split(" ")[0]!), found = [...t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").matchAll(/\d+(?:\.\d+)?\s*k?\b/gi)].map((m) => parseFloat(m[0]) * (/k$/i.test(m[0]) ? 1000 : 1));
  const n = found.length === 1 ? found[0]! : !found.length && word >= 0 ? word : null;
  if (n === null || /^-\s*\d/.test(t)) return no("is not one clear number");
  if (f.type === "year" && (!Number.isInteger(n) || n < 1900 || n > 2100)) return no("is not a year");
  return { v: String(n) };
}
export function statusOf(raw: string): Availability | null {
  const t = plainText(raw); if (!t) return null;
  if (/\bnot (sold|taken|available|let|rented)\b/.test(t)) return /\bnot available\b/.test(t) ? "sold" : "available";
  return /\b(sold|let|rented|taken|gone|unavailable|out|no)\b/.test(t) && !/\b(to let|for rent)\b/.test(t) ? "sold" : /\b(reserved|pending|booked|held|hold|under offer|deposit)\b/.test(t) ? "reserved" : /\b(available|vacant|open|free|yes|active|to let|for (rent|sale)|in stock)\b/.test(t) ? "available" : null;
}
const priceOf = (cell: string) => { const s = cell.trim(); if (!s) return null; const i = itemOf(`cost ${/[a-z$₵₦#]/i.test(s) ? s : `₦${s}`}`); return i?.price ?? null; };
const low = (price: number | null, currency: string | null) => (price !== null && price < 100_00 && currency !== "USD" ? ["This price looks very low"] : []);

/** `text` comes from a paste, a CSV file or the first sheet of an Excel file. */
export function readList(text: string, s: Settings, use: Use = {}): Read {
  const t = tableOf(text), own = [s.item, s.items].map(plainText), kinds = (row: string[]) => row.map((h) => { const p = plainText(h); return { p, name: HEAD.name.test(p) || own.some((o) => p === o || p === `${o} name`), price: HEAD.price.test(p), quantity: HEAD.quantity.test(p), status: HEAD.status.test(p), field: fieldOf(h, s.fields) }; });
  // Many lists have a title above the column names.
  const top = t ? t.slice(0, 10).findIndex((r) => { const k = kinds(r); return k.some((x) => x.price) && k.some((x) => x.name || x.field); }) : -1;
  if (t && top >= 0) return readTable(t[top]!, kinds(t[top]!), t.slice(top + 1, top + 1 + MAX_ROWS), s, use);
  const lines = t && text.includes("\t") ? t.map((r) => r.filter(Boolean).join(" - ")) : text.split(/\r?\n/);
  return { rows: lines.flatMap((l) => lineOf(l, s) ?? []).slice(0, MAX_ROWS), unknown: [] };
}
function readTable(head: string[], k: { p: string; name: boolean; price: boolean; quantity: boolean; status: boolean; field: Field | null }[], body: string[][], s: Settings, use: Use): Read {
  const price = k.findIndex((x) => x.price), named = k.flatMap((x, i) => (x.name && i !== price ? [i] : [])), name = named.find((i) => !k[i]!.field) ?? named[0] ?? -1, quantity = k.findIndex((x, i) => x.quantity && i !== price && !x.field), status = k.findIndex((x, i) => x.status && i !== price && i !== name && i !== quantity), taken = new Set([price, name, quantity, status].filter((i) => i >= 0));
  // Where customers order in the chat, a name that repeats is one item in several sizes or colours, with its own stock.
  const names = body.map((r) => plainText(r[name] ?? "")).filter(Boolean), grouped = s.orders && name >= 0 && new Set(names).size < names.length;
  const options = grouped ? k.flatMap((x, i) => (HEAD.option.test(x.p) && !taken.has(i) && use[i] === undefined ? [i] : [])) : []; options.forEach((i) => taken.add(i));
  const cols = head.flatMap((_h, i) => { if (taken.has(i)) return []; const f = use[i] !== undefined ? s.fields.find((x) => x.key === use[i]) : k[i]!.field; return f ? [{ i, f }] : []; });
  // Two columns may share a text detail ("Make", "Model"). For anything else the first one counts.
  const mine = cols.filter((c, n) => c.f.type === "text" || cols.findIndex((x) => x.f === c.f) === n);
  const unknown = head.flatMap((h, i): Column[] => { const cells = body.map((r) => (r[i] ?? "").trim()).filter(Boolean); return taken.has(i) || use[i] !== undefined || mine.some((c) => c.i === i) || !cells.length || !h.trim() ? [] : [{ at: i, head: h.trim().slice(0, 40), sample: cells[0]!.slice(0, 40), numbers: cells.every((c) => /^[\d,.]+$/.test(c)) }]; });
  const rows = body.flatMap((r): ListRow[] => {
    const details: Record<string, string> = {}, notes: string[] = [];
    for (const { i, f } of mine) { const c = cellOf(f, r[i] ?? ""); if (c.note) notes.push(c.note); if (c.v) details[f.key] = f.type === "text" && details[f.key] ? `${details[f.key]} ${c.v}`.slice(0, 200) : c.v; }
    const raw = r[price] ?? "", given = name >= 0 ? (r[name] ?? "").replace(/\s+/g, " ").trim() : "", cost = priceOf(raw); if (!given && (name >= 0 ? cost === null : !Object.keys(details).length)) return [];
    const count = (r[quantity] ?? "").replace(/,/g, "").replace(/\.0+$/, "").trim(), okCount = !count || /^\d{1,6}$/.test(count), st = (r[status] ?? "").trim(), availability = statusOf(st);
    const made = given || s.fields.filter((f) => details[f.key]).slice(0, 4).map((f) => (f.type === "number" && f.words[0] ? `${details[f.key]} ${f.words[0]}` : details[f.key])).join(", ");
    if (!okCount) notes.push(`How many: “${count.slice(0, 20)}” is not a number`); if (st && !availability) notes.push(`Status: “${st.slice(0, 40)}” was not understood. Is it still available?`);
    const currency = signOf(raw) ?? signOf(head[price]!);
    return [{ name: made.slice(0, 160), option: options.map((i) => r[i] ?? "").filter(Boolean).join(", ").slice(0, 80), price: cost, currency, quantity: count && okCount ? Number(count) : null, availability, details, line: r.filter(Boolean).join(", ").slice(0, 200), notes: [...(cost === null ? ["No clear price"] : low(cost, currency)), ...notes] }];
  });
  return { rows, unknown };
}
/** "3 bedroom flat in Lekki Phase 1, ₦4.5m". The person checks what was read. */
function lineOf(line: string, s: Settings): ListRow | null {
  // A year, or "500 guests", is not a price. The figures are covered while the price is read, and put back afterwards.
  const kept: string[] = [], cover = (m: string) => { kept.push(m); return "\uE000".repeat(m.length); }; let masked = line;
  if (s.fields.some((f) => f.type === "year")) masked = masked.replace(/(?<![₦$\d,.])\b(19[89]\d|20[0-4]\d)\b(?![,.]?\d|\s?(?:k|m|naira)\b)/gi, cover);
  const units = s.fields.filter((f) => f.type === "number").flatMap((f) => f.words).map((w) => w.replace(/[^a-z ]/gi, "")).filter(Boolean);
  if (units.length) masked = masked.replace(new RegExp(`\\d[\\d,]*(?=\\s*(?:${units.join("|")})s?\\b)`, "gi"), cover);
  // Put back in reading order: each covered stretch is as long as what it hides.
  const spots = [...masked.matchAll(/\uE000+/g)].map((m) => line.slice(m.index, m.index + m[0].length)), back = (x: string, from = 0) => { let n = from; return x.replace(/\uE000+/g, () => spots[n++] ?? ""); };
  const i = itemOf(masked); if (!i) return null;
  const skipped = (masked.slice(0, Math.max(0, masked.indexOf(i.name))).match(/\uE000+/g) ?? []).length, wish = readWish(line, s, {}), details: Record<string, string> = {};
  for (const f of s.fields) { const v = wish?.want[f.key]; if (v?.length === 1 && f.type !== "text") details[f.key] = String(v[0]); }
  const place = s.fields.find((f) => f.place), at = place && /\b(?:in|at|around|near)\s+(\p{L}[^,;:|()₦$–]*?)(?=\s+-\s|\s*[,;:|()₦$–]|\s+(?:N\s?)?(?:\d[\d,.]{3,}|\d[\d.]*\s?(?:k|m|million|naira)\b)|\s*$)/iu.exec(line); if (place && at) details[place.key] = at[1]!.trim().slice(0, 200);
  const currency = signOf(line);
  return { name: back(i.name, skipped).slice(0, 160), option: "", price: i.price, currency, quantity: i.quantity, availability: null, details, line: line.trim().slice(0, 200), notes: [...(i.check ? [i.check] : low(i.price, currency))] };
}
/** An empty list to fill in, with this business's own columns. */
export const exampleList = (s: Settings) => `${["Name", "Price", ...s.fields.map((f) => f.label), ...(s.orders ? ["Quantity"] : []), "Status"].map((x) => (/[",]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(",")}\r\n`;
