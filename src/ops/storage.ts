import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { q, q1 } from "@/lib/db";
import { assetRoot } from "@/media/storage";
import { clear, raise } from "./alerts";
import { backUp, backupTick } from "./backup";

/**
 * The website and the worker must see the same files. Some hosts give every service its own disk, and then uploads are only with the
 * website. Each side writes down which storage it sees. If they differ, the owner is told and the website makes the backups.
 */
type Side = "web" | "worker";
async function storageId() {
  const p = path.join(assetRoot(), ".storage-id"); await fs.mkdir(assetRoot(), { recursive: true });
  await fs.writeFile(p, randomUUID(), { flag: "wx" }).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
  return (await fs.readFile(p, "utf8")).trim();
}
/** True when the two sides see different files. */
export async function report(side: Side, id?: string): Promise<boolean> {
  const v = (await q1<{ value: Partial<Record<Side, string>> }>(`INSERT INTO system_settings(key, value) VALUES ('storage', jsonb_build_object($1::text, $2::text)) ON CONFLICT (key) DO UPDATE SET value=system_settings.value || EXCLUDED.value, updated_at=now() RETURNING value`, [side, id ?? (await storageId())]))!.value;
  const split = Boolean(v.web && v.worker && v.web !== v.worker);
  if (split) await raise("storage", "The website and the worker do not share their files. Photos and videos can be missing in messages, posts and backups. Give both the same storage folder.", 168); else await clear("storage", "The website and the worker share their files again.");
  return split;
}
export async function workerNight() { return (await report("worker")) ? null : backupTick(); }
export async function workerNow() { if (await report("worker")) await q(`INSERT INTO system_settings(key, value) VALUES ('backup_wanted', 'true') ON CONFLICT (key) DO NOTHING`); else await backUp({ rehearse: true }); }
/** Every minute in the website. Does nothing more than one small write unless the storage is split. */
export async function webMinute(night: boolean) {
  if (!(await report("web"))) return null;
  if ((await q(`DELETE FROM system_settings WHERE key='backup_wanted' RETURNING key`)).length) return (await backUp({ rehearse: true })).status;
  return night ? backupTick() : null;
}
