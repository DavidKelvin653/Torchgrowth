/**
 * The questions to answer before working with a partner. The first nine decide whether an app platform such as Infarate can
 * offer the partner to its developers; the others matter for every partner.
 */
export const TERMS = {
  api: { title: "Is there an API we may use?", platform: true },
  sub_affiliates: { title: "May we have sub-affiliates?", platform: true },
  third_party_apps: { title: "May other people's apps use it?", platform: true },
  catalogue: { title: "May we show their products in other places?", platform: true },
  attribution: { title: "Can sales be counted for each developer?", platform: true },
  commission: { title: "What do we earn?", platform: true },
  geography: { title: "In which countries does it work?", platform: true },
  fulfilment: { title: "Who delivers, and how fast?", platform: true },
  payout: { title: "How and when do they pay us?", platform: true },
  cost: { title: "Does it cost money to join?", platform: false },
  exclusivity: { title: "Are we bound to them alone?", platform: false },
  ending: { title: "How does it end or renew?", platform: false },
  data: { title: "Which customer data do they want?", platform: false },
} as const;
export type Term = keyof typeof TERMS;
export const TERM_KEYS = Object.keys(TERMS) as [Term, ...Term[]];
export const PLATFORM = TERM_KEYS.filter((t) => TERMS[t].platform);
export const KINDS = { manufacturer: "Manufacturer", affiliate_network: "Affiliate network", dropshipping: "Dropshipping supplier", distributor: "Distributor", software: "Software company", reseller: "Shop or reseller", creator: "Creator", other: "Other" } as const;
export type Kind = keyof typeof KINDS;
export const KIND_KEYS = Object.keys(KINDS) as [Kind, ...Kind[]];
export const STATUSES = { found: "Found", proposed: "Prepared, nothing sent", submitted: "Sent, no answer yet", approved: "They said yes", operational: "Working together", rejected: "They said no", ended: "Ended" } as const;
export type Status = keyof typeof STATUSES;
export const TOPICS = { company: "Company", website: "Website", model: "How we earn", market: "Where we sell", audience: "Audience", document: "Documents" } as const;
export type Topic = keyof typeof TOPICS;
