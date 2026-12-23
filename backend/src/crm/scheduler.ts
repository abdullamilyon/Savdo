// Polling zaxirasi (audit §3.1). Har bucket uchun ulanish+op bo'yicha bitta job (idempotent).
import type { Client } from '../db.js';
import type { CrmOp } from './adapter.js';
import { enqueueJob } from './queue.js';

// Ombor o'chirilgan firma qoldig'ini sinxronlamaydi (audit §3.1).
export async function canSyncStock(c: Client, companyId: number): Promise<boolean> {
  const r = await c.query('SELECT inventory_enabled FROM companies WHERE id = $1', [companyId]);
  return Boolean(r.rowCount && r.rows[0].inventory_enabled);
}

// Faol ulanishlar uchun pull job lari. Qoldiq faqat ombor yoqilgan firmada.
export async function schedulePolls(c: Client, now: Date, bucketMinutes = 15): Promise<number> {
  const bucket = Math.floor(now.getTime() / (bucketMinutes * 60_000));
  const conns = await c.query(
    `SELECT id, company_id, store_id FROM crm_connections WHERE status = 'active'`,
  );
  let created = 0;
  for (const row of conns.rows) {
    const ops: CrmOp[] = ['pull_products', 'pull_prices', 'pull_orders'];
    if (row.company_id !== null && (await canSyncStock(c, Number(row.company_id)))) ops.push('pull_stock');
    for (const op of ops) {
      const j = await enqueueJob(c, { connectionId: Number(row.id), op, idempotencyKey: `poll:${row.id}:${op}:${bucket}` });
      if (j.created) created++;
    }
  }
  return created;
}
