import { match, plainText, read, type Sellable } from "./questions";

/**
 * Reads an order without AI. Like the plain questions, a message only counts when every word in it is known: each part must name
 * exactly one item. Anything else ("for my sister's wedding", "not the red one") is left for the AI, if allowed, or a person.
 */
const set = (s: string) => new Set(s.split(/\s+/));
const WANT = /\b(i want|i need|i wan|i would like|id like|i will take|ill take|i go take|i dey take|give me|send me|order|buy|reserve|keep .* for me)\b/;
const EMPTY = set("hi hello hey good morning afternoon evening day dear sir ma madam bro sis boss oga aunty please pls plz kindly abeg biko thanks thank you i we want wan need would like id will ill take go dey give send me us to order buy get reserve keep for the of also with in size sizes colour color piece pieces pcs pc unit units just only make it be oh o sha na now today");
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };
const YES = /^(yes|yes please|yes o|yep|yeah|ok|okay|ok thanks|okay thanks|correct|yes correct|confirmed|confirm|i confirm|yes i confirm|yes confirm|its correct|it is correct|go ahead|yes go ahead|perfect)$/;
export const isYes = (text: string) => YES.test(plainText(text));

export type Wanted = { item: Sellable; quantity: number };
export function readOrder(raw: string, items: Sellable[]): Wanted[] | null {
  const t = plainText(raw);
  if (!t || t.split(" ").length > 40 || raw.includes("?") || !WANT.test(t) || ["sensitive", "person"].includes(read(raw).is)) return null;
  const out: Wanted[] = [];
  for (const part of raw.split(/[\n,;&+.]|\band\b/i)) {
    const words = plainText(part).replace(/\b(\d{1,3}) ?x\b|\bx ?(\d{1,3})\b/g, " $1$2 ").split(/\s+/).filter(Boolean), rest: string[] = [];
    let n: number | null = null;
    for (const [k, w] of words.entries()) {
      const v = /^\d{1,3}$/.test(w) ? Number(w) : NUMBER[w];
      if (v !== undefined && !["size", "sizes"].includes(words[k - 1] ?? "")) { if (n !== null) return null; n = v; } else rest.push(w);
    }
    const names = rest.filter((w) => !EMPTY.has(w));
    if (!names.length) { if (n === null || (n === 1 && !/\d|one/.test(part))) continue; return null; }
    const found = match(names, items);
    if (found.length !== 1 || (n !== null && n < 1)) return null;
    const had = out.find((x) => x.item.id === found[0]!.id);
    if (had) had.quantity += n ?? 1; else out.push({ item: found[0]!, quantity: n ?? 1 });
  }
  return out.length ? out : null;
}
