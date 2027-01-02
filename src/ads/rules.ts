import { checkCaption } from "@/content/validate";

/** Fixed rules of the ads manager: what may be approved, when Torch stops an ad by itself, and what the numbers say. No model, no cost. */
export const GOALS = { messages: "WhatsApp chats", visits: "Visits to my website", reach: "More people know us", post: "Push a post I published" } as const;
export type Goal = keyof typeof GOALS;
export const RESULT: Record<Goal, [one: string, many: string]> = { messages: ["chat", "chats"], visits: ["visit", "visits"], reach: ["person reached", "people reached"], post: ["reaction", "reactions"] };
export const PLATFORMS = ["Facebook and Instagram", "TikTok", "Google", "YouTube", "LinkedIn", "X", "Snapchat", "Radio, print or outdoor", "Other"] as const;
export const SPECIAL = { none: "None of these", HOUSING: "Homes, land or rent", EMPLOYMENT: "Jobs", FINANCIAL_PRODUCTS_SERVICES: "Loans, credit, insurance or investing", refused: "Politics, elections or gambling" } as const;
export type Special = keyof typeof SPECIAL | "unknown";
export type Audience = { key: string; name: string; countries: string[]; places: { key: string; name: string; type: string }[]; ageMin: number; ageMax: number; gender: "all" | "women" | "men"; /** Notes of the owner. They guide people, and are not sent to Meta. */ interests?: string[]; exclusions?: string[] };
export type Guards = { noResult: boolean; weakAd: boolean; maxCost: number | null };
export type Item = { id: string; label: string; headline: string; body: string; asset_id: string | null; post_ref: string | null; on_air: boolean; off_why: string | null; review: string | null; review_why: string | null };
export type State = "draft" | "ready" | "launching" | "running" | "paused" | "ended" | "failed";
export type Campaign = { id: string; name: string; channel: "meta" | "manual" | "practice"; platform: string; goal: Goal; product_id: string | null; connection_id: string | null; page_id: string | null; currency: string; total: string; starts_on: string; ends_on: string; url: string | null; link_id: string | null; audiences: Audience[]; special: Special; guards: Guards; state: State; approved_hash: string | null; approved_at: string | null; external_id: string | null; attempt: number; stop_pending: boolean; problem: string | null; synced_at: string | null };
export type Day = { item_id: string | null; audience: string; day: string; spend: string | number; impressions: number | null; reach: number | null; clicks: number | null; results: number | null };
export const STATE: Record<State, string> = { draft: "Draft", ready: "Approved, not placed yet", launching: "Starting", running: "Running", paused: "Paused", ended: "Ended", failed: "Did not start" };

export const days = (c: { starts_on: string; ends_on: string }) => Math.round((Date.parse(c.ends_on) - Date.parse(c.starts_on)) / 864e5) + 1;
/** Platforms count in the smallest unit of a currency. These have none, see Meta's list of currencies. */
const WHOLE = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
export const minor = (amount: number | string, currency: string) => Math.round(Number(amount) * (WHOLE.has(currency) ? 1 : 100));
export const major = (units: number | string, currency: string) => Number(units) / (WHOLE.has(currency) ? 1 : 100);

const MONEY = /(?:₦|NGN|N(?=\d)|\$|USD|£|GBP|€|EUR|GH₵|GHS|KSh|KES|R(?=\d)|ZAR)\s?(\d[\d,. ]*\d|\d)\s?([km])?\b/gi;
/** Prices that a text names, as plain numbers. */
export const prices = (t: string) => [...t.matchAll(MONEY)].map((m) => Number(m[1]!.replace(/[ ,]/g, "")) * (m[2]?.toLowerCase() === "k" ? 1e3 : m[2]?.toLowerCase() === "m" ? 1e6 : 1)).filter((n) => Number.isFinite(n));

export type Ready = { account: boolean; page: boolean; live: boolean; minDaily: number | null; assets: Set<string>; price: number | null; today: string; stopped: boolean };
/** Everything that stands between this campaign and a yes. */
export function problems(c: Campaign, items: Item[], r: Ready): string[] {
  const out: string[] = [], live = c.channel === "meta", use = items.filter((i) => i.on_air), n = days(c);
  if (r.stopped) out.push("The emergency stop is on.");
  if (c.ends_on < r.today) out.push("The last day has passed."); if (!use.length) out.push("Add at least one ad.");
  if (!c.audiences.length || c.audiences.some((a) => !a.countries.length && !a.places.length)) out.push("Say where the people live.");
  if (c.special === "unknown") out.push("Answer whether this is about homes, jobs, money or politics."); if (c.special === "refused" && c.channel !== "manual") out.push("Torch does not place ads about politics or gambling. They need a permit at the platform.");
  if (c.special !== "none" && c.special !== "unknown" && c.audiences.some((a) => a.ageMin !== 18 || a.ageMax !== 65 || a.gender !== "all")) out.push("Ads about homes, jobs or money may not choose by age or gender. Set everybody from 18 to 65.");
  if (c.goal === "visits" && !c.url) out.push("Add the page that people should open."); if (c.goal === "post" ? use.some((i) => !i.post_ref) : use.some((i) => !i.body.trim())) out.push(c.goal === "post" ? "Choose the post." : "One ad has no text.");
  if (live) { if (!r.account) out.push("Connect your Meta advertising account."); if (!r.page) out.push("Connect the Facebook Page that the ads speak for."); if (!r.live) out.push("Real ads are switched off on this server."); if (c.goal !== "post" && use.some((i) => !i.asset_id)) out.push("One ad has no picture."); if (r.minDaily !== null && Number(c.total) / n < r.minDaily) out.push(`Meta wants at least ${r.minDaily} ${c.currency} for each day. Spend more or run fewer days.`); }
  if (use.some((i) => i.asset_id && !r.assets.has(i.asset_id))) out.push("A picture is missing or you have not confirmed that you may use it.");
  for (const i of use) {
    const t = `${i.headline} ${i.body}`; if (/\[[^\]\n]{2,}\]/.test(t)) out.push(`Ad ${i.label} still has something in [brackets].`);
    for (const e of i.body.trim() ? checkCaption(i.body, [], null).errors : []) out.push(`Ad ${i.label}: ${e}`);
    const wrong = r.price === null ? [] : prices(t).filter((p) => p !== r.price); if (wrong.length) out.push(`Ad ${i.label} names ${wrong[0]}, and the saved price is ${r.price}.`);
  }
  return [...new Set(out)];
}

export type Sum = { spend: number; impressions: number; reach: number; clicks: number; results: number; cost: number | null; ctr: number | null; counted: boolean };
export function sum(d: Day[]): Sum {
  const t = (k: "impressions" | "reach" | "clicks" | "results") => d.reduce((n, x) => n + (x[k] ?? 0), 0), spend = Math.round(d.reduce((n, x) => n + Number(x.spend), 0) * 100) / 100, results = t("results"), impressions = t("impressions"), clicks = t("clicks"), counted = d.some((x) => x.results !== null);
  return { spend, impressions, reach: t("reach"), clicks, results, cost: results ? spend / results : null, ctr: impressions ? clicks / impressions : null, counted };
}

export type Verdict = { stop: string | null; off: { id: string; label: string; why: string } | null };
/** When Torch may stop something by itself. It only ever spends less; starting again or spending more needs the owner. */
export function judge(c: Campaign, items: Item[], d: Day[], money: (n: number) => string): Verdict {
  const all = sum(d), total = Number(c.total), one = RESULT[c.goal][0]; let stop: string | null = null, off: Verdict["off"] = null;
  if (all.spend >= total) stop = "The whole budget is spent.";
  else if (c.guards.noResult && all.counted && all.spend >= total * 0.3 && all.results === 0) stop = `${money(all.spend)} brought no ${one}.`;
  else if (c.guards.maxCost && all.cost !== null && all.spend >= c.guards.maxCost * 3 && all.cost > c.guards.maxCost) stop = `One ${one} costs ${money(all.cost)}. You allowed ${money(c.guards.maxCost)}.`;
  const on = items.filter((i) => i.on_air).map((i) => ({ i, s: sum(d.filter((x) => x.item_id === i.id)) })), best = on.filter((x) => x.s.cost !== null).sort((a, b) => a.s.cost! - b.s.cost!)[0];
  if (!stop && c.guards.weakAd && on.length > 1 && best && best.s.results >= 3) {
    const bad = on.filter((x) => x.i.id !== best.i.id && x.s.spend >= total * 0.1 && x.s.spend >= best.s.cost! * 3 && (x.s.cost === null || x.s.cost > best.s.cost! * 2)).sort((a, b) => (b.s.cost ?? Infinity) - (a.s.cost ?? Infinity))[0];
    if (bad) off = { id: bad.i.id, label: bad.i.label, why: bad.s.cost === null ? `${money(bad.s.spend)} brought no ${one}, while ad ${best.i.label} needs ${money(best.s.cost!)} for one.` : `One ${one} costs ${money(bad.s.cost)}, and ad ${best.i.label} needs ${money(best.s.cost!)}.` };
  }
  return { stop, off };
}
/** What to look at next, from real numbers only. */
export function advice(c: Campaign, items: Item[], d: Day[], today: string, money: (n: number) => string): string[] {
  const s = sum(d), out: string[] = [], total = Number(c.total), past = Math.min(days(c), Math.max(0, Math.round((Date.parse(today) - Date.parse(c.starts_on)) / 864e5) + 1)), due = (total / days(c)) * past, v = judge(c, items, d, money);
  if (c.channel === "manual" && v.stop) out.push(`${v.stop} Stop it at ${c.platform}.`); if (c.channel === "manual" && v.off) out.push(`Ad ${v.off.label} is weak. ${v.off.why} Stop it at ${c.platform}.`);
  if (c.state === "running" && past >= 2 && !d.length) out.push(c.channel === "manual" ? "Write down what it spent and brought, so Torch can compare." : "The platform has not reported anything yet.");
  if (c.state === "running" && past >= 2 && s.spend > 0 && s.spend < due * 0.5) out.push("It spends slowly. A wider place or age range helps.");
  const on = items.map((i) => ({ i, s: sum(d.filter((x) => x.item_id === i.id)) })).filter((x) => x.s.cost !== null).sort((a, b) => a.s.cost! - b.s.cost!);
  if (on.length > 1 && on[0]!.s.results >= 3) out.push(`Ad ${on[0]!.i.label} works best so far: ${money(on[0]!.s.cost!)} for one ${RESULT[c.goal][0]}.`);
  if (c.state === "ended" && on[0] && on[0].s.results >= 10) out.push(`Run it again with ad ${on[0].i.label} only, and a new second ad to beat it.`);
  return out;
}
const TZ: Record<string, string> = { "Africa/Lagos": "NG", "Africa/Accra": "GH", "Africa/Nairobi": "KE", "Africa/Johannesburg": "ZA", "Africa/Cairo": "EG", "Africa/Kampala": "UG", "Africa/Kigali": "RW", "Africa/Dakar": "SN", "Africa/Abidjan": "CI", "Europe/London": "GB", "Europe/Berlin": "DE", "Europe/Paris": "FR", "America/New_York": "US", "America/Chicago": "US", "America/Los_Angeles": "US", "America/Toronto": "CA", "Asia/Dubai": "AE", "Asia/Kolkata": "IN" };
export const COUNTRIES = ["NG", "GH", "KE", "ZA", "EG", "UG", "RW", "TZ", "SN", "CI", "CM", "BJ", "TG", "GB", "IE", "DE", "FR", "NL", "US", "CA", "AE", "SA", "IN"] as const;
export const home = (tz: string) => TZ[tz] ?? null;
export const placesOf = (a: Audience) => [...a.places.map((p) => p.name), ...(a.places.length ? [] : a.countries.map((c) => new Intl.DisplayNames(["en"], { type: "region" }).of(c) ?? c))].join(", ");
export const who = (a: Audience) => `${placesOf(a) || "Nowhere yet"} · ${a.ageMin} to ${a.ageMax === 65 ? "65 and older" : a.ageMax} · ${a.gender === "all" ? "everybody" : a.gender}${a.interests?.length ? ` · ${a.interests.join(", ")}` : ""}${a.exclusions?.length ? ` · not ${a.exclusions.join(", ")}` : ""}`;
export const cash = (n: number, cur: string) => `${cur === "NGN" ? "₦" : `${cur} `}${n.toLocaleString("en-GB", { maximumFractionDigits: n < 100 ? 2 : 0 })}`;
