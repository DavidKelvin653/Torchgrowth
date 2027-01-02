import { TOOLS, type AgentTool } from "./tools";

/**
 * Chooses which of an agent's OWN tools go along with one request. Every tool costs about 120 tokens (some 1,700) at every step,
 * so sending all 50 of Commander's tools made a small question expensive. This is plain word matching: no model call.
 * It can only leave tools out, never add one the agent may not use; the Guardian still checks every call.
 * What was left out stays in reach: the agent sees the names and can ask for them with `more_tools`.
 */
export const MORE_TOOLS = "more_tools";
/** Below this number choosing saves nothing worth a wrong choice. */
export const SEND_ALL = 10;
const MOST = 9;

/** What people say → the tools that answer it. Nigerian English, Pidgin, and common Yoruba, Hausa, Igbo and French words included. */
const TOPICS: [RegExp, string[]][] = [
  [/\bow(e|es|ed|ing)\b|debt|unpaid|not paid|never pay|overdue|outstanding|gbese|bashi|ugwo|doit|doivent|impay/, ["money_finder", "invoice_list", "money_overview", "invoice_remind"]],
  [/invoice|receipt|\bpaid\b|\bpay(ment|ments|s)?\b|transfer|deposit|instal|balance|facture|sanwo|kudi|ego\b/, ["invoice_list", "invoice_details", "money_overview", "invoice_draft"]],
  [/\bquot(e|es|ation|ations)\b|proforma|devis|estimate for|draft.*invoice|(make|create|prepare|write).*(invoice|bill)/, ["invoice_draft", "stock_levels", "crm_find_contacts", "catalogue_match", "invoice_send"]],
  [/remind|chase|follow.?up|nudge/, ["invoice_remind", "customers_waiting", "money_finder", "crm_find_contacts", "partner_due"]],
  [/bills?\b|supplier|expense|rent\b|electricity|i owe|we owe/, ["bills_overview", "money_overview"]],
  [/profit|margin|revenue|income|turnover|how much (did|have|do) (i|we)|sales (today|this|last)|money|cash/, ["money_overview", "sales_by_item", "business_impact", "revenue_diagnosis", "money_finder"]],
  [/commission|seller|salary|salaries|payroll|wage|staff pay/, ["commission_overview", "payroll_overview", "affiliate_overview"]],
  [/stock|inventory|reorder|restock|running low|run(s|ning)? out|sold out|finish(ed)?\b|remain|available|how many|left\b|size|colou?r|goods/, ["stock_levels", "stock_to_reorder", "sales_by_item", "catalogue_match"]],
  [/\border(s|ed)?\b|deliver|dispatch|waybill|commande/, ["orders_list", "order_draft", "commerce_recent_orders", "prepared_work", "stock_levels"]],
  [/best.?sell|sells? (best|most|well)|not selling|slow (item|moving)|popular/, ["sales_by_item", "stock_to_reorder", "commerce_performance"]],
  [/price|cost|how much is|elo ni|eelo|nawa|ego ole|combien/, ["list_products", "stock_levels", "catalogue_match"]],
  [/what should (i|we)|to sell more|sell more|more sales|grow|priorit|focus|today|this week|idea|plan\b|improve/, ["money_finder", "revenue_diagnosis", "customers_waiting", "growth_insights", "sales_overview", "prepared_work"]],
  [/waiting|reply|replies|answer|inbox|respond|chat|conversation|messages? from/, ["customers_waiting", "support_inbox", "support_thread", "support_reply", "prepared_work"]],
  [/complain|refund|return|angry|broken|damaged|torn|ticket|issue|problem with/, ["support_inbox", "support_tickets", "support_create_ticket", "support_handover", "support_thread", "support_update_ticket"]],
  [/customer|client|contact|buyer|lead|onibara|abokin|client(e|s)?\b/, ["crm_find_contacts", "crm_contact", "crm_segment_preview", "sales_lead_priorities", "customers_waiting"]],
  [/segment|group of|inactive|not bought|have ?n.t bought|stopped buying|come back|win.?back|regular|loyal|vip/, ["crm_segment_preview", "crm_save_segment", "mail_send_group", "wa_send_group", "crm_find_contacts"]],
  [/\btag|label them/, ["crm_tag_contacts", "crm_find_contacts"]],
  [/\bnote\b|write down|record that/, ["crm_add_note", "customer_want_save", "crm_find_contacts", "remember_fact"]],
  [/e-?mail|newsletter|subject line/, ["mail_status", "mail_draft_template", "mail_create_campaign", "mail_request_send", "mail_send_group", "mail_draft_sequence", "mail_campaign_report"]],
  [/whats ?app|broadcast|message (all|to all|every|my)|tell (all|every)|\bsms\b/, ["wa_status", "wa_draft_template", "wa_create_campaign", "wa_request_send", "wa_send_group", "wa_draft_sequence", "wa_campaign_report", "crm_segment_preview"]],
  [/sequence|automatic(ally)? (send|message)|drip|welcome message/, ["mail_draft_sequence", "wa_draft_sequence", "mail_status", "wa_status"]],
  [/template/, ["mail_draft_template", "wa_draft_template", "template_search", "mail_status", "wa_status"]],
  [/\bdeals?\b|pipeline|prospect|close the|\bwon\b|\blost\b|stage/, ["sales_pipeline", "sales_lead_priorities", "sales_create_deal", "sales_advance_deal", "sales_close_deal"]],
  [/book|appointment|visit|slot|free time|schedule a|viewing|inspection|reserv/, ["booking_times", "booking_prepare", "sales_overview", "crm_find_contacts"]],
  [/house|flat|apartment|land\b|propert|\bcar\b|looking for|fits?\b|match/, ["catalogue_match", "customer_want_save", "sales_overview"]],
  [/post\b|posts\b|caption|instagram|facebook|linkedin|tiktok|youtube|reel|carousel|content|hashtag|social/, ["generate_post_draft", "create_post_draft", "list_products", "list_accounts", "post_performance", "render_graphic", "list_posts"]],
  [/graphic|image|picture|photo|flyer|poster|banner|design/, ["render_graphic", "list_media", "list_products", "create_post_draft"]],
  [/video|commercial|advert\b|clip|voice.?over/, ["create_commercial", "render_commercial", "render_video", "list_media", "list_products"]],
  [/publish|go live|calendar|when to post|schedule|queue/, ["schedule_post", "list_posts", "autopublish_status", "operations_health", "create_post_draft", "list_accounts"]],
  [/views|engagement|reach|follower|likes|perform|analytic|metric|stats|number|report|result/, ["post_performance", "daily_report", "conversion_stats", "growth_intelligence", "commerce_performance", "launch_report", "campaign_intelligence", "business_impact"]],
  [/\bbots?\b|tracking|track(er)?\b/, ["bots_status", "bot_findings", "bot_run", "bot_configure", "create_tracked_link"]],
  [/competitor|trend|market|audience|niche|research|what are people/, ["bot_findings", "audience_insights", "growth_intelligence", "growth_insights", "post_performance"]],
  [/experiment|a\/b|test two|try two/, ["create_experiment", "list_experiments", "growth_insights"]],
  [/listening|discussion|forum|what (do|are) people (say|ask)|mention/, ["listening"]],
  [/shared mission|may we promote|can (we|i) (promote|advertise)|eligible/, ["shared_missions"]],
  [/launch|pre-?order|waiting list/, ["create_launch", "plan_launch", "draft_launch_milestone", "launch_report", "list_campaigns"]],
  [/campaign/, ["list_campaigns", "campaign_intelligence", "pause_campaign", "mail_campaign_report", "wa_campaign_report"]],
  [/\bads?\b|google ads|boost|budget|roas|cpa|spend|promot/, ["ads_overview", "ads_prepare", "ads_pause", "campaign_intelligence", "google_ads_sync", "simulate_decision", "conversion_stats", "create_tracked_link", "commerce_draft_promotion"]],
  [/discount|coupon|promo|offer|sale\b|bonanza/, ["commerce_draft_promotion", "commerce_activate_promotion", "simulate_decision", "commerce_performance"]],
  [/what (if|would happen)|simulate|should i (raise|lower|cut|hire)|worth it/, ["simulate_decision", "business_impact", "money_overview", "revenue_diagnosis"]],
  [/website|web ?site|landing|page\b|homepage/, ["draft_website", "draft_page", "seo_sites", "seo_audit", "list_products"]],
  [/seo|google (search|rank)|keyword|search console|rank/, ["seo_sites", "seo_audit", "seo_keyword_report", "seo_tasks", "seo_add_task"]],
  [/store|shop|cart|checkout/, ["commerce_performance", "commerce_recent_orders", "list_products", "stock_levels"]],
  [/affiliate|referral|ambassador/, ["affiliate_overview", "affiliate_decide"]],
  [/partner|vendor|wholesale|distribut|infarate|agreement|terms/, ["partner_list", "partner_due", "partner_details", "partner_add", "partner_compare", "partner_draft", "partner_read_page", "partner_term", "partner_profile", "partner_next_step", "partner_send", "partner_suggest_status", "infarate_providers", "infarate_offer"]],
  [/every (day|morning|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|evening|hour)|automat|by itself|whenever|workflow|each (day|week|month)/, ["plan_work", "workflows_list", "workflow_start", "tell_owner"]],
  [/\bagents?\b|assistant|department|team\b/, ["departments_overview", "template_search", "agent_improve", "plan_work", "consult_agent"]],
  [/how (do|can|to|does)|where (is|do|can)|help|show me how|settings/, ["help_guide"]],
  [/(what|which) (now|next|should i do)|next step|my path|where do i start|first customer|small step/, ["guided_path"]],
  [/remember|don.t forget|last time|earlier|before\b|previous/, ["recall_memory", "remember_fact"]],
  [/about (my|our|the) (business|company|brand)|who are we|what do we (do|sell)|address|opening hours/, ["business_dna", "suggest_dna", "list_products"]],
  [/health|error|stuck|not working|failed|worker|token|quota|emergency|safe|security|disconnect/, ["operations_health", "bots_status", "autopublish_status", "list_accounts", "pause_autonomous_publishing", "pause_campaign"]],
  [/brands?\b|all my business/, ["portfolio_overview"]],
  [/proposal|propose|suggest|recommend|opportunit/, ["submit_proposal", "find_existing_work", "revenue_diagnosis", "money_finder", "growth_insights"]],
  [/ask (scout|creative|boost|tracker|publisher|guardian|crm|sales|mail|support|seo|commerce)|specialist|consult/, ["consult_agent"]],
];
const DULL = new Set("a an and are at be by can do for from give has have how i in is it me my new now of on one or our out please set show tell that the their them then this to up us use want was we what when which who will with you your".split(" "));
const words = (s: string) => (s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !DULL.has(w)).map((w) => w.replace(/(ies)$/, "y").replace(/(ses|s)$/, (x) => (x === "ses" ? "se" : "")));
/** Words of a tool's id and title count, and a word that few tools have counts more. */
const nameWords = (t: AgentTool<unknown>) => new Set(words(`${t.id.replace(/_/g, " ")} ${t.title}`));
let rare: Map<string, number> | null = null;
const weight = (w: string) => { rare ??= new Map(Object.values(TOOLS).flatMap((t) => [...nameWords(t)]).reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())); return 4 / Math.max(1, rare.get(w) ?? 1); };

/** `now` is what was asked; `before` is the talk that led to it, which counts less. */
export function pickTools(ids: string[], now: string, before = "", own: AgentTool<unknown>[] = []): string[] {
  if (ids.length <= SEND_ALL) return ids;
  const score = new Map<string, number>(), add = (id: string, n: number) => { if (ids.includes(id)) score.set(id, (score.get(id) ?? 0) + n); };
  for (const [text, share] of [[now, 1], [before, 0.35]] as const) {
    if (!text) continue;
    const low = text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’']/g, "'"), said = new Set(words(text));
    for (const [re, tools] of TOPICS) if (re.test(low)) tools.forEach((t, i) => add(t, share * (6 - Math.min(i, 5) * 0.6)));
    for (const id of ids) { const t = TOOLS[id] ?? own.find((x) => x.id === id); if (!t) continue; for (const w of nameWords(t)) if (said.has(w)) add(id, share * weight(w) * 2); if (low.includes(id)) add(id, 50); }
    // A tool this brand added itself is there for a reason, and its words are not in the list above.
    for (const t of own) if (words(t.description).some((w) => said.has(w))) add(t.id, share * 4);
  }
  const best = [...score.entries()].sort((a, b) => b[1] - a[1] || ids.indexOf(a[0]) - ids.indexOf(b[0])).slice(0, MOST).map(([id]) => id);
  // A greeting or an unknown language: a few tools that read, in the agent's own order. The rest is one step away.
  if (best.length < 3) for (const id of ids) { if (best.length >= 5) break; const t = TOOLS[id]; if (t?.permission === "read" && id !== "consult_agent" && !best.includes(id)) best.push(id); }
  return ids.filter((id) => best.includes(id));
}
