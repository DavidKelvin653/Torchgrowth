import http from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { pool, q, q1, tx } from "@/lib/db";
import { migrate } from "@/lib/migrate";
import { encryptSecret } from "@/lib/crypto";
import { resetEnvCache } from "@/lib/env";
import { approvePost, createPost, schedulePost } from "@/domain/posts";
import { storeRendered } from "@/domain/assets";
import { setProviderOverride } from "@/providers/registry";
import { MockProvider } from "@/providers/mock";

/** Drops and recreates the isolated test database schema. Never points at a real database. */
export async function resetDb() {
  if (!process.env.DATABASE_URL?.includes("torch_test")) throw new Error("Refusing to reset a non-test database");
  resetEnvCache();
  await pool().query(`DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS graphile_worker CASCADE; DROP SCHEMA IF EXISTS graphile_migrate CASCADE; CREATE SCHEMA public;`);
  await migrate();
}

export async function seedOwner(email = "owner@example.test") {
  const u = await q1<{ id: string }>(`INSERT INTO users(email, password_hash) VALUES ($1,'x') RETURNING id`, [email]);
  return u!.id;
}

export async function seedWorkspace(ownerId: string, name = "Money Mechanics", tz = "Africa/Lagos") {
  const w = await q1<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone, brand_settings) VALUES ($1,$2,$3,$4) RETURNING id`, [ownerId, name, tz, JSON.stringify({ brandName: name, defaultHashtags: ["BusinessEducation"] })]);
  await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [w!.id, ownerId]);
  return w!.id;
}

export async function seedConnection(workspaceId: string, opts: { provider?: "mock" | "linkedin" | "youtube" | "instagram" | "facebook" | "google_ads" | "meta_ads"; status?: string; scopes?: string[]; expiresInSec?: number; sub?: string; confirmed?: boolean } = {}) {
  const sub = opts.sub ?? "sub" + Math.random().toString(36).slice(2, 10);
  const c = await q1<{ id: string }>(
    `INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, status, scopes, token_expires_at, confirmed_at)
     VALUES ($1,$2,$3,$4,'Test Member',$5,$6, now() + make_interval(secs => $7), CASE WHEN $8 THEN now() END) RETURNING id`,
    [workspaceId, opts.provider ?? "mock", sub, `urn:li:person:${sub}`, opts.status ?? "ACTIVE", opts.scopes ?? ["openid", "profile", "w_member_social"], opts.expiresInSec ?? 86400 * 30, opts.confirmed ?? true],
  );
  const enc = encryptSecret("fake-access-token", `social_connection:${c!.id}`);
  await q(`UPDATE social_connections SET token_ciphertext=$2, token_key_version=$3 WHERE id=$1`, [c!.id, enc.ciphertext, enc.keyVersion]);
  return c!.id;
}

export async function seedProduct(workspaceId: string, opts: { url?: string | null; confirmed?: boolean; facts?: string[]; description?: string; coverAssetId?: string | null } = {}) {
  const p = await q1<{ id: string }>(
    `INSERT INTO products(workspace_id, name, kind, approved_description, approved_facts, purchase_url, url_confirmed_at, cover_asset_id)
     VALUES ($1,'Money Mechanics','book',$2,$3,$4, CASE WHEN $5 THEN now() END, $6) RETURNING id`,
    [workspaceId, opts.description ?? "A practical guide to how money moves through a small business.", opts.facts ?? ["Explains cash flow with worked examples", "Shows how to price services for profit", "Includes a monthly money routine"], opts.url === undefined ? "https://example.com/money-mechanics" : opts.url, opts.confirmed ?? true, opts.coverAssetId ?? null],
  );
  return p!.id;
}

export async function seedImageAsset(workspaceId: string, w = 1080, h = 1080) {
  const png = await sharp({ create: { width: w, height: h, channels: 3, background: "#224466" } }).png().toBuffer();
  return (await storeRendered(workspaceId, png, w, h, "educational-tip", 1)).id;
}

/** Creates an approved post and schedules it at `at` (default now). Returns ids. */
export async function seedScheduledPost(workspaceId: string, connectionId: string, opts: { at?: Date; productId?: string | null; mediaAssetId?: string | null; campaignId?: string | null; caption?: string } = {}) {
  return tx(async (c) => {
    const { post, revision } = await createPost(c, {
      workspaceId, connectionId, productId: opts.productId ?? null, campaignId: opts.campaignId ?? null, userId: null, actor: "test",
      revision: { caption: opts.caption ?? "A useful note about cash flow.", hashtags: ["Finance"], mediaAssetId: opts.mediaAssetId ?? null, destinationUrl: null, source: "manual", generator: {} },
    });
    await approvePost(c, workspaceId, post.id, "user:test");
    await schedulePost(c, workspaceId, post.id, opts.at ?? new Date(), "test");
    return { postId: post.id, revisionId: revision.id };
  });
}

export async function postStatus(id: string) {
  return (await q1<{ status: string; status_reason: string | null }>(`SELECT status, status_reason FROM posts WHERE id=$1`, [id]))!;
}

export function installMock(behavior: ConstructorParameters<typeof MockProvider>[0] = {}) {
  const m = new MockProvider(behavior);
  setProviderOverride("mock", m);
  return m;
}

/** A local SIMULATED LinkedIn REST API for adapter tests. Not the real LinkedIn. */
export async function fakeLinkedIn(handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void) {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => handler(req, Buffer.concat(chunks), res));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export async function jobsFor(postId: string) {
  return q<{ task_identifier: string; run_at: Date; key: string | null }>(
    `SELECT t.identifier AS task_identifier, j.run_at, j.key FROM graphile_worker._private_jobs j JOIN graphile_worker._private_tasks t ON t.id=j.task_id WHERE j.key=$1`,
    [`publish:${postId}`],
  );
}

/** Simulates the worker picking up (and thus removing) the scheduled job before running it. */
export async function takeJob(postId: string) {
  await q(`SELECT graphile_worker.remove_job($1)`, [`publish:${postId}`]);
}
