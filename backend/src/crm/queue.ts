// Sinxronlash navbati: idempotency key, FOR UPDATE SKIP LOCKED, backoff, xatolarni redact qilish.
import type { Client } from '../db.js';
import { backoffMs } from './backoff.js';
import { CrmError, type CrmOp } from './adapter.js';

export interface EnqueueInput {
  connectionId: number;
  op: CrmOp;
  idempotencyKey: string;
  payload?: unknown;
}

// Bir xil idempotency_key ikki marta kelsa yangi job yaratilmaydi.
export async function enqueueJob(c: Client, input: EnqueueInput): Promise<{ id: number; created: boolean }> {
  const ins = await c.query(
    `INSERT INTO crm_sync_jobs (connection_id, op, idempotency_key, payload)
     VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [input.connectionId, input.op, input.idempotencyKey, JSON.stringify(input.payload ?? {})],
  );
  if (ins.rowCount) return { id: Number(ins.rows[0].id), created: true };
  const ex = await c.query('SELECT id FROM crm_sync_jobs WHERE idempotency_key = $1', [input.idempotencyKey]);
  return { id: Number(ex.rows[0].id), created: false };
}

export interface ClaimedJob {
  id: number;
  connection_id: number;
  op: CrmOp;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

// Navbatdagi birinchi bajarilishi kerak bo'lgan job ni oladi. Ikki worker bir jobni olmaydi.
export async function claimNextJob(c: Client, now: Date): Promise<ClaimedJob | null> {
  const r = await c.query(
    `UPDATE crm_sync_jobs SET status = 'running', attempts = attempts + 1, updated_at = $1
      WHERE id = (
        SELECT id FROM crm_sync_jobs
         WHERE status = 'queued' AND run_after <= $1
         ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id, connection_id, op, payload, attempts, max_attempts`,
    [now],
  );
  if (!r.rowCount) return null;
  const row = r.rows[0];
  return { id: Number(row.id), connection_id: Number(row.connection_id), op: row.op, payload: row.payload, attempts: Number(row.attempts), max_attempts: Number(row.max_attempts) };
}

// Kredensial qiymatlari xato matnida bo'lsa, ular yashiriladi (loglarda, DB da ko'rinmasin).
export function redact(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) if (s.length >= 4) out = out.split(s).join('[REDACTED]');
  return out.slice(0, 1000);
}

export async function completeJob(c: Client, job: ClaimedJob, now: Date): Promise<void> {
  await c.query(`UPDATE crm_sync_jobs SET status = 'done', last_error = NULL, updated_at = $2 WHERE id = $1`, [job.id, now]);
  await c.query(
    `INSERT INTO crm_sync_logs (job_id, connection_id, result, attempt) VALUES ($1, $2, 'success', $3)`,
    [job.id, job.connection_id, job.attempts],
  );
  await c.query(`UPDATE crm_connections SET last_sync_at = $2, last_error_code = NULL, status = 'active', updated_at = $2 WHERE id = $1`, [job.connection_id, now]);
}

// Xato: retryable va urinish qolgan bo'lsa backoff bilan qayta navbatga; aks holda failed.
export async function failJob(c: Client, job: ClaimedJob, err: unknown, now: Date, secrets: string[]): Promise<{ willRetry: boolean; runAfter: Date | null }> {
  const code = err instanceof CrmError ? err.code : 'BAD_RESPONSE';
  const retryable = err instanceof CrmError ? err.retryable : false;
  const msg = redact(err instanceof Error ? err.message : String(err), secrets);
  const willRetry = retryable && job.attempts < job.max_attempts;
  const runAfter = willRetry ? new Date(now.getTime() + backoffMs(job.attempts)) : null;
  await c.query(
    `UPDATE crm_sync_jobs SET status = $2, run_after = COALESCE($3, run_after), last_error = $4, updated_at = $5 WHERE id = $1`,
    [job.id, willRetry ? 'queued' : 'failed', runAfter, msg, now],
  );
  await c.query(
    `INSERT INTO crm_sync_logs (job_id, connection_id, result, attempt, error_code, error_message) VALUES ($1, $2, 'error', $3, $4, $5)`,
    [job.id, job.connection_id, job.attempts, code, msg],
  );
  await c.query(`UPDATE crm_connections SET last_error_code = $2, status = 'error', updated_at = $3 WHERE id = $1`, [job.connection_id, code, now]);
  return { willRetry, runAfter };
}
