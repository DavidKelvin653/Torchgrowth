import { q } from "@/lib/db";
import { placesOf, type Audience } from "@/ads/rules";
import { NG_STATES } from "@/components/nigeria";

/** Audiences worth trying, only from what this business knows: what its ads did, whom it described, and what it sells. */
export type Idea = { title: string; text: string; why: string; data: Audience };
const ages = (r: string | null): [number, number] => { const m = /^(\d{2})(?:-(\d{2}))?(\+)?$/.exec(r ?? ""); return m ? [Math.min(65, Math.max(18, Number(m[1]))), m[3] || !m[2] ? 65 : Math.min(65, Math.max(18, Number(m[2])))] : [18, 65]; };
const idea = (title: string, why: string, d: Omit<Audience, "key">): Idea => ({ title, why, text: [`${d.gender === "all" ? "Adults" : d.gender === "men" ? "Men" : "Women"} ${d.ageMin}–${d.ageMax === 65 ? "65+" : d.ageMax}`, placesOf({ ...d, key: "a" }), d.interests?.[0]].filter(Boolean).join(" • "), data: { ...d, key: "a", name: title.slice(0, 80) } });
export async function segmentIdeas(ws: { id: string }, home: string): Promise<Idea[]> {
  const [best, said, products] = await Promise.all([
    q<{ name: string; audience: string; data: Audience[]; results: number }>(`SELECT c.name, d.audience, c.audiences data, sum(d.results)::int results FROM ad_days d JOIN ad_campaigns c ON c.id=d.campaign_id WHERE d.workspace_id=$1 AND c.channel<>'practice' AND c.goal<>'reach' GROUP BY c.id, d.audience HAVING sum(d.results)>0 ORDER BY 4 DESC LIMIT 3`, [ws.id]),
    q<{ name: string; description: string; locations: string[]; age_range: string | null; interests: string[] }>(`SELECT name, description, locations, age_range, interests FROM brand_audiences WHERE workspace_id=$1 ORDER BY is_primary DESC, created_at LIMIT 8`, [ws.id]),
    q<{ name: string }>(`SELECT name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY created_at DESC LIMIT 6`, [ws.id]),
  ]);
  const out: Idea[] = [];
  for (const b of best) { const a = b.data.find((x) => x.key === b.audience) ?? (b.data.length === 1 ? b.data[0] : undefined); if (a) out.push(idea(a.name, `It brought ${b.results.toLocaleString("en-GB")} results in “${b.name}”.`, a)); }
  for (const s of said) { const [ageMin, ageMax] = ages(s.age_range), states = s.locations.map((l) => NG_STATES.find(([, n]) => l.toLowerCase().includes(n.toLowerCase()))?.[1]).filter((x): x is string => Boolean(x)), places = [...new Set(states)].slice(0, 20).map((n) => ({ key: n.toLowerCase(), name: n, type: "typed" })); out.push(idea(s.name, s.description || "You described these customers under Brand.", { name: s.name, countries: [places.length ? "NG" : home], places, ageMin, ageMax: Math.max(ageMin, ageMax), gender: "all", interests: s.interests.map((x) => x.slice(0, 60)).filter(Boolean).slice(0, 20) })); }
  for (const p of products) out.push(idea(`Buyers of ${p.name}`, "A wide start. Meta finds the people, and Torch shows you who answers.", { name: p.name, countries: [home], places: [], ageMin: 18, ageMax: 65, gender: "all", interests: [p.name.slice(0, 60)] }));
  return out.filter((x, i) => out.findIndex((y) => y.title === x.title && y.text === x.text) === i).slice(0, 12);
}
