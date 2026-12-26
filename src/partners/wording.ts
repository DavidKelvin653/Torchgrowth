/** Checks a text to a partner without a model: a figure or claim that no confirmed fact holds is named, and so is anything that sounds like signing. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
const WORDS: [RegExp, string][] = [
  [/\b(certified|certification|accredited|licensed|registered with|iso ?\d+|award[- ]winning|patented|official (?:partner|reseller|distributor)|authori[sz]ed (?:partner|reseller|distributor))\b/g, "a credential"],
  [/\b(hundreds|thousands|millions|tens of thousands|dozens) of\b/g, "a number of people or sales"],
  [/\b(market leader|leading|number one|largest|fastest[- ]growing|best[- ]selling)\b/g, "a claim about your position"],
];
const BINDING = /\b(?:we|i)(?:'ve| have| hereby| do| will)? (?:accept(?:ed)?|agree(?:d)? to|sign(?:ed)?|commit(?:ted)?|guarantee)\b|\bthis is (?:a )?binding\b|\bconsider (?:this|it) (?:signed|agreed|accepted)\b/;
/** "12,500", "12.5k", "₦3m" and "40%" as comparable numbers. */
export function figures(text: string): { shown: string; value: string }[] {
  const out: { shown: string; value: string }[] = [], t = text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+|\S+@\S+/g, " ");
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(%|percent\b|k\b|m\b|bn\b|thousand\b|million\b|billion\b)?/g)) {
    const n = Number(m[1]!.replace(/,/g, "")), u = m[2] ?? ""; if (!Number.isFinite(n)) continue;
    const by = /^(k|thousand)$/.test(u) ? 1e3 : /^(m|million)$/.test(u) ? 1e6 : /^(bn|billion)$/.test(u) ? 1e9 : 1;
    out.push({ shown: m[0].trim(), value: `${Math.round(n * by * 100) / 100}${/^(%|percent)$/.test(u) ? "%" : ""}` });
  }
  return out;
}
const TIME = /^\s*(?:-|to \d+ )?(?:minutes?|hours?|days?|weeks?|months?)\b/;
export function problemsIn(text: string, allowed: string[]): string[] {
  const known = new Set(allowed.flatMap((a) => figures(a).map((f) => f.value))), base = plain(allowed.join("\n")), t = plain(text), out: string[] = [];
  let from = 0;
  for (const f of figures(text)) {
    const low = text.normalize("NFKC").toLowerCase(), at = low.indexOf(f.shown, from); if (at >= 0) from = at + f.shown.length;
    // A meeting of 20 minutes or a list of 1, 2, 3 says nothing about the business. "5 million" and "40%" do.
    const small = /^\d$/.test(f.value), time = at >= 0 && TIME.test(low.slice(at + f.shown.length)) && Number(f.value) <= 60;
    if (!known.has(f.value) && !small && !time) out.push(`"${f.shown}" is not in a confirmed fact`);
  }
  for (const [re, what] of WORDS) for (const m of t.matchAll(re)) if (!base.includes(m[0])) out.push(`"${m[0]}" is ${what} that no confirmed fact holds`);
  const b = BINDING.exec(t); if (b) out.push(`"${b[0]}" sounds like accepting an agreement. You sign agreements yourself, outside Torch`);
  return [...new Set(out)].slice(0, 12);
}
