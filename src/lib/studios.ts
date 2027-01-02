import type { AgentKey } from "@/agents/registry";
import { ACCOUNT_PAGES, ALL_PAGES, AREAS, areaOf, isActive, type Area } from "./nav-map";

/**
 * Growth Studio and Business Studio: two ways to look at the same brand, records and agents. A studio only chooses which menus come first.
 * It never decides what someone may see or do; that stays with roles.ts and the Guardian. Switched on for the whole installation
 * in Settings; until then, and until someone chooses, everybody has the five areas of nav-map.ts.
 */
export type StudioId = "growth" | "business";
export type Studio = { id: StudioId; name: string; about: string; open: string; ask: string; areas: Area[]; /** They come first in the Arena. Every other agent stays there too. */ agents: AgentKey[]; starters: AgentKey[]; /** What the Commander offers first. */ plan: string };

/** A page under its own name, or under the name it has in this studio. */
const pages = (list: (string | [string, string])[]) => list.map((x) => { const [href, label] = typeof x === "string" ? [x] : x, p = ALL_PAGES.find((y) => y.href === href); if (!p) throw new Error(`No page ${href}`); return { href, label: label ?? p.label, hint: p.hint }; });
const more = { href: "/more", label: "All", hint: "Everything in this studio" };
/** The one page both studios share: each sees its own steps of the same mission. */
const JOINT = { href: "/joint", label: "Shared missions", hint: "One campaign from the offer to paid orders" };
const RISE = { href: "/rise", label: "TorchRise", hint: "A morning alarm, a short briefing and an evening check-in" };
const GLANCE = { href: "/glance", label: "At a glance", hint: "Small tiles with what matters now, from any of your businesses" };
const ARENA: Area = { id: "arena", label: "Arena", home: "/", visible: 5, pages: [...pages(["/", "/briefing"]), RISE, ...pages(["/approvals"]), GLANCE] };

export const STUDIOS: Record<StudioId, Studio> = {
  growth: { id: "growth", name: "Growth Studio", about: "Find an idea, build an audience and launch your work.", open: "Open Growth Arena", ask: "What should we grow for",
    agents: ["commander", "scout", "creative", "publisher", "tracker", "boost", "seo", "affiliate", "guardian"], starters: ["commander", "scout", "tracker", "creative"], plan: "Plan how I should grow my audience over the next 30 days with what's connected today.",
    areas: [ARENA,
      { id: "discover", label: "Discover", home: "/path", visible: 5, pages: [{ href: "/path", label: "Your path", hint: "From an idea to a first customer, one small step a day" }, { href: "/career", label: "Your career", hint: "Find work and show what you can do. Only you can see it" }, ...pages(["/opportunities", "/competitors", "/intelligence", "/seo"])] },
      { id: "create", label: "Create", home: "/studio", visible: 6, pages: pages(["/studio", "/calendar", "/pages", "/library", "/commercial", ["/history", "Published"], "/youtube", "/instagram", "/facebook", "/tiktok"]) },
      { id: "launchpad", label: "Launchpad", home: "/launches", visible: 6, pages: [...pages(["/launches"]), { href: "/countdown", label: "Launch calendar", hint: "Plan backwards from your launch day" }, JOINT, ...pages(["/promote", "/targeting", "/missions", "/campaigns", "/experiments", "/budget"])] },
      { id: "more", label: "More", home: "/more", visible: 6, pages: [more, ...pages([["/bots", "Trackers"], ["/crm", "Audience"], "/messaging", "/dashboard", ["/partners", "Partnerships"], ["/analytics", "Analytics"], "/conversions", "/attribution", "/reports", ["/commerce", "Monetisation"], "/builder", "/team", "/dna", "/workflows", "/templates", "/agents", "/ai", "/memory", "/plan"])] },
    ] },
  business: { id: "business", name: "Business Studio", about: "Manage customers, sales, operations and profitability.", open: "Open Business Arena", ask: "What needs attention at",
    agents: ["commander", "sales", "crm", "support", "commerce", "mail", "whatsapp", "affiliate", "guardian"], starters: ["commander", "sales", "support", "commerce"], plan: "Look at my sales, customers and money. What are the three things to do first today?",
    areas: [ARENA,
      { id: "board", label: "Growth Board", home: "/impact", visible: 6, pages: [...pages(["/impact", "/doctor"]), JOINT, ...pages(["/missions", ["/dashboard", "Launch dashboard"], "/reports", "/attribution", "/conversions"])] },
      { id: "sales", label: "Sales", home: "/sales", visible: 5, pages: pages(["/sales", "/crm", "/messaging", "/commerce"]) },
      { id: "operations", label: "Operations", home: "/today", visible: 6, pages: pages(["/today", "/orders", "/stock", "/calendar", "/import", "/start"]) },
      { id: "more", label: "More", home: "/more", visible: 6, pages: [more, ...pages([["/money", "Finance"], "/dna", ["/campaigns", "Marketing"], ["/departments", "Workforce"], "/team", ["/intelligence", "Intelligence"], ["/partners", "Partnerships"], "/simulator", ["/workflows", "Autopilot"], "/builder", "/templates", "/opportunities", "/competitors", "/library", "/agents", "/ai", "/memory", "/plan"])] },
    ] },
};
export const STUDIO_IDS = Object.keys(STUDIOS) as StudioId[];
export const isStudio = (v: unknown): v is StudioId => v === "growth" || v === "business";

export const areasFor = (studio: StudioId | null) => (studio ? STUDIOS[studio].areas : AREAS);
/** Where a page sits. In a studio this can be nowhere: the page still opens, and `homeStudio` says where it belongs. */
export function areaIn(studio: StudioId | null, path: string): Area | undefined {
  if (!studio) return areaOf(path);
  return STUDIOS[studio].areas.find((a) => a.pages.some((p) => isActive(path, p.href))) ?? (path.startsWith("/posts") ? STUDIOS[studio].areas.find((a) => a.pages.some((p) => p.href === "/studio")) : undefined);
}
/** The other studio, when only that one has this page. Account pages belong to both. */
export const homeStudio = (studio: StudioId, path: string): StudioId | null => {
  if (areaIn(studio, path) || ACCOUNT_PAGES.some((p) => isActive(path, p.href))) return null;
  const other: StudioId = studio === "growth" ? "business" : "growth"; return areaIn(other, path) ? other : null;
};
