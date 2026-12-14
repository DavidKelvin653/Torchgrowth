import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { completeLinkedInConnect, confirmConnection, startLinkedInConnect } from "@/domain/connections";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// Identity is supplied by a fake fetcher: no request reaches LinkedIn in these tests.
const fakeIdentity = (sub: string, name = "Ada Owner", scope = "openid profile w_member_social") => async () => ({ sub, name, picture: undefined, token: { access_token: "AT-" + sub, expires_in: 5184000, scope } });
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

let owner: string, ws: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});

describe("OAuth state handling (T02)", () => {
  it("builds an authorization URL with state, nonce and minimal scopes", async () => {
    const url = new URL(await startLinkedInConnect(owner, ws));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.searchParams.get("state")!.length).toBeGreaterThan(30);
    expect(url.searchParams.get("nonce")).toBeTruthy();
    const row = await q1<{ state_hash: string }>(`SELECT state_hash FROM oauth_states`);
    expect(row!.state_hash).not.toBe(url.searchParams.get("state")); // only a hash is stored
  });
  it("rejects a mismatched state and stores nothing", async () => {
    await startLinkedInConnect(owner, ws);
    await expect(completeLinkedInConnect(owner, { state: "forged", code: "c", error: null }, fakeIdentity("A"))).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
    expect(await q(`SELECT 1 FROM social_connections`)).toHaveLength(0);
  });
  it("rejects replay of a consumed state", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    await completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("A"));
    await expect(completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("A"))).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
  });
  it("rejects an expired state", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    await q(`UPDATE oauth_states SET expires_at = now() - interval '1 minute'`);
    await expect(completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("A"))).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
  });
  it("rejects a state started by another user", async () => {
    const other = await seedOwner("other@example.test");
    const st = stateOf(await startLinkedInConnect(owner, ws));
    await expect(completeLinkedInConnect(other, { state: st, code: "c", error: null }, fakeIdentity("A"))).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
  });
  it("handles user cancellation without storing anything", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    await expect(completeLinkedInConnect(owner, { state: st, code: null, error: "user_cancelled_authorize" }, fakeIdentity("A"))).rejects.toMatchObject({ code: "OAUTH_DENIED" });
    expect(await q(`SELECT 1 FROM social_connections`)).toHaveLength(0);
  });
});

describe("account binding (T03)", () => {
  it("binds the returned identity, encrypts the token and waits for confirmation", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    const r = await completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("SUB123"));
    expect(r.outcome).toBe("pending_confirmation");
    const c = await q1<{ status: string; author_urn: string; token_ciphertext: string; scopes: string[] }>(`SELECT * FROM social_connections WHERE id=$1`, [r.connectionId]);
    expect(c).toMatchObject({ status: "PENDING_CONFIRMATION", author_urn: "urn:li:person:SUB123", scopes: ["openid", "profile", "w_member_social"] });
    expect(c!.token_ciphertext).not.toContain("AT-SUB123");
    await confirmConnection(owner, ws, r.connectionId);
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [r.connectionId]))!.status).toBe("ACTIVE");
  });
  it("reconnect returning a different account never replaces the binding and pauses campaigns", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    const { connectionId } = await completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("RIGHT", "Right Person"));
    await confirmConnection(owner, ws, connectionId);
    const p = await q1<{ id: string }>(`INSERT INTO products(workspace_id, name) VALUES ($1,'B') RETURNING id`, [ws]);
    await q(`INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, status, authorized_policy_version) VALUES ($1,$2,'c',$3,'{1}','09:00','Africa/Lagos','2026-12-01','ACTIVE',1)`, [ws, connectionId, [p!.id]]);
    const st2 = stateOf(await startLinkedInConnect(owner, ws, connectionId));
    const r = await completeLinkedInConnect(owner, { state: st2, code: "c", error: null }, fakeIdentity("WRONG", "Wrong Person"));
    expect(r.outcome).toBe("mismatch");
    const c = await q1<{ status: string; external_account_id: string; author_urn: string; pending_display_name: string }>(`SELECT * FROM social_connections WHERE id=$1`, [connectionId]);
    expect(c).toMatchObject({ status: "ACCOUNT_MISMATCH", external_account_id: "RIGHT", author_urn: "urn:li:person:RIGHT", pending_display_name: "Wrong Person" });
    expect((await q1<{ status: string }>(`SELECT status FROM campaigns`))!.status).toBe("PAUSED");
    await expect(confirmConnection(owner, ws, connectionId)).rejects.toMatchObject({ code: "ACCOUNT_MISMATCH" });
  });
  it("reconnect with the same account refreshes the token", async () => {
    const st = stateOf(await startLinkedInConnect(owner, ws));
    const { connectionId } = await completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("SAME"));
    await confirmConnection(owner, ws, connectionId);
    await q(`UPDATE social_connections SET status='REAUTH_REQUIRED' WHERE id=$1`, [connectionId]);
    const st2 = stateOf(await startLinkedInConnect(owner, ws, connectionId));
    expect((await completeLinkedInConnect(owner, { state: st2, code: "c", error: null }, fakeIdentity("SAME"))).outcome).toBe("reconnected");
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [connectionId]))!.status).toBe("ACTIVE");
  });
  it("connections are isolated per workspace (T01 at domain level)", async () => {
    const ws2 = await seedWorkspace(owner, "MoneyShift Africa");
    const st = stateOf(await startLinkedInConnect(owner, ws));
    const { connectionId } = await completeLinkedInConnect(owner, { state: st, code: "c", error: null }, fakeIdentity("X"));
    await expect(confirmConnection(owner, ws2, connectionId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
