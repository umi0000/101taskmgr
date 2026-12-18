import { generateUlid } from '../utils/id';

export interface AuditEntry {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  detail?: Record<string, unknown>;
}

export function prepareAuditStatement(
  db: D1Database,
  entry: AuditEntry,
  now: number = Date.now(),
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      generateUlid(now),
      entry.actorId,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.detail ? JSON.stringify(entry.detail) : null,
      now,
    );
}
