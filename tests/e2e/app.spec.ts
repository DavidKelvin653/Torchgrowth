import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import pg from "pg";
import sharp from "sharp";
import { E2E_ENV } from "../../playwright.config";
import { OWNER } from "./global-setup";

// End-to-end against the real Next.js app, real PostgreSQL and the real worker process.
// The LinkedIn side uses the MOCK provider (labelled in the UI): nothing is published anywhere.

const db = () => new pg.Client({ connectionString: E2E_ENV.DATABASE_URL });
async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = db();
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

const STATE = "data/e2e-session.json";
/** Logs in once and reuses the session cookie (the login rate limiter allows 8 attempts per 15 min per email). */
async function login(page: Page) {
  if (fs.existsSync(STATE)) {
    await page.context().addCookies(JSON.parse(fs.readFileSync(STATE, "utf8")).cookies);
    await page.goto("/");
    if (!page.url().includes("/login")) return;
  }
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/");
  await page.context().storageState({ path: STATE });
}

const COVER = "data/e2e-cover.png";
test.beforeAll(async () => {
  const svg = `<svg width="600" height="900" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="900" fill="#1F3B57"/><rect x="40" y="40" width="520" height="820" fill="none" stroke="#E8C27A" stroke-width="8"/><rect x="90" y="330" width="420" height="16" fill="#E8C27A"/><rect x="90" y="380" width="300" height="12" fill="#E8C27A" opacity=".7"/></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(COVER);
});

test("T01/T21: private routes require auth and CSRF", async ({ page, request }) => {
  expect((await request.get("/api/posts")).status()).toBe(401);
  expect((await request.post("/api/system/stop", { data: { stopped: true } })).status()).toBe(401);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await login(page);
  // Authenticated but without CSRF token → rejected.
  const r = await page.request.post("/api/system/stop", { data: { stopped: true } });
  expect(r.status()).toBe(403);
  expect((await r.json()).error.code).toBe("CSRF_REJECTED");
  expect((await sql<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`))[0]!.value.stopped).toBe(false);
  const health = await (await request.get("/api/health/ready")).json();
  expect(Object.keys(health).sort()).toEqual(["database", "status", "worker"]);
});

test("vertical slice: connect (mock) → product → generate → preview → publish → evidence", async ({ page }) => {
  await login(page);

  // Connect and explicitly confirm the account.
  await page.goto("/connections");
  await expect(page.getByText("LinkedIn is not set up on this server yet")).toBeVisible();
  await page.getByRole("button", { name: /Add MOCK account/ }).click();
  await expect(page.getByText("Confirm this account")).toBeVisible();
  await page.getByRole("checkbox", { name: /is the profile the/ }).check();
  await page.getByRole("button", { name: "Confirm account" }).click();
  await expect(page.getByText("Connected & confirmed")).toBeVisible();

  // Upload a cover with rights confirmation; create a product; confirm its link.
  await page.goto("/library");
  await page.getByLabel("Choose file").setInputFiles(COVER);
  await page.getByRole("checkbox", { name: /own or am licensed/ }).check();
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.locator("text=valid").first()).toBeVisible();
  await page.getByRole("button", { name: "+ Add product" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Money Mechanics");
  await page.getByLabel("Approved description").fill("A practical guide to how money moves through a small business.");
  await page.getByLabel(/Approved facts/).fill("Explains cash flow with worked examples\nShows how to price services for profit\nIncludes a simple monthly money routine");
  await page.getByLabel("Purchase link (https)").fill("https://example.com/money-mechanics");
  await page.getByLabel("Cover image").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByRole("button", { name: /I checked it: confirm link/ }).click();
  await expect(page.getByText("link confirmed")).toBeVisible();

  // Generate from approved facts with no AI model, render the graphic, preview.
  await page.goto("/studio");
  await page.getByLabel("Product (optional)").selectOption({ label: "Money Mechanics" });
  await page.getByLabel("Content angle").selectOption("book-feature");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByText("Written by deterministic templates from approved facts only.")).toBeVisible();
  const preview = page.getByRole("article", { name: "Post preview" });
  await expect(preview).toContainText("Money Mechanics");
  await expect(preview).toContainText("https://example.com/money-mechanics");
  const img = preview.getByRole("img", { name: "Attached graphic preview" });
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1080);
  await page.screenshot({ path: "docs/screenshots/mock-studio-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/posts\//);

  // Explicit confirmation, then the worker publishes via the MOCK provider.
  await page.getByRole("button", { name: "Publish now…" }).click();
  await expect(page.getByText("Send to the MOCK provider (nothing is published).")).toBeVisible();
  await page.getByRole("checkbox", { name: /approve this exact post/ }).check();
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/publish-now")),
    page.getByRole("button", { name: "Confirm publish" }).click(),
  ]);
  expect(resp.status(), await resp.text()).toBe(200);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Publication evidence")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByText("Provider accepted", { exact: true })).toBeVisible();
  await expect(page.getByText("MOCK receipt: nothing was sent to LinkedIn.")).toBeVisible();
  await expect(page.getByText(/urn:li:share:MOCK-/).first()).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/mock-post-evidence-desktop.png", fullPage: true });

  const rows = await sql<{ status: string; evidence_level: string; is_mock: boolean; attempts: number }>(
    `SELECT p.status, pb.evidence_level, pb.is_mock, (SELECT count(*)::int FROM publish_attempts a WHERE a.post_id=p.id) attempts FROM posts p JOIN publications pb ON pb.post_id=p.id`);
  expect(rows).toEqual([{ status: "PROVIDER_ACCEPTED", evidence_level: "PROVIDER_ACCEPTED", is_mock: true, attempts: 1 }]);

  // Dashboard counts match the database (T24).
  await page.goto("/dashboard?tab=activity");
  await expect(page.getByText(/Accepted \(30d\) · 1 mock/)).toBeVisible();
  await expect(page.getByText("Worker online").first()).toBeVisible();
});

test("campaign: create draft, authorize, exact UTC slots for 09:00 Africa/Lagos", async ({ page }) => {
  await login(page);
  await page.goto("/campaigns/new");
  await page.getByLabel("Name", { exact: true }).fill("MMM daily 9am");
  await page.getByRole("button", { name: "Save draft campaign" }).click();
  await page.waitForURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await expect(page.getByText("draft", { exact: true })).toBeVisible();
  const slots = page.locator("li", { hasText: "Africa/Lagos" }).filter({ hasText: /T08:00:00Z/ });
  expect(await slots.count()).toBeGreaterThanOrEqual(5);
  await page.getByRole("checkbox", { name: /I authorize this campaign/ }).check();
  await page.getByRole("button", { name: /Authorize & activate/ }).click();
  await expect(page.getByText("active", { exact: true })).toBeVisible();
  // Worker planner materializes occurrences within ~1 minute.
  await expect(async () => {
    const n = await sql<{ n: number }>(`SELECT count(*)::int n FROM occurrences`);
    expect(n[0]!.n).toBeGreaterThanOrEqual(7);
  }).toPass({ timeout: 80_000 });
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText(/Paused\. No new sends will start\./)).toBeVisible();
});

test("T01: workspaces are isolated", async ({ page }) => {
  await login(page);
  const owner = await sql<{ id: string }>(`SELECT id FROM users WHERE email=$1`, [OWNER.email]);
  const [ws1] = await sql<{ id: string }>(`SELECT workspace_id AS id FROM workspace_members WHERE user_id=$1 LIMIT 1`, [owner[0]!.id]);
  const [conn] = await sql<{ id: string }>(`INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, status) VALUES ($1,'mock','iso-'||gen_random_uuid(),'urn:li:person:iso','ACTIVE') RETURNING id`, [ws1!.id]);
  const [post] = await sql<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,'DRAFT') RETURNING id`, [ws1!.id, conn!.id]);
  const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#000" } }).png().toBuffer();
  const key = `aa/${crypto.randomUUID()}.png`;
  fs.mkdirSync(`${E2E_ENV.ASSET_ROOT}/aa`, { recursive: true });
  fs.writeFileSync(`${E2E_ENV.ASSET_ROOT}/${key}`, png);
  await sql(`INSERT INTO assets(workspace_id, kind, storage_key, sha256, mime, byte_size, validation_status) VALUES ($1,'image',$2,'x','image/png',$3,'VALID')`, [ws1!.id, key, png.length]);
  // Sanity: the owner can read its own post and asset.
  expect((await page.request.get(`/api/posts/${post!.id}`, { headers: { "x-workspace-id": ws1!.id } })).status()).toBe(200);
  const [ws2] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name) VALUES ($1,'MoneyShift Africa') RETURNING id`, [owner[0]!.id]);
  await sql(`INSERT INTO workspace_members(workspace_id, user_id) VALUES ($1,$2)`, [ws2!.id, owner[0]!.id]);
  const r = await page.request.get(`/api/posts/${post!.id}`, { headers: { "x-workspace-id": ws2!.id } });
  expect(r.status()).toBe(404);
  const foreign = await page.request.get(`/api/posts`, { headers: { "x-workspace-id": "00000000-0000-4000-8000-000000000000" } });
  expect(foreign.status()).toBe(404);
  // Media of a workspace the user does not belong to is not served.
  const [stranger] = await sql<{ id: string }>(`INSERT INTO users(email, password_hash) VALUES ('stranger@e2e.test','x') RETURNING id`);
  const [ws3] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name) VALUES ($1,'Not yours') RETURNING id`, [stranger!.id]);
  const [asset] = await sql<{ id: string }>(`SELECT id FROM assets WHERE storage_key=$1`, [key]);
  expect((await page.request.get(`/api/assets/${asset!.id}/file`)).status()).toBe(200);
  await sql(`UPDATE assets SET workspace_id=$1 WHERE id=$2`, [ws3!.id, asset!.id]);
  expect((await page.request.get(`/api/assets/${asset!.id}/file`)).status()).toBe(404);
});

test("phase 2: carousel post, budget planner, owner metrics → analytics, optimizer view", async ({ page }) => {
  await login(page);
  // Carousel (PDF document post) from the Studio.
  await page.goto("/studio");
  await page.locator("summary", { hasText: "Design a template graphic" }).click();
  await page.getByLabel("Headline", { exact: true }).fill("Three money habits that compound");
  await page.getByLabel(/Benefits \/ video highlights/).fill("Track cash weekly\nPrice for profit");
  await page.getByLabel("Button text").fill("Get the book");
  await page.getByRole("button", { name: "Make carousel (PDF)" }).click();
  await expect(page.getByText(/Carousel ready: 4-page PDF/)).toBeVisible();
  await expect(page.getByRole("img", { name: "Slide 4" })).toBeVisible();
  await page.getByLabel("Caption").fill("Three money habits that compound. Swipe through.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/posts\//);
  await expect(page.getByText("Open PDF (4 pages)")).toBeVisible();
  const postId = page.url().split("/posts/")[1]!;

  // Budget planner: owner inputs only; projections + affordability; real results override benchmarks.
  await page.goto("/budget?tab=calculator");
  await expect(page.getByText("You pay the platforms directly; Torch never holds advertising money.")).toBeVisible();
  await page.getByLabel("Plan name").fill("Masterclass launch");
  await page.getByLabel("Total budget").fill("30000");
  await page.getByLabel("Start").fill("2027-01-01");
  await page.getByLabel("End").fill("2027-01-30");
  await page.getByLabel("Cost/click").fill("100");
  await page.getByLabel("Conv. rate %").fill("2");
  await page.getByLabel("Product price").fill("15000");
  await page.getByLabel("Gross margin %").fill("60");
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByRole("heading", { name: "Masterclass launch" })).toBeVisible();
  await expect(page.getByText("NGN 180", { exact: true })).toBeVisible();
  await expect(page.getByText(/headroom per sale/)).toBeVisible();
  await page.getByLabel("Period start").fill("2027-01-01");
  await page.getByLabel("Period end").fill("2027-01-03");
  await page.getByLabel("Spend (NGN)").fill("3000");
  await page.getByLabel("Clicks").fill("20");
  await page.getByRole("button", { name: "Add results" }).click();
  await expect(page.getByText("NGN 150")).toBeVisible();
  await expect(page.getByText("(your results)").first()).toBeVisible();

  // Analytics is honest when empty.
  await page.goto("/analytics?tab=channels");
  await expect(page.getByText("No performance data yet")).toBeVisible();

  // TEST-ONLY: mark this post as a real (non-mock) publication in the isolated e2e DB so the owner-metrics form can be exercised.
  const [p] = await sql<{ workspace_id: string; connection_id: string; latest_revision_id: string }>(`SELECT workspace_id, connection_id, latest_revision_id FROM posts WHERE id=$1`, [postId]);
  await sql(`UPDATE social_connections SET provider='linkedin' WHERE id=$1`, [p!.connection_id]);
  await sql(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level, is_mock)
             SELECT $1,$2,$3,$4,'linkedin',author_urn,'urn:li:share:9001', now() - interval '2 days','OWNER_VERIFIED', false FROM social_connections WHERE id=$3`, [p!.workspace_id, postId, p!.connection_id, p!.latest_revision_id]);
  await page.goto(`/posts/${postId}`);
  await page.getByLabel("impressions").fill("2000");
  await page.getByLabel("reactions").fill("60");
  await page.getByLabel("comments").fill("12");
  await page.getByRole("button", { name: "Save figures" }).click();
  await expect(page.getByRole("cell", { name: "owner-entered" })).toBeVisible();
  await page.goto("/analytics?tab=channels");
  await expect(page.getByText("3.6%").first()).toBeVisible();
  await expect(page.getByText("owner-entered").first()).toBeVisible();
  await sql(`UPDATE social_connections SET provider='mock' WHERE id=$1`, [p!.connection_id]);

  // Optimizer view on the campaign page.
  const [camp] = await sql<{ id: string }>(`SELECT id FROM campaigns LIMIT 1`);
  await page.goto(`/campaigns/${camp!.id}`);
  await expect(page.getByText("Learning mode: each slot's angle is chosen by Thompson sampling")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Chance best" })).toBeVisible();
});

test("pre-launch: go-live checklist, send preview and Android install files", async ({ page, request }) => {
  await login(page);
  await page.goto("/launch");
  await expect(page.getByRole("heading", { name: "Go live with LinkedIn" })).toBeVisible();
  await expect(page.getByText(`${E2E_ENV.LINKEDIN_REDIRECT_URI}`)).toBeVisible();
  await expect(page.getByText(/client ID missing, client secret missing/)).toBeVisible();
  await expect(page.getByText(/LINKEDIN_API_VERSION is not set/)).toBeVisible();

  await page.goto("/studio");
  await page.getByLabel("Caption").fill("Cash (flow) is the oxygen of a small business.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/posts\//);
  await expect(page.getByRole("heading", { name: "Ready to send?" })).toBeVisible();
  await page.getByText("What will be sent to LinkedIn").click();
  await expect(page.getByText(/"commentary": "Cash \\\\\(flow\\\\\) is the oxygen/)).toBeVisible();
  await expect(page.getByText("Authorization: Bearer •••• (never shown)")).toBeVisible();

  const m = await request.get("/manifest.webmanifest");
  expect(m.status()).toBe(200);
  expect((await m.json()).icons.length).toBeGreaterThanOrEqual(4);
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toMatch(/javascript/);
  expect((await request.get("/icons/maskable-512.png")).status()).toBe(200);
  expect((await request.get("/offline.html")).status()).toBe(200);
});

test("MVP 2: tracking bots, tracked link redirect + conversion, daily report, honest platform states", async ({ page, request }) => {
  await login(page);
  await page.goto("/bots");
  for (const name of ["Torch Performance", "Torch Trends", "Torch Competitor", "Torch Conversion", "Torch Advertising", "Torch GitHub", "Torch Opportunity", "Torch Feedback", "Torch Strategy", "Guardian"])
    await expect(page.getByRole("heading", { name })).toBeVisible();
  const guardian = page.locator("section", { has: page.getByRole("heading", { name: "Guardian" }) });
  await guardian.getByRole("button", { name: "Turn on" }).click();
  await expect(guardian.getByRole("button", { name: "Turn off" })).toBeVisible();
  await guardian.getByRole("button", { name: "Run now" }).click();
  await expect(guardian.getByText(/^ok: \d+ item\(s\) need attention\.$/)).toBeVisible();
  const trends = page.locator("section", { has: page.getByRole("heading", { name: "Torch Trends" }) });
  await expect(trends.getByText("Needs a connected, confirmed youtube account")).toBeVisible();

  await page.goto("/conversions");
  await page.getByLabel("Destination (https)").fill("https://example.com/money-mechanics");
  await page.getByLabel("Label").fill("Book link");
  await page.getByRole("button", { name: "Create link" }).click();
  const code = (await page.getByText(/Created: /).textContent())!.match(/\/r\/([A-Za-z0-9_-]+)/)![1]!;
  const r = await request.get(`/r/${code}`, { maxRedirects: 0, headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14) Mobile" } });
  expect(r.status()).toBe(302);
  expect(r.headers()["location"]).toBe("https://example.com/money-mechanics");
  await page.getByLabel("Amount").fill("15000");
  await page.getByLabel("From link").selectOption({ label: "Book link" });
  const [sale] = await Promise.all([page.waitForResponse((x) => x.url().endsWith("/api/conversions")), page.getByRole("button", { name: "Record sale" }).click()]);
  expect(sale.status(), await sale.text()).toBe(200);
  await page.reload();
  await expect(page.getByRole("cell", { name: "100.0%" })).toBeVisible();

  await page.goto("/reports");
  await page.getByRole("button", { name: /Generate today/ }).click();
  await expect(page.getByText(/^Report for \d{4}-\d{2}-\d{2}$/)).toBeVisible();

  await page.goto("/youtube");
  await expect(page.getByText("Not configured")).toBeVisible();
  await expect(page.getByText(/Server is missing YOUTUBE_CLIENT_ID/)).toBeVisible();
  await page.goto("/instagram");
  await expect(page.getByText("Not configured")).toBeVisible();
  await expect(page.getByText(/Server is missing FACEBOOK_APP_ID.*FACEBOOK_CONFIG_ID.*Meta Unified Login/)).toBeVisible();
  await expect(page.getByText(/Publishing is blocked here: Instagram downloads media/)).toBeVisible();
  await page.goto("/facebook");
  await expect(page.getByText(/Server is missing FACEBOOK_APP_ID/)).toBeVisible();
  await page.goto("/tiktok");
  await expect(page.getByText(/Server is missing TIKTOK_CLIENT_KEY/)).toBeVisible();
  await expect(page.getByText(/direct posts are/)).toBeVisible();
  await page.goto("/ai");
  await expect(page.getByText("No AI provider yet")).toBeVisible();
  await expect(page.locator("b", { hasText: "Commander" })).toBeVisible();
  await expect(page.getByText("Agents can never spend money.", { exact: false })).toBeVisible();
  await page.goto("/competitors");
  await expect(page.getByText("LinkedIn's API exposes no competitor data for personal profiles, and scraping is not allowed.")).toBeVisible();
});

/** SIMULATED OpenAI-compatible model server (no real AI provider is called). Answers streaming and non-streaming calls. */
async function fakeModelServer(reply: string | ((body: { messages?: { role: string; content: unknown }[] }) => string)) {
  const requests: { model: string; stream: boolean; tools: number; system: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url?.endsWith("/models")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "torch-small" }, { id: "torch-big" }] }));
      const j = JSON.parse(body || "{}");
      const system = JSON.stringify(j.messages ?? []);
      requests.push({ model: j.model, stream: Boolean(j.stream), tools: (j.tools ?? []).length, system });
      const text = typeof reply === "string" ? reply : reply(j);
      const sent = Math.min(321, Math.floor(system.length / 4)), usage = { prompt_tokens: sent, completion_tokens: 45, total_tokens: sent + 45 }; // never more than was sent, or the spending guard suspends the provider
      if (!j.stream) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "c1", object: "chat.completion", created: 1, model: j.model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: object, finish: string | null = null, u?: object) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: j.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(u ? { usage: u } : {}) })}\n\n`;
      res.write(chunk({ role: "assistant", content: "" }));
      for (const w of text.split(/(?<= )/)) res.write(chunk({ content: w }));
      res.write(chunk({}, "stop", usage));
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, requests, close: () => new Promise((r) => server.close(r)) };
}

test("MVP 3: AI Engine setup, Torch Arena auto-routing, streaming reply, saved history (SIMULATED model server)", async ({ page }) => {
  const model = await fakeModelServer("**Plan:** post twice a week and review the Tracker report on Fridays.");
  try {
    await login(page);
    await page.goto("/");
    await expect(page.getByText("No AI model connected yet.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

    await page.goto("/ai");
    await page.getByRole("button", { name: "Add a provider" }).click();
    await page.getByLabel("Name").fill("Local test model");
    await page.getByLabel("Base URL").fill(model.url);
    await page.getByLabel("Light model (routine tasks)").fill("torch-small");
    await page.getByLabel("Strong model (planning)").fill("torch-big");
    await page.getByRole("button", { name: "Save provider" }).click();
    await expect(page.locator("b", { hasText: "Local test model" })).toBeVisible();
    await page.getByRole("button", { name: "Check (free)" }).click();
    await expect(page.getByText("Reachable; 2 models listed").first()).toBeVisible();

    await page.goto("/");
    await expect(page.getByText(/What should we grow for/)).toBeVisible();
    await page.getByLabel("Message the Torch agents").fill("How did my views and engagement do this week?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Tracker").first()).toBeVisible();
    await expect(page.getByText("post twice a week and review the Tracker report on Fridays.")).toBeVisible();
    await expect(page).toHaveURL(/\/\?c=[0-9a-f-]{36}/);
    await expect(page.getByText(/torch-small · 366 tokens/)).toBeVisible();
    expect(model.requests[0]).toMatchObject({ model: "torch-small", stream: true });
    expect(model.requests[0]!.tools).toBeGreaterThan(0); // Tracker's Guardian-checked tools were offered

    // Saved and resumable.
    await page.reload();
    await expect(page.getByText("post twice a week and review the Tracker report on Fridays.")).toBeVisible();
    await expect(page.getByRole("link", { name: /How did my views and engagement/ })).toBeVisible();
    const rows = await sql<{ role: string; agent: string | null; status: string }>(`SELECT role, agent, status FROM messages ORDER BY seq`);
    expect(rows).toEqual([{ role: "user", agent: null, status: "complete" }, { role: "assistant", agent: "tracker", status: "complete" }]);
    expect(await sql(`SELECT status, input_tokens, output_tokens FROM ai_usage`)).toEqual([{ status: "ok", input_tokens: 321, output_tokens: 45 }]);
  } finally {
    await model.close();
  }
});

test("MVP 3: Team Arena, a worker-run mission, Approval Centre and Business Memory (SIMULATED model server)", async ({ page }) => {
  const model = await fakeModelServer((b) => {
    const all = JSON.stringify(b.messages ?? []);
    if (all.includes("You are planning run")) return JSON.stringify({ tasks: [
      { key: "t1", agent: "scout", title: "Check bot findings", instructions: "Summarise open findings", dependsOn: [] },
      { key: "t2", agent: "tracker", title: "Review performance", instructions: "Summarise post performance", dependsOn: [] },
      { key: "t3", agent: "creative", title: "Propose three hooks", instructions: "Use the findings", dependsOn: ["t1", "t2"] },
    ], notes: "Two checks in parallel, then content." });
    if (all.includes("Review a mission run")) return JSON.stringify({ summary: "Checks and hooks done; no growth measured yet.", metrics: [], nextFocus: "Approve the hooks" });
    if (all.includes("[Team Arena]")) return "Specialist finding: focus on short vertical videos.";
    if (all.includes("Specialist contributions")) return "Team plan: Scout researches, Creative drafts, Boost tests a small budget.";
    return "Task finished with real tool results.";
  });
  try {
    await sql(`UPDATE ai_providers SET base_url=$1`, [model.url]);
    await login(page);
    await page.goto("/");
    await page.getByRole("button", { name: "New conversation" }).click();
    await page.getByRole("radio", { name: "Team" }).click();
    await page.getByLabel("Message the Torch agents").fill("Plan next week's content across Instagram and YouTube");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Team plan: Scout researches, Creative drafts, Boost tests a small budget.")).toBeVisible({ timeout: 30000 });
    await expect(page.getByLabel("Specialist contributions").locator("details")).toHaveCount(3);
    await page.getByLabel("Specialist contributions").locator("summary").first().click();
    await expect(page.getByText("Specialist finding: focus on short vertical videos.").first()).toBeVisible();

    // Mission mode: created in the Arena, executed by the real worker process.
    await page.getByRole("radio", { name: "Mission" }).click();
    await page.getByLabel("Message the Torch agents").fill("Grow my Instagram audience this month and increase book sales");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Mission created.")).toBeVisible();
    await page.getByRole("link", { name: "Missions", exact: true }).last().click();
    await expect(page).toHaveURL(/\/missions\?m=/);
    await expect(async () => {
      await page.reload();
      await expect(page.getByText("completed").first()).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 90000, intervals: [2000] });
    await expect(page.getByText("Checks and hooks done; no growth measured yet.").first()).toBeVisible();
    await expect(page.getByText(/Commander planned 3 task/)).toBeVisible();
    const tasks = await sql<{ seq: number; status: string }>(`SELECT seq, status FROM mission_tasks ORDER BY seq`);
    expect(tasks).toEqual([{ seq: 1, status: "done" }, { seq: 2, status: "done" }, { seq: 3, status: "done" }]);
    const t3 = model.requests.find((r) => r.system.includes("Propose three hooks"));
    expect(t3?.system).toContain("Task finished with real tool results."); // dependency results were shared

    await page.goto("/approvals");
    await expect(page.getByText("Agent actions waiting (0)")).toBeVisible();
    await page.goto("/memory");
    await expect(page.getByText(/Mission "Grow my Instagram audience/)).toBeVisible(); // mission outcome remembered
    await page.getByLabel("What should the agents know?").fill("Never post on Sundays.");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Never post on Sundays.")).toBeVisible();
  } finally {
    await model.close();
  }
});

test("T27: @mention autocomplete with keyboard selection, chips and availability", async ({ page }) => {
  await login(page);
  await page.goto("/");
  const box = page.getByLabel("Message the Torch agents");
  await box.click();
  await box.pressSequentially("Ask @sco");
  const list = page.getByRole("listbox", { name: "Mention suggestions" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option").first()).toContainText("@Scout");
  await box.press("Enter");
  await expect(page.getByLabel("Mentions").getByText("@Scout")).toBeVisible();
  await expect(box).toHaveValue("Ask @Scout ");
  await page.getByRole("button", { name: "Mention an agent, model or item" }).click();
  await box.pressSequentially("Brand");
  await expect(list.getByRole("option", { name: /Brand/ }).first()).toBeVisible();
  await box.press("Escape");
  await expect(list).toBeHidden();
  await page.getByRole("button", { name: "Remove mention Scout" }).click();
  await expect(page.getByLabel("Mentions")).toBeHidden();
});

test("T28: Agent Builder: describe, review, save, activate, then @mention it in the Arena", async ({ page }) => {
  await login(page);
  await page.goto("/builder"); await page.getByText("Fill in an agent yourself").click();
  await page.getByLabel("What should this agent do?").fill("Answer wholesale enquiries about our products and look up customers, friendly and brief");
  await page.getByRole("button", { name: "Draft agent" }).click();
  await expect(page.getByText(/Drafted (by your AI Engine|from a template)/)).toBeVisible();
  await page.getByLabel("Name").fill("Wholesale Desk");
  await page.getByLabel("Handle (@mention)").fill("wholesale-desk");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page).toHaveURL(/\/builder\?a=/);
  await expect(page.getByText("@wholesale-desk · version 1")).toBeVisible();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("button", { name: "Move to draft" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Version history" })).toBeVisible();
  await page.goto("/");
  const box = page.getByLabel("Message the Torch agents");
  await box.click();
  await box.pressSequentially("@Wholes");
  await expect(page.getByRole("listbox", { name: "Mention suggestions" }).getByRole("option").first()).toContainText("Wholesale Desk");
});

test("T47: the owner adds a tool without code, sees the exact request, and gives it to an agent that asks first", async ({ page }) => {
  await login(page);
  page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/builder"); await page.getByRole("link", { name: "Your tools" }).click();
  await page.getByRole("button", { name: "Add a tool" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Book a rider"); await page.getByLabel("When should an agent use it?").fill("Books a rider to bring a parcel to a city");
  await page.getByLabel(/^Changes or sends something/).check(); await page.getByLabel("Method").selectOption("POST"); await page.getByLabel("Web address").fill("https://api.example.com/bookings");
  await page.getByRole("button", { name: "Add an input" }).click(); await page.getByLabel("Input 1 name").fill("city"); await page.getByLabel("Input 1 meaning").fill("City");
  await page.getByRole("combobox", { name: "Key", exact: true }).selectOption("bearer"); await page.getByLabel("Your key").fill("e2e-secret-key-1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "docs/screenshots/builder-tool-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Save tool" }).click();
  await expect(page.getByRole("heading", { name: /Book a rider/ })).toBeVisible();
  await page.getByText("Test", { exact: true }).click(); await page.getByLabel("City").fill("Lagos"); await page.getByRole("button", { name: "Show what it would send" }).click();
  await expect(page.getByText("Nothing was sent.", { exact: false })).toBeVisible(); await expect(page.getByText('{"city":"Lagos"}')).toBeVisible();
  expect(await page.content()).not.toContain("e2e-secret-key-1");
  await page.getByRole("button", { name: "Switch on" }).click(); await expect(page.getByRole("button", { name: "Switch off" })).toBeVisible();
  const [a] = await sql<{ id: string }>(`SELECT id FROM custom_agents WHERE handle='wholesale-desk'`);
  await page.goto(`/builder?a=${a!.id}`);
  await page.getByText("Its work, tools and limits").click(); await page.getByText(/^Actions \(need your approval\)/).click(); await page.getByLabel(/^Book a rider/).check();
  await page.getByLabel("What it may do").selectOption("ask"); await page.getByLabel(/^Goals/).fill("Parcels leave the same day");
  await page.getByRole("button", { name: "Save new version" }).click(); await expect(page.getByText("@wholesale-desk · version 2")).toBeVisible();
  const [c] = await sql<{ config: { tools: string[]; autonomy: string; objectives: string[] } }>(`SELECT v.config FROM custom_agent_versions v WHERE agent_id='${a!.id}' AND version=2`);
  expect(c!.config.tools).toContain("api_book_a_rider"); expect(c!.config).toMatchObject({ autonomy: "ask", objectives: ["Parcels leave the same day"] });
});

test("T48: the owner builds a workflow on a phone, tries it out, and it waits for a yes and for approval", async ({ page }) => {
  await login(page);
  page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/workflows"); await expect(page.locator("main form").first()).not.toHaveAttribute("inert"); await fits(); await page.screenshot({ path: "docs/screenshots/workflows-mobile.png", fullPage: true });
  await page.getByRole("link", { name: "Create Workflow" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Rider for Lagos");
  const agent = page.getByRole("combobox", { name: "Agent that does the work" }); await agent.selectOption({ value: await agent.locator("option", { hasText: "Wholesale Desk" }).getAttribute("value") as string });
  const add = page.getByRole("combobox", { name: "Add a step", exact: true });
  await add.selectOption("ask"); await page.getByLabel("Question for you", { exact: true }).fill("Send a rider today?");
  await add.selectOption("if"); await page.getByRole("combobox", { name: "Insert into Look at" }).selectOption({ label: "Ask me: yes or no" }); await expect(page.getByLabel("Look at", { exact: true })).toHaveValue("{{steps.step1.answer}}"); await page.getByLabel(/^Value/).fill("yes");
  await page.getByRole("combobox", { name: "Add a step: Then" }).selectOption("tool"); await page.getByRole("combobox", { name: "Tool", exact: true }).selectOption("api_book_a_rider"); await page.getByLabel("city", { exact: true }).fill("Lagos");
  await fits(); await page.screenshot({ path: "docs/screenshots/workflow-editor-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Save workflow" }).click(); await expect(page.getByRole("heading", { name: "Rider for Lagos" })).toBeVisible(); await expect(page.getByRole("button", { name: "Switch on" })).toHaveCount(0);
  await page.getByRole("button", { name: "Try it out" }).click(); await expect(page.getByText("Would ask for your approval", { exact: true })).toBeVisible({ timeout: 40000 }); await expect(page.getByText("Done", { exact: true }).first()).toBeVisible();
  expect(await sql(`SELECT 1 FROM agent_approvals WHERE tool='api_book_a_rider'`)).toHaveLength(0);
  await page.getByRole("link", { name: "To the workflow" }).click(); await page.getByRole("button", { name: "Switch on" }).click(); await page.getByRole("button", { name: "Start now" }).click();
  await expect(page.getByRole("button", { name: "Yes", exact: true })).toBeVisible({ timeout: 40000 }); await fits(); await page.screenshot({ path: "docs/screenshots/workflow-run-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Yes", exact: true }).click(); await page.getByText("Waits for your approval in").getByRole("link").click({ timeout: 40000 });
  await expect(page.getByText('in the workflow "Rider for Lagos"', { exact: false })).toBeVisible(); await page.getByRole("button", { name: "Reject" }).first().click();
  await expect(async () => { const [r] = await sql<{ status: string; outcome: string }>(`SELECT r.status, r.outcome FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE w.name='Rider for Lagos' AND NOT r.dry`); expect(r).toMatchObject({ status: "failed", outcome: expect.stringContaining("You said no") }); }).toPass({ timeout: 40000 });
});

test("T49: one sentence becomes an agent with a workflow and tests, and one tap switches it on (SIMULATED model server)", async ({ page }) => {
  const st = (o: object) => ({ id: "", title: "", kind: "", inside: "", part: "", tool: "", input: [], text: "", list: "", left: "", op: "", right: "", number: 0, event: "", contact: "", answer: "", ...o }), start = { kind: "schedule", time: "08:10", days: [1, 2, 3, 4, 5], hours: 0, event: "", date: "" };
  const work = { name: "Morning look at late orders", goal: "No customer waits without news", start, steps: [st({ id: "find", title: "Look at orders", kind: "tool", tool: "orders_list" }), st({ id: "any", title: "Is something late?", kind: "agent", text: "Is an order late? {{steps.find.data}}", answer: "yesno" }), st({ id: "late", title: "Only when late", kind: "if", left: "{{steps.any.yes}}", op: "is", right: "true" }), st({ id: "ok", title: "You read the message", kind: "ask", inside: "late", part: "then", text: "{{steps.any.text}}", number: 24, answer: "stop" })] };
  const design = { summary: "I will look at your orders every weekday and prepare a message when one is late.", useAgent: "", agent: { handle: "order-watch", name: "Order Watch", icon: "⏰", role: "Watches orders that are late", tone: "friendly", traits: ["calm"], instructions: "Look at the orders and write kind, short messages for the owner to check.", goals: ["No late order without news"], measures: [], tools: ["orders_list"], keywords: ["late"] }, work: [{ name: work.name, goal: work.goal, start, what: "Look, judge, ask", tools: ["orders_list"] }], tests: [{ name: "Late orders", message: "Which orders are late?", mentions: [], avoids: ["discount"], tool: "", rule: "Speaks about orders." }], missing: [{ what: "Courier tracking", why: "No tool reads your courier's website" }] };
  const model = await fakeModelServer((b) => { const x = JSON.stringify(b.messages ?? []); return x.includes("You turn a business owner") ? JSON.stringify(design) : x.includes("You write one workflow") ? JSON.stringify(x.includes("Wait only five hours") ? { ...work, steps: work.steps.map((s) => (s.id === "ok" ? { ...s, number: 5 } : s)) } : work) : x.includes("You check one answer") ? JSON.stringify({ met: true, why: "It keeps the rule." }) : "I see no late orders today."; });
  try {
    await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await sql(`UPDATE ai_providers SET base_url='${model.url}', enabled=true, suspended_at=NULL`);
    await page.goto("/builder"); await page.getByLabel("What should happen by itself?").fill("Every morning look at late orders and write me a message for each customer"); await page.getByRole("button", { name: "Write a plan" }).click();
    await expect(page.getByRole("heading", { name: "Order Watch" })).toBeVisible({ timeout: 40000 }); await expect(page.getByText("Courier tracking")).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/builder-plan-mobile.png", fullPage: true });
    expect(await sql(`SELECT 1 FROM custom_agents WHERE handle='order-watch'`)).toHaveLength(0);
    await page.getByRole("button", { name: "Create and test it" }).click(); await expect(page.getByText("3 of 3 tests are fine", { exact: false })).toBeVisible({ timeout: 40000 }); await expect(page.getByText("Tried out. Nothing was sent or changed.")).toBeVisible({ timeout: 40000 }); await fits();
    await page.getByRole("button", { name: "Switch it on" }).click(); await expect(page.getByText("Everything is on.", { exact: false })).toBeVisible(); await page.screenshot({ path: "docs/screenshots/builder-plan-on-mobile.png", fullPage: true });
    await page.getByRole("link", { name: "Morning look at late orders" }).click(); await expect(page.getByText("Otherwise")).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/workflow-map-mobile.png", fullPage: true });
    await page.getByText("Tell Torch what to change").click(); await page.getByLabel("What should be different?").fill("Wait only five hours for my answer"); await page.getByRole("button", { name: "Write the change" }).click();
    await page.getByRole("button", { name: "Use this version and try it" }).click({ timeout: 40000 }); await expect(page.getByText("Tried out. Nothing was sent or changed.")).toBeVisible({ timeout: 40000 });
    const [w] = await sql<{ status: string; hours: string }>(`SELECT w.status, v.definition#>>'{steps,2,then,0,hours}' hours FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.current_version WHERE w.name='Morning look at late orders'`); expect(w).toEqual({ status: "draft", hours: "5" });
    await page.goto(`/builder?a=${(await sql<{ id: string }>(`SELECT id FROM custom_agents WHERE handle='order-watch'`))[0]!.id}`); await expect(page.getByRole("button", { name: "Run the tests" })).toBeVisible(); await fits();
  } finally { await model.close(); }
});

test("T50: a department works by itself on a phone, and an agent gets a better version only when the owner takes it (SIMULATED model server)", async ({ page }) => {
  const better = { summary: "It now names the customer first.", instructions: "Look at the orders and write kind, short messages for the owner to check. Name the customer first.", role: "Watches orders that are late", objectives: ["No late order without news"], keywords: ["late"], removeTools: [], lighterModel: false, wantTools: [{ id: "invoice_list", why: "To see who has not paid" }], wantStrongerModel: "" };
  const model = await fakeModelServer((b) => { const x = JSON.stringify(b.messages ?? []); return x.includes("You are planning run") ? JSON.stringify({ tasks: [{ key: "t1", agent: "scout", title: "Find shops in Lagos", instructions: "Look for shops", dependsOn: [] }, { key: "t2", agent: "sales", title: "Prepare the first message", instructions: "Write it", dependsOn: ["t1"] }] }) : x.includes("Review a mission run") ? JSON.stringify({ summary: "Two shops could fit. The first message is written.", metrics: [], nextFocus: "Send it after you read it" }) : x.includes("You improve the instructions") ? JSON.stringify(better) : x.includes("You check one answer") ? JSON.stringify({ met: true, why: "It keeps the rule." }) : x.includes("Prepare the first message") ? "The message is written.\nBLOCKED: Connect your email to send it" : "I see two shops."; });
  try {
    await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await sql(`UPDATE ai_providers SET base_url='${model.url}', enabled=true, suspended_at=NULL`);
    await page.goto("/departments"); await expect(page.locator("main form").first()).not.toHaveAttribute("inert"); await fits(); await page.screenshot({ path: "docs/screenshots/departments-start-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "Start Partners" }).click(); await expect(page.getByText("It needs you")).toBeVisible({ timeout: 60000 }); await expect(page.getByText("Connect your email to send it").first()).toBeVisible(); await expect(page.getByText("Two shops could fit.", { exact: false }).first()).toBeVisible(); await expect(page.getByText(/Next work on/)).toBeVisible(); await fits();
    await page.screenshot({ path: "docs/screenshots/department-mobile.png", fullPage: true });
    await page.getByRole("button", { name: "Pause" }).click(); await expect(page.getByText("Paused by you.")).toBeVisible(); expect(await sql(`SELECT status FROM missions WHERE department_id IS NOT NULL`)).toEqual([{ status: "paused" }]);
    const [a] = await sql<{ id: string }>(`SELECT id FROM custom_agents WHERE handle='order-watch'`); await page.goto(`/builder?a=${a!.id}`); await page.getByLabel("What should it do better? (optional)").fill("Name the customer first"); await page.getByRole("button", { name: "Write a better version" }).click();
    await expect(page.getByRole("button", { name: "Use the new version" })).toBeVisible({ timeout: 60000 }); await expect(page.getByText("Name the customer first.", { exact: true })).toBeVisible(); expect((await sql<{ v: number }>(`SELECT current_version v FROM custom_agents WHERE handle='order-watch'`))[0]!.v).toBe(1); await fits();
    await page.locator(".card", { hasText: "Better version" }).last().screenshot({ path: "docs/screenshots/agent-better-version-mobile.png" });
    await page.getByRole("button", { name: "Use the new version" }).click(); await expect(page.getByText("The last improvement is in use.", { exact: false })).toBeVisible(); const [c] = await sql<{ v: number; tools: string[] }>(`SELECT a.current_version v, v.config->'tools' tools FROM custom_agents a JOIN custom_agent_versions v ON v.agent_id=a.id AND v.version=a.current_version WHERE a.handle='order-watch'`); expect(c).toEqual({ v: 2, tools: ["orders_list"] });
    await page.goto("/ai"); await expect(page.getByText("Where it went this month")).toBeVisible(); await fits();
  } finally { await model.close(); }
});

test("T51: partners on a phone: the ready agent goes through the builder, and a message leaves only as it was read (SIMULATED email)", async ({ page }) => {
  await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true), ready = () => expect(page.locator("main form").first()).not.toHaveAttribute("inert");
  await sql(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name, from_email, quiet_start, quiet_end) SELECT id, 'email', 'simulated', 'ready', name, 'hello@shop.test', '00:00', '00:00' FROM workspaces ON CONFLICT (workspace_id, channel) DO UPDATE SET provider='simulated', status='ready'`);
  await page.goto("/partners"); await ready(); await fits(); await page.screenshot({ path: "docs/screenshots/partners-start-mobile.png", fullPage: true });
  await page.getByText("Add a fact", { exact: true }).click(); const fact = page.locator("form", { hasText: "How do you know it?" }); await fact.getByLabel("What it is").fill("Customers"); await fact.getByLabel("The fact").fill("240 customers"); await fact.getByLabel("How do you know it?").fill("Our customer list"); await fact.getByRole("button", { name: "Add fact" }).click(); await expect(page.getByText("240 customers").first()).toBeVisible();
  await page.getByText("Add a partner yourself").click(); await page.getByLabel("Name", { exact: true }).fill("Kano Fabrics"); await page.getByRole("button", { name: "Add partner" }).click(); await expect(page.getByRole("heading", { name: "Kano Fabrics" })).toBeVisible();
  await page.getByText("Change this partner").click(); await page.getByLabel("Their email").fill("partners@kano.test"); await page.getByRole("button", { name: "Save changes" }).click(); await expect.poll(() => sql(`SELECT contact_email FROM partners`)).toEqual([{ contact_email: "partners@kano.test" }]);
  await page.getByText("Write a message").click(); await page.getByLabel("Subject").fill("Buying your fabric"); await page.getByLabel("Message", { exact: true }).fill("Hello, we make gowns in Lagos for 900 customers and want to buy your fabric."); await page.getByRole("checkbox", { name: "Customers" }).check(); await page.getByRole("button", { name: "Save message" }).click();
  await expect(page.getByText('"900" is not in a confirmed fact')).toBeVisible(); await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0); await fits(); await page.screenshot({ path: "docs/screenshots/partner-message-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Change it" }).click(); await expect(page.getByRole("button", { name: "Do not change it" })).toBeVisible(); await page.getByRole("textbox", { name: "Message" }).first().fill("Hello, we make gowns in Lagos for 240 customers and want to buy your fabric."); await page.getByRole("button", { name: "Save message" }).first().click();
  await page.getByRole("button", { name: "Send (practice only)" }).click(); await expect(page.getByText("Leaves within a minute").or(page.getByText(/Practice only, not really sent/))).toBeVisible();
  await expect.poll(() => sql(`SELECT m.status, m.simulated, p.status partner FROM partner_messages m JOIN partners p ON p.id=m.partner_id`), { timeout: 80000, intervals: [2000] }).toEqual([{ status: "sent", simulated: true, partner: "proposed" }]);
  await page.reload(); await ready(); await expect(page.getByText(/Practice only, not really sent/).first()).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/partner-mobile.png", fullPage: true });
  await page.goto("/partners"); await page.getByRole("button", { name: "Look at the Partnership Agent" }).click(); await page.waitForURL(/builder\?p=/); await expect(page.getByText("Partnership Agent").first()).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/partner-agent-plan-mobile.png", fullPage: true });
  await page.getByRole("button", { name: /^Create/ }).click(); await expect.poll(() => sql(`SELECT status FROM custom_agents WHERE handle='partnerships'`)).toEqual([{ status: "draft" }]); await page.goto("/partners"); await expect(page.getByRole("link", { name: "Switch your Partnership Agent on" })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 }); await ready(); await page.screenshot({ path: "docs/screenshots/partners-desktop.png", fullPage: true });
});

test("T52: an agent is shared without private data, added by another brand with its permissions shown, and gets a new version (free, nothing is sold)", async ({ page, context }) => {
  await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 }); const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true), shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  const ready = async () => { const f = page.locator("main form").first(); if (await f.count()) await expect(f).not.toHaveAttribute("inert"); };
  const [o] = await sql<{ id: string; ws: string }>(`SELECT u.id, m.workspace_id ws FROM users u JOIN workspace_members m ON m.user_id=u.id JOIN workspaces w ON w.id=m.workspace_id WHERE u.role='owner' ORDER BY w.created_at LIMIT 1`);
  const config = (instructions: string, tools: string[]) => JSON.stringify({ role: "Follows up late orders", personality: { tone: "friendly", traits: [] }, instructions, objectives: ["Nobody waits without an answer"], measures: [], autonomy: "ask", tools, modelRef: null, tier: "light", keywords: ["late order"], budget: { dailyTokens: 50000, monthlyCostUsd: null, dailyToolCalls: null }, collaboration: { mentions: true, team: true, debate: true, consult: true, autoRoute: false }, knowledge: { enabled: true, maxChunks: 4 } });
  const [a] = await sql<{ id: string }>(`INSERT INTO custom_agents(workspace_id, handle, name, icon, color, created_by) VALUES ($1,'late-helper','Late Helper','⏰','#FBBF24',$2) RETURNING id`, [o!.ws, o!.id]);
  await sql(`INSERT INTO custom_agent_versions(agent_id, version, config, created_by) VALUES ($1,1,$2,'t')`, [a!.id, config("Look at late orders every day. Say who waits longest and write a short, kind note. Questions go to help@my-own-shop.com or +234 803 555 1212.", ["orders_list", "crm_add_note"])]);
  await sql(`INSERT INTO agent_tests(workspace_id, agent_id, name, message, checks) VALUES ($1,$2,'Is polite','My order is late!','{"mentions":[],"avoids":["your fault"],"tool":"","rule":"","must":true}')`, [o!.ws, a!.id]);
  await page.goto(`/builder?a=${a!.id}`); await ready(); await fits(); await shot("builder-agent-mobile"); await page.getByRole("link", { name: "Share it with other businesses" }).click();
  await expect(page.getByRole("heading", { name: "Taken out for you" })).toBeVisible(); await expect(page.getByText("help@my-own-shop.com")).toBeVisible(); await expect(page.getByText(/Questions go to \[email\] or \[phone number\]/)).toBeVisible(); await ready(); await fits(); await shot("template-share-mobile");
  await page.getByLabel("Name", { exact: true }).fill("Late order helper"); await page.getByRole("combobox", { name: "Kind of work" }).selectOption({ label: "Orders and stock" }); await page.getByLabel(/I read what will be shared/).check(); await page.getByRole("button", { name: "Share it now" }).click();
  await page.waitForURL(/v=mine/); await expect(page.getByText("Shared", { exact: true })).toBeVisible();
  // Another brand of the same person.
  const [b] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Second Shop','UTC') RETURNING id`, [o!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [b!.id, o!.id]); const { origin } = new URL(page.url()), use = (id: string) => context.addCookies([{ name: "tg_ws", value: id, url: origin }]);
  try {
    await use(b!.id); await page.goto("/templates"); await expect(page.getByRole("heading", { name: "Ready-made agents" })).toBeVisible(); await fits(); await shot("templates-mobile"); await page.getByRole("link", { name: /^Late order helper/ }).click();
    await expect(page.getByRole("heading", { name: "What it may do" })).toBeVisible(); await fits(); await shot("template-permissions-mobile"); await page.getByRole("button", { name: "Allow this and add it" }).click(); await page.waitForURL(/builder\?p=/); await expect(page.getByText("Late Helper").first()).toBeVisible(); await fits();
    const [mine] = await sql<{ id: string; status: string }>(`SELECT id, status FROM custom_agents WHERE workspace_id=$1`, [b!.id]); expect(mine!.status).toBe("draft");
    await use(o!.ws); await sql(`INSERT INTO custom_agent_versions(agent_id, version, config, created_by) VALUES ($1,2,$2,'t')`, [a!.id, config("Look at late orders every day, then check the stock before you promise a new date.", ["orders_list", "stock_levels"])]); await sql(`UPDATE custom_agents SET current_version=2 WHERE id=$1`, [a!.id]);
    await page.goto(`/templates?share=agent:${a!.id}`); await ready(); await page.getByLabel("What is new?").fill("It checks the stock first"); await page.getByLabel(/I read what will be shared/).check(); await page.getByRole("button", { name: "Share it now" }).click(); await page.waitForURL(/v=mine/);
    await use(b!.id); await page.goto("/templates?v=mine"); await page.getByRole("link", { name: "See the new version" }).click(); await expect(page.getByText("It checks the stock first")).toBeVisible(); await fits(); await shot("template-update-mobile"); await page.getByRole("button", { name: "Use the new version" }).click(); await page.waitForURL(/builder\?a=/);
    expect(await sql(`SELECT a.current_version v, a.status, v.config->'tools' tools FROM custom_agents a JOIN custom_agent_versions v ON v.agent_id=a.id AND v.version=a.current_version WHERE a.id=$1`, [mine!.id])).toEqual([{ v: 2, status: "draft", tools: ["orders_list"] }]);
    await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(`/builder?a=${mine!.id}`); await ready(); await shot("builder-agent-desktop"); await page.goto("/templates"); await shot("templates-desktop"); await page.goto("/builder"); await ready(); await shot("builder-desktop");
  } finally { await use(o!.ws); await sql(`DELETE FROM workspaces WHERE id=$1`, [b!.id]); }
});

test("T53: an agent remembers on a phone: the owner tells it something, keeps a lesson, and makes it forget", async ({ page }) => {
  await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 }); page.on("dialog", (d) => void d.accept()); const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true), shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  const [o] = await sql<{ id: string; ws: string }>(`SELECT u.id, m.workspace_id ws FROM users u JOIN workspace_members m ON m.user_id=u.id JOIN workspaces w ON w.id=m.workspace_id WHERE u.role='owner' ORDER BY w.created_at LIMIT 1`);
  const [a] = await sql<{ id: string }>(`INSERT INTO custom_agents(workspace_id, handle, name, icon, color, created_by) VALUES ($1,'size-helper','Size Helper','📏','#2DD4BF',$2) RETURNING id`, [o!.ws, o!.id]);
  try {
    await sql(`INSERT INTO custom_agent_versions(agent_id, version, config, created_by) VALUES ($1,1,$2,'t')`, [a!.id, JSON.stringify({ role: "Answers size questions", personality: { tone: "friendly", traits: [] }, instructions: "Answer questions about sizes from the product list only.", autonomy: "ask", tools: ["list_products"], modelRef: null, tier: "light", keywords: [], budget: { dailyTokens: 50000, monthlyCostUsd: null }, collaboration: { mentions: true, team: true, debate: true, consult: true, autoRoute: false }, knowledge: { enabled: true, maxChunks: 4 } })]);
    await sql(`INSERT INTO agent_notes(workspace_id, agent_id, kind, content, times, created_by) VALUES ($1,$2,'lesson','Customers ask for the size before the price',3,'t'), ($1,$2,'refused','The owner said no to "Close a deal (won/lost)" with outcome: lost.',1,'t')`, [o!.ws, a!.id]);
    await sql(`INSERT INTO custom_agent_runs(workspace_id, agent_id, version, trigger, input, output, tools_used, tokens, status) VALUES ($1,$2,1,'arena','Which sizes are there?','Small to large.','{}',10,'ok')`, [o!.ws, a!.id]);
    await page.goto(`/builder?a=${a!.id}`); await expect(page.locator("main form").first()).not.toHaveAttribute("inert"); await page.getByRole("heading", { name: "What it remembers" }).click();
    await page.getByLabel("Tell it something").fill("We do not deliver on Sundays"); await page.getByRole("button", { name: "Remember this" }).click(); await expect(page.getByText("We do not deliver on Sundays")).toBeVisible(); await expect(page.getByLabel("Tell it something")).toHaveValue(""); await expect(page.getByText("It noted this itself, 3 times")).toBeVisible(); await fits(); await shot("agent-memory-mobile");
    await page.getByRole("button", { name: "Always keep" }).first().click(); await expect.poll(async () => (await sql(`SELECT 1 FROM agent_notes WHERE agent_id=$1 AND kind='owner'`, [a!.id])).length).toBe(2);
    await page.getByRole("button", { name: "Forget: We do not deliver on Sundays" }).click(); await expect(page.getByText("We do not deliver on Sundays")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 900 }); await shot("agent-memory-desktop"); await page.getByRole("button", { name: "Forget everything" }).click(); await expect(page.getByText("Nothing yet. It keeps these in mind for every task.")).toBeVisible();
    expect(await sql(`SELECT 1 FROM agent_notes WHERE agent_id=$1 UNION ALL SELECT 1 FROM custom_agent_runs WHERE agent_id=$1`, [a!.id])).toEqual([]);
    await page.getByLabel("Let Size Helper remember").click(); await expect(page.getByText("Its memory is off.", { exact: false })).toBeVisible();
  } finally { await sql(`DELETE FROM custom_agents WHERE id=$1`, [a!.id]); }
});

test("T54: a business is set up from one sentence on a phone, and a chat becomes a booked viewing", async ({ page }) => {
  await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 }); page.on("dialog", (d) => void d.accept()); const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true), shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  const ready = async () => { const f = page.locator("main form").first(); if (await f.count()) await expect(f).not.toHaveAttribute("inert"); };
  const [o] = await sql<{ id: string; ws: string }>(`SELECT u.id, m.workspace_id ws FROM users u JOIN workspace_members m ON m.user_id=u.id JOIN workspaces w ON w.id=m.workspace_id WHERE u.role='owner' ORDER BY w.created_at LIMIT 1`);
  const [b] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Good Homes','Africa/Lagos') RETURNING id`, [o!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [b!.id, o!.id]);
  const { origin } = new URL(page.url()), use = (id: string) => page.context().addCookies([{ name: "tg_ws", value: id, url: origin }]);
  try {
    await use(b!.id); await page.goto("/sales"); await ready(); await fits(); await page.getByLabel("What does your business do?").fill("I sell and rent houses in Lagos"); await page.getByRole("button", { name: "Prepare my sales" }).click();
    await expect(page.getByLabel("Your kind of business")).toHaveValue("real_estate"); await fits(); await shot("sales-setup-mobile"); await page.getByText("Change these details or times").click(); await page.getByLabel("Sun").check(); await page.getByLabel("Until").fill("18:00"); await fits(); await page.getByRole("button", { name: "Use this" }).click();
    await page.getByRole("link", { name: "Add properties" }).click(); await ready(); await page.getByLabel("Name").fill("Admiralty flat"); await page.getByLabel("Price").fill("4,500,000"); await page.getByLabel("Bedrooms").fill("3"); await page.getByLabel("Area").fill("Lekki Phase 1"); await page.getByLabel("Type", { exact: true }).selectOption("Flat"); await page.getByRole("button", { name: "Add property" }).click();
    await expect(page.getByText("₦4,500,000, Type: Flat, Bedrooms: 3, Area: Lekki Phase 1")).toBeVisible(); await fits(); await shot("sales-items-mobile");
    await sql(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [b!.id]);
    // The worker is not part of this test, so what it prepares from the chat is put there directly; the reading has its own tests.
    const [c] = await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, phone, name, source) VALUES ($1,'+2348030000099','Ada Obi','whatsapp') RETURNING id`, [b!.id]), [t] = await sql<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, last_inbound_at, waiting_since) VALUES ($1,$2,'whatsapp',now(),now()) RETURNING id`, [b!.id, c!.id]), [m] = await sql<{ id: string }>(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at) VALUES ($1,'in','The second one works for me','customer',true,now()) RETURNING id`, [t!.id]);
    const at = new Date(Date.now() + 5 * 86400_000); at.setUTCHours(10, 0, 0, 0); await sql(`INSERT INTO sales_wants(workspace_id, contact_id, thread_id, wish, practice, created_by) VALUES ($1,$2,$3,'{"max":500000000,"currency":null,"want":{"bedrooms":[3],"area":["lekki"]}}',true,'t')`, [b!.id, c!.id, t!.id]);
    await sql(`INSERT INTO prepared_work(workspace_id, kind, key, contact_id, thread_id, message_id, data, practice) VALUES ($1,'book',$2,$3,$4,$5,$6,true)`, [b!.id, `chat:${m!.id}`, c!.id, t!.id, m!.id, JSON.stringify({ said: "The second one works for me", startsAt: at.toISOString(), when: "Thursday at 11:00", item: "Admiralty flat", text: "Hello Ada, your viewing of Admiralty flat is booked." })]);
    await page.goto("/sales"); await expect(page.getByText("Ada Obi wants Thursday at 11:00")).toBeVisible(); await expect(page.getByText("1 fit now")).toBeVisible(); await fits(); await shot("sales-now-mobile"); await page.getByRole("button", { name: "Book and tell the customer" }).click(); await expect(page.getByText("Done.")).toBeVisible();
    await page.reload(); await page.getByText("Move or cancel").click(); await fits(); await page.setViewportSize({ width: 1280, height: 900 }); await shot("sales-now-desktop"); await page.getByRole("button", { name: "Cancel booking" }).click(); await expect(page.getByText("No booked times yet.")).toBeVisible();
    expect(await sql(`SELECT status, practice, tell FROM bookings WHERE workspace_id=$1`, [b!.id])).toEqual([{ status: "cancelled", practice: true, tell: "cancelled" }]);
    await page.setViewportSize({ width: 360, height: 780 }); await page.goto("/sales?v=setup"); await ready(); await fits(); await expect(page.getByLabel("Until")).toHaveValue("18:00"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText("Saved.")).toBeVisible();
  } finally { await use(o!.ws); await sql(`DELETE FROM workspaces WHERE id=$1`, [b!.id]).catch(() => sql(`UPDATE workspaces SET status='ARCHIVED' WHERE id=$1`, [b!.id])); }
});

test("T55: photos of an item, with an offer and in the chat, and the reminder switch", async ({ page }) => {
  await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const [o] = await sql<{ id: string; ws: string }>(`SELECT u.id, m.workspace_id ws FROM users u JOIN workspace_members m ON m.user_id=u.id JOIN workspaces w ON w.id=m.workspace_id WHERE u.role='owner' ORDER BY w.created_at LIMIT 1`);
  const [b] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Good Homes','Africa/Lagos') RETURNING id`, [o!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [b!.id, o!.id]);
  const { origin } = new URL(page.url()), use = (id: string) => page.context().addCookies([{ name: "tg_ws", value: id, url: origin }]);
  const pic = async (name: string, background: string) => ({ name, mimeType: "image/png", buffer: await (await import("sharp")).default({ create: { width: 900, height: 700, channels: 3, background } }).png().toBuffer() });
  try {
    await use(b!.id); await page.goto("/sales"); await page.getByLabel("What does your business do?").fill("I sell and rent houses in Lagos"); await page.getByRole("button", { name: "Prepare my sales" }).click(); await page.getByRole("button", { name: "Use this" }).click();
    await page.getByRole("link", { name: "Add properties" }).click(); await page.getByLabel("Name").fill("Admiralty flat"); await page.getByLabel("Price").fill("4,500,000"); await page.getByLabel("Photos (optional)").setInputFiles([await pic("front.png", "#a85532"), await pic("kitchen.png", "#3b6f8f")]); await page.getByRole("button", { name: "Add property" }).click();
    await page.getByRole("button", { name: "Details and photos" }).click(); await expect(page.getByAltText("Photo 2 of Admiralty flat")).toBeVisible(); await fits();
    const photos = () => sql<{ asset_id: string }>(`SELECT asset_id FROM item_photos WHERE workspace_id=$1 ORDER BY position`, [b!.id]), before = await photos(); await page.getByRole("button", { name: "Use photo 2 first" }).click(); await expect.poll(async () => (await photos()).map((x) => x.asset_id)).toEqual([before[1]!.asset_id, before[0]!.asset_id]);
    await page.getByLabel("Add photos").setInputFiles(await pic("garden.png", "#4d7a3a")); await expect(page.getByAltText("Photo 3 of Admiralty flat")).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/sales-photos-mobile.png", fullPage: true });
    page.once("dialog", (d) => void d.accept()); await page.getByRole("button", { name: "Remove photo 3" }).click(); await expect(page.getByAltText("Photo 3 of Admiralty flat")).toHaveCount(0);
    await sql(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [b!.id]);
    const [c] = await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, phone, name, source) VALUES ($1,'+2348030000098','Ada Obi','whatsapp') RETURNING id`, [b!.id]), [t] = await sql<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, last_inbound_at, waiting_since) VALUES ($1,$2,'whatsapp',now(),now()) RETURNING id`, [b!.id, c!.id]), [m] = await sql<{ id: string }>(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated) VALUES ($1,'in','Photos please','contact',true) RETURNING id`, [t!.id]);
    const [p] = await sql<{ id: string }>(`SELECT id FROM products WHERE workspace_id=$1`, [b!.id]), first = (await photos())[0]!.asset_id;
    await sql(`INSERT INTO prepared_work(workspace_id, kind, key, contact_id, thread_id, message_id, data, practice) VALUES ($1,'reply',$2,$3,$4,$5,$6,true)`, [b!.id, `chat:${m!.id}`, c!.id, t!.id, m!.id, JSON.stringify({ said: "Photos please", picks: [p!.id], photos: [{ assetId: first, caption: "Admiralty flat" }], text: "Hello Ada, here is a photo of Admiralty flat." })]);
    await page.goto("/sales"); await expect(page.getByAltText("Photo of Admiralty flat")).toBeVisible(); await expect(page.getByLabel("Send this photo too")).toBeChecked(); await fits(); await expect(page.locator("main form").first()).not.toHaveAttribute("inert"); await page.screenshot({ path: "docs/screenshots/sales-offer-photo-mobile.png", fullPage: true, caret: "initial" }); await page.getByRole("button", { name: "Send", exact: true }).click(); await expect(page.getByText("Done.")).toBeVisible();
    await page.goto(`/messaging?tab=inbox&t=${t!.id}`); const img = page.getByAltText("Photo of Admiralty flat"); await img.scrollIntoViewIfNeeded(); await expect.poll(() => img.evaluate((x: HTMLImageElement) => x.naturalWidth)).toBeGreaterThan(100); await fits();
    await page.goto("/sales"); await page.getByRole("link", { name: "Change", exact: true }).click(); const sw = page.getByRole("switch", { name: /Remind customers of booked times/ }); await expect(sw).not.toBeChecked(); await sw.check(); await expect.poll(async () => (await sql<{ book_remind: boolean }>(`SELECT book_remind FROM work_settings WHERE workspace_id=$1`, [b!.id]))[0]?.book_remind).toBe(true); await fits(); await sw.scrollIntoViewIfNeeded(); await page.screenshot({ path: "docs/screenshots/reminder-switch-mobile.png" });
    await page.goto("/sales"); await expect(page.getByText("Torch sends reminders by itself.")).toBeVisible();
  } finally { await use(o!.ws); await sql(`DELETE FROM workspaces WHERE id=$1`, [b!.id]).catch(() => sql(`UPDATE workspaces SET status='ARCHIVED' WHERE id=$1`, [b!.id])); }
});

test("T56: a whole list of items with their details, from a file, and the weekly briefing", async ({ page }) => {
  await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0), shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  const [o] = await sql<{ id: string; ws: string }>(`SELECT u.id, m.workspace_id ws FROM users u JOIN workspace_members m ON m.user_id=u.id JOIN workspaces w ON w.id=m.workspace_id WHERE u.role='owner' ORDER BY w.created_at LIMIT 1`);
  const [b] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Good Homes','Africa/Lagos') RETURNING id`, [o!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [b!.id, o!.id]);
  const { origin } = new URL(page.url()), use = (id: string) => page.context().addCookies([{ name: "tg_ws", value: id, url: origin }]);
  try {
    await use(b!.id); await page.goto("/sales"); await page.getByLabel("What does your business do?").fill("I sell and rent houses in Lagos"); await page.getByRole("button", { name: "Prepare my sales" }).click(); await page.getByRole("button", { name: "Use this" }).click(); await page.getByRole("link", { name: "Add properties" }).click();
    const csv = 'Property,Price,Beds,Location,Type,Bathrooms,Status\nAdmiralty flat,"4,500,000",3,Lekki Phase 1,Apartment,2,Available\nMarina duplex,9m,4,Ikoyi,Duplex,5,Sold\nEpe land,ask,,Epe,Plot,,\n';
    await page.getByLabel("Choose a file").setInputFiles({ name: "homes.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByLabel("Bathrooms").selectOption({ label: "Save as a new detail" }); await fits(); await shot("sales-list-columns-mobile"); await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Check this one" })).toBeVisible(); await expect(page.getByText("No clear price. In your list: Epe land, ask, Epe, Plot")).toBeVisible(); await expect(page.getByRole("button", { name: "Save 2 properties" })).toBeEnabled(); await fits(); await shot("sales-list-check-mobile");
    await page.getByLabel("Price 3").fill("12,000,000"); await page.getByRole("button", { name: "Save 3 properties" }).click(); await expect(page.getByText("3 properties added.")).toBeVisible(); await expect(page.getByText("₦4,500,000, Type: Flat, Bedrooms: 3, Area: Lekki Phase 1, Bathrooms: 2")).toBeVisible(); await fits();
    expect(await sql(`SELECT name, price::float8 price, availability, details->>'bedrooms' beds FROM products WHERE workspace_id=$1 ORDER BY name`, [b!.id])).toEqual([{ name: "Admiralty flat", price: 4_500_000, availability: "available", beds: "3" }, { name: "Epe land", price: 12_000_000, availability: "available", beds: null }, { name: "Marina duplex", price: 9_000_000, availability: "sold", beds: "4" }]);
    await page.getByLabel(/Paste your list/).fill(csv); await page.getByRole("button", { name: "Read my list" }).click(); await page.getByRole("button", { name: "Save 2 properties" }).click(); await expect(page.getByText("All of these are in Torch already. Nothing changed.")).toBeVisible(); expect(await sql(`SELECT 1 FROM products WHERE workspace_id=$1`, [b!.id])).toHaveLength(3);
    await page.goto("/import"); await expect(page.getByRole("link", { name: "Bring it in on Sales" })).toBeVisible(); await fits();
    // The weekly briefing says what sold and what customers asked for in vain.
    const [c] = await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, source) VALUES ($1,'Ada','+2348030009956','whatsapp') RETURNING id`, [b!.id]); await sql(`INSERT INTO sales_wants(workspace_id, contact_id, wish, created_by) VALUES ($1,$2,'{"max":null,"currency":null,"want":{"bedrooms":[2],"area":["yaba"]}}','t')`, [b!.id, c!.id]);
    await sql(`INSERT INTO commerce_orders(workspace_id, external_ref, status, total, currency, items, source, occurred_at) VALUES ($1,'t56','paid',950000000,'NGN','[{"name":"Marina duplex","quantity":1,"unitPrice":950000000}]','owner_entered',now() - interval '2 days')`, [b!.id]);
    await sql(`INSERT INTO conversions(workspace_id, occurred_at, revenue, currency, source, external_ref, event_type, attribution_basis) VALUES ($1,now() - interval '2 days',950000000,'NGN','owner_entered','order:t56','purchase','none')`, [b!.id]);
    await page.goto("/briefing"); await page.getByRole("button", { name: "Update weekly" }).click(); await expect(page.getByRole("heading", { name: "Last week: 1 sale." })).toBeVisible(); await expect(page.getByRole("heading", { name: "Sold and paid" })).toBeVisible(); await expect(page.getByText("Bedrooms: 2, Yaba")).toBeVisible(); await expect(page.getByText("1 person")).toBeVisible(); await fits(); await shot("briefing-weekly-mobile");
  } finally { await use(o!.ws); await sql(`DELETE FROM workspaces WHERE id=$1`, [b!.id]).catch(() => sql(`UPDATE workspaces SET status='ARCHIVED' WHERE id=$1`, [b!.id])); }
});

test("T57: an invoice paid in parts, from the form to the second part", async ({ page, browser }) => {
  await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async (p = page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0), shot = (n: string, p = page) => p.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  await page.goto("/money/new"); await page.getByLabel(/^Customer/).selectOption("new"); await page.getByLabel("Name", { exact: true }).fill("Tolu Parts"); await page.getByLabel("WhatsApp number").fill("0803 777 5757");
  await page.getByLabel("Item 1", { exact: true }).fill("Plot in Epe"); await page.getByLabel("Price each").fill("4,000,000"); await page.getByLabel("Deposit to pay first").fill("1,000,000");
  await page.getByLabel("Let the customer pay in parts").check(); await expect(page.getByLabel("Deposit due")).toHaveValue(/\d{4}-\d\d-\d\d/); await expect(page.getByText("₦1,000,000", { exact: true })).toHaveCount(3); await fits(); await shot("instalments-form-mobile");
  await page.getByRole("button", { name: "Change an amount or a date" }).click(); await page.getByLabel("Amount of part 3").fill("900,000"); await page.getByRole("button", { name: "Save invoice" }).click(); await expect(page.getByText("The parts do not add up to the total")).toBeVisible();
  await page.getByLabel("Amount of part 2").fill("1,100,000"); await fits(); await shot("instalments-edit-mobile"); await page.setViewportSize({ width: 320, height: 780 }); await fits(); await page.setViewportSize({ width: 360, height: 780 }); await page.getByRole("button", { name: "Save invoice" }).click(); await expect(page.getByRole("heading", { name: "Paid in parts" })).toBeVisible(); await fits();
  await page.getByRole("button", { name: "Get a link to share" }).click(); await expect(page.getByRole("button", { name: "Record cash or transfer" })).toBeVisible();
  const [i] = await sql<{ id: string; public_token: string }>(`SELECT id, public_token FROM invoices ORDER BY created_at DESC LIMIT 1`), guest = await (await browser.newContext({ viewport: { width: 360, height: 780 } })).newPage(), link = new URL(`/i/${i!.public_token}`, page.url()).href;
  await guest.goto(link); await expect(guest.getByRole("heading", { name: "Your payments" })).toBeVisible(); await expect(guest.getByText("Part 2")).toBeVisible();
  await page.getByRole("button", { name: "Record cash or transfer" }).click(); await page.getByLabel("Amount", { exact: true }).fill("1,500,000"); await page.getByRole("button", { name: "Record under my name" }).click(); await expect(page.getByText("₦500,000 left")).toBeVisible(); await expect(page.getByRole("link", { name: "Switch on reminders" })).toBeVisible(); await fits(); await shot("instalments-invoice-mobile");
  await guest.reload(); await expect(guest.getByText("₦500,000 left")).toBeVisible(); await expect(guest.getByText("₦1,500,000 paid, ₦2,500,000 left")).toBeVisible(); await fits(guest); await shot("instalments-customer-mobile", guest); await guest.context().close();
  await page.goto(`/money/${i!.id}?edit=1`); await expect(page.getByLabel("Amount of part 2")).toHaveValue("1100000"); await sql(`UPDATE invoices SET test=true WHERE id=$1`, [i!.id]);
});

test("T58: commission from a shared sale paid in parts, through approval, payment and refund, on a phone", async ({ page }) => {
  test.setTimeout(180_000); await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => { for (const w of [320, 360]) { await page.setViewportSize({ width: w, height: 780 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); } }, shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true }), open = () => page.goto("/money?view=commission");
  const add = async (name: string, rate: string) => { await page.getByLabel(/^Person/).selectOption(""); await page.getByLabel("Name", { exact: true }).fill(name); await page.getByLabel("Percentage", { exact: true }).first().fill(rate); await page.getByRole("button", { name: "Add", exact: true }).click(); }, card = (n: string) => page.getByRole("article", { name: n }), fold = (n: RegExp) => page.locator("summary").filter({ hasText: n }).click();
  await open(); await add("Bello Properties", "abc"); await expect(page.getByText("Write a percentage such as 5 or 2.5")).toBeVisible(); await add("Bello Properties", "5"); await expect(card("Bello Properties").getByText("Nothing earned yet.")).toBeVisible(); await add("Chi Eze", "5"); await expect(card("Chi Eze")).toBeVisible(); await fits();
  await fold(/^Teams that share/); await page.getByLabel("Team name").fill("Lekki team"); await page.getByRole("textbox", { name: "Bello Properties" }).fill("60"); await page.getByRole("textbox", { name: "Chi Eze" }).fill("30"); await page.getByRole("button", { name: "Add team" }).click(); await expect(page.getByText("The shares must add up to 100")).toBeVisible(); await page.getByRole("textbox", { name: "Chi Eze" }).fill("40"); await page.getByRole("button", { name: "Add team" }).click(); await expect(page.getByText("Bello Properties 60%, Chi Eze 40%")).toBeVisible();
  await fold(/^Goals and bonuses/); await page.getByLabel(/^Goal for/).selectOption({ label: "Lekki team, together" }); await page.getByLabel("Goal", { exact: true }).fill("30,000,000"); await page.getByLabel("Bonus", { exact: true }).fill("50,000"); await page.getByRole("button", { name: "Add goal" }).click(); await expect(page.getByText(/^₦30,000,000 collected in a month, /)).toBeVisible(); await fits();
  await page.goto("/money/new"); await page.getByLabel(/^Customer/).selectOption("new"); await page.getByLabel("Name", { exact: true }).fill("Ngozi Plot"); await page.getByLabel("WhatsApp number").fill("0803 777 5858"); await page.getByLabel("Item 1", { exact: true }).fill("Plot in Epe"); await page.getByLabel("Price each").fill("4,000,000"); await page.getByRole("button", { name: "Save invoice" }).click();
  await page.getByLabel(/^Sold by/).selectOption({ label: "Lekki team (team)" }); await expect(page.getByText("Share it, or another rate for this sale")).toBeVisible(); await expect(page.getByLabel(/^Sold by/)).toBeEnabled(); await fits(); const url = page.url();
  const pay = async (amount: string) => { await page.getByRole("button", { name: "Record cash or transfer" }).click(); await page.getByLabel(/^Amount/).first().fill(amount); await page.getByRole("button", { name: "Record under my name" }).click(); };
  await page.getByRole("button", { name: "Get a link to share" }).click(); await pay("1,000,000"); await expect(page.getByText("Part paid", { exact: true }).first()).toBeVisible();
  await open(); const wait = page.getByRole("region", { name: "Waiting for approval" }); await expect(wait.getByText("₦30,000", { exact: true })).toBeVisible(); await expect(wait.getByText("₦20,000", { exact: true })).toBeVisible(); await expect(card("Bello Properties").getByText("₦90,000", { exact: true })).toBeVisible(); await fits(); await shot("commission-mobile");
  const stale = await page.context().newPage(); await stale.goto("/money?view=commission"); await page.goto(url); await pay("3,000,000"); await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await stale.getByRole("button", { name: /^Approve all/ }).click(); await expect(stale.getByText("The amount changed since you opened this page. Look again.")).toBeVisible(); await stale.close();
  await open(); await wait.getByRole("button", { name: "Approve all, ₦200,000" }).click(); await expect(wait).toBeHidden(); await expect(card("Bello Properties").getByText("₦120,000 to be paid")).toBeVisible();
  await card("Bello Properties").getByRole("button", { name: "I have paid Bello" }).click(); await fits(); await page.getByLabel(/^Reference/).fill("TRF-58"); await card("Bello Properties").getByRole("button", { name: "Save", exact: true }).click(); await expect(card("Bello Properties").getByText("₦0 to be paid")).toBeVisible();
  await card("Bello Properties").getByText("Sales and payments").click(); await expect(card("Bello Properties").getByRole("button", { name: "Take out ₦120,000" })).toBeVisible(); await fits();
  await card("Bello Properties").getByRole("link", { name: "Statement" }).click(); const paper = page.getByRole("region", { name: "Commission statement" }); await expect(paper.getByText("TRF-58")).toBeVisible(); await expect(paper.getByText("-₦120,000")).toBeVisible(); await fits(); await shot("commission-statement-mobile"); await page.emulateMedia({ media: "print" }); await expect(paper.getByRole("button", { name: "Print or save as PDF" })).toBeHidden(); await expect(page.getByText("Money in", { exact: true })).toBeHidden(); await expect(paper.getByText("Still to pay")).toBeVisible(); await page.emulateMedia({ media: "screen" });
  await page.goto(url); page.once("dialog", (d) => void d.accept("1,000,000")); await page.getByRole("button", { name: "Record a refund" }).first().click(); await expect(page.getByText(/₦1,000,000 refunded/).first()).toBeVisible();
  await expect(async () => { await open(); await expect(card("Bello Properties").getByText("₦30,000 was paid for sales that were refunded later. It comes off the next payment.")).toBeVisible({ timeout: 2000 }); }).toPass({ timeout: 20_000 }); await fold(/^History/); await expect(page.getByText(/wrote down a payment to Bello Properties, ₦120,000/)).toBeVisible(); await fits();
  await page.goto("/money?view=expenses"); await expect(page.getByText("Commission", { exact: true }).last()).toBeVisible();
  await sql(`UPDATE invoices SET test=true WHERE id IN (SELECT invoice_id FROM commission_sales)`); await sql(`UPDATE expenses SET removed_at=now() WHERE category='Commission'`); await sql(`UPDATE commission_targets SET ended_on='2020-01-01'`);
});

test("T59: payroll from a salary to a paid payslip on a phone, and nobody but the owner sees it", async ({ page }) => {
  test.setTimeout(180_000); await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => { for (const w of [320, 360]) { await page.setViewportSize({ width: w, height: 780 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); } }, shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true }), open = () => page.goto("/money?view=payroll"), fold = (n: RegExp) => page.locator("summary").filter({ hasText: n }).click(), hire = async (name: string, salary: string) => { await page.getByLabel("Name", { exact: true }).fill(name); await page.getByLabel(/^Salary/).fill(salary); await page.getByRole("button", { name: "Add", exact: true }).click(); };
  await open(); await hire("Musa Bala", "abc"); await expect(page.getByText("Write an amount such as 150,000")).toBeVisible(); await hire("Musa Bala", "150,000"); const wait = page.getByRole("region", { name: "Pay to approve" }); await expect(wait.getByText("₦150,000", { exact: true })).toBeVisible(); await hire("Joy Ade", "100,000"); await expect(wait.getByRole("button", { name: "Approve all, ₦250,000" })).toBeVisible(); await fits();
  await fold(/^Allowances and deductions/); await page.getByLabel("What for").fill("Pension"); await page.getByLabel(/^Written as/).selectOption("rate"); await page.getByLabel("Percentage", { exact: true }).fill("8"); await page.getByLabel(/^Kept back to pay on/).check(); const stale = await page.context().newPage(); await stale.goto("/money?view=payroll"); await page.getByRole("button", { name: "Add to pay" }).click(); await expect(wait.getByRole("button", { name: "Approve all, ₦230,000" })).toBeVisible(); await fits();
  await stale.getByRole("button", { name: "Approve all, ₦250,000" }).click(); await expect(stale.getByText("This pay changed since you opened the page. Look again.")).toBeVisible(); await stale.close();
  const musa = page.getByRole("article", { name: "Musa Bala" }); await musa.getByRole("button", { name: "Give an advance" }).click(); await musa.getByLabel(/^Advance \(/).fill("50,000"); await musa.getByLabel(/^Take back each/).fill("20,000"); await fits(); await musa.getByRole("button", { name: "Save advance" }).click(); await expect(wait.getByRole("button", { name: "Approve all, ₦210,000" })).toBeVisible(); await expect(musa.getByText("Advance still to pay back: ₦50,000")).toBeVisible(); await fits(); await shot("payroll-mobile");
  await wait.getByRole("button", { name: "Approve all, ₦210,000" }).click(); await expect(wait).toBeHidden(); const due = page.getByRole("region", { name: "To be paid in NGN" }); await due.getByRole("button", { name: "I have paid them" }).click(); await due.getByLabel(/^Paid Joy Ade/).uncheck(); await due.getByLabel(/^Reference/).fill("BULK-1"); await fits(); await due.getByRole("button", { name: "Save payment of ₦118,000" }).click(); await expect(due.getByText("Musa Bala")).toBeHidden(); await expect(due.getByText("Joy Ade")).toBeVisible();
  await musa.locator("summary").click(); await expect(musa.getByText("Paid", { exact: true })).toBeVisible(); await musa.getByRole("link").first().click(); const slip = page.getByRole("region", { name: "Payslip" }); await expect(slip.getByText(/reference BULK-1/)).toBeVisible(); await expect(slip.getByText("₦118,000")).toBeVisible(); await expect(slip.getByText("Advance still to pay back: ₦30,000.")).toBeVisible(); await fits(); await shot("payslip-mobile"); await page.emulateMedia({ media: "print" }); await expect(page.getByText("Money in", { exact: true })).toBeHidden(); await expect(slip.getByText("Pay to receive")).toBeVisible(); await page.emulateMedia({ media: "screen" }); const address = page.url();
  await sql(`UPDATE workspace_members SET role='manager' WHERE role='owner' AND user_id=(SELECT id FROM users WHERE email='owner@e2e.test')`); await page.goto(address); await expect(page.getByText(/^Only the owner sees the payroll/)).toBeVisible(); await expect(page.getByText("Musa Bala")).toBeHidden(); await sql(`UPDATE workspace_members SET role='owner' WHERE role='manager' AND user_id=(SELECT id FROM users WHERE email='owner@e2e.test')`);
  await page.goto("/money?view=expenses"); await expect(page.getByText("Salaries", { exact: true })).toBeVisible(); await expect(page.getByText("Musa")).toBeHidden(); await sql(`UPDATE expenses SET removed_at=now() WHERE category LIKE 'Salar%'`);
});

test("T60: a bill from added to paid, and the owner's monthly report on a phone", async ({ page }) => {
  test.setTimeout(180_000); await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async () => { for (const w of [320, 360]) { await page.setViewportSize({ width: w, height: 780 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); } }, shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  const bills = page.getByRole("region", { name: "Bills to pay" }), add = async (who: string, amount: string, kind: string, every?: string) => { await bills.getByLabel("Who to pay").fill(who); await bills.getByLabel(/^Bill amount/).fill(amount); await bills.getByLabel("Kind of cost").fill(kind); if (every) await bills.getByLabel("Repeats").selectOption(every); await bills.getByRole("button", { name: "Add bill" }).click(); };
  await page.goto("/money?view=expenses"); await add("Mama Tee Properties", "abc", "Rent"); await expect(bills.getByText("Write an amount such as 12,500")).toBeVisible(); await bills.getByLabel("Repeats").selectOption("year"); await expect(bills.getByText(/shares this over 12 months/)).toBeVisible(); await fits();
  await add("Mama Tee Properties", "1,200,000", "Rent", "year"); const rent = bills.getByRole("listitem", { name: "Mama Tee Properties" }); await expect(rent.getByText("Due today")).toBeVisible(); await bills.locator("summary").filter({ hasText: /^Add a bill/ }).click(); await add("Yaba Fabrics", "50,000", "Sewing supplies"); const yaba = bills.getByRole("listitem", { name: "Yaba Fabrics" }); await expect(yaba.getByText("₦50,000", { exact: true })).toBeVisible(); await expect(bills.getByRole("heading", { name: "Bills to pay, ₦1,250,000" })).toBeVisible(); await fits(); await shot("bills-mobile");
  await yaba.getByRole("button", { name: "Other choices for Yaba Fabrics" }).click(); await yaba.getByLabel("Amount paid").fill("60,000"); await yaba.getByRole("button", { name: "Save payment" }).click(); await expect(yaba.getByText("Only ₦50,000 is left on this bill")).toBeVisible(); await yaba.getByLabel("Amount paid").fill("20,000"); await fits(); await yaba.getByRole("button", { name: "Save payment" }).click(); await expect(yaba.getByText(/₦20,000 of ₦50,000 paid/)).toBeVisible();
  await yaba.getByRole("button", { name: "I paid Yaba Fabrics ₦30,000 today" }).click(); await expect(yaba).toBeHidden(); await expect(page.getByRole("region", { name: "Expenses" }).getByText("Sewing supplies", { exact: true })).toHaveCount(2);
  await page.goto("/money?view=report"); const paper = page.getByRole("region", { name: "Money report" }), line = (l: string) => paper.locator("dl > div").filter({ has: page.locator("dt", { hasText: l }) }); await expect(line("Rent").getByText("-₦100,000")).toBeVisible(); await expect(line("Sewing supplies").getByText("-₦50,000")).toBeVisible(); await expect(line("Bills").getByText("₦1,200,000")).toBeVisible(); await expect(paper.getByText(/so far/)).toBeVisible(); await fits(); await shot("report-mobile");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download for your accountant", exact: true }).click()]); expect(file.suggestedFilename()).toMatch(/^report-\d{4}-\d{2}\.csv$/); const address = await page.getByRole("link", { name: "Download for your accountant", exact: true }).getAttribute("href");
  await page.emulateMedia({ media: "print" }); await expect(page.getByText("Money in", { exact: true })).toBeHidden(); await expect(line("Rent")).toBeVisible(); await page.emulateMedia({ media: "screen" }); await page.setViewportSize({ width: 1280, height: 900 }); await shot("report");
  await sql(`UPDATE workspace_members SET role='manager' WHERE role='owner' AND user_id=(SELECT id FROM users WHERE email='owner@e2e.test')`); await page.reload(); await expect(page.getByText("Only the owner sees what the business earned.")).toBeVisible(); await expect(paper).toBeHidden(); expect((await page.request.get(address!)).status()).toBe(403); await sql(`UPDATE workspace_members SET role='owner' WHERE role='manager' AND user_id=(SELECT id FROM users WHERE email='owner@e2e.test')`);
  await sql(`UPDATE expenses SET removed_at=now() WHERE bill_id IS NOT NULL`); await sql(`UPDATE bills SET removed_at=now()`); await sql(`UPDATE bill_repeats SET stopped_at=now()`);
});

test("T61: a new business finds help, asks a person, and support answers, on a phone", async ({ page, browser }) => {
  test.setTimeout(180_000); await login(page); await page.setViewportSize({ width: 360, height: 780 });
  const fits = async (p = page) => { for (const w of [320, 360]) { await p.setViewportSize({ width: w, height: 780 }); expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); } }, shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png`, fullPage: true });
  await page.goto("/money?view=late"); await page.getByRole("button", { name: "Account menu" }).click(); await page.getByRole("menuitem", { name: /^Help/ }).click(); await expect(page.getByRole("heading", { name: "About Money" })).toBeVisible(); await fits(); await shot("help-mobile");
  await page.getByRole("link", { name: "Record that a customer paid" }).first().click(); await expect(page.getByRole("heading", { name: "Record that a customer paid" })).toBeVisible(); await expect(page.getByText("A screenshot is not proof.")).toBeVisible(); await fits(); await shot("help-article-mobile"); await page.getByRole("link", { name: "Open Money" }).click(); await expect(page).toHaveURL(/\/money$/);
  await page.goto("/help"); await page.getByRole("searchbox", { name: "What do you want to do?" }).fill("pay salary"); await page.getByRole("button", { name: "Search", exact: true }).click(); await expect(page.getByRole("region", { name: "Results" }).getByRole("link", { name: "Pay your staff and your sellers" })).toBeVisible();
  // Nothing is promised, and nobody outside sees a number, before the owner saved one.
  const out = await browser.newContext({ viewport: { width: 360, height: 780 } }), guest = await out.newPage(); await guest.goto("/login"); await expect(guest.getByRole("button", { name: "Sign in" })).toBeVisible(); await expect(guest.getByText("Message us on WhatsApp")).toHaveCount(0);
  await page.goto("/help/desk"); const contact = page.getByRole("region", { name: "Support contact" }); await contact.getByLabel("Support number on WhatsApp").fill("12"); await contact.getByRole("button", { name: "Save support contact" }).click(); await expect(contact.getByText(/Check the WhatsApp number/)).toBeVisible();
  await contact.getByLabel("Support number on WhatsApp").fill("0803 111 2222"); await contact.getByLabel("Answer within (open hours)").fill("4"); await contact.getByRole("button", { name: "Save support contact" }).click(); await expect(contact.getByText("We answer within 4 hours while we are open: Monday to Friday, 09:00 to 17:00.")).toBeVisible(); await fits();
  await guest.reload(); await expect(guest.getByRole("link", { name: "Message us on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348031112222\?text=/); await fits(guest);
  await page.goto("/help?from=%2Fmoney"); const person = page.getByRole("region", { name: "Ask a person" }); await expect(person.getByRole("link", { name: "Message us on WhatsApp" })).toHaveAttribute("href", /Page%3A%20Money/);
  await person.getByLabel("Your question").fill("How do I send an invoice to a customer abroad?"); await expect(person.getByRole("link", { name: "Send an invoice" })).toBeVisible(); await person.getByRole("button", { name: "Send question" }).click(); await expect(person.getByText("Sent. The answer comes to this page.")).toBeVisible();
  const mine = page.getByRole("region", { name: "Your questions" }); await expect(mine.getByText(/^Answer by/)).toBeVisible(); await fits();
  await page.goto("/help/desk"); const row = page.getByRole("article", { name: /^Question from/ }).first(); await expect(row.getByText("How do I send an invoice to a customer abroad?")).toBeVisible(); await expect(row.getByText(/on Money/)).toBeVisible(); await fits(); await shot("support-desk-mobile"); await row.getByLabel("Your answer").fill("Make the invoice as usual and send the link."); await row.getByRole("button", { name: "Send answer" }).click(); await expect(page.getByText("Nobody is waiting for you.")).toBeVisible(); await expect(page.getByText("In the last 30 days you answered 1 of 1 in the promised time.")).toBeVisible();
  await page.goto("/help"); await expect(mine.getByText("Make the invoice as usual and send the link.")).toBeVisible(); await expect(mine.getByText("Answered")).toBeVisible(); await mine.getByRole("button", { name: "This is solved" }).click(); await expect(page.getByText("Solved (1)")).toBeVisible();
  // The desk belongs to the owner of this installation. Anyone else, also the owner of a business, gets nothing.
  await sql(`UPDATE users SET role='member' WHERE email='owner@e2e.test'`); await page.goto("/help"); await expect(page.getByRole("link", { name: /^Questions from businesses/ })).toHaveCount(0); expect((await page.goto("/help/desk"))!.status()).toBe(404); await sql(`UPDATE users SET role='owner' WHERE email='owner@e2e.test'`);
  await sql(`DELETE FROM system_settings WHERE key='support'`); await sql(`DELETE FROM support_questions`); await out.close();
});

test("T62: guided lessons light the real buttons, and follow what the person does, on a phone", async ({ page }) => {
  test.setTimeout(180_000); page.setDefaultTimeout(15000); await login(page); await page.setViewportSize({ width: 360, height: 740 });
  const box = page.getByRole("region", { name: "Walkthrough" }), light = page.locator(".lesson-light"), step = (n: number, of: number) => expect(box.getByText(`Step ${n} of ${of}`, { exact: true })).toBeVisible(), next = () => box.getByRole("button", { name: "Next", exact: true }).click(), shot = (n: string) => page.screenshot({ path: `docs/screenshots/${n}.png` });
  // The words never cover the thing they are about, and both are on the screen.
  const clear = async () => { await expect(async () => { const a = (await light.boundingBox())!, b = (await box.boundingBox())!; expect(a.y + a.height <= b.y + 6 || b.y + b.height <= a.y + 6).toBe(true); expect(b.y).toBeGreaterThanOrEqual(0); expect(b.y + b.height).toBeLessThanOrEqual(740); }).toPass({ timeout: 5000 }); }, put = async (label: string, v: string) => { const f = page.getByRole("main").getByLabel(label, { exact: true }).first(); await f.fill(v); await f.blur(); };
  const begin = async (name: string) => { await page.goto("/help"); await page.getByRole("region", { name: "Learn by doing" }).getByRole("button", { name: `Lesson: ${name}. Start` }).click(); };
  await begin("Send an invoice"); await step(1, 10); await clear(); await shot("lesson-tap-mobile"); await page.getByRole("link", { name: "New invoice" }).click();
  await step(2, 10); await clear(); await page.getByRole("main").getByLabel(/^Customer/).selectOption("new"); await step(3, 10); await clear(); await put("Name", "Lesson Ada"); await step(4, 10); await put("WhatsApp number", "0803 777 6655"); await step(5, 10);
  await page.reload(); await step(5, 10); // the place is kept
  if (!(await page.getByLabel("Item 1", { exact: true }).isVisible())) throw new Error("no item"); await clear(); await expect(async () => { const l = (await light.boundingBox())!, f = (await page.getByLabel("Item 1", { exact: true }).boundingBox())!; expect(l.y).toBeLessThan(f.y); expect(l.y + l.height).toBeGreaterThan(f.y + f.height); expect(l.height).toBeLessThan(120); expect(f.y).toBeGreaterThan(60); expect(f.y + f.height).toBeLessThan(740 - 66); }).toPass({ timeout: 3000 }); await shot("lesson-fill-mobile"); await put("Item 1", "Lesson gown"); await step(6, 10); await next(); await step(7, 10); await clear(); await page.getByLabel(/^This is a test/).check(); await step(8, 10); await clear();
  // No price yet: the save is refused, and the lesson comes back to the same button instead of getting lost.
  await page.getByRole("button", { name: "Save invoice" }).click(); await expect(page.getByText(/Give every item a name/)).toBeVisible(); await step(8, 10); await put("Price each", "15,000"); await page.getByRole("button", { name: "Save invoice" }).click();
  await step(9, 10); await expect(page).toHaveURL(/\/money\/[0-9a-f-]{36}$/); await clear(); await page.getByRole("button", { name: "Get a link to share" }).click(); await step(10, 10); await clear(); await box.getByRole("button", { name: "Finish" }).click(); await expect(box.getByText("Done: Send an invoice")).toBeVisible(); await shot("lesson-done-mobile"); await box.getByRole("button", { name: "Close", exact: true }).click(); await expect(box).toBeHidden();
  const [doc] = await sql<{ test: boolean }>(`SELECT i.test FROM invoices i JOIN contacts c ON c.id=i.contact_id WHERE c.name='Lesson Ada'`); expect(doc!.test).toBe(true);
  await begin("Take an order"); await step(1, 8); await page.getByRole("link", { name: "New order" }).click(); await step(2, 8); await page.getByRole("main").getByLabel(/^Customer/).selectOption({ label: await page.locator("main select option", { hasText: "Lesson Ada" }).first().innerText() }); await step(3, 8); await next(); await step(4, 8); await clear(); await put("Name of item 1", "Lesson skirt"); await step(5, 8); await put("Price each", "9,000"); await step(6, 8); await page.getByLabel(/^Practice order/).check(); await step(7, 8); await page.getByRole("button", { name: "Save order" }).click(); await step(8, 8); await clear(); await box.getByRole("button", { name: "Finish" }).click(); await expect(box.getByText("Done: Take an order")).toBeVisible();
  await begin("Write down an expense"); await step(1, 3); await clear(); await put("Amount (₦)", "1,000"); await step(2, 3); await put("What for", "Lesson fuel"); await step(3, 3); await page.getByRole("button", { name: "Add expense" }).click(); await expect(box.getByText("Done: Write down an expense")).toBeVisible(); await expect(page.getByText("Lesson fuel").first()).toBeVisible();
  // Nothing may be waiting for a yes: that step is passed over by itself.
  await begin("Let Torch do the work"); await step(1, 3); await next(); await expect(box.getByText(/^Step [23] of 3$/)).toBeVisible(); if (await box.getByText("Step 2 of 3").isVisible()) await next(); await step(3, 3); await clear(); await page.keyboard.press("Escape"); await expect(box).toBeHidden(); await page.reload(); await expect(page.getByRole("heading", { name: "Today" })).toBeVisible(); await expect(box).toBeHidden();
  await page.goto("/help"); await expect(page.getByText("3 of 6 done.", { exact: false })).toBeVisible(); for (const w of [320, 360]) { await page.setViewportSize({ width: w, height: 740 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); }
  // Wandering off does not lose the lesson.
  await page.setViewportSize({ width: 360, height: 740 }); await page.getByRole("button", { name: "Lesson: Send an invoice. Start" }).click(); await step(1, 10); await page.getByRole("navigation", { name: "Main" }).last().getByRole("link", { name: "Arena" }).click(); await expect(box.getByText("This step is not on the page")).toBeVisible({ timeout: 15000 }); await box.getByRole("button", { name: "Begin again" }).click(); await step(1, 10); await box.getByRole("button", { name: "Close walkthrough" }).click(); await expect(box).toBeHidden();
  await sql(`UPDATE expenses SET removed_at=now() WHERE category='Lesson fuel'`); await sql(`UPDATE user_prefs SET lessons='{}'`);
});

test("T63: someone who just signed up is led by the hand from a price list to an invoice to share", async ({ page, browser }) => {
  test.setTimeout(120_000); await login(page); await page.goto("/people"); await page.getByRole("button", { name: "Make a sign-up link" }).click(); const link = await page.getByLabel("Sign-up link", { exact: true }).inputValue();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, timezoneId: "Africa/Lagos" }), v = await ctx.newPage(); v.setDefaultTimeout(15000); await v.goto(link); await expect(v.locator("form:not([inert])")).toBeVisible();
  await v.getByLabel("Name of your business").fill("Lesson Shop"); await v.getByLabel("What do you do?").selectOption({ label: "I sew or sell clothes" }); await v.getByLabel("Your email").fill("lesson@e2e.test"); await v.getByLabel("Password", { exact: true }).fill("purple thread market"); await v.getByRole("button", { name: "Create my account" }).click(); await v.waitForURL("**/start");
  const box = v.getByRole("region", { name: "Walkthrough" }), step = (n: number) => expect(box.getByText(`Step ${n} of 12`, { exact: true })).toBeVisible(), put = async (label: string | RegExp, x: string) => { const f = v.getByRole("main").getByLabel(label); await f.fill(x); await f.blur(); };
  await expect(box).toBeHidden(); await v.getByRole("button", { name: "Show me, step by step" }).click(); await step(1); await v.screenshot({ path: "docs/screenshots/lesson-start-mobile.png" }); await put("Paste your price list", "Boubou gown 45,000\nHead tie 5,000"); await step(2); await v.getByRole("button", { name: "Read my list" }).click(); await step(3); await v.getByRole("button", { name: "Save 2 items" }).click();
  await step(4); await put("Bank", "Test Bank"); await step(5); await put("Account number", "0123456789"); await step(6); await put("Name on the account", "Lesson Shop"); await step(7); await v.getByRole("button", { name: "Save, and remind customers for me" }).click();
  await step(8); await put("Customer's name", "Ada"); await step(9); await put("Their WhatsApp number", "0803 000 1111"); await step(10); await box.getByRole("button", { name: "Next" }).click(); await step(11); await v.getByRole("button", { name: /^Make the invoice/ }).click(); await step(12); await expect(v.getByRole("link", { name: "Share on WhatsApp" })).toBeVisible();
  await box.getByRole("button", { name: "Finish" }).click(); await expect(box.getByText("Done: Set up your business")).toBeVisible(); await box.getByRole("button", { name: "Close", exact: true }).click(); await expect(v.getByRole("button", { name: "Show me, step by step" })).toHaveCount(0); await ctx.close();
});

test("T64: a long message, name or link never makes a page wider than the phone", async ({ page }) => {
  await login(page); page.setDefaultTimeout(15000);
  const long = "Good evening I would really like to know everything about the thing we discussed last week at the market near the bridge before my sister travels", url = `https://web-production-aac6bf9a.up.railway.app/o/${"a1b2c3d4".repeat(6)}`;
  const [t] = await sql<{ id: string }>(`WITH c AS (INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Oluwadamilola Adebayo-Ogunlesi of Lagos Island Trading Company', '+2348035550064', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id, workspace_id) INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at, waiting_since) SELECT workspace_id, id, 'whatsapp', 'open', now(), now() FROM c RETURNING id`);
  await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated) VALUES ('${t!.id}','in','${long} ${url}','contact',false)`);
  const ask = "00000000-0000-4000-8000-000000000064"; await sql(`INSERT INTO support_questions(id, workspace_id, user_id) SELECT '${ask}', w.id, u.id FROM (SELECT id FROM workspaces ORDER BY created_at LIMIT 1) w, users u WHERE u.email='owner@e2e.test'`); await sql(`INSERT INTO support_messages(id, workspace_id, question_id, from_support, body) SELECT gen_random_uuid(), workspace_id, id, x, 'This page: ${url}' FROM support_questions, (VALUES (true),(false)) v(x) WHERE id='${ask}'`);
  // A prepared message with the link of an order: the link has no spaces to break at.
  await sql(`INSERT INTO prepared_work(workspace_id, kind, key, contact_id, data) SELECT workspace_id, 'nudge', 't64', id, '{"text":"Hello, please look at your order and tell us yes: https://web-production-aac6bf9a.up.railway.app/o/${"a1b2c3d4".repeat(6)}"}'::jsonb FROM contacts WHERE phone='+2348035550064'`);
  for (const w of [320, 390]) { await page.setViewportSize({ width: w, height: 780 }); for (const p of ["/today", "/messaging?tab=inbox", `/messaging?tab=inbox&t=${t!.id}`, "/help", "/help/desk", "/crm", "/money", "/orders"]) { await page.goto(p); await page.waitForLoadState("networkidle"); if (p === "/today") { /* The worker may put away this message in between: it belongs to no order. */ await expect(async () => { await sql(`UPDATE prepared_work SET status='open' WHERE key='t64'`); await page.reload(); await expect(page.getByText(/tell us yes/)).toBeVisible({ timeout: 2000 }); }).toPass({ timeout: 40_000 }); await page.waitForLoadState("networkidle"); await expect(page.getByText(long, { exact: false }).first()).toBeAttached(); } expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p} at ${w}`).toBeLessThanOrEqual(0); } }
  await expect(page.getByText(/tell us yes/)).toHaveCount(0); await sql(`DELETE FROM prepared_work WHERE key='t64'`); await sql(`DELETE FROM support_questions WHERE id='${ask}'`);
  await sql(`UPDATE inbox_threads SET status='closed', waiting_since=NULL WHERE id='${t!.id}'`);
});

test("T65: backup with one tap, the recovery key, a problem, and the status page without signing in", async ({ page, browser }) => {
  test.setTimeout(150_000); await login(page); page.setDefaultTimeout(15000); await page.setViewportSize({ width: 390, height: 844 }); await sql(`TRUNCATE backups, incidents, app_errors, alerts, health_days`);
  const wide = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/settings"); await page.getByRole("link", { name: "Open backups and alerts" }).click(); await expect(page.getByRole("heading", { name: "Backups and alerts", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Make a backup now" }).click(); const backups = page.getByRole("region", { name: "Backups" }); await expect(backups.getByText("everything was the same")).toBeVisible({ timeout: 60_000 }); await expect(backups.getByText("Tested", { exact: true })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), backups.getByRole("link", { name: "Download" }).click()]); expect(file.suggestedFilename()).toMatch(/^torch-backup-.*\.tar\.enc$/); expect(fs.readFileSync((await file.path())!).subarray(0, 8).toString()).toBe("Salted__");
  await page.getByRole("button", { name: "Show the recovery key" }).click(); const pass = page.getByLabel("Your Torch password"); await pass.fill("not-the-password"); await page.getByRole("button", { name: "Show", exact: true }).click(); await expect(page.getByText("That password is not right")).toBeVisible();
  await pass.fill(OWNER.password); await page.getByRole("button", { name: "Show", exact: true }).click(); await expect(page.locator('p[aria-label="Recovery key"]')).toHaveText(/^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/); await wide(page); await page.getByRole("button", { name: "I saved it" }).click(); await expect(page.getByText("You said that you saved it.")).toBeVisible();
  await sql(`INSERT INTO app_errors(id, place, message) VALUES ('${"a".repeat(24)}', 'page /money/[id]', 'Something broke')`); await sql(`INSERT INTO health_days(day, part, ok, bad) SELECT (now() AT TIME ZONE 'UTC')::date - g, p, CASE WHEN g=4 THEN 260 ELSE 288 END, CASE WHEN g=4 THEN 28 ELSE 0 END FROM generate_series(1,29) g, unnest(ARRAY['app','work','files']) p`);
  await sql(`INSERT INTO system_settings(key, value) VALUES ('health', '{"bad":[]}') ON CONFLICT (key) DO UPDATE SET value='{"bad":[]}', updated_at=now()`);
  await page.reload(); await expect(page.getByText("Page /money/[id]")).toBeVisible(); await page.getByRole("button", { name: "This is fixed" }).click(); await expect(page.getByText("None in the last 14 days.")).toBeVisible();
  await page.getByLabel("Tell everyone about a problem").fill(`Payments are slow today, see https://torch.test/${"a1b2".repeat(20)}`); await page.getByRole("button", { name: "Show on the status page" }).click(); await expect(page.getByText(/Shown since/)).toBeVisible(); await wide(page); await page.screenshot({ path: "docs/screenshots/backups-mobile.png", fullPage: true });
  const out = await browser.newContext({ viewport: { width: 390, height: 844 } }), p = await out.newPage(); await p.goto("/login"); await p.getByRole("link", { name: "Does Torch work right now?" }).click(); await expect(p.getByRole("heading", { name: "Torch works, with a known problem" })).toBeVisible(); await expect(p.getByText("Payments are slow today")).toBeVisible(); await expect(p.getByText(/Money Mechanics/)).toHaveCount(0); await wide(p); await p.screenshot({ path: "docs/screenshots/status-mobile.png", fullPage: true });
  expect((await p.request.get("/api/health/monitor")).status()).toBe(200); expect((await p.request.post("/api/system/backup", { data: { op: "key" } })).status()).toBe(401); expect((await p.request.get("/api/system/backup?id=00000000-0000-4000-8000-000000000000")).status()).toBe(401);
  await page.getByLabel("What happened (optional)").fill("The bank fixed it"); await page.getByRole("button", { name: "Solved" }).click(); await expect(page.getByText(/Shown since/)).toHaveCount(0); await p.reload(); await expect(p.getByRole("heading", { name: "Everything works" })).toBeVisible(); await expect(p.getByText("The bank fixed it")).toBeVisible(); await out.close();
  await sql(`TRUNCATE incidents, health_days`);
});

test("T67: a plain question is answered from the records without AI, and the AI page says what each job costs", async ({ page }) => {
  test.setTimeout(120_000); await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 390, height: 844 });
  // The box opens once a model is connected. Nothing listens at this address, so any call to it would fail.
  await sql(`INSERT INTO ai_providers(workspace_id, kind, label, light_model, strong_model, base_url, is_paid) SELECT id, 'ollama', 'Silent', 'm', 'm', 'http://127.0.0.1:9', false FROM workspaces ORDER BY created_at LIMIT 1`);
  await page.goto("/"); await page.waitForLoadState("networkidle"); const box = page.getByRole("textbox", { name: /message/i }); await expect(async () => { await box.fill(""); await box.fill("Who owes me money?"); await expect(page.getByRole("button", { name: /^send/i })).toBeEnabled({ timeout: 1000 }); }).toPass(); await page.getByRole("button", { name: /^send/i }).click(); await expect(page.getByText(/owes ₦|Nobody owes you money|invoices? (is|are) still open/).first()).toBeVisible();
  const [m] = await sql(`SELECT m.model, m.provider_label, (SELECT count(*)::int FROM ai_usage u WHERE u.created_at > m.created_at - interval '1 second' AND u.purpose='chat') asks FROM messages m WHERE m.role='assistant' ORDER BY m.created_at DESC LIMIT 1`); expect(m).toEqual({ model: null, provider_label: "From your records, without AI", asks: 0 });
  await page.goto("/ai"); await expect(page.getByText("What AI costs you this month")).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.getByLabel("$/month", { exact: true }).fill("2"); await page.getByRole("button", { name: "Add limit" }).click(); await expect(page.getByRole("listitem").filter({ hasText: "Each person" })).toBeVisible(); await expect(page.getByText("$2.00/month")).toBeVisible();
  expect(await sql(`SELECT scope, scope_key FROM ai_limits WHERE scope='user'`)).toEqual([{ scope: "user", scope_key: "*" }]); await sql(`DELETE FROM ai_limits WHERE scope='user'`); await sql(`DELETE FROM ai_providers WHERE label='Silent'`);
});

test("T68: a birthday is added on a phone, and workflows start every day for greetings and on a date", async ({ page }) => {
  test.setTimeout(120_000); await login(page); page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 }); const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const [c] = await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, email, source) SELECT id, 'Birthday Person', 'birthday@x.test', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id`);
  await page.goto(`/crm?c=${c!.id}`); await page.waitForLoadState("networkidle"); await page.getByText("Birthday: add it").click(); const form = page.locator("details", { hasText: "Birthday: add it" }); await form.getByLabel("Birthday: day").selectOption("31"); await form.getByLabel("Birthday: month").selectOption({ label: "April" }); await expect(form.getByText("April has no day 31.")).toBeVisible(); await expect(form.getByRole("button", { name: "Save birthday" })).toBeDisabled();
  await form.getByLabel("Birthday: day").selectOption("30"); await form.getByRole("button", { name: "Save birthday" }).click(); await expect(page.getByText("Birthday: 30 April")).toBeVisible(); expect(await sql(`SELECT birthday FROM contacts WHERE id='${c!.id}'`)).toEqual([{ birthday: "04-30" }]); await fits(); await page.getByText("Birthday: 30 April").scrollIntoViewIfNeeded(); await page.screenshot({ path: "docs/screenshots/birthday-mobile.png" });
  await page.goto("/workflows"); await page.waitForLoadState("networkidle"); await page.getByRole("listitem").filter({ hasText: "Birthday greetings" }).getByRole("button").click(); await expect(page.getByText("Every day at 09:00").first()).toBeVisible(); await fits(); await page.screenshot({ path: "docs/screenshots/birthday-workflow-mobile.png", fullPage: true });
  const [w] = await sql<{ id: string }>(`SELECT id FROM workflows WHERE name='Birthday greetings'`);
  await sql(`UPDATE workflows SET tested_version=current_version WHERE id='${w!.id}'`); await page.reload(); const alone = page.getByRole("switch", { name: /Send without asking me/ }); await page.waitForLoadState("networkidle"); await expect(alone).not.toBeChecked(); await alone.click(); await expect(alone).toBeChecked(); await expect(page.getByText("Torch sends this greeting by itself", { exact: false })).toBeVisible(); await fits(); await alone.scrollIntoViewIfNeeded(); await page.screenshot({ path: "docs/screenshots/birthday-switch-mobile.png" });
  await page.reload(); await expect(alone).toBeChecked(); await page.waitForLoadState("networkidle"); await alone.click(); await expect(alone).not.toBeChecked(); expect(await sql(`SELECT 1 FROM birthday_switch`)).toEqual([]); await alone.click(); await expect(alone).toBeChecked(); await page.goto(`/workflows?w=${w!.id}`); await page.waitForLoadState("networkidle"); await page.getByRole("link", { name: /change|edit/i }).first().click(); await page.getByLabel("What starts it?").selectOption({ label: "On a date" }); await page.getByLabel("How often").selectOption({ label: "Every year" }); await page.getByLabel("Day: day").selectOption("1"); await page.getByLabel("Day: month").selectOption({ label: "January" }); await fits(); await page.screenshot({ path: "docs/screenshots/workflow-date-mobile.png" });
  await page.getByRole("button", { name: "Save workflow" }).click(); await expect(page.getByText("Every year on 1 January at 09:00").first()).toBeVisible(); expect((await sql<{ t: unknown }>(`SELECT v.definition->'trigger' t FROM workflow_versions v JOIN workflows w ON w.id=v.workflow_id AND w.current_version=v.version WHERE w.id='${w!.id}'`))[0]!.t).toEqual({ kind: "date", on: "01-01", time: "09:00" });
  expect(await sql(`SELECT 1 FROM birthday_switch`)).toEqual([]); // changed, so off
  await sql(`DELETE FROM workflows WHERE id='${w!.id}'`); await sql(`DELETE FROM contacts WHERE id='${c!.id}'`);
});

test("T66: clean-up of old chats, and the privacy page a customer sees", async ({ page, browser }) => {
  test.setTimeout(120_000); await login(page); page.setDefaultTimeout(15000); await page.setViewportSize({ width: 390, height: 844 }); page.on("dialog", (d) => void d.accept());
  const wide = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/settings"); await page.getByRole("link", { name: "Open customer information" }).click(); await expect(page.getByRole("heading", { name: "Customer information", level: 1 })).toBeVisible(); await wide(page);
  const clean = page.getByRole("region", { name: "Clean-up" }), notice = page.getByRole("region", { name: "Privacy page" }), ws = (await page.context().cookies()).find((c) => /ws/i.test(c.name))?.value;
  await clean.getByLabel("Old messages").selectOption("12"); await clean.getByLabel("People who never bought").selectOption({ label: "Keep" }); await expect(clean.getByText("Nothing is removed.")).toBeVisible();
  await clean.getByRole("button", { name: "Switch on clean-up" }).click(); await expect(clean.getByText(/The first clean-up is on/)).toBeVisible();
  await notice.getByLabel("Where people can reach you").fill("0803 000 0000"); const text = notice.getByRole("textbox", { name: "Text", exact: true }); await expect(text).toHaveValue(/Chats: 1 year[\s\S]*, 0803 000 0000$/);
  await notice.getByRole("checkbox").check(); await notice.getByRole("button", { name: "Publish", exact: true }).click(); await expect(notice.getByText(/Published on/)).toBeVisible(); await wide(page);
  const url = await notice.getByRole("link", { name: "Open it" }).getAttribute("href"); expect(url, String(ws)).toMatch(/\/privacy\/[0-9a-f-]{36}$/);
  const out = await browser.newContext({ viewport: { width: 390, height: 844 } }), p = await out.newPage(), at = new URL(url!).pathname; await p.goto(at); await expect(p.getByRole("heading", { name: "How long" })).toBeVisible(); await expect(p.getByText("Chats: 1 year after each message")).toBeVisible(); await wide(p);
  expect((await p.goto("/privacy/00000000-0000-0000-0000-000000000000"))!.status()).toBe(404); await p.goto("/privacy"); await expect(p.getByText("not published yet")).toBeVisible(); expect((await p.request.post("/api/privacy", { data: { op: "withdraw" } })).status()).toBe(401); expect((await p.request.post("/api/system/privacy", { data: { op: "withdraw" } })).status()).toBe(401);
  const torch = page.getByRole("region", { name: "Torch's own notice" }); await torch.getByText("Prepare a draft for your adviser").click(); await torch.getByLabel("Who runs Torch (company or person)").fill("TorchCo"); await torch.getByLabel("Where people can reach you").first().fill("privacy@torch.test"); await torch.getByLabel("Whose servers it runs on, and where").fill("Railway, United States"); await torch.getByRole("button", { name: "Write the draft" }).click(); await expect(torch.getByLabel("Draft, not checked by an adviser yet")).toHaveValue(/TorchCo runs it/); await wide(page);
  await clean.getByRole("button", { name: "Switch off" }).click(); await expect(clean.getByRole("button", { name: "Switch on clean-up" })).toBeVisible(); await page.reload(); await expect(notice.getByText(/has changed since then/)).toBeVisible();
  await notice.getByRole("button", { name: "Take it down" }).click(); await expect(notice.getByText(/Torch wrote a first text/)).toBeVisible(); expect((await p.goto(at))!.status()).toBe(404); await out.close();
});

test("T29: command palette, theme and pins", async ({ page }) => {
  await login(page);
  await page.goto("/impact");
  const box = page.getByRole("combobox", { name: "Search or jump to" });
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(box).toBeFocused({ timeout: 1000 }); }).toPass(); // until the page has hydrated
  await box.fill("simul");
  await expect(page.getByRole("listbox", { name: "Results" }).getByRole("option").first()).toContainText("Simulate a decision");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/simulator$/);
  await expect(page.getByRole("heading", { name: "Will this budget pay for itself?" })).toBeVisible();
  const pinned = page.waitForResponse((r) => r.url().endsWith("/api/prefs"));
  await page.getByRole("button", { name: "Pin Simulator" }).click();
  await pinned;
  await expect(page.getByRole("navigation", { name: "Pinned" }).getByRole("link", { name: "Simulator" })).toBeVisible();
  await page.route("**/api/prefs", async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => undefined); }); // a slow server
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload(); // at once: the choice must not depend on the save having finished
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("button", { name: "Unpin Simulator" })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await page.waitForLoadState("networkidle");
});

test("T30: a page goes from template to live, and a visitor's answers arrive", async ({ page, browser }) => {
  await login(page);
  await page.goto("/pages");
  await page.getByRole("button", { name: "Lead capture" }).click();
  await page.getByLabel("Page name").fill("Free cash flow plan");
  await page.getByRole("button", { name: "Create page" }).click();
  await expect(page).toHaveURL(/\/pages\?p=/);
  page.on("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText(/Replace the text in \[brackets\]/)).toBeVisible();
  await page.getByLabel("Headline", { exact: true }).fill("Your cash flow plan, free");
  await page.getByLabel(/Privacy policy link/).fill("https://example.com/privacy");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("version 2 is live")).toBeVisible();
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto("/p/free-cash-flow-plan");
  await expect(visitor.getByRole("heading", { name: "Your cash flow plan, free" })).toBeVisible();
  await expect(visitor.getByRole("checkbox")).not.toBeChecked();
  await visitor.getByRole("textbox", { name: "Email" }).fill("visitor@example.test");
  await visitor.getByRole("button", { name: "Send it" }).click();
  await expect(visitor.getByText("Thank you. We have your request.")).toBeVisible();
  await visitor.context().close();
  await page.reload();
  await expect(page.getByRole("cell", { name: "visitor@example.test" })).toBeVisible();
});

test("T31: Business DNA, autonomy and a proposal decided from the briefing", async ({ page }) => {
  await login(page);
  await page.goto("/dna");
  await page.getByLabel("What is the most important result for the next 90 days?").fill("Sell 200 copies of the book");
  await page.getByRole("button", { name: "Save answer" }).click();
  await expect(page.getByText("Sell 200 copies of the book")).toBeVisible();
  await page.goto("/team");
  await page.getByText("Autopilot", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Authorise" })).toBeDisabled();
  await page.getByText("Assistant", { exact: true }).click();
  await page.getByRole("button", { name: "Set to Assistant" }).click();
  await expect(page.getByRole("button", { name: "Set to Assistant" })).toBeHidden();
  await page.getByText("Operator", { exact: true }).click();
  await page.getByRole("button", { name: "Set to Operator" }).click();
  await expect(page.getByRole("button", { name: "Set to Operator" })).toBeHidden();
  await sql(`INSERT INTO proposals(workspace_id, origin, agent, kind, title, discovered, prepared, why, impact, resources, risks, risk_class, scores, rank, action, dedupe_key)
    SELECT id, 'radar', 'scout', 'e2e', 'Win back quiet customers', '12 customers are quiet', 'A mission', 'They bought before', 'Repeat sales', 'None', 'Unsubscribes', 'low', '{"impact":4,"evidence":4,"cost":5,"difficulty":4,"risk":5,"speed":4,"alignment":4}', 80, '{"type":"open","href":"/crm"}', 'e2e-1' FROM workspaces ORDER BY created_at LIMIT 1`);
  await page.goto("/briefing");
  await page.getByRole("button", { name: /Update daily/ }).click();
  const card = page.getByRole("article", { name: "Win back quiet customers" });
  await expect(card).toBeVisible();
  await card.getByText("Review details").click();
  await expect(card.getByText("They bought before")).toBeVisible();
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(page).toHaveURL(/\/crm$/);
  await page.goto("/approvals");
  await expect(page.getByText("Accepted. Open it to finish the work.")).toBeVisible();
});

test("T32: an invited Editor joins, can draft, and is refused publishing and team changes", async ({ page, browser }) => {
  await login(page);
  await page.goto("/people");
  await page.getByLabel("Email").fill("editor@e2e.test");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const link = await page.getByLabel("Invitation link").inputValue();
  const ctx = await browser.newContext();
  const ed = await ctx.newPage();
  await ed.goto(link);
  await expect(ed.getByRole("heading", { name: /^Join .* on Torch Growth$/ })).toBeVisible();
  await ed.getByLabel("Choose a password").fill("editor-password-123");
  await ed.getByRole("button", { name: "Join" }).click();
  await ed.waitForURL((u) => u.pathname === "/");
  // T33: a new person is offered the walkthrough, and closing it is remembered.
  const tour = ed.getByRole("region", { name: "Walkthrough" });
  await tour.getByRole("button", { name: "Start" }).click();
  await expect(ed).toHaveURL(/\/dna$/);
  await expect(tour.getByText("Step 1 of 5")).toBeVisible();
  const saved = ed.waitForResponse("**/api/prefs");
  await tour.getByRole("button", { name: "Close walkthrough" }).click();
  await saved;
  await ed.goto("/pages");
  await expect(tour).toBeHidden();
  await ed.getByLabel("Page name").fill("Editor page");
  await ed.getByRole("button", { name: "Create page" }).click();
  await expect(ed).toHaveURL(/\/pages\?p=/);
  ed.on("dialog", (d) => void d.accept());
  await ed.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(ed.getByText("Your role (Editor) cannot do this. Ask a Manager.")).toBeVisible();
  await ed.goto("/people");
  await expect(ed.getByRole("button", { name: "Create invitation" })).toHaveCount(0);
  await ed.goto("/team");
  await ed.getByText("Assistant", { exact: true }).click();
  await ed.getByRole("button", { name: "Set to Assistant" }).click();
  await expect(ed.getByText(/Your role \(Editor\) cannot do this/)).toBeVisible();
  await ed.goto(link);
  await expect(ed.getByRole("heading", { name: "This invitation no longer works" })).toBeVisible();
  // Removal takes effect on the next request.
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("editor@e2e.test")).toHaveCount(0);
  await ed.goto("/crm");
  await expect(ed).toHaveURL(/\/settings\?setup=1/);
  await ctx.close();
});

test("T34: a website goes from starter to live, with working links, design and release history", async ({ page, browser }) => {
  await login(page);
  await page.goto("/pages");
  await page.getByRole("button", { name: "Portfolio" }).click();
  await page.getByLabel("Website name").fill("Ada Studio");
  await page.getByRole("button", { name: "Create website" }).click();
  await expect(page.getByRole("heading", { name: "Ada Studio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Finish these before publishing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish website" })).toBeDisabled();
  const [site] = await sql<{ id: string }>(`SELECT id FROM sites WHERE slug='ada-studio'`);
  for (const [name, label, text] of [["Home", "Text", "I design calm websites."], ["Work", null, null], ["Contact", "Text", "I reply within two working days."]] as const) {
    await page.goto(`/pages?s=${site!.id}`);
    await page.getByRole("listitem").filter({ hasText: /\d views?/ }).getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
    if (label) await page.getByRole("textbox", { name: label, exact: true }).first().fill(text);
    else { await page.locator("summary", { hasText: "Points" }).click(); await page.getByRole("textbox", { name: "Point 1", exact: true }).fill("Harbour Books"); await page.getByLabel("Point 1 detail").fill("A calmer shop for a local bookseller."); }
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();
  }
  await page.goto(`/pages?s=${site!.id}`);
  await page.getByLabel(/Privacy policy link/).fill("https://example.com/privacy");
  await page.getByLabel("Background").selectOption("dark");
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByRole("heading", { name: "Finish these before publishing" })).toHaveCount(0);
  page.on("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText("Release 1")).toBeVisible();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const v = await ctx.newPage();
  await v.goto("/s/ada-studio");
  await expect(v.getByText("I design calm websites.")).toBeVisible();
  await v.getByRole("link", { name: "See my work" }).click();
  await expect(v).toHaveURL(/\/s\/ada-studio\/work$/);
  await expect(v.getByText("Harbour Books")).toBeVisible();
  await v.getByRole("navigation", { name: "Website" }).getByRole("link", { name: "Contact" }).click();
  await v.getByLabel("Name").fill("Bola");
  await v.getByLabel("Email").fill("bola@example.test");
  await v.getByLabel("Message").fill("Hello");
  await v.getByRole("button", { name: "Send" }).click();
  await expect(v.getByText("Thank you. We will reply by email.")).toBeVisible();
  expect(await v.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await v.goto("/s/ada-studio");
  fs.mkdirSync("docs/screenshots", { recursive: true });
  await v.screenshot({ path: "docs/screenshots/website-390.png" });
  expect((await v.goto("/s/ada-studio/missing"))!.status()).toBe(404);
  expect(await (await v.request.get("/s/ada-studio/sitemap.xml")).text()).toContain("/s/ada-studio/work</loc>");
  await v.goto(`/preview/${site!.id}`);
  await expect(v).toHaveURL(/\/login/); // drafts are for the team only
  await ctx.close();
  await page.goto(`/pages?s=${site!.id}`);
  await page.screenshot({ path: "docs/screenshots/website-manager.png" });
  // Custom domain: DNS is outside this test, so ownership is set directly; what the domain may show is checked for real.
  await page.getByLabel("Domain", { exact: true }).fill("https://WWW.Ada-Studio.example.com/about");
  await page.getByRole("button", { name: "Add domain" }).click();
  await expect(page.getByText("_torch.www.ada-studio.example.com")).toBeVisible();
  const via = (path: string, method = "GET", headers: Record<string, string> = {}) => new Promise<{ status: number; body: string; location?: string }>((ok, no) => { const r = http.request({ host: "127.0.0.1", port: 3100, path, method, headers: { host: "www.ada-studio.example.com", ...headers } }, (res) => { let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => ok({ status: res.statusCode!, body, location: res.headers.location })); }); r.on("error", no); r.end(); });
  expect(await via("/")).toMatchObject({ status: 404, body: expect.stringContaining("Website unavailable") });
  for (const p of ["/", "/login", "/api/workspaces", "/api/assets", "/missing"]) { const r = await via(p, "GET", { host: "stranger.example.com" }); expect(r.status, p).toBe(404); expect(r.body, p).not.toMatch(/torch|sign in/i); }
  await sql(`UPDATE site_domains SET status='active', is_primary=true, checked_at=now()`);
  await expect(async () => expect((await via("/")).status).toBe(200)).toPass({ timeout: 40000 }); // lookups are cached for 20 seconds
  const home = (await via("/")).body;
  expect(home).toContain("I design calm websites.");
  expect(home).toContain('href="/work"');
  expect(home).toContain('rel="canonical" href="https://www.ada-studio.example.com"');
  expect(home).not.toContain("manifest.webmanifest");
  expect((await via("/work")).body).toContain("Harbour Books");
  expect((await via("/sitemap.xml")).body).toContain("<loc>https://www.ada-studio.example.com/work</loc>");
  expect((await via("/robots.txt")).body).toContain("Sitemap: https://www.ada-studio.example.com/sitemap.xml");
  for (const p of ["/login", "/crm", "/api/workspaces", "/s/ada-studio", "/preview/x", "/manifest.webmanifest", "/sw.js"]) expect((await via(p)).status, p).toBe(404);
  expect((await via("/missing")).body).not.toMatch(/Torch Growth|manifest\.webmanifest/);
  expect((await via("/api/auth/login", "POST")).status).toBe(405);
  // The header that marks a connected domain cannot be forged from Torch's own address.
  expect((await via("/s/ada-studio", "GET", { host: "localhost:3100", "x-torch-site": "evil" })).body).toContain('href="/s/ada-studio/work"');
  await page.reload();
  await expect(page.getByText("main address")).toBeVisible();
  await page.getByRole("heading", { name: "Your own domain" }).scrollIntoViewIfNeeded();
});

test("T35: text is edited on the page, screen sizes change the layout, and a live website shows products, results and an export", async ({ page, browser }) => {
  await login(page);
  await page.goto("/pages");
  await expect(page.getByRole("heading", { name: "Hosting" })).toBeVisible();
  await page.getByRole("button", { name: "Write it for me" }).click();
  await expect(page.getByRole("button", { name: "Write draft" })).toBeDisabled(); // needs a description first
  const [ws] = await sql<{ id: string }>(`SELECT workspace_id id FROM sites WHERE slug='ada-studio'`);
  const content = { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "Old headline", text: "Fresh every day.", button: null }, { type: "points", heading: "Why us", items: [{ title: "Near you", text: null }, { title: "On time", text: null }] }] };
  const [s] = await sql<{ id: string }>(`INSERT INTO sites(workspace_id, slug, name, settings, created_by) SELECT workspace_id, 'ada-shop', 'Ada Shop', settings, 'user:e2e' FROM sites WHERE slug='ada-studio' RETURNING id`);
  const [p] = await sql<{ id: string }>(`INSERT INTO site_pages(workspace_id, site_id, path, slug, title, template, position, created_by) VALUES ($1,$2,'','w-e2eshop','Home','site',0,'user:e2e') RETURNING id`, [ws!.id, s!.id]);
  await sql(`INSERT INTO site_page_versions(page_id, version, content, note, created_by) VALUES ($1,1,$2,'Created','user:e2e')`, [p!.id, JSON.stringify(content)]);
  await page.goto(`/pages?p=${p!.id}`);
  const view = page.getByRole("region", { name: "Preview" });
  // Typing on the page itself.
  await view.getByText("Old headline").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Bread by eight");
  await view.getByText("Near you").click();
  await expect(page.getByRole("textbox", { name: "Headline", exact: true })).toHaveValue("Bread by eight");
  await expect(page.getByLabel("Point 1", { exact: true })).toBeVisible(); // its fields opened in the list
  await view.getByRole("button", { name: "Move section up" }).click();
  await expect(view.getByRole("group").first()).toContainText("Why us");
  await view.getByRole("button", { name: "Move section down" }).click();
  // The layout follows the chosen screen, not the window.
  const columns = async () => { const [a, b] = [await view.getByText("Near you").boundingBox(), await view.getByText("On time").boundingBox()]; return Math.abs(a!.y - b!.y) < 5 ? 2 : 1; };
  expect(await columns()).toBe(2);
  await page.getByRole("button", { name: "mobile", exact: true }).click();
  await expect(async () => expect(await columns()).toBe(1)).toPass();
  await page.getByRole("button", { name: "tablet", exact: true }).click();
  await expect(async () => expect(await columns()).toBe(2)).toPass();
  await page.getByRole("button", { name: "Products", exact: true }).click();
  await page.locator("summary", { hasText: "Search engines and sharing" }).click();
  await page.getByLabel(/^Search title/).fill("Ada Shop, fresh bread");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await page.getByRole("button", { name: "desktop", exact: true }).click();
  await view.getByText("Bread by eight").click();
  await page.screenshot({ path: "docs/screenshots/website-editor.png" });
  page.on("dialog", (d) => void d.accept());
  await page.goto(`/pages?s=${s!.id}`);
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText("Release 1")).toBeVisible();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const v = await ctx.newPage();
  await v.goto("/s/ada-shop?utm_source=whatsapp");
  await expect(v).toHaveTitle("Ada Shop, fresh bread");
  await expect(v.getByRole("heading", { name: "Bread by eight" })).toBeVisible();
  const [product] = await sql<{ name: string }>(`SELECT name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY created_at LIMIT 1`, [ws!.id]);
  await expect(v.getByRole("heading", { name: product!.name })).toBeVisible();
  expect(await v.locator("[contenteditable]").count()).toBe(0); // visitors never get the editor
  expect(await v.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await ctx.close();
  await page.reload();
  await expect(page.getByRole("heading", { name: /^Results/ })).toBeVisible();
  await expect(page.getByText("WhatsApp", { exact: true })).toBeVisible();
  await page.getByRole("heading", { name: /^Results/ }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/website-results.png" });
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download as files" }).click()]);
  expect(file.suggestedFilename()).toBe("ada-shop-release-1.zip");
  expect(fs.readFileSync(await file.path()).subarray(0, 2).toString()).toBe("PK");
  await page.getByRole("button", { name: "Make a copy" }).click();
  await expect(page.getByRole("heading", { name: "Ada Shop copy" })).toBeVisible();
  await page.getByRole("button", { name: "Delete website" }).click();
  await expect(page).toHaveURL(/\/pages$/);
  expect(await sql(`SELECT 1 FROM sites WHERE slug='ada-shop-copy'`)).toHaveLength(0);
});

test("T36: an invoice goes from draft to a customer's page, a recorded payment, a receipt and the month's figures", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/money/new");
  await page.getByRole("combobox", { name: /^Customer/ }).selectOption("new");
  await page.getByLabel("Name", { exact: true }).fill("Bola Ade");
  await page.getByLabel("WhatsApp number").fill("0803 000 0036");
  await page.getByLabel("Item 1", { exact: true }).fill("Ankara gown");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Price each").fill("12,500.50");
  await page.getByLabel("Delivery fee").fill("2000");
  await page.getByLabel("Deposit to pay first").fill("10000");
  await expect(page.getByText("Total ₦27,001")).toBeVisible();
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByRole("heading", { name: /Invoice INV-/ })).toBeVisible();
  await page.getByRole("button", { name: "Get a link to share" }).click();
  const link = page.getByRole("link", { name: "See what the customer sees" });
  await expect(link).toBeVisible();
  expect(await page.getByRole("link", { name: "Share on your WhatsApp" }).getAttribute("href")).toContain("wa.me/2348030000036");
  const url = new URL((await link.getAttribute("href"))!).pathname, ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), guest = await ctx.newPage();
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "₦27,001" })).toBeVisible();
  await expect(guest.getByRole("button", { name: /^Pay/ })).toHaveCount(0); // no Paystack account, so no button that cannot work
  expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Correcting a sent invoice does not change what the customer sees until it is sent.
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Discount").fill("1001");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/still sees the old version/)).toBeVisible();
  await guest.reload(); await expect(guest.getByRole("heading", { name: "₦27,001" })).toBeVisible();
  await page.getByRole("button", { name: "Get a link to share" }).click();
  await expect(page.getByText(/still sees the old version/)).toHaveCount(0);
  await guest.reload(); await expect(guest.getByRole("heading", { name: "₦26,000" })).toBeVisible();
  await guest.screenshot({ path: "docs/screenshots/invoice-customer.png" });
  // The briefing says what is owed without being asked.
  const invoiceUrl = page.url();
  await page.goto("/briefing");
  await page.getByRole("button", { name: /^(Update daily)$/ }).first().click();
  await expect(page.getByRole("link", { name: /Customers owe you.*₦26,000/ })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/briefing-money.png" });
  await page.goto(invoiceUrl);
  await page.getByRole("button", { name: "Record cash or transfer" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("26,000");
  await page.getByRole("button", { name: "Record under my name" }).click();
  await expect(page.getByText(/^Recorded by /)).toBeVisible();
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/invoice.png", fullPage: true });
  await guest.goto((await page.getByRole("link", { name: "Receipt" }).getAttribute("href"))!);
  await expect(guest.getByText(/Paystack did not check it/)).toBeVisible();
  await expect(guest.getByText("Bola")).toHaveCount(0);
  expect((await guest.goto("/receipt/not-a-real-receipt-token"))!.status()).toBe(404);
  await page.goto("/money?view=expenses");
  await page.getByLabel("Amount (₦)").fill("1500"); await page.getByLabel("What for").fill("Delivery");
  await page.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByRole("button", { name: /^Remove Delivery/ })).toBeVisible();
  await expect(page.getByText("₦24,500")).toBeVisible(); // 26,000 in, 1,500 out
  await page.goto("/money?view=all"); await page.screenshot({ path: "docs/screenshots/money.png" });
  await page.goto("/messaging?tab=care");
  await page.getByLabel(/^Monthly limit/).fill("5000"); await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/all three prices/)).toBeVisible();
  for (const l of [/^Replies \(/, /^Updates/, /^Marketing/]) await page.getByLabel(l).fill("10");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  for (const [w, path] of [[390, "/money"], [390, "/money?view=settings"], [390, "/money/new"], [390, "/messaging?tab=care"], [768, "/money"]] as const) { await page.setViewportSize({ width: w, height: 844 }); await page.goto(path); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true); }
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/money/new"); await page.screenshot({ path: "docs/screenshots/invoice-new-mobile.png" });
  await ctx.close();
});

test("T37: a late invoice becomes the best next step, can be put aside, and stays honest when nothing was recovered", async ({ page }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/money/new");
  await page.getByRole("combobox", { name: /^Customer/ }).selectOption("new");
  await page.getByLabel("Name", { exact: true }).fill("Chioma Eze");
  await page.getByLabel("WhatsApp number").fill("0803 000 0037");
  await page.getByLabel("Item 1", { exact: true }).fill("Aso ebi");
  await page.getByLabel("Price each").fill("45000");
  await page.getByLabel(/^Due/).fill("2026-01-05");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await page.getByRole("button", { name: "Get a link to share" }).click();
  await expect(page.getByRole("link", { name: "See what the customer sees" })).toBeVisible();
  await page.goto("/briefing");
  await page.getByRole("button", { name: "Update daily" }).first().click();
  const best = page.getByRole("region", { name: "Best next step" });
  await expect(best.getByText("Chioma Eze has not paid")).toBeVisible();
  await expect(best.getByText("₦45,000")).toBeVisible();
  await expect(page.getByRole("link", { name: /Customers owe you.*₦45,000/ })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: "docs/screenshots/briefing-best-step.png" });
  // WhatsApp is not set up here, so Torch says so and offers the person's own WhatsApp instead of claiming it was sent.
  await best.getByRole("button", { name: "Send a reminder" }).click();
  await expect(best.getByRole("link", { name: "Write on your WhatsApp" })).toHaveAttribute("href", /wa\.me\/2348030000037/);
  await page.goto("/money?view=find");
  await expect(page.getByText(/Torch could not send today's reminder/)).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/money-finder.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/money?view=find", "/money?view=recovered", "/briefing"]) { await page.goto(path); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true); if (path.endsWith("find")) await page.screenshot({ path: "docs/screenshots/money-finder-mobile.png" }); }
  await page.goto("/money?view=recovered"); await expect(page.getByText("No payments after a follow-up yet")).toBeVisible();
  await page.goto("/money?view=find"); await page.getByRole("button", { name: "Not now: Chioma Eze has not paid" }).click();
  await expect(page.getByText("Chioma Eze has not paid")).toHaveCount(0);
});

test("T38: stock, a chat order the customer confirms, a counter sale and a stock count on a phone", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/stock");
  await page.getByLabel("Name", { exact: true }).fill("Senator wear");
  await page.getByLabel("Price", { exact: true }).fill("30000");
  await page.getByLabel("Size, colour or other option").fill("Black, L");
  await page.getByLabel("You have").fill("2");
  await page.getByLabel("Cost to you").fill("18000");
  await page.getByLabel("Low at").fill("1");
  await page.getByRole("button", { name: "Save item" }).click();
  await expect(page.getByRole("link", { name: /Senator wear, Black, L.*2 left/ })).toBeVisible();
  // A real-looking chat: an order made from it is linked to the customer.
  const cid = (await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Tunde Bello', '+2348030000038', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id`))[0]!.id;
  const tid = (await sql<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) SELECT workspace_id, id, 'whatsapp', 'open', now() FROM contacts WHERE id='${cid}' RETURNING id`))[0]!.id;
  await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated) VALUES ('${tid}','in','I want one black senator wear, size L','contact',false)`);
  await page.goto(`/messaging?tab=inbox&t=${tid}`);
  await page.getByRole("link", { name: "Make an order" }).click();
  await page.getByRole("combobox", { name: /^Item 1/ }).selectOption({ label: "Senator wear, Black, L (2 left)" });
  await expect(page.getByLabel("Price each")).toHaveValue("30000");
  await page.getByLabel("Delivery address").fill("12 Bode Thomas, Surulere");
  await page.getByLabel("Delivery fee").fill("2500");
  await page.getByRole("button", { name: "Save order" }).click();
  await expect(page.getByText("Not confirmed")).toBeVisible();
  const orderUrl = page.url();
  await page.getByRole("button", { name: "Get a link to share" }).click();
  const link = await page.getByRole("link", { name: "See what the customer sees" }).getAttribute("href");
  const guest = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await guest.goto(new URL(link!).pathname);
  await expect(guest.getByText("12 Bode Thomas, Surulere")).toBeVisible();
  await guest.screenshot({ path: "docs/screenshots/order-confirm-mobile.png" });
  await guest.getByRole("button", { name: "Confirm order" }).click();
  await expect(guest.getByText("You confirmed this order")).toBeVisible();
  await expect(guest.getByRole("link", { name: "See how to pay" })).toBeVisible();
  await guest.context().close();
  await page.goto(orderUrl);
  await expect(page.getByText("Confirmed, not paid")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/order.png" });
  await page.goto("/orders/sell");
  await page.getByRole("button", { name: /Senator wear, Black, L/ }).first().click();
  await expect(page.getByRole("button", { name: "One more Senator wear, Black, L" })).toBeDisabled();
  await page.screenshot({ path: "docs/screenshots/counter-sale.png" });
  await page.getByRole("button", { name: "Paid in cash" }).click();
  await expect(page.getByText("Sold for ₦30,000.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stock?view=count");
  await page.getByLabel(/Senator wear, Black, L/).fill("1");
  await page.screenshot({ path: "docs/screenshots/stock-count-mobile.png" });
  await page.getByRole("button", { name: "Save 1 count" }).click();
  await expect(page.getByText("1 matched, 0 corrected.")).toBeVisible();
  for (const path of ["/stock", "/stock?view=count", "/stock?view=sales", "/orders", "/orders/new", "/orders/sell", new URL(orderUrl).pathname]) { await page.goto(path); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true); }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/stock"); await page.screenshot({ path: "docs/screenshots/stock.png" });
  await page.goto("/stock?view=sales"); await expect(page.getByText("₦12,000")).toBeVisible();
});

test("T39: automatic answers are off until the owner confirms them, and an unclear voice note is marked", async ({ page }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/messaging?tab=care");
  const box = page.getByRole("checkbox", { name: "When are you open?" });
  await expect(box).not.toBeChecked();
  await box.check();
  await page.getByLabel("Your opening hours, as customers should read them").fill("Monday to Saturday, 9am to 6pm.");
  await page.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const ask = async (t: string) => { await page.getByLabel("Question from a customer").fill(t); await page.getByRole("button", { name: "Try", exact: true }).click(); };
  await ask("Good morning, what time do you open?");
  await expect(page.getByText(/Monday to Saturday, 9am to 6pm\.\s+This is an automatic answer/)).toBeVisible();
  await page.getByRole("heading", { name: "Try a question" }).evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: "docs/screenshots/automatic-answers.png" });
  await ask("I want a refund");
  await expect(page.getByText("Goes to you at once. Asks about a refund.")).toBeVisible();
  await ask("are you open on Christmas day");
  await expect(page.getByText(/Waits for a person\. Torch does not know the word "christmas"/)).toBeVisible();
  await page.reload(); await expect(box).toBeChecked();
  const cid = (await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Ngozi Udo', '+2348030000039', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id`))[0]!.id;
  const tid = (await sql<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at, waiting_since) SELECT workspace_id, id, 'whatsapp', 'open', now(), now() FROM contacts WHERE id=$1 RETURNING id`, [cid]))[0]!.id;
  await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, media_kind, media_state, media_type, transcript, transcript_state, transcript_parts, transcript_clear) VALUES ($1,'in','[Voice note]','contact',false,'audio','ready','audio/ogg','Bring two gowns to Allen Avenue on Friday','ready',$2,false)`, [tid, JSON.stringify([{ t: "Bring ", u: false }, { t: "two", u: true }, { t: " gowns to Allen Avenue on Friday", u: false }])]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/messaging?tab=inbox&t=${tid}`);
  await expect(page.locator("mark")).toHaveText("two");
  await expect(page.getByText(/To be sure I have the details right, I heard/)).toBeVisible();
  await page.locator("mark").evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: "docs/screenshots/voice-note-mobile.png" });
  for (const path of [`/messaging?tab=inbox&t=${tid}`, "/messaging?tab=care"]) { await page.goto(path); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true); }
});

test("T40: on a slow phone, a choice made while the page is still loading is never lost", async ({ page }) => {
  await login(page);
  page.setDefaultTimeout(20000);
  await sql(`WITH p AS (INSERT INTO products(workspace_id, name, price, currency) SELECT id, 'Slow phone cap', 3500, 'NGN' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id, workspace_id) INSERT INTO product_variants(workspace_id, product_id, name, price, on_hand) SELECT workspace_id, id, '', 350000, 4 FROM p`);
  await page.goto("/orders/new"); // compiled once, so only the scripts below are slow
  await page.route(/\/_next\/static\/.*\.js/, async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
  await page.goto("/orders/new", { waitUntil: "commit" });
  await page.getByRole("combobox", { name: /^Item 1/ }).selectOption({ label: "Slow phone cap (4 left)" });
  await expect(page.getByLabel("Price each")).toHaveValue("3500");
  await page.goto("/messaging?tab=care", { waitUntil: "commit" });
  const box = page.getByRole("checkbox", { name: "What does it cost?" });
  await box.check();
  await page.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload(); await expect(box).toBeChecked();
});

test("T45: on a weak network an order is kept, saved once, and what is unpaid shows on Today", async ({ page, context }) => {
  await login(page);
  page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
  await sql(`INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Weak Signal', '+2348030000071', 'owner' FROM workspaces ORDER BY created_at LIMIT 1`);
  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: /^Customer/ }).selectOption({ label: await page.locator("option", { hasText: "Weak Signal" }).innerText() });
  await page.getByLabel("Name of item 1").fill("Beaded purse"); await page.getByLabel("Price each").fill("7,500");
  const count = async () => (await sql<{ n: string }>(`SELECT count(*) n FROM open_order_items WHERE name='Beaded purse'`))[0]!.n;
  // No connection at all: nothing is lost and the page says so.
  await context.setOffline(true);
  await expect(page.getByText("No connection. You can keep typing", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Save order" }).click();
  await expect(page.getByText("It will not be done twice", { exact: false })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("No connection. You can keep typing", { exact: false })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "docs/screenshots/no-connection-mobile.png" });
  await context.setOffline(false);
  await expect(page.getByText("No connection. You can keep typing", { exact: false })).toHaveCount(0);
  expect(Number(await count())).toBe(0);
  // The order arrives, but its answer is lost. The person closes the page, comes back and presses again.
  await page.route("**/api/orders", async (r) => { await r.fetch(); await r.abort("connectionreset"); });
  await page.getByRole("button", { name: "Save order" }).click();
  await expect.poll(count).toBe("1");
  await expect(page.getByText("It will not be done twice", { exact: false })).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await expect(page.getByText("This is what you typed before.")).toBeVisible();
  await expect(page.getByLabel("Name of item 1")).toHaveValue("Beaded purse");
  await page.getByRole("button", { name: "Save order" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  expect(await count()).toBe("1");
  await page.goto("/orders/new");
  await expect(page.getByLabel("Price each")).toHaveValue("");
  await expect(page.getByText("This is what you typed before.")).toHaveCount(0);
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByText("Weak Signal").first()).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/today-mobile.png", fullPage: true });
  // Signing out removes unfinished forms from the phone.
  await page.goto("/orders/new"); await page.getByLabel("Price each").fill("99");
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("tg-")).length);
  expect(await kept()).toBe(1);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click(); await page.waitForURL("**/login");
  expect(await kept()).toBe(0);
});

test("T46: Torch reads an order from a chat by itself, and one tap creates and sends it", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page);
  page.setDefaultTimeout(20000); await page.setViewportSize({ width: 360, height: 780 });
  await sql(`WITH p AS (INSERT INTO products(workspace_id, name, kind, price, currency) SELECT id, 'Velvet turban', 'other', 6000, 'NGN' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id, workspace_id) INSERT INTO product_variants(workspace_id, product_id, name, price, on_hand) SELECT workspace_id, id, '', 600000, 5 FROM p`);
  const [t] = await sql<{ id: string }>(`WITH c AS (INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Bisi Order', '+2348030000081', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id, workspace_id) INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at, waiting_since) SELECT workspace_id, id, 'whatsapp', 'open', now(), now() - interval '1 minute' FROM c RETURNING id`);
  await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at) VALUES ('${t!.id}','in','Good morning, I want 2 velvet turban please','contact',false, now() - interval '1 minute')`);
  // The real worker prepares it. Nothing is created yet.
  await expect.poll(async () => (await sql<{ n: string }>(`SELECT count(*) n FROM prepared_work WHERE thread_id='${t!.id}' AND kind='order'`))[0]!.n, { timeout: 150_000, intervals: [2000] }).toBe("1");
  const orders = async () => (await sql<{ n: string }>(`SELECT count(*) n FROM open_orders WHERE thread_id='${t!.id}'`))[0]!.n;
  expect(await orders()).toBe("0");
  await page.goto("/today");
  const step = page.getByRole("listitem").filter({ hasText: "Bisi Order wants to order" });
  await expect(step.getByText("2 × Velvet turban, ₦6,000")).toBeVisible(); await expect(step.getByText("Total ₦12,000")).toBeVisible();
  for (const s of ["Follow up on orders", "Let AI read customer chats"]) await expect(page.getByRole("switch", { name: s })).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "docs/screenshots/ready-for-your-yes-mobile.png", fullPage: true });
  await page.goto(`/messaging?tab=inbox&t=${t!.id}`);
  await page.getByRole("button", { name: "Create order and send summary" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Done|Saved/ })).toBeVisible();
  expect(await orders()).toBe("1");
  await page.goto("/today"); await expect(page.getByText("Bisi Order wants to order")).toHaveCount(0);
  await page.getByRole("switch", { name: "Follow up on orders" }).click();
  await expect.poll(async () => (await sql<{ follow_up: boolean }>(`SELECT follow_up FROM work_settings`))[0]?.follow_up).toBe(true);
  await sql(`UPDATE work_settings SET follow_up=false`);
});

test("T26: worker offline is shown", async ({ page }) => {
  await login(page);
  // The real worker runs beside this test and may report itself in between, so both are done again.
  await expect(async () => {
    await sql(`UPDATE worker_heartbeats SET last_seen_at = now() - interval '10 minutes'`);
    await page.goto("/dashboard?tab=activity");
    await expect(page.getByText("Worker offline").first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 40_000 });
});

test("T41: fashion pack, from set-up to a gown that is ready, on a phone", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/today");
  await page.getByRole("link", { name: /Add the fashion pack/ }).click();
  await page.getByLabel("Usual deposit, in percent").fill("60");
  await page.getByRole("button", { name: "Add the fashion pack" }).click();
  await expect(page.getByRole("heading", { name: "Get ready to sell" })).toBeVisible();
  await page.getByRole("button", { name: "Add 3 example orders" }).click();
  await expect(page.getByRole("button", { name: "Remove 3 examples" })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/fashion-pack.png", fullPage: true });
  await page.goto("/today");
  await expect(page.getByText("Sample customer 2")).toBeVisible();
  await page.goto("/orders/fashion");
  await page.getByRole("button", { name: "Remove 3 examples" }).click();
  await expect(page.getByRole("button", { name: "Add 3 example orders" })).toBeVisible();
  // A quick reply with a gap is not sent by accident.
  const cid = (await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, 'Kemi Ojo', '+2348030000041', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id`))[0]!.id;
  const tid = (await sql<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at, waiting_since) SELECT workspace_id, id, 'whatsapp', 'open', now(), now() FROM contacts WHERE id='${cid}' RETURNING id`))[0]!.id;
  await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated) VALUES ('${tid}','in','Can you sew an ankara gown for my sister wedding?','contact',false)`);
  await page.goto(`/messaging?tab=inbox&t=${tid}`);
  await page.getByRole("combobox", { name: "Quick replies" }).selectOption({ label: "Ask size and colour" });
  await expect(page.getByLabel("Reply", { exact: true })).toHaveValue(/^Hello Kemi, thank you/);
  await page.getByRole("combobox", { name: "Quick replies" }).selectOption({ label: "Sold out" });
  let asked = ""; page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect(asked).toContain("[other sizes or colours] is not filled in yet");
  await page.goto(`/crm?c=${cid}`);
  await page.getByLabel("Waist", { exact: true }).fill("30.5");
  await page.getByRole("button", { name: "Save measurements" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // The order: custom sewing, usual deposit, promised date.
  await page.goto(`/orders/new?t=${tid}`);
  await page.getByRole("combobox", { name: /^Item 1/ }).selectOption({ label: "Something else" });
  await page.getByLabel("Name of item 1").fill("Ankara gown, made to measure");
  await page.getByLabel("Price each").fill("40000");
  await expect(page.getByLabel("Deposit to start (60%)")).toHaveValue("24000");
  const ready = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await page.getByLabel("Promised for").fill(ready);
  await page.getByLabel("Notes for your team").fill("Lining in cream");
  await page.getByRole("button", { name: "Save order" }).click();
  await expect(page.getByText("30.5 in")).toBeVisible();
  const url = page.url();
  await page.getByRole("button", { name: "Get a link to share" }).click();
  const link = await page.getByRole("link", { name: "See what the customer sees" }).getAttribute("href");
  const guest = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await guest.goto(new URL(link!).pathname);
  await expect(guest.getByText("Planned for")).toBeVisible();
  await expect(guest.getByText("Lining in cream")).toHaveCount(0);
  await expect(guest.getByText("Deposit to start")).toBeVisible();
  await guest.getByRole("button", { name: "Confirm order" }).click();
  await guest.getByRole("link", { name: "See how to pay" }).click();
  await expect(guest.getByText("We have your order")).toBeVisible();
  await expect(guest.getByText("₦24,000")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  asked = ""; page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
  await page.getByLabel("Stage").selectOption("Fitting");
  await expect(page.getByText(/ready for fitting. When can you come in/)).toBeVisible();
  expect(asked).toContain("₦24,000 is missing");
  await page.screenshot({ path: "docs/screenshots/fashion-order-mobile.png", fullPage: true });
  await page.goto("/today");
  await expect(page.getByRole("link", { name: /Kemi Ojo.*fitting/ })).toBeVisible();
  await expect(page.getByText("Deposit missing: ₦24,000")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/today-mobile.png", fullPage: true });
  await guest.reload();
  await expect(guest.getByText("Fitting", { exact: true })).toBeVisible();
  await guest.screenshot({ path: "docs/screenshots/fashion-customer-mobile.png", fullPage: true });
  await guest.context().close();
});

test("T42: a new business signs up on a phone and has an invoice to share, with nothing of the owner in sight", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/people");
  await page.getByRole("button", { name: "Make a sign-up link" }).click();
  const link = await page.getByLabel("Sign-up link", { exact: true }).inputValue();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" }), v = await ctx.newPage();
  v.setDefaultTimeout(15000);
  const issues: string[] = [];
  v.on("console", (m) => { if (m.type() === "error") issues.push(m.text().slice(0, 600)); });
  v.on("pageerror", (e) => issues.push(String(e).slice(0, 600)));
  await v.goto(link);
  await expect(v.locator("form:not([inert])")).toBeVisible(); // a picture taken earlier changes the page while it loads
  await v.screenshot({ path: "docs/screenshots/signup-mobile.png", fullPage: true });
  await v.getByLabel("Name of your business").fill("Zee Couture");
  await v.getByLabel("What do you do?").selectOption({ label: "I sew or sell clothes" });
  await v.getByLabel("Your email").fill("zee@e2e.test");
  await v.getByLabel("Password", { exact: true }).fill("purple thread market");
  await v.getByRole("button", { name: "Create my account" }).click();
  await v.waitForURL("**/start");
  expect(issues).toEqual([]);
  await expect(v.getByRole("heading", { name: "Welcome, Zee Couture" })).toBeVisible();
  await expect(v.getByText("Money Mechanics")).toHaveCount(0);
  await v.getByLabel("Paste your price list").fill("PRICES:\nBoubou gown 45,000\nKaftan 20k-25k\nHead tie ₦5k");
  await v.getByRole("button", { name: "Read my list" }).click();
  await expect(v.getByText("More than one price, so write the right one. You wrote: Kaftan 20k-25k")).toBeVisible();
  await v.screenshot({ path: "docs/screenshots/start-list-mobile.png", fullPage: true });
  await v.getByLabel("Price of item 2").fill("22000");
  await v.getByRole("button", { name: "Save 3 items" }).click();
  await v.getByLabel("Bank", { exact: true }).fill("GTBank");
  await v.getByLabel("Account number").fill("0123456789");
  await v.getByLabel("Name on the account").fill("Zee Couture");
  await v.getByRole("button", { name: "Save without reminders" }).click();
  await v.getByLabel("Customer's name").fill("Amaka Eze");
  await v.getByLabel("Their WhatsApp number").fill("0803 000 0042");
  await v.getByLabel("What are they buying?").selectOption({ label: "Kaftan, ₦22,000" });
  await v.screenshot({ path: "docs/screenshots/start-invoice-mobile.png", fullPage: true });
  await v.getByRole("button", { name: "Make the invoice for ₦22,000" }).click();
  await expect(v.getByRole("heading", { name: "You are ready" })).toBeVisible();
  expect(await v.getByRole("link", { name: "Share on WhatsApp" }).getAttribute("href")).toContain("https://wa.me/2348030000042?text=");
  await v.screenshot({ path: "docs/screenshots/start-ready-mobile.png", fullPage: true });
  await v.goto("/settings");
  await expect(v.getByText("Publishing safety")).toHaveCount(0);
  await expect(v.getByText("auth.login")).toHaveCount(0);
  const refused = await v.evaluate(async () => (await fetch("/api/signup", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status);
  expect(refused).toBe(403);
  await v.goto("/import");
  await v.getByLabel("Paste names and phone numbers").fill("Kemi 0803 000 0043\nAmaka 08030000042");
  await v.getByRole("button", { name: "Read my list" }).last().click();
  await v.getByRole("button", { name: "Save 2 customers" }).click();
  await expect(v.getByText("1 customer added. 1 were already in Torch.")).toBeVisible();
  for (const p of ["/start", "/import", "/today", "/orders/fashion", "/orders/new", "/money", "/"]) { await v.goto(p); expect(await v.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), p).toBeLessThanOrEqual(1); }
  // The owner sees how far they got, and can help with a lost password.
  await page.goto("/people");
  await expect(page.getByText(/zee@e2e.test.*First invoice after \d+ minute/)).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "New password link for zee@e2e.test" }).click();
  const reset = await page.getByLabel(/^Password link for zee/).inputValue();
  await v.goto(reset);
  await v.getByLabel("Password", { exact: true }).fill("green button parade");
  await v.getByRole("button", { name: "Save and sign in" }).click();
  await v.waitForURL("**/today");
  await ctx.close();
});

test("T43: the owner offers plans, and a business chooses, uses a code, pays its month and can stop", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/plan");
  await expect(page.getByText("Billing is off, so nobody is asked to pay.", { exact: false })).toBeVisible();
  await page.goto("/plan?v=plans");
  for (const [name, month, year, people] of [["Starter", "5,000", "50,000", "3"], ["Pro", "12,000", "", ""]] as const) {
    await page.getByRole("button", { name: "Add a plan" }).click();
    await page.getByLabel("Name of the plan").fill(name);
    await page.getByLabel("Price for one month").fill(month);
    await page.getByLabel("Price for one year").fill(year);
    await page.getByLabel("People in the team").fill(people);
    await page.evaluate(() => window.scrollTo(0, 0));
    if (name === "Starter") await page.screenshot({ path: "docs/screenshots/plan-form.png", fullPage: true });
    await page.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByRole("button", { name: `Change ${name}` })).toBeVisible();
  }
  await page.goto("/plan?v=codes");
  await page.getByLabel("Code", { exact: true }).fill("lagos20");
  await page.getByRole("button", { name: "Make code" }).click();
  await expect(page.getByText("20% off 3 payments. Used 0")).toBeVisible();
  await page.goto("/plan?v=settings");
  await expect(page.getByText(/^Locked on this server/)).toBeVisible();
  await page.getByLabel("Free days at the start").fill("2");
  await page.getByRole("button", { name: "Start billing" }).click();
  await expect(page.getByRole("button", { name: "Stop billing" })).toBeVisible();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } }), v = await ctx.newPage(), fits = async () => expect(await v.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  v.setDefaultTimeout(15000);
  v.on("dialog", (d) => void d.accept());
  await v.goto("/login");
  await v.getByLabel("Email").fill("zee@e2e.test");
  await v.getByLabel("Password").fill("green button parade");
  await v.getByRole("button", { name: "Sign in" }).click();
  await v.waitForURL("**/today");
  await v.getByRole("link", { name: "Your free time ends soon. See your plan" }).click();
  await expect(v.getByRole("heading", { name: /^Free until/ })).toBeVisible();
  await expect(v.getByRole("checkbox")).toHaveCount(0); // automatic payment is not offered while the server is locked
  await v.getByRole("button", { name: "Every year" }).click();
  await expect(v.getByText("₦10,000 less than paying each month")).toBeVisible();
  await v.getByRole("button", { name: "Every month" }).click();
  await v.getByRole("button", { name: "Choose Pro, every month" }).click();
  await expect(v.getByRole("button", { name: "Continue with Torch, ₦12,000" })).toBeVisible();
  await v.getByRole("button", { name: "Choose Starter, every month" }).click();
  await v.getByLabel("Discount code").fill("LAGOS20");
  await v.getByRole("button", { name: "Use code" }).click();
  await expect(v.getByText("You have 20% off 3 more payments.")).toBeVisible();
  await v.evaluate(() => window.scrollTo(0, 0));
  await v.screenshot({ path: "docs/screenshots/plan-mobile.png", fullPage: true });
  await fits();
  await v.getByRole("button", { name: "Continue with Torch, ₦4,000" }).click();
  await v.waitForURL("**/i/*");
  await expect(v.getByText("Starter plan for one month, Zee Couture")).toBeVisible();
  // The owner records the transfer they received. Only that gives the month.
  await page.goto("/plan");
  await page.getByRole("link", { name: /Zee Couture/ }).first().click();
  await page.getByRole("button", { name: "Record cash or transfer" }).click();
  await page.getByRole("button", { name: "Record under my name" }).click();
  await expect(page.getByText(/^Recorded by /)).toBeVisible();
  await v.goto("/plan");
  await expect(v.getByRole("heading", { name: /^Paid until/ })).toBeVisible();
  await page.goto("/plan");
  await expect(page.getByText("1 paying now. A year counts as twelve parts.")).toBeVisible();
  await expect(page.getByText("₦4,000").first()).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/plan-owner.png", fullPage: true, caret: "initial" });
  // A limit stops only what is new, and says where to go.
  await v.getByRole("button", { name: "Stop my plan" }).click();
  await expect(v.getByText(/Your plan will not continue after/)).toBeVisible();
  const [file] = await Promise.all([v.waitForEvent("download"), v.getByRole("link", { name: "Download everything" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^zee-couture-\d{4}-\d\d-\d\d\.zip$/);
  expect(fs.statSync(await file.path()).size).toBeGreaterThan(2000);
  await ctx.close();
});

test("T44: someone with the Own customers role reaches only the chats given to them", async ({ page, browser }) => {
  await login(page);
  page.setDefaultTimeout(15000);
  await page.goto("/people");
  await page.getByLabel("Email").fill("seller@e2e.test");
  await page.getByLabel("Role").first().selectOption("staff");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const link = await page.getByLabel("Invitation link").inputValue(), ctx = await browser.newContext({ viewport: { width: 360, height: 780 } }), v = await ctx.newPage();
  v.setDefaultTimeout(15000);
  await v.goto(link);
  await v.getByLabel("Choose a password").fill("quiet harbour lamp");
  await v.getByRole("button", { name: "Join" }).click();
  await v.waitForURL("**/mine");
  await expect(v.getByText("No customers yet.", { exact: false })).toBeVisible();
  const chat = async (phone: string, name: string, text: string) => {
    const [t] = await sql<{ id: string }>(`WITH c AS (INSERT INTO contacts(workspace_id, name, phone, source) SELECT id, '${name}', '${phone}', 'owner' FROM workspaces ORDER BY created_at LIMIT 1 RETURNING id, workspace_id) INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) SELECT workspace_id, id, 'whatsapp', 'open', now() FROM c RETURNING id`);
    await sql(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated) VALUES ('${t!.id}','in','${text}','contact',false)`);
    return t!.id;
  };
  const mine = await chat("+2348030000061", "Ngozi Obi", "Is my blouse ready?"), hidden = await chat("+2348030000062", "Hidden Person", "Please keep this private");
  await page.goto(`/messaging?tab=inbox&t=${mine}`);
  await page.getByLabel("Assigned to").selectOption({ label: "seller@e2e.test" });
  await expect(page.getByText(/assigned to seller@e2e.test/)).toBeVisible();
  await v.goto("/mine");
  await expect(v.getByText("Hidden Person")).toHaveCount(0);
  await v.screenshot({ path: "docs/screenshots/my-customers-mobile.png", fullPage: true });
  await v.getByRole("link", { name: /Ngozi Obi/ }).click();
  await expect(v.getByRole("button", { name: "Mark as done" })).toBeVisible();
  await expect(v.getByText("Is my blouse ready?")).toBeVisible();
  await v.screenshot({ path: "docs/screenshots/my-customer-mobile.png", fullPage: true });
  expect(await v.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  // Straight to the server, without the screens.
  for (const path of ["/", "/today", "/crm", `/messaging?tab=inbox&t=${hidden}`, "/money", "/settings", "/people", "/plan"]) { await v.goto(path); expect(new URL(v.url()).pathname, path).toBe("/mine"); }
  await v.goto(`/mine?t=${hidden}`);
  await expect(v.getByText("Please keep this private")).toHaveCount(0);
  // The real security token, from their own click, so a refusal below is about the role and nothing else.
  await v.goto(`/mine?t=${mine}`);
  const [req] = await Promise.all([v.waitForRequest("**/api/mine"), v.getByRole("button", { name: "Mark as done" }).click()]);
  await expect(v.getByRole("button", { name: "Open again" })).toBeVisible();
  const answers = await v.evaluate(async ({ hidden, csrf, ws }) => {
    const h = { "x-workspace-id": ws, "x-csrf-token": csrf, "content-type": "application/json" }, out: Record<string, string> = {}, say = async (r: Response) => `${r.status} ${((await r.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code ?? ""}`;
    for (const p of ["/api/products", "/api/connections", "/api/payments/export?what=invoices", "/api/export"]) out[p] = await say(await fetch(`${p}${p.includes("?") ? "&" : "?"}ws=${ws}`, { headers: h }));
    const post = (p: string, body: object) => fetch(p, { method: "POST", headers: h, body: JSON.stringify(body) }).then(say);
    out["other chat"] = await post("/api/mine", { op: "reply", id: hidden, body: "hi" });
    out["inbox"] = await post("/api/messaging", { op: "inbox.reply", id: hidden, body: "hi" });
    out["orders"] = await post("/api/orders", { op: "create" });
    return out;
  }, { hidden, csrf: req.headers()["x-csrf-token"]!, ws: req.headers()["x-workspace-id"]! });
  for (const [k, s] of Object.entries(answers)) expect(s, k).toBe(k === "other chat" ? "404 NOT_FOUND" : "403 FORBIDDEN_ROLE");
  // Taken away: gone at once.
  await page.goto(`/messaging?tab=inbox&t=${mine}`);
  await page.getByLabel("Assigned to").selectOption({ label: "Owner" });
  await expect(page.getByText(/assigned to the owner/)).toBeVisible();
  await v.goto(`/mine?t=${mine}`);
  await expect(v.getByText("Is my blouse ready?")).toHaveCount(0);
  await expect(v.getByText("No customers yet.", { exact: false })).toBeVisible();
  await ctx.close();
});

test("T69: two studios, one brand: choose, switch and come back to the same words, on a phone and a computer", async ({ browser }) => {
  const on = (v: boolean) => sql(`INSERT INTO system_settings(key, value) VALUES ('studios', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [JSON.stringify({ on: v })]);
  const counts = () => sql(`SELECT (SELECT count(*)::int FROM workspaces) w, (SELECT count(*)::int FROM workspace_members) m, (SELECT count(*)::int FROM campaigns) c, (SELECT count(*)::int FROM social_connections) a`);
  const before = await counts();
  try {
    for (const size of [{ width: 320, height: 640 }, { width: 1280, height: 900 }]) {
      const phone = size.width < 768, ctx = await browser.newContext({ viewport: size }), page = await ctx.newPage(); await login(page);
      const main = page.getByRole("navigation", { name: "Main" }).filter({ visible: true }), pick = page.getByRole("group", { name: "Studio" }).filter({ visible: true });
      await on(false); await page.goto("/settings"); await expect(pick).toHaveCount(0);
      await page.getByRole("switch", { name: /Show two studios/ }).click(); await expect(page.getByRole("switch", { name: /Show two studios/ })).toBeChecked();
      await page.goto("/"); await expect(page.getByRole("heading", { name: "Where do you want to work?" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      const cards = [page.getByRole("button", { name: /Open Growth Arena/ }), page.getByRole("button", { name: /Open Business Arena/ })], [a, b] = [(await cards[0]!.boundingBox())!, (await cards[1]!.boundingBox())!];
      if (phone) expect(b.y).toBeGreaterThanOrEqual(a.y + a.height); else { expect(b.y).toBe(a.y); expect(b.x).toBeGreaterThan(a.x); }
      // With the keyboard alone: the whole card is one button.
      await cards[0]!.focus(); await page.keyboard.press("Enter"); await expect(page.getByRole("heading", { name: /^What should we grow for/ })).toBeVisible();
      for (const label of phone ? ["Arena", "Discover", "Create", "Launchpad", "More"] : ["Dashboard", "AI Campaigns", "Ads Manager", "Content Studio", "Automation", "AI Assistant", "Budget Planner", "All tools"]) await expect(main.getByRole("link", { name: label, exact: true })).toBeVisible();
      await expect(main.getByRole("link", { name: "Sales", exact: true })).toHaveCount(0);
      if (phone) expect((await page.locator("header").first().boundingBox())!.height).toBeLessThan(80);
      const box = page.locator("textarea").first(); await box.fill("Half a thought about my launch");
      await page.goto("/calendar"); await pick.getByRole("button", { name: "Business Studio" }).click();
      await expect(page.getByRole("heading", { name: /^What needs attention at/ })).toBeVisible(); await expect(box).toHaveValue("Half a thought about my launch");
      await main.getByRole("link", { name: "Sales", exact: true }).click(); await expect(page).toHaveURL(/\/sales/);
      // Back to where I was in the other one, and a link to any page still opens it.
      await pick.getByRole("button", { name: "Growth Studio" }).click(); await expect(page).toHaveURL(/\/calendar/);
      await page.goto("/orders"); await expect(page.getByText("This page is part of Business Studio.")).toBeVisible(); await page.getByRole("button", { name: "Switch to it" }).click();
      await expect(page.getByText("This page is part of Business Studio.")).toHaveCount(0); await expect(page).toHaveURL(/\/orders/);
      for (const studio of ["Business Studio", "Growth Studio"]) for (const path of ["/", "/more"]) {
        await page.goto(path); if (await pick.getByRole("button", { name: studio }).getAttribute("aria-pressed") !== "true") { await pick.getByRole("button", { name: studio }).click(); await expect(pick.getByRole("button", { name: studio })).toHaveAttribute("aria-pressed", "true"); await page.goto(path); }
        await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; letter-spacing: .03em; }" });
        expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll<HTMLElement>("nav[aria-label=Main] a")].filter((e) => e.offsetParent !== null || e.getBoundingClientRect().height > 0).map((e) => e.scrollWidth - e.clientWidth))), `${studio} ${path}`).toBeLessThanOrEqual(1);
      }
      await on(false); await page.goto("/"); await expect(main.getByRole("link", { name: "Workspace", exact: true })).toBeVisible(); await page.locator("textarea").first().fill(""); await ctx.close();
    }
    expect(await counts()).toEqual(before);
  } finally { await on(false); await sql(`UPDATE user_prefs SET studio=NULL`); }
});

test("T70: from no idea to a first finished task, a way out when stuck, and a launch plan, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value='{"on":true}'`);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 } }), page = await ctx.newPage();
  const fits = async (what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); };
  const pick = (name: string) => page.getByRole("button", { name, exact: true }).click(), ask = (name: string) => expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  try {
    await login(page); await page.goto("/"); await pick("I'm not sure where to start"); await expect(page).toHaveURL(/\/path/);
    await ask("What's your niche?"); await pick("I'm not sure yet"); await ask("What do you enjoy, or know a lot about?"); await page.getByRole("textbox").fill("football"); await pick("Next"); await ask("What do people already ask you to help with?");
    // Leaving and coming back goes on at the same question.
    await expect.poll(async () => (await sql<{ a: Record<string, string> }>(`SELECT answers a FROM paths WHERE status='asking'`))[0]?.a.enjoy).toBe("football"); await page.reload(); await ask("What do people already ask you to help with?"); await pick("Skip");
    await pick("Only a phone"); await pick("30 minutes"); await pick("No, nothing for now"); await pick("I'd rather not be seen or heard"); await pick("Show my options now"); await ask("Three ways to start"); await expect(page.getByRole("checkbox")).toHaveCount(3); await fits("options");
    await expect(page.getByText("You mentioned football.").first()).toBeVisible(); await pick("Show other ideas"); await expect(page.getByRole("checkbox")).toHaveCount(3); await page.getByRole("checkbox").first().check(); await page.getByRole("checkbox").nth(1).check(); await pick("Combine these two"); await ask("Make it yours"); await fits("make it yours");
    await page.getByLabel("Who is it for?").fill("Football fans in my street"); await pick("Start"); const today = page.getByRole("region", { name: "Today's step" }); await expect(today.getByText("Today: Make a first sample")).toBeVisible(); await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0); await fits("today");
    await expect(today.getByRole("button", { name: "I did it" })).toBeDisabled(); await pick("Show an example"); await expect(today.getByText("A made-up example")).toBeVisible();
    await pick("I'm stuck"); await page.getByLabel("What is in the way? (optional)").fill("No ideas"); await pick("Show me another way"); await expect(today.getByText(/This is another way in/)).toBeVisible();
    await today.getByLabel("Your work (you can write it here)").fill("SATURDAY 4 PM. Red Team v Blue Team."); await pick("I did it"); await expect(today.getByText(/Check that people want it/)).toBeVisible(); await expect(page.getByText("You said: SATURDAY 4 PM. Red Team v Blue Team.")).toBeVisible(); await expect(page.getByText("You are done for now.", { exact: false })).toBeVisible();
    // A day that went by is not a failure.
    await sql(`UPDATE path_steps SET plan_on=plan_on - 5 WHERE state='active'`); await page.reload(); await expect(today.getByText(/It waited for you/)).toBeVisible();
    await page.goto("/"); await expect(page.getByRole("link", { name: /Your next step/ })).toBeVisible(); await page.goto("/countdown"); const day = new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10); await page.getByLabel("When do you want to launch?").fill(day); await pick("Make the plan"); await expect(page.getByText("Launch day", { exact: true })).toBeVisible(); await expect(page.getByRole("heading", { name: /Not ready yet/ })).toBeVisible(); await fits("calendar");
    // A week later Torch looks back and offers a slower pace; nothing changes before the person chooses.
    await sql(`UPDATE paths SET started_at=now()-interval '9 days' WHERE status='active'`); await sql(`UPDATE path_events SET created_at=created_at-interval '9 days'`); await page.goto("/path"); const week = page.getByRole("region", { name: "Your week" }); await expect(week.getByText("No step fitted into this week.")).toBeVisible(); await fits("week"); if (SHOT) await page.screenshot({ path: `${SHOT}/path-week.png`, fullPage: true }); await week.getByRole("button", { name: "Do this: One step every three days" }).click(); await expect(week).toHaveCount(0); expect(await sql(`SELECT pace FROM paths WHERE status='active'`)).toEqual([{ pace: 3 }]);
    // Another direction: the first one is kept and can be opened again.
    await page.goto("/path"); await pick("Choose another direction"); await ask("Three ways to start"); await page.getByRole("checkbox").first().check(); await pick("Start with this"); await pick("Start"); const before = page.getByRole("region", { name: "Earlier directions" }); await expect(before).toBeVisible(); await before.getByRole("button", { name: "Go back to this" }).click(); await expect(page.getByText("You said: SATURDAY 4 PM. Red Team v Blue Team.")).toBeVisible();
    await pick("Do it with me"); await expect(page).toHaveURL(/\/$/); await expect(page.locator("textarea").first()).toHaveValue(/Help me with one small step[\s\S]*Football fans in my street/); await page.locator("textarea").first().fill("");
  } finally { await sql(`DELETE FROM paths`); await sql(`UPDATE system_settings SET value='{"on":false}' WHERE key='studios'`); await ctx.close(); }
});

test("T71: one campaign from the offer to paid orders, as the owner and as someone who sees only their own customers, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value='{"on":true}'`);
  const size = { viewport: { width: 320, height: 640 } }, ctx = await browser.newContext(size), other = await browser.newContext(size), page = await ctx.newPage(), v = await other.newPage(); for (const p of [page, v]) p.setDefaultTimeout(15000);
  const fits = async (p: Page, what: string) => { await p.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); };
  const [ws] = await sql<{ id: string }>(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`), [pr] = await sql<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency, approved_description, approved_facts) VALUES ($1,'Harvest gown','other',20000,'NGN','A gown for harvest.','{"Sewn in Lagos"}') RETURNING id`, [ws!.id]);
  await sql(`INSERT INTO product_variants(workspace_id, product_id, name, price, cost, on_hand) VALUES ($1,$2,'',2000000,1200000,9)`, [ws!.id, pr!.id]);
  const [la] = await sql<{ id: string }>(`INSERT INTO launches(workspace_id, product_id, name, slug, launch_at, objective, headline, summary, consent_text, privacy_url, published, created_by) VALUES ($1,$2,'Harvest launch','harvest-gown',now()+interval '30 days','sales','Harvest gown','A gown.','I agree that the shop may e-mail me about this.','https://example.com/p',true,'t') RETURNING id`, [ws!.id, pr!.id]);
  try {
    await login(page); await page.goto("/people"); await page.getByLabel("Email").fill("marketer@e2e.test"); await page.getByLabel("Role").first().selectOption("staff"); await page.getByRole("button", { name: "Create invitation" }).click(); const link = await page.getByLabel("Invitation link").inputValue();
    await v.goto(link); await v.getByLabel("Choose a password").fill("quiet harbour lamp"); await v.getByRole("button", { name: "Join" }).click(); await v.waitForURL("**/mine");
    await page.goto("/joint"); await page.getByLabel("Launch").selectOption({ label: "Harvest launch" }); await page.getByLabel("Sales you hope for").fill("100,000"); await page.getByLabel(/^Most it may cost/).fill("5000"); await page.getByRole("button", { name: "Create mission" }).click(); await expect(page.getByRole("heading", { name: "Harvest launch", level: 1 })).toBeVisible(); const url = page.url();
    await expect(page.getByRole("button", { name: "Start mission" })).toHaveCount(0); await expect(page.getByText(/Up to 40% off still covers/)).toBeVisible(); await page.getByLabel("Biggest discount, %").fill("10"); await page.getByRole("button", { name: "Approve the offer" }).click(); await page.getByRole("button", { name: "Start mission" }).click(); await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Share with marketer@e2e.test" }).click(); await expect(page.getByRole("button", { name: "Stop sharing with marketer@e2e.test" })).toBeVisible();
    // Someone joins on the public page, is brought in once, and buys.
    const buyer = await other.newPage(); await buyer.goto("/l/harvest-gown"); await buyer.getByLabel(/mail/i).first().fill("harvest@e2e.test"); await buyer.getByRole("checkbox").first().check(); await buyer.getByRole("button", { name: /join/i }).click(); await expect.poll(async () => (await sql(`SELECT 1 FROM launch_signups WHERE launch_id=$1`, [la!.id])).length).toBe(1); await buyer.close();
    await page.getByRole("button", { name: "Pause", exact: true }).click(); await expect(page.getByText("Posts of this launch are on hold")).toBeVisible(); await v.goto("/mine"); await v.getByRole("link", { name: /Harvest launch/ }).click(); await expect(v.getByText("On hold. Do not promote it now.")).toBeVisible(); await page.getByRole("button", { name: "Start again" }).click(); await expect(page.getByText(/From the list: 1 new/)).toBeVisible();
    await sql(`INSERT INTO commerce_orders(workspace_id, external_ref, contact_id, status, total, currency, items, source, occurred_at) SELECT workspace_id, 'harvest-1', id, 'paid', 20000, 'NGN', '[{"name":"Harvest gown","quantity":1,"unitPrice":20000}]', 'webhook', now() FROM contacts WHERE email='harvest@e2e.test'`);
    await page.reload(); await expect(page.getByText("20% of the ₦100,000 you hope for")).toBeVisible(); await expect(page.getByText("No campaign costs were entered")).toBeVisible(); await expect(page.getByText("Left, at most")).toBeVisible(); await fits(page, "mission");
    await v.reload(); await expect(v.getByText("You may promote this now")).toBeVisible(); await expect(v.getByText("₦20,000")).toBeVisible(); expect(await v.locator("main").innerText()).not.toMatch(/12,000|100,000|5,000|8,000|harvest@/); await fits(v, "shared"); await v.goto(url); await expect(v).toHaveURL(/\/mine$/);
    await v.getByRole("link", { name: /Harvest launch/ }).click(); await v.getByLabel("What could we post?").fill("The gown at the market"); await v.getByRole("button", { name: "Send idea" }).click(); await expect(v.getByRole("listitem").filter({ hasText: "The gown at the market" })).toContainText("Waiting"); await expect(v.getByLabel("What could we post?")).toHaveValue(""); const theirs = v.url();
    // A complaint goes to support, a partner to Partnerships.
    await page.getByRole("button", { name: "Pass on a complaint" }).click(); await page.getByLabel("What went wrong?").fill("The harvest gown came torn."); await page.getByRole("button", { name: "Pass it on" }).click(); await expect(page.getByText("Support has it now.")).toBeVisible(); await expect(page.getByRole("link", { name: /The harvest gown came torn/ })).toContainText("open"); await page.getByRole("button", { name: "Pass on a partner" }).click(); await page.getByLabel("Who is it?").fill("Harvest Fair"); await page.getByLabel("What do they offer?").fill("A table at their fair"); await page.getByRole("button", { name: "Pass it on" }).click(); await expect(page.getByText("It waits in Partnerships.")).toBeVisible(); await fits(page, "passed on"); if (SHOT) await page.screenshot({ path: `${SHOT}/joint-pass.png`, fullPage: true });
    await page.getByRole("link", { name: /Harvest Fair/ }).click(); await expect(page).toHaveURL(/\/partners\?p=/); await expect(page.getByText("Harvest Fair").first()).toBeVisible(); await page.goto(url);
    // A new cost: the old yes no longer counts, and the page says so.
    await sql(`UPDATE product_variants SET cost=1300000 WHERE product_id=$1`, [pr!.id]); await page.reload(); await expect(page.getByText("The terms changed after the last approval, so it no longer counts.")).toBeVisible(); await expect(page.getByText("The gown at the market")).toBeVisible();
    await page.getByRole("button", { name: "Stop sharing with marketer@e2e.test" }).click(); await expect(page.getByRole("button", { name: "Share with marketer@e2e.test" })).toBeVisible(); await v.goto(theirs); await expect(v.getByText("No customers yet.", { exact: false })).toBeVisible(); await expect(v.getByText("Harvest")).toHaveCount(0);
    await page.goto("/joint"); await expect(page.getByRole("link", { name: /Harvest launch/ })).toBeVisible(); await fits(page, "list");
  } finally {
    await sql(`DELETE FROM partners WHERE name='Harvest Fair'`); await sql(`DELETE FROM commerce_orders WHERE external_ref='harvest-1'`); await sql(`DELETE FROM launches WHERE id=$1`, [la!.id]); await sql(`DELETE FROM contacts WHERE email='harvest@e2e.test'`); await sql(`DELETE FROM products WHERE id=$1`, [pr!.id]); await sql(`DELETE FROM notifications WHERE kind='joint'`);
    await sql(`DELETE FROM users WHERE email='marketer@e2e.test'`).catch(() => sql(`DELETE FROM workspace_members WHERE user_id=(SELECT id FROM users WHERE email='marketer@e2e.test')`)); await sql(`UPDATE system_settings SET value='{"on":false}' WHERE key='studios'`); await ctx.close(); await other.close();
  }
});

test("T72: TorchRise by text and by a pretended voice, a ring on the open page, a draft, the evening and a pause, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value='{"on":true}'`);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }), page = await ctx.newPage(); page.setDefaultTimeout(15000);
  // Not a real microphone or voice: the browser parts are replaced, so this shows what the page does with them and nothing about a phone.
  await ctx.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>, log: string[] = (w.__log = []), says: string[] = (w.__says = []);
    w.SpeechRecognition = w.webkitSpeechRecognition = class { onresult?: (e: unknown) => void; onend?: () => void; t?: ReturnType<typeof setTimeout>; start() { log.push("on"); const s = says.shift(); this.t = setTimeout(() => { if (s) this.onresult?.({ results: [{ isFinal: true, 0: { transcript: s, confidence: 0.9 } }] }); log.push("off"); this.onend?.(); }, s ? 300 : 60_000); } abort() { clearTimeout(this.t); log.push("off"); } };
    Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => [], cancel: () => log.push("hush"), speak: (u: { text: string; onend?: () => void }) => { log.push(`say ${u.text}`); setTimeout(() => u.onend?.(), 700); } } });
  });
  const fits = async (what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); }, log = () => page.evaluate(() => (window as unknown as { __log: string[] }).__log), talk = page.getByLabel("Conversation"), type = async (t: string) => { await page.getByLabel("Say it in writing").fill(t); await page.getByRole("button", { name: "Send", exact: true }).click(); };
  const [ws] = await sql<{ id: string }>(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`), [pr] = await sql<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,'Dawn gown','other',20000,'NGN') RETURNING id`, [ws!.id]), [la] = await sql<{ id: string }>(`INSERT INTO launches(workspace_id, product_id, name, slug, launch_at, objective, headline, summary, consent_text, created_by) VALUES ($1,$2,'Dawn launch','dawn-gown',now()+interval '30 days','sales','Dawn gown','A gown.','I agree that the shop may e-mail me about this.','t') RETURNING id`, [ws!.id, pr!.id]);
  await sql(`INSERT INTO launch_signups(workspace_id, launch_id, email, source, referral_code, consent_text, removal_hash) SELECT $1, $2, 'dawn'||n||'@e2e.test', CASE WHEN n<=3 THEN 'demo-video' END, 'dawn'||n, 'Yes', 'dawn'||n FROM generate_series(1,4) n`, [ws!.id, la!.id]);
  const [cu] = await sql<{ id: string }>(`INSERT INTO contacts(workspace_id, name, email, source) VALUES ($1,'Dawn Waiting','waiting@e2e.test','owner') RETURNING id`, [ws!.id]); await sql(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at, waiting_since) VALUES ($1,$2,'whatsapp','open',now(),now())`, [ws!.id, cu!.id]);
  const [n] = await sql<{ n: string }>(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) n`);
  try {
    await login(page); const r = await page.goto("/rise"); expect(r!.headers()["permissions-policy"]).toContain("microphone=(self)"); expect((await page.request.get("/today")).headers()["permissions-policy"]).toContain("microphone=()"); await expect(page.getByRole("heading", { level: 1, name: /^Good / })).toBeVisible(); await expect(page.getByText(/waiting for an answer\.$/)).toBeVisible(); await page.getByRole("button", { name: "Something else" }).click(); await expect(page.getByRole("region", { name: "Briefing", exact: true }).getByText("4 people joined the list for “Dawn launch” since this time yesterday. 3 came through “demo video”.")).toBeVisible(); await expect(page.getByText(/dawn\d@/)).toHaveCount(0); await fits("briefing");
    // Text alone is enough. An unclear time is asked for, and only a stored reminder is called set.
    await type("Remind me after breakfast to call Bola"); await expect(talk.getByText("What time should that be?")).toBeVisible(); expect(await sql(`SELECT 1 FROM rise_occurrences`)).toEqual([]); await page.getByRole("button", { name: "9 am tomorrow" }).click(); await expect(talk.getByText("Your reminder is set for 9 am tomorrow: call Bola.")).toBeVisible(); await expect(page.getByRole("region", { name: "Next" }).getByText("call Bola")).toBeVisible();
    await type("Publish this now: New gowns are here"); await expect(talk.getByText(/Nothing was published or sent/)).toBeVisible(); await type("Pay the supplier"); await expect(talk.getByText(/I never move money/)).toBeVisible(); await fits("talk");
    // The microphone asks first, answers what it heard, can be interrupted, and is off after Stop.
    await page.getByRole("button", { name: "Talk", exact: true }).click(); await expect(page.getByText("Turn on the microphone?")).toBeVisible(); expect((await log()).filter((x) => x === "on")).toEqual([]); await fits("consent"); await page.evaluate(() => (window as unknown as { __says: string[] }).__says.push("why", "stop please just add a task call the printer tomorrow")); await page.getByRole("button", { name: "Answers are silent" }).click();
    await page.getByRole("button", { name: "Yes, turn it on" }).click(); await expect(page.getByRole("status").filter({ hasText: "Microphone on" })).toBeVisible(); await expect(talk.getByText(/could have been shared elsewhere/)).toHaveCount(1);
    // Talking while Torch speaks cuts it short, without a button, and those words are the next turn.
    await expect(talk.getByRole("listitem").filter({ hasText: "You: stop please" })).toBeVisible(); await expect.poll(async () => (await log()).filter((x) => x === "on").length).toBeGreaterThanOrEqual(2); await expect(talk.getByText("Written down for tomorrow: Call the printer. I will ask you how it went.")).toBeVisible();
    await page.getByRole("button", { name: "Stop", exact: true }).click(); await expect(page.getByRole("button", { name: "Talk", exact: true })).toBeVisible(); expect((await log()).filter((x) => x === "on" || x === "off").pop()).toBe("off");
    await page.reload(); await expect(page.getByRole("region", { name: "Next" }).getByText("call Bola")).toBeVisible(); await expect(page.getByRole("region", { name: "Your drafts and notes" }).getByText("New gowns are here")).toBeVisible(); await expect(talk.getByText(/I never move money/)).toBeVisible();
    // A promise becomes a task after a yes, is asked about, ticked off, and the week is told from the record. No model is needed.
    await type("I will call two customers today"); await expect(talk.getByText("Shall I hold you to that: Call two customers, today?")).toBeVisible(); await page.getByRole("button", { name: "Yes", exact: true }).click(); const list = page.getByRole("region", { name: "Your list" }); await expect(list.getByText("Call two customers")).toBeVisible(); await type("I finished calling two customers"); await expect(talk.getByText(/Well done\. “Call two customers” is done\./)).toBeVisible(); await type("How am I doing?"); await expect(talk.getByText(/you finished one thing\. The latest was: Call two customers/)).toBeVisible(); await fits("coach"); const privacy = page.getByRole("region", { name: "AI and privacy" }); await privacy.getByLabel("Our conversations").selectOption("off"); await expect(privacy.getByText(/Nothing that we say is stored/)).toBeVisible(); expect(await sql(`SELECT 1 FROM rise_turns`)).toEqual([]);
    // This browser refuses notifications: the routine is kept, and the page says what will not work and what does.
    await page.getByLabel("Wake me at").fill("06:15"); await page.getByText("Ask me in the evening how it went").click(); await page.getByRole("button", { name: "Turn it on" }).click(); await expect(page.getByText("Saved.")).toBeVisible(); await expect(page.getByText("No phone is chosen. It rings only while this page is open.")).toBeVisible(); await page.getByText("What this phone can do").click(); await expect(page.getByText(/set your phone's own alarm clock too/)).toBeVisible(); await page.getByRole("button", { name: "More choices" }).click(); await fits("set-up");
    const ics = await (await page.request.get("/api/rise/calendar")).text(); expect(ics).toContain("T061500"); expect(ics).not.toMatch(/Bola|gown/);
    // It rings on the open page, without a figure or a name on the screen.
    await sql(`UPDATE rise_occurrences SET ring_at=now() + interval '8 seconds' WHERE kind='morning' AND status='planned'`); await page.reload(); const bell = page.getByRole("region", { name: "Morning briefing" }); await expect(bell.getByText("Your coach is ready to talk.")).toBeVisible({ timeout: 25_000 }); expect(await bell.innerText()).not.toMatch(/₦|Bola|customer/); await fits("ring");
    await page.getByRole("button", { name: "Snooze 10 minutes" }).click(); await expect(page.getByText(/^Snoozed until/)).toBeVisible(); expect(await sql(`SELECT status FROM rise_occurrences WHERE kind='morning' AND snoozes=1`)).toEqual([{ status: "snoozed" }]);
    const [o] = await sql<{ id: string }>(`UPDATE rise_occurrences SET status='sent', ring_at=now() WHERE kind='evening' RETURNING id`); await page.goto(`/rise?o=${o!.id}`); await page.getByRole("button", { name: "Start talking" }).click(); await expect(talk.getByText(/Good .*\?$/)).toBeVisible(); await expect.poll(async () => (await log()).at(-1)).toMatch(/^(say|on|off|hush)/); await page.getByRole("button", { name: "Stop", exact: true }).click(); await page.getByRole("button", { name: "Not today" }).click(); await expect(page.getByText("Nothing counts against you.", { exact: false })).toBeVisible();
    await page.goto("/rise"); await page.getByRole("button", { name: "Pause", exact: true }).click(); await expect(page.getByText(/^Paused\./)).toBeVisible(); expect(await sql(`SELECT 1 FROM rise_occurrences WHERE kind<>'reminder' AND status IN ('planned','snoozed')`)).toEqual([]); await expect(page.getByRole("region", { name: "Next" }).getByText("call Bola")).toBeVisible();
    await page.getByRole("button", { name: "Delete all of it" }).click(); await page.getByRole("region", { name: "Your routine" }).getByRole("button", { name: "Delete", exact: true }).click(); await expect(page.getByRole("button", { name: "Turn it on" })).toBeVisible(); expect(await sql(`SELECT 1 FROM rise_entries UNION ALL SELECT 1 FROM rise_occurrences UNION ALL SELECT 1 FROM rise_tasks UNION ALL SELECT 1 FROM rise_turns`)).toEqual([]); const [after] = await sql<{ n: string }>(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) n`); expect(after).toEqual(n);
  } finally { for (const t of ["rise_turns", "rise_tasks", "rise_coach", "rise_entries", "rise_occurrences", "rise_devices", "rise_routines"]) await sql(`DELETE FROM ${t}`); await sql(`DELETE FROM contacts WHERE id=$1`, [cu!.id]); await sql(`DELETE FROM launches WHERE id=$1`, [la!.id]); await sql(`DELETE FROM products WHERE id=$1`, [pr!.id]); await sql(`UPDATE system_settings SET value='{"on":false}' WHERE key='studios'`); await ctx.close(); }
});

test("T81: the growth screens of the design: an ad is drawn, changed and used, a month is planned, a word is followed and a person qualified", async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }), p = await a.newPage(); p.setDefaultTimeout(20000); p.on("dialog", (d) => void d.accept());
  const fits = async (what: string) => { await p.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await p.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const ws = ((await sql(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`)) as { id: string }[])[0]!.id, x = ((await sql(`INSERT INTO products(workspace_id, name, kind, approved_description, approved_facts, purchase_url, url_confirmed_at, price, currency) VALUES ($1,'Adire gown','other','A hand-dyed gown in five sizes.','{"Five sizes, from 8 to 16","Dyed by hand in Abeokuta","Ready in seven days"}','https://shop.example.com/adire',now(),45000,'NGN') RETURNING id`, [ws])) as { id: string }[])[0]!.id, lead = ((await sql(`INSERT INTO contacts(workspace_id, name, email, lifecycle, source) VALUES ($1,'Zainab Test','zainab@e2e.test','lead','owner') RETURNING id`, [ws])) as { id: string }[])[0]!.id;
  const rival = ((await sql(`INSERT INTO competitors(workspace_id, platform, external_id, label) VALUES ($1,'youtube','UCe2e0000000000000000000','Test Rival TV') RETURNING id`, [ws])) as { id: string }[])[0]!.id; await sql(`INSERT INTO competitor_snapshots(competitor_id, subscribers, videos, views, recent, captured_at) SELECT $1, 900, 12, 10000 - g * g * 20, '[{"title":"How we dye","likes":1200,"comments":31,"views":9000}]', now() - make_interval(days => g) FROM generate_series(0, 16) g`, [rival]);
  await sql(`INSERT INTO trend_topics(workspace_id, source, topic, score, examples, captured_at) SELECT $1, 'youtube:mostPopular:NG', t, 9 - g * s, '[{"title":"A video"}]', now() - make_interval(days => g) FROM generate_series(0, 4) g, (VALUES ('adire styles', 1.5), ('gown ideas', 0.2)) v(t, s)`, [ws]);
  const quiet = () => sql(`SELECT (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM ai_usage) n`), before = await quiet();
  try {
    await login(p); await p.goto("/commercial"); await p.waitForLoadState("networkidle"); await p.getByLabel("Product / Offer").selectOption({ label: "Adire gown" }); await p.getByRole("button", { name: "Generate" }).click(); await expect(p.getByRole("button", { name: "Change words" })).toBeVisible({ timeout: 60000 }); await fits("growth-creative");
    await p.getByRole("button", { name: "Change words" }).click(); await p.getByLabel("Headline", { exact: true }).fill("Dyed by hand for you"); await p.getByRole("button", { name: "Use these words" }).click(); await expect.poll(async () => (await sql(`SELECT 1 FROM ad_creatives WHERE headline='Dyed by hand for you'`)).length, { timeout: 30000 }).toBe(1);
    const c = ((await sql(`SELECT id FROM ad_creatives WHERE headline='Dyed by hand for you'`)) as { id: string }[])[0]!.id; await p.goto(`/promote?view=new&creative=${c}`); await p.getByLabel("All it may ever spend").fill("20000"); await p.getByRole("button", { name: "Prepare my ads" }).click(); await expect(p).toHaveURL(/\/promote\/[0-9a-f-]{36}$/, { timeout: 60000 }); expect(await sql(`SELECT state FROM ad_campaigns WHERE product_id=$1`, [x])).toEqual([{ state: "draft" }]);
    await sql(`INSERT INTO ad_days(workspace_id, campaign_id, item_id, day, spend, source) SELECT $1, campaign_id, id, current_date - 1, 41000, 'typed' FROM ad_items WHERE workspace_id=$1 AND campaign_id IN (SELECT id FROM ad_campaigns WHERE product_id=$2) LIMIT 1`, [ws, x]); await p.goto("/budget"); await p.waitForLoadState("networkidle"); await p.getByRole("button", { name: "Change the budget" }).click(); /* Torch suggests what the last 30 days cost. */ await p.getByLabel("Budget for the month").fill("50000"); await p.getByRole("button", { name: "Save Plan" }).click(); await expect.poll(async () => (await sql(`SELECT total::float8 t FROM ad_months WHERE workspace_id=$1`, [ws]))).toEqual([{ t: 50000 }]); await fits("growth-budget"); await p.goto("/targeting?tab=suggestions"); await p.getByRole("link", { name: "Use Buyers of Adire gown" }).click(); await p.waitForURL(/\/targeting\?s=/); await p.waitForLoadState("networkidle"); await fits("growth-targeting"); await p.getByRole("button", { name: "Save audience" }).click(); await expect.poll(async () => (await sql(`SELECT 1 FROM ad_audiences WHERE workspace_id=$1`, [ws])).length).toBe(1);
    await p.goto("/competitors"); await expect(p.getByText("Test Rival TV").first()).toBeVisible(); await expect(p.getByText("How we dye").first()).toBeVisible(); await expect(p.getByText("Two looks are needed")).toHaveCount(0); await fits("growth-rivals"); await p.goto("/competitors?tab=compare"); await expect(p.getByRole("cell", { name: "Test Rival TV" })).toBeVisible();
    await p.goto("/seo"); await expect(p.getByRole("heading", { name: "Adire Styles" })).toBeVisible(); await fits("growth-trends"); await p.getByRole("button", { name: "More for gown ideas" }).click(); await p.getByRole("menuitem", { name: "Track keyword" }).click(); await expect.poll(async () => (await sql(`SELECT 1 FROM seo_keywords WHERE workspace_id=$1 AND keyword='gown ideas' AND tracked`, [ws])).length).toBe(1); await p.goto("/seo?tab=saved"); await expect(p.getByRole("cell", { name: "gown ideas", exact: true })).toBeVisible();
    await p.goto("/seo"); await p.getByRole("link", { name: "Create brief" }).click(); await expect(p.locator("#arena-input")).toHaveValue(/content brief about “adire styles”/); // Written down, not sent.
    await p.goto(`/crm?c=${lead}`); await p.waitForLoadState("networkidle"); await p.getByRole("button", { name: /^More for Zainab/ }).filter({ visible: true }).first().click(); await p.getByRole("menuitem", { name: "Mark as qualified" }).click(); await expect.poll(async () => (await sql(`SELECT stage FROM deals WHERE contact_id=$1`, [lead])).length).toBe(1); await p.reload(); await expect(p.getByText("Qualified", { exact: true }).filter({ visible: true }).first()).toBeVisible(); await fits("growth-crm"); expect(await quiet()).toEqual(before);
  } finally { if (SHOT) await p.screenshot({ path: `${SHOT}/growth-last.png`, fullPage: true }); await sql(`DELETE FROM ad_campaigns WHERE product_id=$1`, [x]); await sql(`DELETE FROM ad_creatives WHERE product_id=$1`, [x]); await sql(`DELETE FROM ad_audiences WHERE workspace_id=$1`, [ws]); await sql(`DELETE FROM ad_months WHERE workspace_id=$1`, [ws]); await sql(`DELETE FROM competitors WHERE id=$1`, [rival]); await sql(`DELETE FROM trend_topics WHERE topic IN ('adire styles','gown ideas')`); await sql(`DELETE FROM seo_keywords WHERE keyword='gown ideas'`); await sql(`DELETE FROM deals WHERE contact_id=$1`, [lead]); await sql(`DELETE FROM contacts WHERE id=$1`, [lead]); await sql(`DELETE FROM tracked_links WHERE product_id=$1`, [x]); await sql(`DELETE FROM products WHERE id=$1`, [x]); await a.close(); }
});

const PAGES = ["/", "/templates", "/templates?v=mine", "/templates?v=review", "/builder", "/plan", "/plan?v=plans", "/plan?v=codes", "/plan?v=settings", "/start", "/import", "/more", "/today", "/orders/fashion", "/briefing", "/impact", "/doctor", "/simulator", "/team", "/dna", "/pages", "/people", "/crm?tab=value", "/missions", "/approvals", "/memory", "/portfolio", "/brand", "/dashboard", "/launch", "/launches", "/connections", "/studio", "/youtube", "/instagram", "/facebook", "/tiktok", "/commercial", "/library", "/calendar", "/campaigns", "/crm", "/messaging", "/commerce", "/seo", "/history", "/intelligence", "/experiments", "/opportunities", "/competitors", "/attribution", "/conversions", "/analytics", "/analytics?tab=channels", "/analytics?tab=attribution", "/analytics?tab=reports", "/studio?tab=library", "/studio?tab=calendar", "/studio?tab=scheduled", "/workflows", "/workflows?tab=templates", "/workflows?tab=runs", "/reports", "/bots", "/budget", "/budget?tab=forecast", "/budget?tab=history", "/budget?tab=calculator", "/targeting", "/targeting?tab=suggestions", "/targeting?tab=saved", "/commercial?tab=variations", "/commercial?tab=saved", "/commercial?tab=videos", "/experiments?tab=results", "/experiments?new=1", "/competitors?tab=content", "/competitors?tab=compare", "/seo?tab=keywords", "/seo?tab=saved", "/seo?tab=website", "/campaigns?tab=new", "/campaigns?tab=templates", "/campaigns?tab=history", "/dashboard?tab=activity", "/dashboard?tab=tasks", "/promote", "/promote?view=new", "/promote?view=settings", "/ai", "/builder", "/agents", "/roadmap", "/search", "/settings"];
for (const [label, width, height] of [["320", 320, 640], ["390", 390, 844], ["768", 768, 1024], ["1440", 1440, 900]] as const) {
  test(`T20: no horizontal overflow at ${label}px`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: label === "390" || label === "1440" ? 2 : 1 });
    const page = await ctx.newPage();
    await login(page);
    // Three tabs at once: same checks on every page, a third of the waiting.
    await Promise.all([0, 1, 2].map(async (lane) => {
      const tab = lane === 0 ? page : await ctx.newPage();
      for (const path of PAGES.filter((_, i) => i % 3 === lane)) {
        await tab.goto(path);
        await tab.waitForLoadState("networkidle");
        // Few phones have our own font; a much wider one must fit too.
        if (width === 320) await tab.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; letter-spacing: .03em; } code, pre, .font-mono, input[type=date], input[type=time], input[type=datetime-local] { letter-spacing: .12em; }" });
        // And a big sum must fit in every place that shows a number in large type.
        if (width === 320) await tab.evaluate(() => document.querySelectorAll(".figure, .tile-figure").forEach((e) => { e.textContent = "₦88,888,888.50"; }));
        const overflow = await tab.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        // Says which part sticks out, so a rare failure can be explained afterwards.
        const wide = overflow <= 1 ? "" : await tab.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest("nav, .overflow-x-auto")).slice(0, 12).map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").slice(0, 90)} right=${Math.round(e.getBoundingClientRect().right)} "${(e.textContent ?? "").slice(0, 60)}"`).join("\n"));
        expect.soft(overflow, `${path} overflows by ${overflow}px at ${width}px\n${wide}`).toBeLessThanOrEqual(1);
        if (label === "390" || label === "1440") {
          const name = path === "/" ? "arena" : path.slice(1).replace(/\W+/g, "-");
          fs.mkdirSync("docs/screenshots", { recursive: true });
          await tab.screenshot({ path: `docs/screenshots/mock-${name}-${label}.png`, fullPage: label === "390" });
        }
      }
      if (lane) await tab.close();
    }));
    if (width < 768) {
      await page.goto("/");
      await expect(page.getByRole("navigation", { name: "Main" }).last()).toBeVisible();
      const links = page.getByRole("navigation", { name: "Main" }).last().getByRole("link");
      await expect(links).toHaveText(["Arena", "Growth", "Workspace", "Insights", "Agents"]);
      for (const l of await links.all()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await ctx.close();
  });
}

const SHOT = process.env.SHOT_DIR;
test("T73: a career from nothing to a CV, a saved role, practice and a link that can be stopped, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value='{"on":true}'`);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos", permissions: ["clipboard-read", "clipboard-write"] }), page = await ctx.newPage(); page.setDefaultTimeout(15000); page.on("dialog", (d) => void d.accept());
  const fits = async (what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await page.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const tab = async (name: string) => { await page.getByRole("navigation", { name: "Career views" }).getByRole("link", { name, exact: true }).click(); await expect(page.getByRole("navigation", { name: "Career views" }).getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page"); };
  const soon = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10), [n] = await sql<{ n: string }>(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) n`);
  try {
    // Two taps and three roles to compare, no account to connect.
    await login(page); await page.goto("/career"); await expect(page.getByRole("heading", { name: "What would you like to achieve?" })).toBeVisible(); await fits("goal"); await page.getByRole("button", { name: "Explore what suits me" }).click(); await page.getByLabel("Making things work").check(); await page.getByLabel("Making things look good").check(); await page.getByRole("button", { name: "Show me three" }).click();
    await expect(page.getByRole("heading", { name: "Junior web developer" })).toBeVisible(); await fits("three"); await page.getByRole("button", { name: "Aim for this" }).first().click(); await expect(page.getByRole("region", { name: "Today" })).toBeVisible(); await fits("today");
    // One description becomes a confirmed entry.
    await tab("You"); await page.getByRole("button", { name: "Add something you did" }).click(); await page.getByLabel(/Tell it in your own words/).fill("The shop kept running out of bread. I built a small alert in React. I tested it with last month's list. My first alert sent the same reminder twice."); await page.getByRole("button", { name: "Sort it for me" }).click(); await expect(page.getByLabel(/What did you do yourself/)).toHaveValue("I built a small alert in React."); await fits("entry");
    await page.getByLabel("Name", { exact: true }).fill("Bread alert"); await page.getByLabel("This is true").check(); await page.getByLabel("I may show this to others").check(); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText("Confirmed", { exact: true })).toBeVisible(); await expect(page.getByText("Evidence attached: Bread alert")).toBeVisible();
    await page.getByRole("button", { name: "I will learn it: Git" }).click(); await expect(page.getByText("Learning now")).toBeVisible(); await page.getByLabel("Your name").fill("Chidi Okafor"); await page.getByLabel("One line about what you do").fill("Junior web developer"); await page.locator("section", { has: page.getByRole("heading", { name: "About you" }) }).getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Saved", { exact: true })).toBeVisible(); await fits("you");
    // A CV that can be changed and taken away.
    await tab("CV"); await page.getByRole("button", { name: "Make my CV" }).click(); await page.getByLabel("About", { exact: true }).fill("I like small useful tools."); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByRole("button", { name: /^Edit / })).toBeVisible(); await fits("cv");
    const [cv] = await sql<{ id: string }>(`SELECT id FROM career_cvs`), pdf = await page.request.get(`/api/career/file?what=cv&id=${cv!.id}`), word = await page.request.get(`/api/career/file?what=cv&id=${cv!.id}&as=docx`), folio = await page.request.get("/api/career/file?what=portfolio"); expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-"); expect((await word.body()).toString("utf8")).toContain("I like small useful tools."); expect(await folio.text()).toContain("Bread alert");
    // A vacancy out of pasted text; only the person says that they applied.
    await tab("Jobs"); await page.getByLabel(/Paste the link/).fill(`Junior developer\nCompany: Bola Foods\nLocation: Lagos\nWe use React and TypeScript. Pay a registration fee of N5,000.\nDeadline: ${soon}`); await page.getByRole("button", { name: "Read it" }).click(); await expect(page.getByLabel("Organisation")).toHaveValue("Bola Foods"); await expect(page.getByLabel("Last day to apply")).toHaveValue(soon); await fits("read"); await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Junior developer" })).toBeVisible(); await expect(page.getByRole("alert").filter({ hasText: "asks for money" })).toBeVisible(); await expect(page.getByText("React (shown in Bread alert)")).toBeVisible(); await page.getByRole("button", { name: "Start a letter" }).click(); await expect(page.getByLabel(/^Letter/)).toHaveValue(/Bread alert/); await fits("job"); expect(await sql(`SELECT stage FROM career_jobs`)).toEqual([{ stage: "preparing" }]);
    await page.getByRole("button", { name: "I applied" }).click(); await page.getByLabel(/How did you send it/).fill("On their website"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText(/Applied: On their website/)).toBeVisible();
    // Practice without a model, and TorchRise knows of it for this person.
    await page.goto("/career?view=practice"); await expect(page.getByText("Tell me about yourself.")).toBeVisible(); await page.getByLabel("Your answer").fill("I am Chidi and we did many things."); await page.getByRole("button", { name: "Check my answer" }).click(); await expect(page.getByText("Try this next")).toBeVisible(); await expect(page.getByText(/Which part was yours/)).toBeVisible(); await expect(page.getByRole("button", { name: /AI coach/ })).toHaveCount(0); await fits("practice");
    await tab("Posts"); await page.getByRole("button", { name: "What I learned" }).click(); await expect(page.getByLabel("What I learned")).toHaveValue(/^My first alert sent the same reminder twice\./); await fits("post"); await page.goto("/career?view=people"); await page.getByRole("button", { name: "Add someone" }).click(); await page.getByLabel("Name", { exact: true }).fill("Ada Obi"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByLabel("A first message")).toHaveValue(/^Hello Ada,/); await page.getByRole("button", { name: "I wrote to them" }).click(); await expect(page.getByText("You wrote", { exact: true })).toBeVisible(); await fits("people");
    // A link for one reader: nothing private on it, and dead after a tap.
    await tab("Share"); await page.getByLabel("Who is it for?").fill("Ada at Bola Foods"); await fits("share"); await page.getByRole("button", { name: "Make the link" }).click(); const url = (await page.getByText(/\/c\/[\w-]{30,}$/).innerText()).trim(), out = await browser.newContext({ viewport: { width: 320, height: 640 } }), guest = await out.newPage(), at = new URL(url).pathname; await guest.goto(at);
    await expect(guest.getByRole("heading", { name: "Chidi Okafor" })).toBeVisible(); await expect(guest.getByText("Evidence attached: Bread alert")).toBeVisible(); expect(await guest.locator("body").innerText()).not.toMatch(/@|Junior developer|website|verified/); expect(await guest.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); if (SHOT) await guest.screenshot({ path: `${SHOT}/guest.png`, fullPage: true });
    await page.getByRole("button", { name: "Done" }).click(); await page.getByRole("button", { name: "Stop the link for Ada at Bola Foods" }).click(); await expect(page.getByText(/^Stopped, opened/)).toBeVisible(); await guest.reload(); await expect(guest.getByRole("heading", { name: "This link does not work any more" })).toBeVisible(); await out.close();
    // Nothing is handed out while no credits are funded; the plan moved by what was recorded.
    await page.goto("/career?view=benefits"); await expect(page.getByText("Unavailable").first()).toBeVisible(); await fits("benefits"); await tab("Today"); await expect(page.getByText("Choose a role and a first CV (done)")).toBeVisible(); await fits("plan"); await page.goto("/settings"); await expect(page.getByLabel("Coaching credits to give out in total")).toHaveValue("0");
    expect((await sql<{ n: string }>(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) n`))[0]!.n).toBe(n!.n);
  } finally { await sql(`DELETE FROM careers`); await sql(`UPDATE system_settings SET value='{"on":false}' WHERE key='studios'`); await ctx.close(); }
});

test("T74: tiles that cover their figures, a last look without a connection, and a share that can be cancelled, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value='{"on":true}'`);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }), page = await ctx.newPage(); page.setDefaultTimeout(15000);
  // The part that lives on a phone is pretended here; the real one is tested in tests/unit/look.test.ts.
  await ctx.addInitScript(() => { Object.defineProperty(navigator, "serviceWorker", { value: { register: async () => undefined, controller: { postMessage: (_m: string, [p]: MessagePort[]) => p!.postMessage({ text: "Ask Bola on 0803 123 4567 about ₦50,000", image: null }) } } }); });
  const fits = async (what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await page.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const [ws] = await sql<{ id: string }>(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`), ref = `glance-${Date.now()}`;
  await sql(`INSERT INTO payments(workspace_id, source, mode, reference, expected, amount, currency, status, receipt_token, paid_at) VALUES ($1,'cash','manual',$2,4321000,4321000,'GHS','confirmed',$2,now())`, [ws!.id, ref]);
  const [n] = await sql<{ n: string }>(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM messages) n`);
  const kept = () => page.evaluate(() => localStorage.getItem("tg-glance") ?? "");
  try {
    await login(page); await page.goto("/glance"); await page.getByRole("button", { name: "Use the usual four" }).click(); await expect(page.getByRole("region", { name: /^Morning briefing/ })).toBeVisible(); await fits("glance");
    await page.getByRole("button", { name: "Change the tiles" }).click(); await page.getByLabel("What should it show?").selectOption("business"); await page.getByRole("button", { name: "Business Studio" }).last().click(); await page.getByRole("button", { name: "Add it" }).click(); const t = page.getByRole("region", { name: /^Live business/ }); await expect(t.getByLabel("Size")).toBeVisible(); await fits("edit"); await page.getByRole("button", { name: "Done" }).click();
    // Covered until a tap, and covered again when the page is left.
    await expect(t.getByText("Your figures are hidden.")).toBeVisible(); expect(await page.content()).not.toContain("43,210"); await t.getByRole("button", { name: "Show" }).click(); await expect(t.getByText(/43,210/)).toBeVisible(); await fits("shown"); expect(await kept()).not.toContain("43,210");
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); Object.defineProperty(document, "hidden", { value: false, configurable: true }); }); await expect(t.getByText(/43,210/)).toHaveCount(0);
    // Without a connection it says so and keeps the last look; the page for that moment shows its age.
    await ctx.setOffline(true); await page.getByRole("button", { name: "Read again" }).click(); await expect(page.getByText(/Torch could not be reached. This is from/)).toBeVisible(); await ctx.setOffline(false); await page.goto("/offline.html"); await expect(page.getByText(/^From \d+ min ago/)).toBeVisible(); await expect(page.getByText("Your figures are hidden.")).toBeVisible(); await fits("offline");
    // A tile opens its own page in its own studio.
    await page.goto("/glance"); await t.getByRole("button", { name: "Open the report" }).click(); await page.waitForURL(/\/money\?view=report/); await expect(page.getByRole("button", { name: "Business Studio" }).first()).toHaveAttribute("aria-pressed", "true");
    await page.goto("/glance"); await page.getByRole("region", { name: /^Talk to Torch/ }).getByRole("button", { name: "Open" }).click(); await page.waitForURL(/\/rise\?talk=1/); await expect(page.getByText("Press Talk to begin.")).toBeVisible();
    // Shared from another app: seen first, private details covered, and cancelling leaves nothing behind.
    await page.goto("/share?in=1"); const box = page.getByLabel("What Torch would get"); await expect(box).toHaveValue("Ask Bola on [phone number] about ₦50,000"); await fits("share-in"); await page.getByRole("button", { name: "Cancel" }).click(); await expect(page.getByText("Cancelled. Nothing was sent or kept.")).toBeVisible(); await expect(box).toHaveValue("");
    await page.goto("/"); expect(await page.evaluate(() => Object.values(localStorage).join())).not.toContain("50,000"); await page.goto("/share?in=1"); await expect(box).not.toHaveValue(""); await page.getByRole("button", { name: "Put it in the Arena" }).click(); await page.waitForURL((u) => u.pathname === "/"); await expect(page.locator("textarea").first()).toHaveValue(/Ask Bola on \[phone number\]/);
    expect(await sql(`SELECT (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM messages) n`)).toEqual([n]);
    await page.goto("/glance"); await expect(t).toBeVisible(); expect(await kept()).toContain("Live business"); await page.getByRole("button", { name: "Account menu" }).click(); await page.getByRole("menuitem", { name: "Sign out" }).click(); await page.waitForURL("**/login"); expect(await kept()).toBe("");
  } finally { await sql(`DELETE FROM payments WHERE reference=$1`, [ref]); await sql(`DELETE FROM glance_tiles`); await sql(`DELETE FROM system_settings WHERE key='studios'`); await sql(`UPDATE user_prefs SET studio=NULL`); await ctx.close(); }
});

test("T75: a request that is checked, an introduction that both agree to, a report and a handoff that sends nothing, on a phone", async ({ browser }) => {
  const set = (key: string, value: string) => sql(`INSERT INTO system_settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=$2`, [key, value]); await set("studios", '{"on":true}');
  const phone = { viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }, a = await browser.newContext(phone), b = await browser.newContext(phone), ada = await a.newPage(), bola = await b.newPage(); for (const p of [ada, bola]) { p.setDefaultTimeout(15000); p.on("dialog", (d) => void d.accept()); }
  const fits = async (page: typeof ada, what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await page.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const tab = (page: typeof ada, name: string | RegExp) => page.getByRole("navigation", { name: "Network views" }).getByRole("link", { name }).click().then(() => expect(page.getByRole("navigation", { name: "Network views" }).getByRole("link", { name })).toHaveAttribute("aria-current", "page"));
  const [u] = await sql<{ id: string }>(`INSERT INTO users(email, password_hash, role) SELECT 'bola.member@e2e.test', password_hash, 'member' FROM users WHERE role='owner' ORDER BY created_at LIMIT 1 RETURNING id`), [w] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Bola Design','Africa/Lagos') RETURNING id`, [u!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [w!.id, u!.id]);  await sql(`INSERT INTO user_prefs(user_id, tour_done) VALUES ($1, true)`, [u!.id]);
  const [n] = await sql<{ n: string }>(`SELECT (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM posts) n`);
  try {
    // Closed until the owner of the installation opens it.
    await login(ada); await ada.goto("/network"); await expect(ada).not.toHaveURL(/network/); await ada.goto("/settings"); await ada.getByText("Open the member network").click(); await expect(ada.getByRole("switch", { name: /Open the member network/ })).toBeChecked(); await ada.getByText("Show “Help elsewhere”").click(); await expect(ada.getByRole("switch", { name: /Help elsewhere/ })).toBeChecked();
    await ada.goto("/network"); await ada.getByLabel("Name that others see").fill("Ada"); await ada.getByLabel("I am 18 or older").check(); await fits(ada, "join"); await ada.getByRole("button", { name: "Join", exact: true }).click(); await tab(ada, "My requests"); await ada.getByRole("button", { name: "Write a request" }).click(); await ada.getByLabel("Title").fill("Logo for a bakery"); await ada.getByLabel("What is it about?").fill("We open in March. Call 0803 123 4567"); await ada.getByLabel("How much, and when?").fill("₦60,000 at the end"); await ada.getByLabel("Skills, with commas").fill("Graphic design"); await ada.getByLabel(/Details only for people/).fill("The shop is on Allen Avenue."); await fits(ada, "write"); await ada.getByRole("button", { name: "Send it" }).click(); await expect(ada.getByText(/Leave out phone numbers/)).toBeVisible();
    await ada.getByLabel("What is it about?").fill("We open in March and need a logo."); await ada.getByRole("button", { name: "Send it" }).click(); await expect(ada.getByText("Being checked")).toBeVisible(); await fits(ada, "mine"); await tab(ada, "Check"); await expect(ada.getByText("Logo for a bakery")).toBeVisible(); await fits(ada, "check"); await ada.getByRole("button", { name: "Let it through" }).click(); await expect(ada.getByText("Waiting (0)")).toBeVisible();
    // The other member finds it with a reason, asks, and sees nothing private.
    await bola.goto("/login"); await bola.getByLabel("Email").fill("bola.member@e2e.test"); await bola.getByLabel("Password").fill(OWNER.password); await bola.getByRole("button", { name: "Sign in" }).click(); await bola.waitForURL((x) => x.pathname === "/"); await bola.goto("/network"); await bola.getByLabel("Name that others see").fill("Bola"); await bola.getByLabel("What you can do, with commas").fill("Graphic design"); await bola.getByLabel("I am 18 or older").check(); await bola.getByRole("button", { name: "Join", exact: true }).click(); await expect(bola.getByRole("link", { name: "Check" })).toHaveCount(0); const card = bola.getByRole("article", { name: "Logo for a bakery" }); await expect(card.getByText("Shown to you because it uses Graphic design.")).toBeVisible(); await fits(bola, "find");
    await card.getByRole("button", { name: "Ask for an introduction" }).click(); await card.getByLabel(/What do you want to say/).fill("I drew three logos for shops."); await card.getByLabel(/How may they reach you/).fill("bola@work.test"); await fits(bola, "ask"); await card.getByRole("button", { name: "Ask", exact: true }).click(); await expect(card.getByText(/You two already have a request/)).toBeVisible(); expect(await bola.content()).not.toContain("Allen");
    await ada.goto("/network"); await tab(ada, "Introductions (1)"); await expect(ada.getByText("I drew three logos for shops.")).toBeVisible(); expect(await ada.content()).not.toContain("bola@work.test"); await fits(ada, "intro"); await ada.getByRole("button", { name: "Yes, introduce us" }).click(); await ada.getByLabel("How may Bola reach you?").fill("0803 000 1111"); await ada.getByRole("button", { name: "Say yes" }).click(); await expect(ada.getByText("bola@work.test")).toBeVisible();
    await bola.goto("/network?view=people"); await expect(bola.getByText("0803 000 1111")).toBeVisible(); await bola.getByText("The details").click(); await expect(bola.getByText("The shop is on Allen Avenue.")).toBeVisible(); await fits(bola, "accepted");
    // A report reaches the person who checks, who takes the request down. A block empties the page for both.
    await bola.getByRole("button", { name: "Report" }).click(); await bola.getByLabel("What is wrong?").selectOption("money"); await bola.getByRole("button", { name: "Send the report" }).click(); await expect(bola.getByText(/Somebody looks at it/)).toBeVisible(); await ada.goto("/network?view=check"); await expect(ada.getByText("It asks for money or bank details")).toBeVisible(); await ada.getByRole("button", { name: "Take the request down" }).click(); await ada.getByLabel(/Why\?/).fill("It asked for a fee."); await ada.getByRole("button", { name: "Take the request down" }).click(); await expect(ada.getByText("Taken down", { exact: true })).toBeVisible(); await bola.goto("/network"); await expect(bola.getByText(/Nobody has an open request/)).toBeVisible();
    await bola.goto("/network?view=people"); await bola.getByRole("button", { name: "Block Ada" }).click(); await expect(bola.getByText("No requests yet.")).toBeVisible(); await ada.goto("/network?view=people"); await expect(ada.getByText("No requests yet.")).toBeVisible();
    // Nothing is connected: there is a way without it, a text to take along, and a no that changes nothing.
    await bola.goto("/network?view=help"); const forge = bola.getByRole("region", { name: "TorchForge" }); await expect(forge.getByText("Without TorchForge")).toBeVisible(); await forge.getByRole("button", { name: "Prepare a text" }).click(); await forge.getByLabel(/What should be built/).fill("A booking page for my salon"); await expect(forge.getByText(/Torch did not send it/)).toBeVisible(); await fits(bola, "help"); await forge.getByRole("button", { name: "No, thank you" }).click(); await expect(forge.getByRole("button", { name: "Prepare a text" })).toBeVisible(); expect(JSON.stringify(await sql(`SELECT * FROM network_handoffs`))).not.toContain("salon");
    await bola.goto("/network?view=me"); await bola.getByRole("button", { name: "Leave the network" }).click(); await expect(bola.getByRole("heading", { name: "Join the network" })).toBeVisible(); expect(await sql(`SELECT (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM posts) n`)).toEqual([n]);
  } finally { await a.close(); await b.close(); await sql(`DELETE FROM network_reports`); await sql(`DELETE FROM network_members`); await sql(`DELETE FROM network_handoffs`); await sql(`DELETE FROM system_settings WHERE key IN ('studios','network')`); await sql(`DELETE FROM workspaces WHERE id=$1`, [w!.id]); await sql(`DELETE FROM users WHERE id=$1`, [u!.id]); await sql(`UPDATE user_prefs SET studio=NULL`); }
});

test("T78: a group is checked, somebody joins and comes to its meeting, and a skill is looked at by a member, on a phone", async ({ browser }) => {
  await sql(`INSERT INTO system_settings(key, value) VALUES ('studios','{"on":true}'), ('network','{"members":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`); const phone = { viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }, a = await browser.newContext(phone), b = await browser.newContext(phone), ada = await a.newPage(), bola = await b.newPage(); for (const p of [ada, bola]) { p.setDefaultTimeout(15000); p.on("dialog", (d) => void d.accept()); }
  const fits = async (page: typeof ada, what: string) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await page.screenshot({ path: `${SHOT}/net-${what}.png`, fullPage: true }); };
  const [u] = await sql<{ id: string }>(`INSERT INTO users(email, password_hash, role) SELECT 'bola.group@e2e.test', password_hash, 'member' FROM users WHERE role='owner' ORDER BY created_at LIMIT 1 RETURNING id`), [w] = await sql<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Bola Design','Africa/Lagos') RETURNING id`, [u!.id]); await sql(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, [w!.id, u!.id]);
  await sql(`INSERT INTO network_members(user_id, name, adult_at) SELECT id, 'Ada', now() FROM users WHERE role='owner' ORDER BY created_at LIMIT 1`); await sql(`INSERT INTO network_members(user_id, name, skills, adult_at) VALUES ($1,'Bola','{"Graphic design"}',now())`, [u!.id]); await sql(`INSERT INTO user_prefs(user_id, tour_done) VALUES ($1,true) ON CONFLICT (user_id) DO UPDATE SET tour_done=true`, [u!.id]);
  try {
    // Each part has its own switch.
    await login(ada); await ada.goto("/network"); await expect(ada.getByRole("link", { name: "Groups" })).toHaveCount(0); await ada.goto("/settings"); for (const name of ["Groups", "Meetings of groups", "Skills looked at by others"]) { await ada.getByText(name, { exact: true }).click(); await expect(ada.getByRole("switch", { name: new RegExp(`^${name}`) })).toBeChecked(); }
    await ada.goto("/network?view=groups"); await ada.getByRole("button", { name: "Start a group" }).click(); await ada.getByLabel("Name of the group").fill("Logo evenings"); await ada.getByLabel("What is it for?").fill("We practise drawing logos."); await ada.getByRole("button", { name: "Send it" }).click(); await expect(ada.getByText("Being checked")).toBeVisible(); await ada.goto("/network?view=check"); await fits(ada, "check-group"); await ada.getByRole("region", { name: "Groups" }).getByRole("button", { name: "Let it through" }).click(); await expect(ada.getByRole("region", { name: "Groups" })).toHaveCount(0);
    await bola.goto("/login"); await bola.getByLabel("Email").fill("bola.group@e2e.test"); await bola.getByLabel("Password").fill(OWNER.password); await bola.getByRole("button", { name: "Sign in" }).click(); await bola.waitForURL((x) => x.pathname === "/"); await bola.goto("/network?view=groups"); await fits(bola, "groups"); await bola.getByRole("button", { name: "Ask to join" }).click(); await expect(bola.getByText("You asked to join. The one who leads it decides.", { exact: true })).toBeVisible();
    await ada.goto("/network?view=groups"); await ada.getByRole("link", { name: "Logo evenings" }).click(); await ada.getByRole("button", { name: "Let Bola in" }).click(); await expect(ada.getByRole("region", { name: "They ask to join" })).toHaveCount(0); await ada.getByLabel("Write to the group").fill("Bring one sketch."); await ada.getByRole("button", { name: "Write", exact: true }).click(); await expect(ada.getByText("Bring one sketch.")).toBeVisible();
    await ada.getByRole("button", { name: "Plan a meeting" }).click(); await ada.getByLabel("What is it?").fill("Portfolio evening"); await ada.getByLabel(/^When\?/).fill(`${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}T18:00`); await ada.getByLabel(/How do people get there/).fill("12 Allen Avenue"); await fits(ada, "plan"); await ada.getByRole("button", { name: "Plan it" }).click(); await expect(ada.getByRole("article", { name: "Portfolio evening" })).toContainText("18:00");
    await bola.goto("/network?view=groups"); await bola.getByRole("link", { name: "Logo evenings" }).click(); await expect(bola.getByText("Bring one sketch.")).toBeVisible(); expect(await bola.content()).not.toContain("Allen Avenue"); await bola.getByRole("button", { name: "I come" }).click(); await expect(bola.getByText("12 Allen Avenue")).toBeVisible(); await expect(bola.getByRole("list", { name: "Meetings soon" })).toContainText(/You come (today|tomorrow) at 18:00/); await fits(bola, "inside");
    const down = bola.waitForEvent("download"); await bola.getByRole("link", { name: "Put it in my calendar" }).click(); expect(fs.readFileSync(await (await down).path(), "utf8")).toContain("SUMMARY:Portfolio evening"); expect((await ada.request.get(`/api/network/meeting?id=${(await sql<{ id: string }>(`SELECT id FROM network_events`))[0]!.id}`)).status()).toBe(404);
    // A skill: an offer, a yes of the owner, a question with work to see, and an answer with who and what.
    await ada.goto("/network?view=skills"); await ada.getByRole("button", { name: "Offer to look" }).click(); await ada.getByLabel(/Which skills can you judge/).fill("Graphic design"); await ada.getByLabel("What have you done with them?").fill("Ten years as a designer in Lagos."); await ada.getByRole("button", { name: "Send the offer" }).click(); await expect(ada.getByText("Your offer waits for a yes.")).toBeVisible(); await ada.goto("/network?view=check"); await ada.getByRole("button", { name: "Let them look at work" }).click(); await expect(ada.getByRole("button", { name: "Stop them" })).toBeVisible();
    await bola.goto("/network?view=skills"); await bola.getByLabel(/What did you make with it/).fill("Two logos for bakeries, at bola.test/work"); await bola.getByRole("button", { name: "Ask somebody to look" }).click(); await expect(bola.getByText("Somebody looks at it")).toBeVisible();
    await ada.goto("/network?view=skills"); await ada.getByLabel(/What did you look at/).fill("Two finished logos"); await expect(ada.getByRole("button", { name: "Yes, they can do this" })).toBeDisabled(); await ada.getByLabel(/I do not know this person/).check(); await fits(ada, "decide"); await ada.getByRole("button", { name: "Yes, they can do this" }).click(); await expect(ada.getByText("You said yes to")).toBeVisible(); await bola.reload(); await expect(bola.getByText(/Ada looked at: Two finished logos\. Until/)).toBeVisible(); await fits(bola, "skills");
    // The same answer on a career link, only when ticked, and without the name of who looked.
    await sql(`INSERT INTO careers(user_id, goal, profile) VALUES ($1,'work','{"name":"Bola","headline":"Designer","about":"","email":"","phone":"","links":[]}')`, [u!.id]); await sql(`INSERT INTO career_skills(user_id, name, level) VALUES ($1,'Graphic design','can')`, [u!.id]); await bola.goto("/career?view=share"); await bola.getByLabel("Who is it for?").fill("Zuri Gowns"); await bola.getByLabel("That a member looked at a skill").check(); await bola.getByRole("button", { name: "Make the link" }).click(); await bola.goto(new URL((await bola.getByText(/\/c\/[\w-]{30,}$/).innerText()).trim()).pathname); await expect(bola.getByText(/Another member of Torch looked at: Two finished logos/)).toBeVisible(); expect(await bola.content()).not.toContain("Ada"); await fits(bola, "link");
    // Left to the one who stays.
    await ada.goto("/network?view=groups"); await ada.getByRole("link", { name: "Logo evenings" }).click(); await ada.getByRole("button", { name: "Leave the group" }).click(); await expect(ada.getByRole("heading", { name: "Groups you can join" })).toBeVisible(); await bola.goto("/network?view=groups"); await expect(bola.getByText("1 person, you lead it")).toBeVisible();
  } finally { await a.close(); await b.close(); await sql(`DELETE FROM network_groups`); await sql(`DELETE FROM network_members`); await sql(`DELETE FROM system_settings WHERE key IN ('studios','network')`); await sql(`DELETE FROM workspaces WHERE id=$1`, [w!.id]); await sql(`DELETE FROM users WHERE id=$1`, [u!.id]); await sql(`UPDATE user_prefs SET studio=NULL`); }
});

test("T76: a discussion is ranked with reasons, its answer is checked, approved and recorded by a person, on a phone", async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }), p = await a.newPage(); p.setDefaultTimeout(15000); p.on("dialog", (d) => void d.accept());
  const fits = async (what: string) => { await p.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await p.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const tab = async (name: string) => { const l = p.getByRole("navigation", { name: "Listening views" }).getByRole("link", { name }); await l.click(); await expect(l).toHaveAttribute("aria-current", "page"); };
  const sent = () => sql(`SELECT (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM ai_usage) n`), before = await sent();
  try {
    await login(p); await p.goto("/listen"); await expect(p).not.toHaveURL(/listen/); await p.goto("/settings"); await p.getByText("Open Listening").click(); await expect(p.getByRole("switch", { name: /Open Listening/ })).toBeChecked();
    // The example can be looked at, and nothing in it can go out.
    await p.goto("/bots"); await p.getByRole("link", { name: "Open Listening" }).click(); await fits("listen-start"); await p.getByRole("button", { name: "See an example first" }).click(); await expect(p.getByText("Made-up example")).toBeVisible(); await p.getByRole("button", { name: /How can I stop typing continue/ }).click(); await expect(p.getByText("This is a made-up example. Nothing about it can go out.")).toBeVisible(); await expect(p.getByRole("button", { name: "Prepare an answer" })).toHaveCount(0); await fits("listen-example"); await tab("Results"); await expect(p.getByText(/That is 6%/)).toBeVisible(); await fits("listen-results");
    await tab("Mission"); await p.getByRole("link", { name: "New mission" }).click(); await p.getByLabel("What do you want to find?").fill("People who look for a dress for a wedding"); await p.getByLabel("Words to listen for, with commas").fill("wedding dress, ankara gown, tailor"); await p.getByText("More, if you like").click(); await p.getByLabel("Name of your business or product").fill("Zuri Gowns"); await p.getByLabel(/right people/).fill("bride, Lagos"); await p.getByRole("button", { name: "Start listening" }).click();
    await p.getByLabel(/Links, one on each line/).fill("I am a bride in Lagos and need an ankara gown as my wedding dress. My tailor stopped answering. Is there a shop you recommend?"); await p.getByLabel(/Its link/).fill("https://forum.example.com/t/77"); await p.getByLabel("When was it written?").fill(new Date().toISOString().slice(0, 10)); await p.getByRole("button", { name: "Add", exact: true }).click(); await expect(p.getByText("1 added.")).toBeVisible();
    await p.getByRole("button", { name: /I am a bride in Lagos/ }).click(); await expect(p.getByText("Somebody asks for help with a question.")).toBeHidden(); await p.getByText(/^Why \d+\?$/).click(); await expect(p.getByText("Somebody asks for help with a question.")).toBeVisible(); await expect(p.getByText("Nobody has read the rules of this place yet.")).toBeVisible();
    await p.getByRole("button", { name: "Prepare an answer" }).click(); await expect(p.getByLabel("Your answer")).toHaveValue(/I work on Zuri Gowns/); await p.getByRole("button", { name: "Save the answer" }).click(); await expect(p.getByText(/in \[brackets\] still has to be written/)).toBeVisible(); await expect(p.getByRole("button", { name: "Approve" })).toBeDisabled(); await fits("listen-answer");
    await p.getByLabel(/What do the rules of forum.example.com say/).selectOption("open"); await p.getByRole("button", { name: "Save the rules" }).click(); await expect(p.getByText("Nobody has read the rules of this place yet.")).toHaveCount(0); await p.getByRole("button", { name: "Change it" }).click(); await p.getByLabel("Your answer").fill("I work on Zuri Gowns. Ask any tailor for a date in writing and a first fitting two weeks before the day. When is your wedding?"); await p.getByRole("button", { name: "Save the answer" }).click();
    await p.getByRole("button", { name: "Approve" }).click(); await expect(p.getByText(/Torch does not post this/)).toBeVisible(); await fits("listen-approved"); await p.getByRole("button", { name: "I am not sure it went out" }).click(); await p.getByRole("button", { name: "I looked, it is not there" }).click(); await p.getByRole("button", { name: "Approve" }).click(); await p.getByLabel(/Link to your answer/).fill("https://forum.example.com/t/77#2"); await p.getByRole("button", { name: "I posted it" }).click(); await expect(p.getByRole("button", { name: "Show the rest (1)" })).toBeVisible();
    await tab("Results"); await expect(p.getByText("Posted, as you said", { exact: true })).toBeVisible(); await expect(p.getByText("None yet. Torch does not guess them.")).toBeVisible(); // A count with a yes of the person: nothing has come yet, then one visitor who reached the goal.
    await p.getByRole("button", { name: "Count on my website" }).click(); await p.getByLabel("What counts as a success?").fill("First order"); await p.getByLabel("Which page do people come to?").fill("https://shop.example.com/start"); await p.getByLabel("Where do they agree to be counted?").fill("The cookie notice"); await fits("listen-count"); await p.getByRole("button", { name: "Begin counting" }).click(); await expect(p.getByText("No rate yet")).toBeVisible(); const address = /POST (http\S+)/.exec((await p.locator("pre").textContent())!)![1]!, path = new URL(address).pathname, go = await p.request.get(new URL((await p.locator("code").textContent())!).pathname, { maxRedirects: 0, headers: { "user-agent": "Mozilla/5.0 (iPhone)" } }), click = new URL(go.headers().location!).searchParams.get("tg_click");
    await fits("listen-address"); for (const event of ["visit", "success"]) expect((await p.request.post(path, { data: { event, id: "random-code-1", click, consent: true } })).status()).toBe(202); await sql(`UPDATE listen_outcomes SET happened_at=happened_at - interval '8 days'`); await p.reload(); await expect(p.getByText("100%", { exact: true })).toBeVisible(); await expect(p.getByText(/1 of 1 visitors who agreed/)).toBeVisible(); await expect(p.locator("pre")).toHaveCount(0); await p.getByText("All the numbers").click(); await fits("listen-measured");
    const took = p.getByRole("region", { name: "What it took" }); await took.getByRole("button", { name: "Add hours" }).click(); await took.getByLabel("Hours").fill("1"); await took.getByLabel("Minutes").fill("30"); await took.getByRole("button", { name: "Write it down" }).click(); await expect(took.getByText("1 h 30 min", { exact: true }).first()).toBeVisible(); await took.getByRole("button", { name: "Add an expense" }).click(); await took.getByLabel("Amount").fill("5,000"); await fits("listen-took"); await took.getByRole("button", { name: "Write it down" }).click(); await expect(took.getByText("₦5,000", { exact: true }).first()).toBeVisible();
    // Two ways of answering, compared with what the website counts; ended early, no winner is named.
    await expect(p.getByRole("heading", { name: "The last seven days" })).toBeVisible(); await p.getByRole("button", { name: "New comparison" }).click(); await p.getByLabel("What do you expect?").fill("A short film works better"); await p.getByLabel("First way").fill("Text"); await p.getByLabel("Second way").fill("Text with a film"); await p.getByRole("button", { name: "Begin to compare" }).click(); await expect(p.getByRole("button", { name: "Copy link B" })).toBeVisible(); await fits("listen-compare"); await p.getByLabel(/What did you learn/).fill("Ask more people"); await p.getByRole("button", { name: "End the comparison" }).click(); await expect(p.getByText("Too few people to tell: 0 and 0.", { exact: false })).toBeVisible(); await fits("listen-compared");
    // A creator goes to Partnerships.
    await tab("Today"); await p.getByRole("button", { name: "Add a discussion" }).click(); await p.getByLabel(/Links, one on each line/).fill("My video about the best ankara gown for a wedding dress, every bride in Lagos should see it"); await p.getByLabel("What is it?").selectOption("creator"); await p.getByRole("button", { name: "Add", exact: true }).click(); await expect(p.getByText("1 added.")).toBeVisible(); const more = p.getByRole("button", { name: /Show the rest/ }); await more.click(); await p.getByRole("button", { name: /My video about the best ankara gown/ }).click(); await p.getByRole("button", { name: "Write the name" }).click(); await p.getByLabel("Name of the creator").fill("Dev Dayo"); await p.getByRole("button", { name: "Save", exact: true }).click(); await p.getByRole("button", { name: "Hand to Partnerships" }).click(); await expect(p.getByRole("link", { name: "In Partnerships: Found" })).toBeVisible(); await fits("listen-creator"); await p.getByRole("link", { name: "In Partnerships: Found" }).click(); await expect(p.getByRole("heading", { name: "Dev Dayo" })).toBeVisible(); await p.goto("/listen");
    await tab("Places"); await fits("listen-places"); await tab("Mission"); await p.getByLabel("A short summary in your notices").selectOption("daily"); await p.getByLabel("Quiet from").selectOption("20"); const when = p.locator("form").filter({ hasText: "When should Torch tell you?" }).getByRole("button", { name: "Save" }); await Promise.all([p.waitForResponse((r) => r.request().method() === "POST" && r.ok()), when.click()]); await expect(when).toBeDisabled(); await p.reload(); await expect(p.getByLabel("Quiet from")).toHaveValue("20"); await fits("listen-mission"); await p.getByRole("button", { name: "Pause" }).click(); await expect(p.getByText("Paused", { exact: true })).toBeVisible(); expect(await sent()).toEqual(before);
  } finally { await sql(`DELETE FROM system_settings WHERE key='listen'`); await sql(`DELETE FROM listen_missions`); await sql(`DELETE FROM partners WHERE name='Dev Dayo'`); await sql(`DELETE FROM listen_places`); await a.close(); }
});

test("T77: ads are prepared, checked, approved with one total and counted, and the growth menu leads there", async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 320, height: 640 }, timezoneId: "Africa/Lagos" }), p = await a.newPage(); p.setDefaultTimeout(20000); p.on("dialog", (d) => void d.accept());
  const fits = async (what: string, page = p) => { await page.addStyleTag({ content: "* { font-family: \"DejaVu Sans\", Verdana, sans-serif !important; }" }); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), what).toBeLessThanOrEqual(1); if (SHOT) await page.screenshot({ path: `${SHOT}/${what}.png`, fullPage: true }); };
  const [w] = (await sql(`SELECT id FROM workspaces ORDER BY created_at LIMIT 1`)) as { id: string }[], ws = w!.id, [x] = (await sql(`INSERT INTO products(workspace_id, name, kind, approved_description, approved_facts, purchase_url, url_confirmed_at, price, currency) VALUES ($1,'Ankara gown','other','A ready-made ankara gown in five sizes.','{"Five sizes, 8 to 16","Lined and machine washable","Sewn in Lagos"}','https://shop.example.com/gown',now(),45000,'NGN') RETURNING id`, [ws])) as { id: string }[], money = () => sql(`SELECT (SELECT count(*) FROM outbound_messages) || '/' || (SELECT count(*) FROM posts) || '/' || (SELECT count(*) FROM ai_usage) n`), before = await money();
  try {
    await login(p); await p.goto("/"); await p.getByRole("button", { name: "Menu", exact: true }).click(); const menu = p.getByRole("dialog", { name: "Menu" }); await expect(menu.getByRole("link", { name: "Ads Manager" })).toBeVisible(); if (SHOT) await p.screenshot({ path: `${SHOT}/ads-menu.png` }); await menu.getByRole("link", { name: "Ads Manager" }).click(); await expect(p).toHaveURL(/\/promote$/); await expect(menu).toBeHidden(); await fits("ads-empty");
    await p.getByRole("link", { name: "Create campaign" }).first().click(); await p.getByLabel("What should people see?").selectOption({ label: "Ankara gown" }); await p.getByLabel("All it may ever spend").fill("70000"); await fits("ads-new"); await p.getByRole("button", { name: "Prepare my ads" }).click(); await expect(p).toHaveURL(/\/promote\/[0-9a-f-]{36}$/, { timeout: 60000 }); const id = p.url().split("/").pop()!;
    await expect(p.getByRole("heading", { name: "Your yes" })).toBeVisible(); await expect(p.getByText(/Answer whether this is about homes/)).toBeVisible(); await expect(p.getByRole("button", { name: /^Approve/ })).toHaveCount(0); await p.getByText("None of these").click(); await expect(p.getByText("Save your changes first.")).toBeVisible(); await p.getByRole("button", { name: "Save changes" }).click(); await expect(p.getByRole("button", { name: "Approve ₦70,000" })).toBeVisible(); await p.getByText("Who sees it").click(); await expect(p.getByText("Nigeria", { exact: true })).toBeVisible(); await p.getByText("Money and days").click(); await fits("ads-draft");
    // A changed price stops the yes.
    await p.getByLabel("Text A").fill("Yours today for ₦30,000"); await p.getByRole("button", { name: "Save changes" }).click(); await expect(p.getByText(/names 30000, and the saved price is 45000/)).toBeVisible(); await p.getByLabel("Text A").fill("Sewn in Lagos, lined, in five sizes. Yours for ₦45,000. Choose your size today."); await p.getByRole("button", { name: "Save changes" }).click();
    await p.getByRole("button", { name: "Approve ₦70,000" }).click(); await expect(p.getByRole("heading", { name: /Now place it at/ })).toBeVisible(); await fits("ads-place"); await p.getByRole("button", { name: "I placed it" }).click(); await p.getByLabel("Spent").fill("9000"); await p.getByLabel(/^(Visits|Chats) \(optional\)/).fill("30"); await p.getByLabel("Clicks (optional)").fill("40"); await p.getByRole("button", { name: "Save numbers" }).click(); await expect(p.getByText("Saved", { exact: true })).toBeVisible(); await expect(p.getByText("of ₦70,000", { exact: true })).toBeVisible(); await expect(p.getByText("₦9,000", { exact: true })).toBeVisible();
    await p.getByRole("button", { name: "Change total or last day" }).click(); await p.getByLabel("New total, NGN").fill("80000"); await p.getByRole("button", { name: "Approve this" }).click(); await expect(p.getByText("₦80,000, never more")).toBeVisible(); await fits("ads-running");
    // More days and a second campaign, so that the overview has something to compare.
    await sql(`UPDATE ad_campaigns SET starts_on=starts_on - 12 WHERE id=$1`, [id]); await sql(`INSERT INTO ad_days(workspace_id, campaign_id, item_id, day, spend, impressions, clicks, results, source) SELECT $1, $2, i.id, current_date - g, 2000 + g * 90, 1400 - g * 60 + (g % 3) * 150, 60 - g * 2, 18 - g, 'typed' FROM generate_series(1, 11) g, ad_items i WHERE i.campaign_id=$2 AND i.label='A'`, [ws, id]);
    await p.goto("/promote"); await expect(p.getByText("Total spend")).toBeVisible(); await expect(p.getByRole("heading", { name: "Your campaigns (1)" })).toBeVisible(); await fits("ads-overview-phone"); for (const v of ["campaigns", "sets", "ads", "audiences", "reports", "settings"]) { await p.goto(`/promote?view=${v}`); await fits(`ads-${v}`); }
    await p.getByText("Off. Nobody can spend money through Torch, whatever they tap.").waitFor(); await p.goto("/promote"); await p.getByRole("switch", { name: "AI Growth Engine" }).locator("xpath=..").click(); await p.getByLabel(/^Total for each/).fill("20000"); await p.getByRole("button", { name: "Switch on" }).click(); await expect(p.getByText("Prepares a ₦20,000 draft when nothing runs")).toBeVisible();
    await p.getByRole("button", { name: "Pause Ankara gown" }).click(); await expect(p.getByText("Paused", { exact: true }).filter({ visible: true }).first()).toBeVisible(); await p.getByRole("button", { name: "More for Ankara gown" }).filter({ visible: true }).click(); await p.getByRole("menuitem", { name: "Duplicate" }).click(); await expect(p.getByRole("heading", { name: "Ankara gown (copy)" })).toBeVisible();
    // On a computer, in Growth Studio, the menu is the one of the design.
    await sql(`INSERT INTO system_settings(key, value) VALUES ('studios', '{"on":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`); await sql(`UPDATE user_prefs SET studio='growth'`); await sql(`UPDATE ad_campaigns SET state='running' WHERE id=$1`, [id]); const b = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Africa/Lagos" }), d = await b.newPage(); d.setDefaultTimeout(20000); await login(d); await d.goto("/promote"); const main = d.getByRole("navigation", { name: "Main" }).first(); if ((await main.getByRole("link", { name: "Content Studio" }).count()) === 0) { await sql(`UPDATE user_prefs SET studio='growth'`); await d.goto("/"); const g = d.getByRole("button", { name: /Open Growth Arena/ }); if (await g.isVisible()) await g.click(); await d.goto("/promote"); }
    await expect(main.getByRole("link", { name: "Ads Manager" })).toHaveAttribute("aria-current", "page"); await expect(d.getByRole("table").first()).toBeVisible(); if (SHOT) await d.screenshot({ path: `${SHOT}/ads-desktop.png` }); await fits("ads-desktop-full", d); await main.getByRole("link", { name: "Targeting Assistant" }).click(); await expect(main.getByRole("link", { name: "Targeting Assistant" })).toHaveAttribute("aria-current", "page"); await expect(main.getByRole("link", { name: "Ads Manager" })).not.toHaveAttribute("aria-current", "page");
    for (const l of ["Content Studio", "Automation", "Audience & Leads", "Connect Accounts", "All tools"]) { await main.getByRole("link", { name: l }).click(); await expect(main.getByRole("link", { name: l })).toHaveAttribute("aria-current", "page"); } await d.goto(`/promote/${id}`); await fits("ads-desktop-campaign", d); await b.close(); expect(await money()).toEqual(before);
  } finally { await sql(`DELETE FROM system_settings WHERE key='studios'`); await sql(`UPDATE user_prefs SET studio=NULL`); await sql(`DELETE FROM ad_engine`); await sql(`DELETE FROM ad_campaigns`); await sql(`DELETE FROM tracked_links WHERE product_id=$1`, [x!.id]); await sql(`DELETE FROM products WHERE id=$1`, [x!.id]); await a.close(); }
});
