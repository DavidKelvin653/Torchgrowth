import { assertRoom } from "./plan-limits";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { hashPassword } from "@/lib/auth";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import type { Role } from "@/lib/roles";

/** Invitations are links the owner shares personally; Torch sends no email. Only the hash of a link is stored. */
const GIVEN = z.enum(["manager", "editor", "viewer", "staff"]);
export const Invite = z.object({ email: z.string().trim().toLowerCase().email().max(200), role: GIVEN }).strict();

export const listTeam = (ws: string) => q<{ id: string; email: string; role: Role; joined_at: Date }>(`SELECT u.id, u.email, m.role, m.joined_at FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY m.joined_at`, [ws]);
export const openInvites = (ws: string) => q<{ id: string; email: string; role: Role; expires_at: Date }>(`SELECT id, email, role, expires_at FROM workspace_invites WHERE workspace_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [ws]);

export async function invite(ws: string, userId: string, raw: unknown) {
  const b = Invite.parse(raw);
  if (await q1(`SELECT 1 FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 AND u.email=$2`, [ws, b.email])) throw new AppError("ALREADY_MEMBER", "This person is already in the team", 409);
  // A new link for the same address replaces the old one, so it takes no extra place.
  if (!(await q1(`SELECT 1 FROM workspace_invites WHERE workspace_id=$1 AND email=$2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`, [ws, b.email]))) await assertRoom(ws, "people");
  const token = randomToken(32);
  await tx(async (c) => {
    await q(`UPDATE workspace_invites SET revoked_at=now() WHERE workspace_id=$1 AND email=$2 AND accepted_at IS NULL AND revoked_at IS NULL`, [ws, b.email], c); // a new link replaces the old one
    await q(`INSERT INTO workspace_invites(workspace_id, email, role, token_hash, invited_by) VALUES ($1,$2,$3,$4,$5)`, [ws, b.email, b.role, sha256Hex(token), userId], c);
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "team.invite", metadata: { role: b.role } }, c);
  });
  return { url: `${env().APP_BASE_URL.replace(/\/$/, "")}/invite/${token}` };
}

export async function changeMember(ws: string, userId: string, memberId: string, role: Role | "remove") {
  await tx(async (c) => {
    const owners = await q<{ user_id: string }>(`SELECT user_id FROM workspace_members WHERE workspace_id=$1 AND role='owner' FOR UPDATE`, [ws], c);
    const m = await q1<{ role: Role }>(`SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2`, [ws, memberId], c);
    if (!m) throw notFound("Team member");
    // The creator's ownership is fixed: the brand always keeps an owner who can reach it.
    if (m.role === "owner" && (owners.length === 1 || (await q1(`SELECT 1 FROM workspaces WHERE id=$1 AND owner_id=$2`, [ws, memberId], c)))) throw new AppError("LAST_OWNER", "The brand's owner cannot be removed or changed", 409);
    if (role === "remove") await q(`DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2`, [ws, memberId], c);
    else await q(`UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2`, [ws, memberId, GIVEN.parse(role)], c);
    // Campaigns shared with them end with the role, so coming back later does not bring them back.
    await q(`UPDATE joint_access SET revoked_at=now() WHERE workspace_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [ws, memberId], c);
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: role === "remove" ? "team.remove" : "team.role", entityType: "user", entityId: memberId, metadata: { from: m.role, to: role } }, c);
  });
}
export async function revokeInvite(ws: string, userId: string, id: string) {
  if (!(await q1(`UPDATE workspace_invites SET revoked_at=now() WHERE workspace_id=$1 AND id=$2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`, [ws, id]))) throw notFound("Invitation");
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "team.invite_revoked" });
}

export const findInvite = (token: string) => q1<{ id: string; workspace_id: string; email: string; role: Role; brand: string; has_account: boolean }>(
  `SELECT i.id, i.workspace_id, i.email, i.role, w.name brand, EXISTS (SELECT 1 FROM users u WHERE u.email=i.email) has_account FROM workspace_invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND w.status='ACTIVE'`, [sha256Hex(token)]);

/** Accepts once. A new person sets a password; someone with an account must be signed in with the invited address. */
export async function accept(token: string, who: { userId: string; email: string } | { password: string }) {
  const hash = "password" in who ? await hashPassword(z.string().min(12, "Use at least 12 characters").max(500).parse(who.password)) : null;
  return tx(async (c) => {
    const i = await q1<{ id: string; workspace_id: string; email: string; role: Role }>(`UPDATE workspace_invites SET accepted_at=now() WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING id, workspace_id, email, role`, [sha256Hex(token)], c);
    if (!i) throw new AppError("INVITE_INVALID", "This invitation has expired or was already used. Ask for a new one.", 410);
    let userId: string;
    if ("userId" in who) {
      if (who.email.toLowerCase() !== i.email) throw new AppError("WRONG_ACCOUNT", "This invitation is for another email address. Sign in with that one.", 403);
      userId = who.userId;
    } else {
      const u = await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,$2,'member') ON CONFLICT (email) DO NOTHING RETURNING id`, [i.email, hash], c);
      if (!u) throw new AppError("ACCOUNT_EXISTS", "You already have an account. Sign in, then open this link again.", 409);
      userId = u.id;
    }
    await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [i.workspace_id, userId, i.role], c);
    await audit({ workspaceId: i.workspace_id, actor: `user:${userId}`, action: "team.joined", metadata: { role: i.role } }, c);
    return { userId, workspaceId: i.workspace_id };
  });
}
