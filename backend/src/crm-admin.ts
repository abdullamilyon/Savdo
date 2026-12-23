// Super Admin CRM API (audit §3.1: "Super Admin kabinetida CRM holat paneli"). Hammasi requireSaMfa bilan.
// Kredensiallar hech qachon javobga chiqmaydi.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { requireSaMfa, type Auth } from './policy.js';
import { withActor, type Pool } from './db.js';
import { audit } from './audit.js';
import { HttpError, idOf } from './errors.js';
import { decideProposal } from './crm/proposals.js';
import { schedulePolls } from './crm/scheduler.js';

export function registerCrmAdminRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);
  const sa = (auth: Auth) => requireSaMfa(auth);
  const pid = (req: FastifyRequest) => idOf((req.params as Record<string, string>).id);

  app.get('/admin/crm/connections', async (req) => {
    const auth = await who(req);
    sa(auth);
    const r = await pool.query(
      `SELECT id, company_id, store_id, crm_type, status, last_sync_at, last_error_code
         FROM crm_connections ORDER BY id DESC LIMIT 200`,
    );
    return { connections: r.rows };
  });

  app.get('/admin/crm/jobs', async (req) => {
    const auth = await who(req);
    sa(auth);
    const q = z.object({ status: z.enum(['queued', 'running', 'done', 'failed']).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT id, connection_id, op, status, attempts, max_attempts, run_after, last_error, updated_at
         FROM crm_sync_jobs ${q.status ? 'WHERE status = $1' : ''} ORDER BY id DESC LIMIT 200`,
      q.status ? [q.status] : [],
    );
    return { jobs: r.rows };
  });

  app.get('/admin/crm/proposals', async (req) => {
    const auth = await who(req);
    sa(auth);
    const r = await pool.query(
      `SELECT id, connection_id, external_id, name, status, created_at, decided_at
         FROM crm_product_proposals WHERE status = 'pending' ORDER BY id LIMIT 200`,
    );
    return { proposals: r.rows };
  });

  app.post('/admin/crm/proposals/:id/decide', async (req) => {
    const auth = await who(req);
    sa(auth);
    const body = z.object({ approve: z.boolean() }).parse(req.body);
    const id = pid(req);
    await withActor(pool, auth.userId, async (c) => {
      try {
        await decideProposal(c, id, body.approve, auth.userId, true);
      } catch (e) {
        throw new HttpError(409, (e as Error).message);
      }
      await audit(c, { action: 'crm.proposal.decide', objectType: 'crm_proposal', objectId: String(id), newValue: { approve: body.approve }, success: true, sessionId: null });
    });
    return { ok: true };
  });

  // Muvaffaqiyatsiz job ni qayta navbatga (urinishlar nolga)
  app.post('/admin/crm/jobs/:id/retry', async (req) => {
    const auth = await who(req);
    sa(auth);
    const id = pid(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE crm_sync_jobs SET status = 'queued', attempts = 0, run_after = now(), updated_at = now()
          WHERE id = $1 AND status = 'failed' RETURNING id`,
        [id],
      );
      if (!r.rowCount) throw new HttpError(404, 'job topilmadi yoki failed emas');
      await audit(c, { action: 'crm.job.retry', objectType: 'crm_job', objectId: String(id), success: true, sessionId: null });
    });
    return { ok: true };
  });

  // Qo'lda poll (bucket ichida takror yaratilmaydi)
  app.post('/admin/crm/poll', async (req) => {
    const auth = await who(req);
    sa(auth);
    const created = await withActor(pool, auth.userId, (c) => schedulePolls(c, new Date()));
    return { created };
  });
}
