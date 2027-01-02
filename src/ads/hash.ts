import { sha256Hex } from "@/lib/crypto";
import type { Campaign, Item } from "./rules";

/** One yes covers all of this. Anything else on the page may change without asking again. */
export const hashOf = (c: Campaign, items: Item[]) => sha256Hex(JSON.stringify([c.channel, c.platform, c.goal, c.connection_id, c.page_id, c.currency, Number(c.total).toFixed(2), c.starts_on, c.ends_on, c.url, c.special, c.name, c.audiences.map((a) => [a.key, a.name, a.countries, a.places.map((p) => [p.key, p.type]), a.ageMin, a.ageMax, a.gender]), [...items].sort((a, b) => a.label.localeCompare(b.label)).map((i) => [i.id, i.headline, i.body, i.asset_id, i.post_ref])]));
