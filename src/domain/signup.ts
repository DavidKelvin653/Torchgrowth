import { IANAZone } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { hashPassword } from "@/lib/auth";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { addFashion, FASHION } from "@/orders/packs";

/** Links are shared by hand; Torch sends nothing. Only hashes are stored, so a link is shown once. */
const base = () => env().APP_BASE_URL.replace(/\/+$/, "");
export const BUSINESSES = ["fashion", "shop", "services", "other"] as const;
export const LinkInput = z.object({ accounts: z.number().int().min(1).max(100), days: z.number().int().min(1).max(90), note: z.string().trim().max(80).nullable().default(null) }).strict();
export async function makeSignupLink(userId: string, raw: unknown) {
  const b = LinkInput.parse(raw), token = randomToken(24);
  await q(`INSERT INTO signup_links(token_hash, note, max_accounts, expires_at, created_by) VALUES ($1,$2,$3,now() + make_interval(days => $4),$5)`, [sha256Hex(token), b.note || null, b.accounts, b.days, userId]);
  await audit({ actor: `user:${userId}`, action: "signup.link", metadata: { accounts: b.accounts, days: b.days } });
  return { url: `${base()}/join/${token}` };
}
export async function stopSignupLink(userId: string, id: string) {
  if (!(await q1(`UPDATE signup_links SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id`, [id]))) throw notFound("Link");
  await audit({ actor: `user:${userId}`, action: "signup.link_stopped" });
}
const OPEN = `token_hash=$1 AND revoked_at IS NULL AND expires_at > now() AND used < max_accounts`;
export const signupOpen = async (token: string) => Boolean(await q1(`SELECT 1 FROM signup_links WHERE ${OPEN}`, [sha256Hex(token)]));
export const listSignupLinks = () => q<{ id: string; note: string | null; max_accounts: number; used: number; expires_at: Date }>(`SELECT id, note, max_accounts, used, expires_at FROM signup_links WHERE revoked_at IS NULL AND expires_at > now() AND used < max_accounts ORDER BY created_at DESC`);
/** Only what running the installation needs: who joined and how far they got. Nothing about their customers or money. */
export const listNewBusinesses = () => q<{ id: string; user_id: string; name: string; email: string; created_at: Date; minutes: number | null }>(`SELECT w.id, u.id user_id, w.name, u.email, s.created_at, round(extract(epoch FROM s.first_invoice_at - s.created_at)/60)::int minutes FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id JOIN users u ON u.id=w.owner_id WHERE s.signup_link_id IS NOT NULL ORDER BY s.created_at DESC LIMIT 200`);

const CURRENCY: Record<string, string> = { "Africa/Lagos": "NGN", "Africa/Accra": "GHS", "Africa/Nairobi": "KES", "Africa/Johannesburg": "ZAR" };
export const currencyOf = (tz: string) => CURRENCY[tz] ?? "NGN";
const Password = z.string().min(12, "Use at least 12 characters for the password").max(500);
export const AccountInput = z.object({ token: z.string().min(20).max(200), business: z.string().trim().min(1, "Write the name of your business").max(120), kind: z.enum(BUSINESSES), email: z.string().trim().toLowerCase().email("Check the email address").max(200), password: Password, timezone: z.string().max(60).default("") }).strict();
export async function createAccount(raw: unknown) {
  const b = AccountInput.parse(raw), tz = b.timezone && IANAZone.isValidZone(b.timezone) ? b.timezone : env().APP_DEFAULT_TIMEZONE, currency = currencyOf(tz);
  if (!(await signupOpen(b.token))) throw new AppError("LINK_CLOSED", "This link no longer works. Ask for a new one.", 410);
  const hash = await hashPassword(b.password);
  const made = await tx(async (c) => {
    // Counting and checking in one statement: two people cannot both take the last place.
    const link = await q1<{ id: string }>(`UPDATE signup_links SET used=used+1 WHERE ${OPEN} RETURNING id`, [sha256Hex(b.token)], c);
    if (!link) throw new AppError("LINK_CLOSED", "This link no longer works. Ask for a new one.", 410);
    // Always a member: only the person who runs this server is its owner.
    const u = await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,$2,'member') ON CONFLICT (email) DO NOTHING RETURNING id`, [b.email, hash], c);
    if (!u) throw new AppError("ACCOUNT_EXISTS", "This email already has an account. Sign in instead.", 409);
    const w = (await q1<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,$2,$3) RETURNING id`, [u.id, b.business, tz], c))!;
    await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [w.id, u.id], c);
    await q(`INSERT INTO workspace_setup(workspace_id, business, currency, signup_link_id) VALUES ($1,$2,$3,$4)`, [w.id, b.kind, currency, link.id], c);
    await audit({ workspaceId: w.id, actor: `user:${u.id}`, action: "signup.account", entityType: "workspace", entityId: w.id, metadata: { business: b.kind } }, c);
    return { userId: u.id, workspaceId: w.id };
  });
  // Drafts and defaults only. If this fails the account still works, and the pack can be added from its own page.
  if (b.kind === "fashion") await addFashion(made.workspaceId, made.userId, { steps: FASHION.steps, depositPercent: FASHION.depositPercent }).catch((e: Error) => log("warn", "fashion pack not added at sign-up", { workspaceId: made.workspaceId, err: e.message }));
  return made;
}
/** Where someone lands after signing in: a business that joined by itself goes straight to its work. */
export async function landing(userId: string) {
  const s = await q1<{ first_invoice_at: Date | null }>(`SELECT s.first_invoice_at FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id WHERE w.owner_id=$1 AND w.status='ACTIVE' AND s.signup_link_id IS NOT NULL ORDER BY s.created_at LIMIT 1`, [userId]);
  return s ? (s.first_invoice_at ? "/today" : "/start") : "/";
}

export async function makePasswordLink(byUserId: string, userId: string) {
  const token = randomToken(32);
  await tx(async (c) => {
    if (!(await q1(`SELECT 1 FROM users WHERE id=$1 AND disabled_at IS NULL`, [userId], c))) throw notFound("Account");
    await q(`DELETE FROM password_links WHERE user_id=$1`, [userId], c); // a new link replaces the old one
    await q(`INSERT INTO password_links(user_id, token_hash, expires_at, created_by) VALUES ($1,$2,now() + interval '24 hours',$3)`, [userId, sha256Hex(token), byUserId], c);
    await audit({ actor: `user:${byUserId}`, action: "auth.password_link", entityType: "user", entityId: userId }, c);
  });
  return { url: `${base()}/reset/${token}` };
}
export const passwordLinkOwner = (token: string) => q1<{ email: string }>(`SELECT u.email FROM password_links p JOIN users u ON u.id=p.user_id WHERE p.token_hash=$1 AND p.used_at IS NULL AND p.expires_at > now() AND u.disabled_at IS NULL`, [sha256Hex(token)]);
export async function setPassword(token: string, password: string) {
  const hash = await hashPassword(Password.parse(password));
  return tx(async (c) => {
    const p = await q1<{ user_id: string }>(`UPDATE password_links SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [sha256Hex(token)], c);
    if (!p || !(await q1(`UPDATE users SET password_hash=$2 WHERE id=$1 AND disabled_at IS NULL RETURNING id`, [p.user_id, hash], c))) throw new AppError("LINK_CLOSED", "This link no longer works. Ask for a new one.", 410);
    await q(`DELETE FROM sessions WHERE user_id=$1`, [p.user_id], c); // everyone who was signed in must sign in again
    await audit({ actor: `user:${p.user_id}`, action: "auth.password_changed" }, c);
    return { userId: p.user_id };
  });
}
