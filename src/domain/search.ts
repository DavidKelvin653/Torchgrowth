import { q } from "@/lib/db";

export type Hit = { kind: string; id: string; title: string; detail: string | null };
const HREF: Record<string, (id: string) => string> = {
  Launch: (id) => `/launches?l=${id}`, Campaign: (id) => `/campaigns/${id}`, Ads: (id) => `/promote/${id}`, Product: () => "/library", Post: (id) => `/posts/${id}`, Mission: (id) => `/missions?m=${id}`,
  Conversation: (id) => `/?c=${id}`, Commercial: (id) => `/commercial?p=${id}`, Experiment: () => "/experiments", Customer: (id) => `/crm?c=${id}`, Page: (id) => `/pages?p=${id}`, Website: (id) => `/pages?s=${id}`, Proposal: (id) => `/approvals#${id}`, Agent: (id) => `/builder?a=${id}`,
};
export const hrefOf = (h: Pick<Hit, "kind" | "id">) => HREF[h.kind]?.(h.id) ?? "/";

/** One search used by the search page and the command palette. Always scoped to the current brand. */
export async function globalSearch(workspaceId: string, raw: string, per = 10): Promise<(Hit & { href: string })[]> {
  const term = raw.trim().slice(0, 100);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const n = Math.min(Math.max(per, 1), 20);
  const rows = await q<Hit>(
    `(SELECT 'Launch' kind, id::text, name title, slug detail FROM launches WHERE workspace_id=$1 AND (name ILIKE $2 OR headline ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Campaign', id::text, name, goal FROM campaigns WHERE workspace_id=$1 AND (name ILIKE $2 OR goal ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Ads', id::text, name, platform FROM ad_campaigns WHERE workspace_id=$1 AND name ILIKE $2 ORDER BY created_at DESC LIMIT ${n})
     UNION ALL (SELECT 'Product', id::text, name, approved_description FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (name ILIKE $2 OR approved_description ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Customer', id::text, COALESCE(name, email, phone, 'Contact'), lifecycle FROM contacts WHERE workspace_id=$1 AND (name ILIKE $2 OR email ILIKE $2 OR company ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Mission', id::text, title, status FROM missions WHERE workspace_id=$1 AND (title ILIKE $2 OR objective ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Proposal', id::text, title, status FROM proposals WHERE workspace_id=$1 AND title ILIKE $2 ORDER BY created_at DESC LIMIT ${n})
     UNION ALL (SELECT 'Website', id::text, name, '/s/' || slug FROM sites WHERE workspace_id=$1 AND (name ILIKE $2 OR slug ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Page', id::text, title, CASE WHEN site_id IS NULL THEN '/p/' || slug ELSE 'Website page' END FROM site_pages WHERE workspace_id=$1 AND removed_at IS NULL AND (title ILIKE $2 OR slug ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Post', p.id::text, left(r.caption, 90), p.status FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND r.caption ILIKE $2 ORDER BY p.created_at DESC LIMIT ${n})
     UNION ALL (SELECT 'Agent', id::text, name, '@' || handle FROM custom_agents WHERE workspace_id=$1 AND status <> 'archived' AND (name ILIKE $2 OR handle ILIKE $2) LIMIT ${n})
     UNION ALL (SELECT 'Conversation', id::text, COALESCE(title, 'Conversation'), mode FROM conversations WHERE workspace_id=$1 AND title ILIKE $2 LIMIT ${n})
     UNION ALL (SELECT 'Commercial', id::text, name, template FROM commercial_projects WHERE workspace_id=$1 AND name ILIKE $2 LIMIT ${n})
     UNION ALL (SELECT 'Experiment', id::text, name, hypothesis FROM growth_experiments WHERE workspace_id=$1 AND (name ILIKE $2 OR hypothesis ILIKE $2) LIMIT ${n})`, [workspaceId, like]);
  return rows.map((h) => ({ ...h, href: hrefOf(h) }));
}
