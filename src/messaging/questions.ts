/**
 * Reads a customer's message without AI. A message is only understood when EVERY word in it is known: a word Torch does not know
 * ("wedding", "yesterday", "not", a number) can change the meaning, so then a person answers.
 */
export const KINDS = ["price", "availability", "location", "hours", "payment"] as const;
export type Kind = (typeof KINDS)[number];
export type Sellable = { id: string; productId: string; product: string; option: string; price: number | null; currency: string | null; /** null: not counted in stock */ free: number | null };
export type Read = { is: "sensitive" | "person" | "greeting" | "unknown"; reason?: string } | { is: "question"; kinds: Kind[]; words: string[] };

export const plainText = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’'`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const set = (s: string) => new Set(s.split(/\s+/));

/** Always a person, in English and Pidgin. These also bring the owner in at once. */
const SENSITIVE: [RegExp, string][] = [
  [/\b(refund|refunds|refunded|money back|return my|give me back|chargeback|reverse the)\b/, "Asks about a refund"],
  [/\b(discount|discounts|last price|final price|best price|lowest|cheaper|reduce|reduction|bargain|negotiate|too (much|cost|expensive|high)|expensive|promo|coupon|bulk|wholesale|carton|cartons|dozen|e too cost|remove small|last last)\b/, "Asks about a discount or a special price"],
  [/\b(allerg\w*|pregnan\w*|breastfeed\w*|sick|sickness|illness|disease|doctor|hospital|medicine|medical|drug|drugs|dosage|side effects?|pain|painful|rash|itch\w*|swell\w*|swollen|bleed\w*|burn\w*|infection|infected|asthma|diabet\w*|blood pressure|poison\w*|vomit\w*|dizzy|fainted|safe for|unwell|injur\w*)\b/, "Mentions health"],
  [/\b(police|efcc|lawyer|court|sue|legal|report you|report una|expose|arrest|fccpc|kill|beat you|deal with you|threat\w*|fight)\b/, "Contains a threat or a legal matter"],
  [/\b(i (have |don |already )?paid|already paid|don pay|have paid|was debited|been debited|debited|double charged?|charged twice|charged me|payment (failed|not|problem|issue|pending|declined)|wrong amount|sent (the |you )?money|transfer(red)? (already|since|failed)|confirm my payment|seen? (my|the) (payment|transfer|alert)|receipt|my money)\b/, "Asks about a payment they made"],
  [/\b(complain\w*|complaint|disappoint\w*|angry|annoy\w*|terrible|horrible|worst|useless|rubbish|nonsense|scam\w*|fraud\w*|thief|thieves|(?<!\bego )ole|419|fake|damaged?|broken|spoil\w*|torn|faulty|defect\w*|wrong (item|size|colou?r|order|one)|not (working|happy|what|received|arrived|delivered)|never (received|arrived|came|see|get)|havent (received|seen|gotten)|still waiting|too long|bad (service|quality)|poor (service|quality)|my (order|package|parcel|goods|item|delivery|dress|gown|cloth|clothes)|where is my)\b/, "Is unhappy or asks about their own order"],
];
const PERSON = /\b(person|human|somebody|someone|a real|representative|customer (care|service)|manager|call me|speak (to|with)|talk (to|with)|is (this|it) a (bot|robot)|bot|robot|wan talk)\b/;

const GREET = set("hi hello hey good morning afternoon evening day dear sir ma madam bro sis boss oga aunty please pls plz kindly abeg biko thanks thank you how far una well done ok okay there");
/** Words that carry no meaning of their own in these questions. */
const FILL = set("the a an is are be na e o oh sha i we you your yours una u ur this that these those it its of for to in on at and also with me us my can could may will would do does dey de want wan need like know ask asking tell let get got una would love interested question enquiry inquiry about piece one each per now still currently today size sizes colour colours color colors option options type types item items product products shop store brand business guys by pls more details");
const FORBIDDEN_MY = /\bmy\b/;
const PATTERN: Record<Kind, RegExp> = {
  price: /\b(how much|price|prices|priced|pricing|cost|costs|elo|ego ole|wetin be the price)\b/,
  availability: /\b(available|availability|in stock|do you (still )?(have|sell|get)|you (still )?(have|dey sell)|una (still )?(get|have|dey sell)|you still get|still (dey|have|available)|have you got|is there (any|a)?|dey available|any)\b/,
  location: /\b(where (are|is|una|you|can i find you|do i find you)|address|location|located|which side|directions?)\b/,
  hours: /\b(open|opens|opened|opening|close|closes|closing|closed|hours|what time|which time|working days?)\b/,
  payment: /\b(pay|payment|payments|account (number|details|no)|bank (details|account)|pos|bank transfer|by transfer|with (a )?card)\b/,
};
const WORDS: Record<Kind, Set<string>> = {
  price: set("how much price prices priced pricing cost costs elo ego ole wetin what whats"),
  availability: set("available availability stock have sell get still dey any there got"),
  location: set("where address location located which side direction directions find office physical whats what wetin exact exactly"),
  hours: set("open opens opened opening close closes closing closed hours hour time times what whats wetin which when working days day from till until today tomorrow tonight weekend weekends weekday weekdays monday tuesday wednesday thursday friday saturday sunday mondays tuesdays wednesdays thursdays fridays saturdays sundays morning evening"),
  payment: set("pay payment payments account number details no bank pos transfer card cash how what whats wetin which method methods way ways accept take send make options"),
};

export function read(raw: string): Read {
  const t = plainText(raw), words = t ? t.split(" ") : [];
  if (!words.length) return { is: "unknown", reason: "No words to read" };
  const bad = SENSITIVE.find(([r]) => r.test(t));
  if (bad) return { is: "sensitive", reason: bad[1] };
  if (PERSON.test(t)) return { is: "person", reason: "Asks for a person" };
  if (words.every((w) => GREET.has(w))) return { is: "greeting" };
  if (words.length > 40) return { is: "unknown", reason: "Long message" };
  if (FORBIDDEN_MY.test(t)) return { is: "unknown", reason: "About something of their own" };
  const kinds = KINDS.filter((k) => PATTERN[k].test(t));
  if (!kinds.length) return { is: "unknown", reason: "Not one of the five questions" };
  const known = kinds.map((k) => WORDS[k]);
  return { is: "question", kinds, words: words.filter((w) => !GREET.has(w) && !FILL.has(w) && !known.some((k) => k.has(w))) };
}

const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** The items whose own name or option contains every remaining word. None, or too many, means a person answers. */
export function match(words: string[], items: Sellable[]): Sellable[] {
  if (!words.length) return [];
  const want = words.map(stem);
  return items.filter((i) => { const own = new Set(plainText(`${i.product} ${i.option}`).split(" ").map(stem)); return want.every((w) => own.has(w)); });
}
