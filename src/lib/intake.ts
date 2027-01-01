/**
 * Reads what people already have (a pasted price list, a spreadsheet, phone contacts) into rows they check before saving.
 * No AI and no guessing: a line that can be read in two ways is left for the person, with the original beside it.
 * Runs in the browser, so a file is never uploaded. Only the checked rows are sent.
 */
import { readBirthdays } from "./month-day";

export type Item = { name: string; option: string; price: number | null; quantity: number | null; line: string; check: string | null };
export type Person = { name: string; phone: string | null; email: string | null; birthday?: string | null; line: string; check: string | null };
export const DIAL: Record<string, string> = { NGN: "234", GHS: "233", KES: "254", ZAR: "27", USD: "1" };
export const MAX_ROWS = 1000;

/** To the international form. Null when it is not clearly a phone number. */
export function phoneOf(raw: string, currency: string): string | null {
  const d = DIAL[currency] ?? "234", t = raw.trim().replace(/^\+?0{2}(?=[1-9])/, "+").replace(/[^\d+]/g, "");
  let n: string;
  if (t.startsWith("+")) n = t.slice(1); else if (t.startsWith("0")) n = d + t.slice(1); else if (t.startsWith(d) && t.length >= d.length + 8) n = t; else if (d === "234" && /^[789]\d{9}$/.test(t)) n = d + t; else return null;
  if (n.startsWith(`${d}0`)) n = d + n.slice(d.length + 1);
  if (d === "234" && n.startsWith("234") && n.length !== 13) return null;
  return /^[1-9]\d{7,14}$/.test(n) ? `+${n}` : null;
}

/** Rows and cells, with quotes. Null when the text is not a table. */
export function tableOf(text: string): string[][] | null {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? "", sep = ["\t", ";", ","].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]!;
  if (sep[1] < 2) return null;
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; } else if (ch === sep[0]) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; } else if (ch !== "\r") cell += ch;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

const AMOUNT = /(₦|NGN|GH₵|GHS|₵|KSh|KES|USD|\$|#|\bN(?=\s?\d)|\bR(?=\s?\d))?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s*(k|million|mil|m|naira|cedis|cedi|\/=)?(?![A-Za-z0-9])/gi;
type Found = { minor: number; signed: boolean; at: number; end: number };
function amounts(line: string): Found[] {
  const out: Found[] = [];
  for (const m of line.matchAll(AMOUNT)) {
    // Part of a longer word or number, such as A4 or 1.234.567.
    if (/[\w.,]/.test(line[m.index + m[0].length - m[0].trimStart().length - 1] ?? "") && !m[1]) continue;
    const unit = (m[4] ?? "").toLowerCase(), digits = m[2]!.replace(/,/g, "");
    if (digits.length > 9) continue; // a phone number
    const value = Math.round(Number(digits + (m[3] ?? "")) * (unit === "k" ? 1000 : ["m", "mil", "million"].includes(unit) ? 1_000_000 : 1) * 100), signed = Boolean(m[1] || unit);
    if (value > 0 && (signed || value >= 100_00)) out.push({ minor: value, signed, at: m.index, end: m.index + m[0].length });
  }
  return out;
}
const priceCell = (s: string) => { const a = amounts(s.includes("₦") || /[a-z$₵#]/i.test(s) ? s : `₦${s.trim()}`); return a.length === 1 ? a[0]!.minor : null; };
const tidy = (s: string) => s.replace(/^[\s\-–—•*●▪✅👉·:.,=]+|[\s\-–—•*:.,=@(]+$/gu, "").replace(/^\d{1,2}[.)]\s+/, "").replace(/\s+/g, " ").trim();

export function itemOf(line: string): Item | null {
  const text = line.trim();
  if (!text || /:$/.test(text) || !/\p{L}/u.test(text)) return null;
  const q = /(?:\bx\s?(\d{1,5})\b|\b(\d{1,5})\s?(?:pcs|pieces|pc|left|in stock|available|units?)\b)/i.exec(text), rest = q ? text.replace(q[0], " ".repeat(q[0].length)) : text;
  const all = amounts(rest), signed = all.filter((a) => a.signed), use = signed.length ? signed : all, range = use.length === 1 && /\d\s?[kKmM]?\s?(?:-|–|to)\s?$/.test(rest.slice(0, use[0]!.at)) && !/\s-\s$/.test(rest.slice(0, use[0]!.at));
  const p = use.length === 1 && !range ? use[0]! : null, name = tidy(p ? rest.slice(0, p.at) : use.length ? rest.slice(0, use[0]!.at) : rest) || tidy(p ? rest.slice(p.end) : rest);
  if (!name) return null;
  return { name: name.slice(0, 160), option: "", price: p?.minor ?? null, quantity: q ? Number(q[1] ?? q[2]) : null, line: text.slice(0, 200), check: p ? null : use.length ? "More than one price, so write the right one" : "No price found" };
}
const HEAD = { name: /^(name|item|items|product|products|product name|item name|description|style|service|title)$/i, option: /^(option|size|colour|color|variant|variation|type)$/i, price: /^(price|selling price|unit price|amount|sale price|rate|price \(.*\)|price .{1,5})$/i, quantity: /^(qty|quantity|stock|in stock|left|available|on hand|how many|units)$/i };
export function readItems(text: string): Item[] {
  const t = tableOf(text), head = t?.[0]?.map((h) => h.trim()) ?? [], col = (re: RegExp) => head.findIndex((h) => re.test(h));
  if (t && col(HEAD.name) >= 0 && col(HEAD.price) >= 0) {
    const [n, o, p, k] = [col(HEAD.name), head.flatMap((h, i) => (HEAD.option.test(h) ? [i] : [])), col(HEAD.price), col(HEAD.quantity)];
    return t.slice(1).flatMap((r) => {
      const name = (r[n] ?? "").trim(); if (!name) return [];
      const price = priceCell(r[p] ?? ""), count = k >= 0 ? (r[k] ?? "").replace(/,/g, "").replace(/\.0+$/, "") : "", bad = Boolean(count) && !/^\d{1,6}$/.test(count);
      return [{ name: name.slice(0, 160), option: o.map((i) => r[i] ?? "").filter(Boolean).join(", ").slice(0, 80), price, quantity: count && !bad ? Number(count) : null, line: r.filter(Boolean).join(", ").slice(0, 200), check: price === null ? "No clear price" : bad ? "Check how many you have" : null }];
    }).slice(0, MAX_ROWS);
  }
  const cells = t && text.includes("\t") ? t.map((r) => r.filter(Boolean).join(" - ")) : text.split(/\r?\n/).map((l) => (/^".*"/.test(l.trim()) ? l.replace(/","/g, " - ").replace(/"/g, "") : l));
  return cells.flatMap((l) => itemOf(l) ?? []).slice(0, MAX_ROWS);
}

const EMAIL = /[^\s<>,;:"]+@[^\s<>,;:"]+\.[a-z]{2,}/i;
const person = (name: string, phone: string, email: string, line: string, currency: string, birthday: string | null = null): Person | null => {
  const p = phone.trim() ? phoneOf(phone.split(":::")[0]!, currency) : null, e = EMAIL.exec(email)?.[0].toLowerCase() ?? null;
  if (!name.trim() && !p && !e) return null;
  return { name: name.replace(/\s+/g, " ").trim().slice(0, 120), phone: p, email: e, ...(birthday ? { birthday } : {}), line: line.slice(0, 200), check: p || e ? null : phone.trim() ? "The phone number is not complete" : "No phone number or email" };
};
const qp = (s: string) => { try { return decodeURIComponent(s.replace(/=([0-9A-F]{2})/gi, "%$1")); } catch { return s; } };
export function readPeople(text: string, currency: string): Person[] {
  const same = new Set<string>(), once = (l: (Person | null)[]) => l.filter((p): p is Person => { if (!p) return false; const k = p.phone ?? p.email; if (k && same.has(k)) return false; if (k) same.add(k); return true; }).slice(0, MAX_ROWS);
  if (/BEGIN:VCARD/i.test(text)) return once(text.replace(/=\r?\n(?=[^\r\n])/g, "").replace(/\r?\n[ \t]/g, "").split(/BEGIN:VCARD/i).slice(1).map((card) => {
    const get = (k: string) => { const m = new RegExp(`^(?:item\\d+\\.)?${k}((?:;[^:\\n]*)?):(.*)$`, "im").exec(card); return m ? (/QUOTED-PRINTABLE/i.test(m[1]!) ? qp(m[2]!) : m[2]!).trim().replace(/\\([,;])/g, "$1") : ""; };
    const name = get("FN") || get("N").split(";").slice(0, 2).reverse().join(" "); return person(name, get("TEL").replace(/^tel:/i, ""), get("EMAIL"), name, currency, readBirthdays([get("BDAY")])[0]);
  }));
  const t = tableOf(text), head = t?.[0]?.map((h) => h.toLowerCase()) ?? [], col = (...res: RegExp[]) => { for (const re of res) { const i = head.findIndex((h) => re.test(h)); if (i >= 0) return i; } return -1; };
  const phone = col(/^phone.*value/, /whatsapp/, /^(phone|mobile|tel|telephone|number|contact)/), email = col(/^e-?mail.*value/, /^e-?mail/);
  if (t && (phone >= 0 || email >= 0)) {
    const born = col(/^(birth ?day|birth ?date|date of birth|dob|bday)\b/), days = readBirthdays(t.slice(1).map((r) => r[born] ?? "")), full = col(/^(full |customer )?name$/, /^customer$/), a = col(/^first/), b = col(/^(last|sur)/);
    return once(t.slice(1).map((r, i) => person(full >= 0 && r[full] ? r[full]! : [r[a], r[b]].filter(Boolean).join(" "), r[phone] ?? "", r[email] ?? "", r.filter(Boolean).join(", "), currency, days[i])));
  }
  return once(text.split(/\r?\n/).filter((l) => l.trim()).map((l) => {
    const e = EMAIL.exec(l)?.[0] ?? "", rest = l.replace(e, " "), n = /\+?\d[\d\s().-]{6,}\d/.exec(rest)?.[0] ?? "";
    return person(tidy(rest.replace(n, " ").replace(/[,;\t|]+/g, " ")), n, e, l.trim(), currency);
  }));
}

// ---- Excel ------------------------------------------------------------------------------------------
const xml = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const LIMIT = 20 * 1024 * 1024;
async function unpack(data: Uint8Array<ArrayBuffer>, method: number): Promise<string> {
  if (method === 0) return new TextDecoder().decode(data);
  const r = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), dec = new TextDecoder(); let out = "", size = 0;
  for (;;) { const { done, value } = await r.read(); if (done) return out + dec.decode(); size += value.length; if (size > LIMIT) { await r.cancel(); throw new Error("This file is too large"); } out += dec.decode(value, { stream: true }); }
}
/** The first sheet of an .xlsx file as tab-separated text. */
export async function readXlsx(buf: ArrayBuffer): Promise<string> {
  const bad = () => new Error("This Excel file could not be read. Save it as CSV and try again."), v = new DataView(buf), bytes = new Uint8Array(buf);
  let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const files = new Map<string, { at: number; size: number; method: number }>();
  for (let i = 0, p = v.getUint32(e + 16, true); i < v.getUint16(e + 10, true) && p + 46 <= buf.byteLength; i++) {
    const n = v.getUint16(p + 28, true); files.set(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + n)), { at: v.getUint32(p + 42, true), size: v.getUint32(p + 20, true), method: v.getUint16(p + 10, true) });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const read = async (name: string) => { const f = files.get(name); if (!f) return null; const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true); return unpack(bytes.slice(s, s + f.size), f.method); };
  const sheet = [...files.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  if (!sheet) throw bad();
  const shared = [...((await read("xl/sharedStrings.xml")) ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => xml(m[1]!)), body = (await read(sheet))!;
  return [...body.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, MAX_ROWS + 1).map((r) => {
    const cells: string[] = [];
    for (const m of r[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]{1,3})\d+"/.exec(m[1]!)?.[1], i = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length, val = /<v>([\s\S]*?)<\/v>/.exec(m[2] ?? "")?.[1];
      if (i < 200) cells[i] = (/\bt="s"/.test(m[1]!) ? shared[Number(val)] ?? "" : /\bt="inlineStr"/.test(m[1]!) ? xml(m[2] ?? "") : xml(val ?? "")).replace(/[\t\r\n]+/g, " ");
    }
    return Array.from(cells, (c) => c ?? "").join("\t");
  }).join("\n");
}
export async function readFile(f: File): Promise<string> {
  if (f.size > 5 * 1024 * 1024) throw new Error("Choose a file under 5 MB");
  if (/\.xls$/i.test(f.name)) throw new Error("This is an old Excel file. Save it as .xlsx or CSV and try again.");
  return /\.xlsx$/i.test(f.name) ? readXlsx(await f.arrayBuffer()) : f.text();
}
