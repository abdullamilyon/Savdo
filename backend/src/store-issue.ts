// Super Admin do'konga ikki ochiq parol beradi (§13.2): iste'molchi (public_customer) va kabinet (private_cabinet).
// Ikkalasi SA tomonidan yaratiladi (set_by = SA, DB trigger talabi), bir marta SA ga ko'rsatiladi,
// SA ularni do'kon egasiga beradi. Telegram'ga yuborilmaydi. Shundan keyin do'kon egasining o'z reveal'i yopiladi.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { generateStorePassword } from './store-approval.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireSaMfa, type Auth } from './policy.js';
import { setStorePassword } from './passwords.js';

export function registerStoreIssueRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  app.post('/admin/stores/:id/passwords/issue', async (req, reply) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const storeId = idOf((req.params as { id: string }).id);
    const out = await withActor(pool, auth.userId, async (c) => {
      const st = await c.query(
        `SELECT s.status, co.status AS company_status FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1 FOR UPDATE OF s`,
        [storeId],
      );
      if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      if (st.rows[0].status !== 'active' || st.rows[0].company_status !== 'active') throw new HttpError(409, 'do\'kon faol emas');
      const publicCustomer = generateStorePassword();
      const privateCabinet = generateStorePassword();
      await setStorePassword(c, storeId, 'public_customer', publicCustomer, auth.userId);
      await setStorePassword(c, storeId, 'private_cabinet', privateCabinet, auth.userId);
      // Do'kon egasining o'z reveal'i yopiladi: parollar SA orqali berildi
      await c.query('UPDATE store_password_reveals SET consumed_at = COALESCE(consumed_at, now()) WHERE store_id = $1', [storeId]);
      await audit(c, { action: 'store_password.issue', objectType: 'store', objectId: String(storeId), success: true, sessionId: auth.sessionId });
      return { publicCustomer, privateCabinet };
    });
    reply.header('cache-control', 'no-store');
    return out;
  });
}
