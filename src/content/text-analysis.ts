/** Deterministic, dependency-free text analysis used by bots (no AI calls, no cost). */
const STOP = new Set(("a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just let me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves " +
  "new video videos official full episode part shorts short live today day vs how-to get got make made one two first best top ft feat").split(/\s+/));

export function tokenize(s: string): string[] {
  return s.toLowerCase().normalize("NFKC").replace(/https?:\/\/\S+/g, " ").replace(/[#@]/g, " ").split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, "")).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

/** Unigram + bigram keyword scores, weighted per document (e.g. by log views). */
export function keywords(docs: { text: string; weight?: number }[], top = 25) {
  const score = new Map<string, { score: number; docs: number }>();
  for (const d of docs) {
    const toks = tokenize(d.text);
    const seen = new Set<string>();
    for (let i = 0; i < toks.length; i++) {
      const grams = [toks[i]!, ...(i + 1 < toks.length ? [`${toks[i]} ${toks[i + 1]}`] : [])];
      for (const g of grams) {
        if (seen.has(g)) continue;
        seen.add(g);
        const cur = score.get(g) ?? { score: 0, docs: 0 };
        cur.score += (d.weight ?? 1) * (g.includes(" ") ? 1.5 : 1);
        cur.docs++;
        score.set(g, cur);
      }
    }
  }
  return [...score.entries()].filter(([, v]) => v.docs >= 2).map(([term, v]) => ({ term, score: Math.round(v.score * 100) / 100, docs: v.docs }))
    .sort((a, b) => b.score - a.score).slice(0, top);
}

const POS = new Set("love great thanks thank helpful amazing excellent useful good clear brilliant insightful awesome valuable best learned learnt wow".split(" "));
const NEG = new Set("bad scam fake wrong useless boring confusing hate worst misleading disappointed poor terrible spam waste".split(" "));

export function sentiment(text: string): "positive" | "negative" | "neutral" {
  const t = text.toLowerCase().split(/[^\p{L}]+/u);
  let s = 0;
  for (const w of t) s += POS.has(w) ? 1 : NEG.has(w) ? -1 : 0;
  return s > 0 ? "positive" : s < 0 ? "negative" : "neutral";
}

export const isQuestion = (text: string) => /\?\s*$|\?(\s|$)|^(how|what|where|when|why|can|could|do|does|is|are|which|who)\b/i.test(text.trim());
