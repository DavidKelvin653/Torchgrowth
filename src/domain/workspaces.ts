import fs from "node:fs";
import { q, q1, tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { log } from "@/lib/log";
import { requireWorkspace } from "@/lib/workspace";
import { assetPath } from "@/media/storage";
import { disconnectConnection } from "./connections";

/**
 * Permanently deletes a workspace and all its data (connections/tokens, products, media files, posts,
 * campaigns, evidence, notifications). Posts already on LinkedIn are NOT deleted by this.
 * Refuses while a send is in flight. Tokens are revoked at LinkedIn first (best effort).
 */
export async function deleteWorkspace(userId: string, workspaceId: string, confirmName: string) {
  const ws = await requireWorkspace(userId, workspaceId);
  if (confirmName.trim() !== ws.name) throw new AppError("CONFIRMATION_MISMATCH", "Type the workspace name exactly to confirm", 422);
  const inflight = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE workspace_id=$1 AND status='SENDING'`, [ws.id]);
  if (inflight?.n) throw new AppError("IN_FLIGHT", "A post is being sent right now. Try again in a minute.", 409);

  const conns = await q<{ id: string }>(`SELECT id FROM social_connections WHERE workspace_id=$1 AND status <> 'DISCONNECTED'`, [ws.id]);
  let revoked = 0;
  for (const c of conns) if ((await disconnectConnection(userId, ws.id, c.id)).revoked) revoked++;

  const files = await q<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE workspace_id=$1`, [ws.id]);
  const counts = await tx(async (c) => {
    const posts = await q<{ id: string }>(`SELECT id FROM posts WHERE workspace_id=$1 FOR UPDATE`, [ws.id], c);
    for (const p of posts) await q(`SELECT graphile_worker.remove_job($1)`, [`publish:${p.id}`], c);
    const pubs = await q(`DELETE FROM publications WHERE workspace_id=$1 RETURNING 1`, [ws.id], c);
    await q(`DELETE FROM provider_media WHERE workspace_id=$1`, [ws.id], c);
    await q(`DELETE FROM occurrences WHERE workspace_id=$1`, [ws.id], c);
    await q(`UPDATE posts SET latest_revision_id=NULL, approved_revision_id=NULL WHERE workspace_id=$1`, [ws.id], c);
    await q(`DELETE FROM posts WHERE workspace_id=$1`, [ws.id], c);
    await q(`DELETE FROM campaigns WHERE workspace_id=$1`, [ws.id], c);
    await q(`UPDATE products SET cover_asset_id=NULL WHERE workspace_id=$1`, [ws.id], c);
    await q(`DELETE FROM workspaces WHERE id=$1`, [ws.id], c); // cascades products, assets, connections, members, notifications, usage, oauth states
    await q(`UPDATE audit_events SET workspace_id=NULL WHERE workspace_id=$1`, [ws.id], c);
    await audit({ workspaceId: null, actor: `user:${userId}`, action: "workspace.delete", entityType: "workspace", entityId: ws.id, metadata: { posts: posts.length, publications: pubs.length, files: files.length, revokedTokens: revoked } }, c);
    return { posts: posts.length, publications: pubs.length };
  });
  await (await import("./forget")).forgetInboxFiles(ws.id).catch((e: Error) => log("error", "chat files not removed", { workspaceId: ws.id, err: e.message }));
  let removed = 0;
  for (const f of files) {
    try {
      await fs.promises.rm(assetPath(f.storage_key), { force: true });
      removed++;
    } catch {
      /* invalid key or already gone */
    }
  }
  return { ...counts, files: removed, connections: conns.length, revokedTokens: revoked };
}
