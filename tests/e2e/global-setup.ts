import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import pg from "pg";
import { E2E_ENV } from "../../playwright.config";

export const OWNER = { email: "owner@e2e.test", password: "e2e-owner-password-123" };
const PID_FILE = "data/e2e-worker.pid";

/** Fresh isolated database, owner account, and a running worker for the E2E run. */
export default async function globalSetup() {
  const admin = new pg.Client({ connectionString: E2E_ENV.DATABASE_URL.replace(/\/torch_e2e$/, "/postgres") });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS torch_e2e WITH (FORCE)");
  await admin.query("CREATE DATABASE torch_e2e");
  await admin.end();
  fs.rmSync("data/e2e-assets", { recursive: true, force: true });
  fs.rmSync("data/e2e-session.json", { force: true });
  const env = { ...process.env, ...E2E_ENV, OWNER_PASSWORD: OWNER.password };
  execFileSync("pnpm", ["exec", "tsx", "src/scripts/create-owner.ts", "--email", OWNER.email], { env, stdio: "inherit" });
  // The walkthrough panel is tested on its own (T33); elsewhere it would only cover the page.
  const db = new pg.Client({ connectionString: E2E_ENV.DATABASE_URL });
  await db.connect();
  await db.query("INSERT INTO user_prefs(user_id, tour_done) SELECT id, true FROM users");
  await db.end();
  fs.mkdirSync("data", { recursive: true });
  const worker = spawn("pnpm", ["exec", "tsx", "src/worker/main.ts"], { env, stdio: ["ignore", fs.openSync("data/e2e-worker.log", "w"), fs.openSync("data/e2e-worker.log", "a")], detached: true });
  fs.writeFileSync(PID_FILE, String(worker.pid));
  worker.unref();
}
