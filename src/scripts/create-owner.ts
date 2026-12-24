import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { q, q1, closePool } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { migrate } from "@/lib/migrate";
import { env } from "@/lib/env";

/**
 * Creates the single owner account. There is no default password and no public registration.
 * Usage: pnpm owner:create --email you@example.com   (prompts for password)
 * Non-interactive: OWNER_PASSWORD env var (avoid shell history; prefer the prompt).
 */
const emailArg = process.argv.indexOf("--email");
const email = (emailArg > -1 ? process.argv[emailArg + 1] : process.env.OWNER_EMAIL)?.trim().toLowerCase();
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("Usage: pnpm owner:create --email you@example.com");
  process.exit(1);
}
await migrate();
const existing = await q1<{ n: number }>(`SELECT count(*)::int n FROM users`);
if ((existing?.n ?? 0) > 0 && !process.argv.includes("--reset-password")) {
  console.error("An owner already exists. Use --reset-password with the owner's email to change the password.");
  process.exit(1);
}
let password = process.env.OWNER_PASSWORD ?? "";
if (!password) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  password = await rl.question("Owner password (min 12 chars): ");
  rl.close();
}
const hash = await hashPassword(password);
if (process.argv.includes("--reset-password")) {
  const r = await q(`UPDATE users SET password_hash=$2 WHERE email=$1 RETURNING id`, [email, hash]);
  if (!r.length) console.error("No user with that email");
  else {
    await q(`DELETE FROM sessions WHERE user_id=$1`, [r[0]!.id]);
    console.log("Password updated; existing sessions signed out.");
  }
} else {
  const u = await q1<{ id: string }>(`INSERT INTO users(email, password_hash) VALUES ($1,$2) RETURNING id`, [email, hash]);
  const ws = await q1<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,'Money Mechanics',$2) RETURNING id`, [u!.id, env().APP_DEFAULT_TIMEZONE]);
  await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [ws!.id, u!.id]);
  console.log(`Owner ${email} created with a starter workspace "Money Mechanics" (rename it in Settings).`);
}
await closePool();
