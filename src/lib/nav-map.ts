/**
 * Information architecture. Five primary destinations; every other page is a contextual tab inside its area
 * (the first few visible, the rest under "More"), reachable from the command palette, search and pins.
 * Adding a feature means adding a tab here, never a new primary destination.
 */
export type NavPage = { href: string; label: string; hint: string };
export type Area = { id: string; label: string; home: string; visible: number; pages: NavPage[] };

export const AREAS: Area[] = [
  { id: "arena", label: "Arena", home: "/", visible: 3, pages: [
    { href: "/", label: "Boardroom", hint: "Talk to your agents, teams and debates" },
    { href: "/briefing", label: "Briefing", hint: "Daily and weekly executive briefing" },
    { href: "/approvals", label: "Decisions", hint: "Approve proposals, budgets and agent actions" },
  ] },
  { id: "growth", label: "Growth", home: "/missions", visible: 6, pages: [
    { href: "/missions", label: "Missions", hint: "Objectives your agents work towards" },
    { href: "/opportunities", label: "Opportunities", hint: "Ranked opportunity radar" },
    { href: "/campaigns", label: "Campaigns", hint: "Campaign plans and autonomous publishing" },
    { href: "/promote", label: "Ads Manager", hint: "Create, watch and stop ads" },
    { href: "/launches", label: "Launches", hint: "Product launches and sign-ups" },
    { href: "/simulator", label: "Simulator", hint: "Test a decision before you make it" },
    { href: "/experiments", label: "Experiments", hint: "A/B tests and lessons" },
    { href: "/seo", label: "SEO", hint: "Site audits and search performance" },
    { href: "/targeting", label: "Targeting Assistant", hint: "Whom your ads should reach" },
    { href: "/budget", label: "Budget Planner", hint: "What you can afford for ads, and Google Ads results" },
    { href: "/competitors", label: "Competitors", hint: "Competitor tracking" },
  ] },
  { id: "workspace", label: "Workspace", home: "/studio", visible: 8, pages: [
    { href: "/today", label: "Today", hint: "Late orders, orders due soon, deposits, chats and what is ready" },
    { href: "/sales", label: "Sales", hint: "What customers are looking for, booked times, items and how you sell" },
    { href: "/studio", label: "Content", hint: "Write and schedule posts" },
    { href: "/calendar", label: "Calendar", hint: "Scheduled content" },
    { href: "/pages", label: "Websites", hint: "Websites, landing pages, forms, events and surveys" },
    { href: "/crm", label: "Customers", hint: "Contacts, deals and segments" },
    { href: "/messaging", label: "Messages", hint: "Email, WhatsApp, inbox and tickets" },
    { href: "/orders", label: "Orders", hint: "Customer orders, delivery and counter sales" },
    { href: "/money", label: "Money", hint: "Invoices, payments, who owes you and expenses" },
    { href: "/commerce", label: "Store", hint: "Store sales, offers and affiliates" },
    { href: "/stock", label: "Stock", hint: "Quantities, low stock, counts and best sellers" },
    { href: "/partners", label: "Partners", hint: "Suppliers, networks and shops you work with, and what comes next" },
    { href: "/import", label: "Bring in lists", hint: "Import products and customers from Excel, CSV, phone contacts or a pasted list" },
    { href: "/plan", label: "Plan", hint: "What Torch costs, until when it is paid, and how to stop" },
    { href: "/start", label: "Get ready", hint: "The three steps before you can be paid" },
    { href: "/library", label: "Library", hint: "Products and media" },
    { href: "/commercial", label: "Commercials", hint: "Video commercials" },
    { href: "/youtube", label: "YouTube", hint: "YouTube Studio" },
    { href: "/instagram", label: "Instagram", hint: "Instagram Studio" },
    { href: "/facebook", label: "Facebook", hint: "Facebook Studio" },
    { href: "/tiktok", label: "TikTok", hint: "TikTok Studio" },
    { href: "/history", label: "History", hint: "Everything published" },
  ] },
  { id: "insights", label: "Insights", home: "/impact", visible: 6, pages: [
    { href: "/impact", label: "Impact", hint: "Revenue, costs and return" },
    { href: "/doctor", label: "Revenue Doctor", hint: "Why the business is underperforming" },
    { href: "/dashboard", label: "Operations", hint: "Launch and publishing dashboard" },
    { href: "/attribution", label: "Attribution", hint: "Which campaigns earned what" },
    { href: "/analytics", label: "Content", hint: "Post performance" },
    { href: "/conversions", label: "Conversions", hint: "Links, clicks and sales events" },
    { href: "/intelligence", label: "Patterns", hint: "What works, when and where" },
    { href: "/reports", label: "Reports", hint: "Daily growth reports" },
  ] },
  { id: "agents", label: "Agents", home: "/team", visible: 6, pages: [
    { href: "/team", label: "Team", hint: "Autonomy, performance and Agent Academy" },
    { href: "/dna", label: "Business DNA", hint: "What your agents know about the business" },
    { href: "/builder", label: "Builder", hint: "Create your own agents" },
    { href: "/departments", label: "Departments", hint: "Agents that work together on one goal and one budget" },
    { href: "/workflows", label: "Workflows", hint: "Work that runs step by step, by itself" },
    { href: "/agents", label: "Connect", hint: "Bring external agents" },
    { href: "/templates", label: "Ready-made", hint: "Agents and workflows that others made, and sharing your own" },
    { href: "/ai", label: "AI Engine", hint: "Models, budgets and usage" },
    { href: "/memory", label: "Memory", hint: "What agents remember" },
    { href: "/bots", label: "Bots", hint: "Tracking bots" },
  ] },
];

/** The side menu of growth work, by name. The pages are the same ones as above; this only says which come first. */
export type MenuItem = { href: string; label: string; icon: string; tag?: string };
export const GROWTH_MENU: { title: string | null; items: MenuItem[] }[] = [
  { title: null, items: [{ href: "/dashboard", label: "Dashboard", icon: "home" }, { href: "/campaigns", label: "AI Campaigns", icon: "send", tag: "AI" }, { href: "/promote", label: "Ads Manager", icon: "megaphone" }, { href: "/studio", label: "Content Studio", icon: "file" }, { href: "/workflows", label: "Automation", icon: "flow" }, { href: "/crm", label: "Audience & Leads", icon: "users" }, { href: "/analytics", label: "Analytics & Reports", icon: "chart" }, { href: "/connections", label: "Connect Accounts", icon: "link" }, { href: "/", label: "AI Assistant", icon: "sparkles" }] },
  { title: "Growth Tools", items: [{ href: "/commercial", label: "Ad Creative Generator", icon: "image" }, { href: "/targeting", label: "Targeting Assistant", icon: "target" }, { href: "/budget", label: "Budget Planner", icon: "calculator" }, { href: "/experiments", label: "A/B Testing", icon: "ab" }, { href: "/competitors", label: "Competitor Tracker", icon: "binoculars" }, { href: "/seo", label: "Trend & Keyword Intel", icon: "trend" }, { href: "/more", label: "All tools", icon: "grid" }] },
];
/** Which entry of the menu the open page is. A link with a view counts only for that view. */
export function menuActive(path: string, view: string | null): string | null { const all = GROWTH_MENU.flatMap((g) => g.items.map((i) => i.href)); return all.find((h) => h.includes("?") && h === `${path}?view=${view}`) ?? all.find((h) => !h.includes("?") && isActive(path, h)) ?? null; }

/** Account menu: configuration, not daily work. */
export const ACCOUNT_PAGES: NavPage[] = [
  { href: "/help", label: "Help", hint: "How to do things in Torch, and how to ask a person" },
  { href: "/settings", label: "Settings", hint: "Account, workspace and emergency stop" },
  { href: "/people", label: "People", hint: "Invite your team and set roles" },
  { href: "/connections", label: "Connected accounts", hint: "Social accounts and permissions" },
  { href: "/brand", label: "Brand", hint: "Colours, voice and audiences" },
  { href: "/portfolio", label: "All brands", hint: "Compare your brands" },
  { href: "/launch", label: "Go-live checklist", hint: "What is left to set up" },
  { href: "/roadmap", label: "Roadmap", hint: "What is not built yet" },
];

export const ALL_PAGES = [...AREAS.flatMap((a) => a.pages.map((p) => ({ ...p, area: a.label }))), ...ACCOUNT_PAGES.map((p) => ({ ...p, area: "Account" }))];
export const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
export const areaOf = (path: string) => AREAS.find((a) => a.pages.some((p) => isActive(path, p.href))) ?? (path.startsWith("/posts") ? AREAS[2] : undefined);

export const QUICK_ACTIONS: NavPage[] = [
  { href: "/studio", label: "Write a post", hint: "Content" },
  { href: "/promote?view=new", label: "Create an ad campaign", hint: "Growth" },
  { href: "/missions?new=1", label: "Start a mission", hint: "Growth" },
  { href: "/simulator", label: "Simulate a decision", hint: "Growth" },
  { href: "/pages#new", label: "Create a website, page or form", hint: "Workspace" },
  { href: "/money/new", label: "Create an invoice or quote", hint: "Workspace" },
  { href: "/money?view=commission", label: "Commission", hint: "What sellers earned from paid sales" },
  { href: "/money?view=report", label: "Money report", hint: "What you sold, collected, owe and earned each month" },
  { href: "/money?view=expenses", label: "Bills and expenses", hint: "What you paid and what you still have to pay" },
  { href: "/money?view=payroll", label: "Payroll", hint: "Salaries, advances and payslips" },
  { href: "/orders/new", label: "Make an order", hint: "Workspace" },
  { href: "/orders/sell", label: "Sell at the counter", hint: "Workspace" },
  { href: "/approvals", label: "Review decisions", hint: "Arena" },
  { href: "/builder", label: "Create an agent", hint: "Agents" },
];
