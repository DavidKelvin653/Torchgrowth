import { q, type Queryable, pool } from "./db";
import { redact } from "./log";

export async function audit(
  e: { workspaceId?: string | null; actor: string; action: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> },
  c: Queryable = pool(),
) {
  await q(
    `INSERT INTO audit_events(workspace_id, actor, action, entity_type, entity_id, metadata) VALUES ($1,$2,$3,$4,$5,$6)`,
    [e.workspaceId ?? null, e.actor, e.action, e.entityType ?? null, e.entityId ?? null, JSON.stringify(redact(e.metadata ?? {}))],
    c,
  );
}

export async function notify(
  n: { workspaceId: string | null; severity: "info" | "success" | "warning" | "danger"; kind: string; message: string; entityType?: string; entityId?: string },
  c: Queryable = pool(),
) {
  await q(
    `INSERT INTO notifications(workspace_id, severity, kind, message, entity_type, entity_id) VALUES ($1,$2,$3,$4,$5,$6)`,
    [n.workspaceId, n.severity, n.kind, n.message, n.entityType ?? null, n.entityId ?? null],
    c,
  );
}
