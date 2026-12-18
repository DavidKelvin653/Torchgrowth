import { scopeGranted } from "@/providers/oauth";
import { q1 } from "@/lib/db";
import { authForDispatch } from "../connections";
import type { Availability } from "./types";

/** First active, owner-confirmed connection for a platform, with a fresh (auto-refreshed) token. */
export async function readAuth(workspaceId: string, provider: string) {
  const c = await q1<{ id: string; author_urn: string }>(
    `SELECT id, author_urn FROM social_connections WHERE workspace_id=$1 AND provider=$2 AND status='ACTIVE' AND confirmed_at IS NOT NULL ORDER BY confirmed_at LIMIT 1`, [workspaceId, provider]);
  if (!c) return null;
  return (await authForDispatch(workspaceId, c.id, c.author_urn)).auth;
}

export async function hasConnection(workspaceId: string, provider: string, scope?: string): Promise<Availability | null> {
  const c = await q1<{ scopes: string[] }>(`SELECT scopes FROM social_connections WHERE workspace_id=$1 AND provider=$2 AND status='ACTIVE' AND confirmed_at IS NOT NULL LIMIT 1`, [workspaceId, provider]);
  if (!c) return { status: "needs_connection", detail: `Needs a connected, confirmed ${provider} account` };
  if (scope && !scopeGranted(c.scopes, scope)) return { status: "permission_restricted", detail: `The ${provider} account was not granted ${scope}` };
  return null;
}

export const ready = (detail = "Ready"): Availability => ({ status: "ready", detail });
