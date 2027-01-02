/**
 * Team roles. One gate (`authed` in api.ts) checks every state-changing request against this table.
 * DENY BY DEFAULT: a change that is not listed here needs a Manager, so a new endpoint is never open to
 * Viewers or Editors by accident.
 *   staff    only the chats given to them (domain/mine.ts); refused by requireWorkspace and pageContext everywhere else
 *   viewer   reads everything in the brand, changes nothing
 *   editor   prepares work: drafts, contacts, chat with agents, missions
 *   manager  also approves, publishes, sends, connects accounts and changes settings
 *   owner    also manages people, autonomy, AI keys and budgets, and the brand itself
 */
export const ROLES = ["staff", "viewer", "editor", "manager", "owner"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_INFO: Record<Role, { label: string; does: string }> = {
  staff: { label: "Own customers", does: "Sees and answers only the chats you give them, with those customers' orders and invoices. Nothing else." },
  viewer: { label: "Viewer", does: "Sees everything, including customers. Changes nothing." },
  editor: { label: "Editor", does: "Prepares drafts, works with customers and talks to agents." },
  manager: { label: "Manager", does: "Also approves, publishes, sends and connects accounts." },
  owner: { label: "Owner", does: "Also manages people, autonomy, AI keys and budgets." },
};
export const atLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

type Rule = { path: RegExp; need: Role; methods?: string[]; /** For routes that take { op }: only these ops get this rule. */ ops?: string[] };
const id = "[^/]+";
const at = (p: string) => new RegExp(`^/api/${p}$`);

/** About the signed-in person, not a brand. */
export const PERSONAL = [at("auth/logout"), at("prefs"), at("workspaces/select"), at("team/accept"), at("errors"), at("career"), at("glance"), at("network")];
/** Affects the whole installation: only its owner. */
export const INSTALLATION = [at("system/stop"), at("hosting"), at("workspaces"), at("signup"), at("plans"), at("ai/builtin"), at("templates/review"), at("help/desk"), at("system/(backup|health|privacy|studios|careers|network|listen)")];

export const RULES: Rule[] = [
  { path: at(`team(/${id})?`), need: "owner" }, { path: at("autonomy"), need: "owner" }, { path: at(`workspaces/${id}`), need: "owner" },
  { path: at(`ai/(limits|providers|models)(/${id})?(/check)?`), need: "owner" }, { path: at("ai/(budget|builtin)"), need: "owner" },
  { path: at("mine"), need: "staff" }, { path: at("career/business"), need: "editor" }, { path: at("help"), need: "staff" }, { path: at("plan"), need: "owner" }, { path: at("privacy"), need: "owner" }, { path: at("notifications/read"), need: "viewer" },
  { path: at(`posts(/${id})?`), need: "editor", methods: ["POST", "PATCH"] }, { path: at(`posts/${id}/(cancel|metrics)`), need: "editor" },
  { path: at("content/(carousel|render|render-video|generate|check)"), need: "editor" }, { path: at("intelligence/variations"), need: "editor" },
  { path: at(`assets(/${id})?`), need: "editor", methods: ["POST", "PATCH"] }, { path: at(`commercials(/${id})?(/render)?`), need: "editor", methods: ["POST", "PUT"] },
  { path: at(`arena/conversations(/${id})?(/messages)?`), need: "editor" }, { path: at(`missions(/${id})?`), need: "editor" },
  { path: at("growth(/creatives)?"), need: "editor" }, { path: at("crm/deals"), need: "editor" }, { path: at(`crm/deals/${id}`), need: "editor" }, { path: at("crm/(segments|contacts)"), need: "editor" }, { path: at(`crm/contacts/${id}`), need: "editor", methods: ["PATCH", "POST"] },
  { path: at("(simulator|doctor|memory|links|briefing)"), need: "editor", methods: ["POST"] }, { path: at("proposals"), need: "editor", methods: ["PUT"] },
  { path: at(`(experiments|findings)(/${id})?`), need: "editor" }, { path: at("launches"), need: "editor" }, { path: at("listen"), need: "editor", ops: ["mission.save", "mission.state", "example", "add", "collect", "signal.gone", "signal.split", "card.state", "card.person", "mission.notices", "test.start", "test.end", "spent.add", "spent.remove", "draft.start", "draft.write", "draft.save"] }, { path: at("promote"), need: "editor", ops: ["prepare", "save", "write", "copy", "remove", "typed", "placed", "audience.save", "audience.remove", "places", "sync", "pause", "ad.off"] }, { path: at("promote"), need: "owner" }, { path: at("path"), need: "editor" }, { path: at("rise"), need: "viewer" /* their own routine; the evening check-in asks for more by itself */ }, { path: at("joint"), need: "editor", ops: ["create", "pause", "idea", "complaint", "partner"] }, { path: at("joint"), need: "owner", ops: ["share"] }, { path: at(`launches/(${id}/plan|milestones/${id})`), need: "editor" },
  { path: at("pages"), need: "editor", ops: ["create", "save", "restore"] },
  { path: at("sites"), need: "editor", ops: ["create", "generate", "duplicate", "update", "page.add", "arrange", "page.remove"] },
  { path: at("messaging"), need: "editor", ops: ["template.save", "campaign.create", "campaign.preview", "campaign.report", "sequence.save", "inbox.handover", "inbox.status", "ticket.create", "ticket.update"] },
  { path: at("messaging/(auto-replies|voice)"), need: "owner" }, { path: at("payments/account"), need: "owner" },
  { path: at("payments"), need: "editor", ops: ["doc.create", "doc.save", "quote.invoice", "payment.check", "finder.hide"] },
  { path: at("orders"), need: "editor", ops: ["create", "change", "confirm", "progress", "sell", "step", "plan", "out"] },
  { path: at("payroll"), need: "owner" },
  { path: at("commission"), need: "owner", ops: ["seller.save", "rate", "team.add", "team.stop", "goal.add", "goal.stop", "settings"] },
  { path: at("packs"), need: "editor", ops: ["sizes"] },
  { path: at("sales"), need: "editor", ops: ["item.save", "photo.add", "photo.remove", "photo.first", "want.close", "book", "booking.status"] },
  { path: at("stock"), need: "editor", ops: ["change", "count"] },
  { path: at("commerce"), need: "editor", ops: ["order.record", "promotion.draft"] },
  { path: at("seo"), need: "editor", ops: ["audit", "import", "task.add", "task.status"] },
  { path: at("builder"), need: "editor", ops: ["draft", "overlap", "test", "export"] },
];
export const usesOp = (path: string) => RULES.some((r) => r.ops && r.path.test(path));
export function needed(path: string, method: string, op?: unknown): Role {
  const r = RULES.find((x) => x.path.test(path) && (!x.methods || x.methods.includes(method)) && (!x.ops || x.ops.includes(String(op))));
  return r?.need ?? "manager";
}
