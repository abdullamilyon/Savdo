// Bitta job ni bajaradi: navbatdan oladi, tenant bo'yicha kredensial yuklaydi, adapter chaqiradi, natijani yozadi.
import type { Client } from '../db.js';
import { decryptSecret } from '../crypto.js';
import type { CrmAdapter, CrmOp } from './adapter.js';
import { CrmError } from './adapter.js';
import { claimNextJob, completeJob, failJob } from './queue.js';

export type Resolver = (crmType: string) => CrmAdapter;

// Bitta ishchi iteratsiyasi. Navbat bo'sh bo'lsa null.
export async function runOnce(c: Client, now: Date, resolve: Resolver): Promise<{ jobId: number; status: 'done' | 'retry' | 'failed' } | null> {
  const job = await claimNextJob(c, now);
  if (!job) return null;
  const conn = await c.query('SELECT crm_type, credentials_enc, company_id, store_id FROM crm_connections WHERE id = $1', [job.connection_id]);
  if (!conn.rowCount) {
    await failJob(c, job, new CrmError('AUTH', 'ulanish topilmadi'), now, []);
    return { jobId: job.id, status: 'failed' };
  }
  const creds = JSON.parse(decryptSecret(Buffer.from(conn.rows[0].credentials_enc))) as Record<string, string>;
  const secrets = Object.values(creds);
  try {
    const adapter = resolve(conn.rows[0].crm_type as string);
    const op = job.op as CrmOp;
    if (!adapter.supports(op)) throw new CrmError('NOT_SUPPORTED', `${adapter.type}: ${op} qo'llab-quvvatlanmaydi`);
    if (op === 'test_connection') await adapter.testConnection(creds);
    else if (op === 'pull_products') await adapter.pullProducts(creds);
    else if (op === 'pull_stock') await adapter.pullStock(creds);
    else if (op === 'pull_prices') await adapter.pullPrices(creds);
    else if (op === 'pull_orders') await adapter.pullOrders(creds);
    else if (op === 'pull_customers') await adapter.pullCustomers(creds);
    else if (op === 'push_order') await adapter.pushOrder(creds, job.payload, `job:${job.id}`);
    else if (op === 'push_order_status') await adapter.pushOrderStatus(creds, job.payload, `job:${job.id}`);
    await completeJob(c, job, now);
    return { jobId: job.id, status: 'done' };
  } catch (err) {
    const r = await failJob(c, job, err, now, secrets);
    return { jobId: job.id, status: r.willRetry ? 'retry' : 'failed' };
  }
}
