import { q, q1 } from "@/lib/db";
import { notify } from "@/lib/audit";
import { log } from "@/lib/log";
import { pushTo, type Device } from "./push";

/** The brand in which the owner of this installation reads notices. Their team reads it too, so a notice never names a business. */
export const homeOf = async () => (await q1<{ id: string }>(`SELECT w.id FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE u.role='owner' AND w.status='ACTIVE' ORDER BY w.created_at LIMIT 1`))?.id ?? null;

/** In Torch and on every phone of the owner that asked for it. Never throws: an alert must not break what it reports about. */
export async function tellOwner(message: string, severity: "info" | "success" | "danger" = "danger") {
  try {
    const home = await homeOf(); if (home) await notify({ workspaceId: home, severity, kind: "system", message, entityType: "system" });
    const devices = await q<Device & { id: string }>(`SELECT d.id, d.endpoint, d.p256dh, d.auth FROM alert_devices d JOIN users u ON u.id=d.user_id WHERE u.role='owner'`);
    await Promise.all(devices.map(async (d) => { const r = await pushTo(d, { title: "Torch Growth", body: message, url: "/settings/health" }).catch(() => "failed" as const); if (r === "gone") await q(`DELETE FROM alert_devices WHERE id=$1`, [d.id]); else if (r === "ok") await q(`UPDATE alert_devices SET last_ok_at=now() WHERE id=$1`, [d.id]); }));
    return devices.length;
  } catch (e) { log("error", "alert could not be sent", { err: (e as Error).message }); return 0; }
}
/** Once when it starts, and again after a day (or `hours`) if it still goes on. Two processes may ask at the same moment: one tells. */
export async function raise(key: string, message: string, hours = 24) {
  const r = await q1(`INSERT INTO alerts(key, message) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET message=$2, since=CASE WHEN alerts.open THEN alerts.since ELSE now() END, open=true, told_at=now() WHERE NOT alerts.open OR alerts.told_at < now() - make_interval(hours => $3) RETURNING key`, [key, message, hours]);
  if (r) await tellOwner(message); return Boolean(r);
}
export async function clear(key: string, message: string) {
  const r = await q1(`UPDATE alerts SET open=false WHERE key=$1 AND open RETURNING key`, [key]);
  if (r) await tellOwner(message, "success"); return Boolean(r);
}
export const openAlerts = () => q<{ key: string; message: string; since: Date }>(`SELECT key, message, since FROM alerts WHERE open ORDER BY since`);
