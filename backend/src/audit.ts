// Audit yozuvi. Aktor tranzaksiya kontekstidan (current_actor_id) olinadi, klient yuborolmaydi.
import type { Client } from './db.js';

export interface AuditEntry {
  action: string;
  objectType: string;
  objectId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  success: boolean;
  sessionId?: string | null;
}

export async function audit(c: Client, e: AuditEntry): Promise<void> {
  await c.query(
    `INSERT INTO audit_logs (actor_id, session_id, action, object_type, object_id, old_value, new_value, success)
     VALUES (current_actor_id(), $1, $2, $3, $4, $5, $6, $7)`,
    [
      e.sessionId ?? null,
      e.action,
      e.objectType,
      e.objectId ?? null,
      e.oldValue === undefined ? null : JSON.stringify(e.oldValue),
      e.newValue === undefined ? null : JSON.stringify(e.newValue),
      e.success,
    ],
  );
}
