// To'lov va moliya (§25). Qoidalar:
// - Naqd/karta: xodim qayd etadi, darhol 'paid' (pul qo'lda qabul qilingan).
// - Onlayn: faqat imzolangan webhook orqali tasdiqlanadi. Provayder ulanmagan bo'lsa — 503, hech narsa "ishlaganday" ko'rsatilmaydi.
// - Qisman to'lov: bir nechta yozuv; jami to'langandan oshiq to'lov rad.
// - Qaytarish: to'langan summadan oshmaydi. Moliyaviy daftar faqat qo'shiladi.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, type Auth } from './policy.js';

type Q = { query: Pool['query'] };
const money = (n: number) => Math.round(n * 100) / 100;
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

// Kanonik JSON (kalitlar tartiblangan): imzo ikki tomonda bir xil hisoblanadi
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function signPayload(body: unknown, secret: string): string {
  return createHmac('sha256', secret).update(canonicalJson(body)).digest('hex');
}

// 016: eski nonce lar (2 kundan) tozalanadi. Webhook handler va cron (scripts) chaqiradi.
export async function pruneWebhookNonces(c: Q, olderThanHours = 48): Promise<number> {
  const r = await c.query(`DELETE FROM payment_webhook_nonces WHERE created_at < now() - make_interval(hours => $1)`, [olderThanHours]);
  return r.rowCount ?? 0;
}

// Webhook imzosi (016): HMAC-SHA256("<timestamp>.<kanonik JSON>"). Vaqt imzoga kiradi: eski/kelajak xabar rad etiladi.
export const WEBHOOK_WINDOW_SEC = 300;
export function signWebhook(body: unknown, secret: string, timestampSec: number): string {
  return createHmac('sha256', secret).update(`${timestampSec}.${canonicalJson(body)}`).digest('hex');
}

function sigValid(body: unknown, header: string | undefined, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = Buffer.from(signPayload(body, secret));
  const got = Buffer.from(header);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

function sigValidTs(body: unknown, header: string | undefined, secret: string, ts: number): boolean {
  if (!header || !secret) return false;
  const expected = Buffer.from(signWebhook(body, secret, ts));
  const got = Buffer.from(header);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function orderPaymentState(c: Q, orderId: number) {
  const o = await c.query('SELECT total_amount, status FROM orders WHERE id = $1', [orderId]);
  const p = await c.query(
    `SELECT coalesce(sum(amount) FILTER (WHERE status IN ('paid','refunded')), 0) AS paid FROM payments WHERE order_id = $1`,
    [orderId],
  );
  const r = await c.query(
    `SELECT coalesce(sum(rf.amount), 0) AS refunded FROM refunds rf JOIN payments pm ON pm.id = rf.payment_id WHERE pm.order_id = $1`,
    [orderId],
  );
  const total = Number(o.rows[0].total_amount);
  const paid = Number(p.rows[0].paid);
  const refunded = Number(r.rows[0].refunded);
  const net = money(paid - refunded);
  let status: 'unpaid' | 'partial' | 'paid' | 'refunded';
  if (net <= 0 && paid > 0) status = 'refunded';
  else if (net >= total && total > 0) status = 'paid';
  else if (net > 0) status = 'partial';
  else status = 'unpaid';
  return { total, paid: money(paid), refunded: money(refunded), net, due: money(Math.max(0, total - net)), status, orderStatus: o.rows[0].status };
}

async function ledgerSale(c: Q, orderId: number, paymentId: number, amount: number): Promise<void> {
  await c.query(
    `INSERT INTO finance_ledger (company_id, store_id, kind, amount, order_id, payment_id)
     SELECT s.company_id, s.id, 'sale', $2, o.id, $3 FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
    [orderId, amount, paymentId],
  );
}

async function lockOrderForStore(c: Q, orderId: number, storeId: number) {
  const o = await c.query('SELECT status FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE', [orderId, storeId]);
  if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
  if (['cancelled', 'rejected'].includes(o.rows[0].status)) throw new HttpError(409, 'bekor qilingan/rad etilgan buyurtmaga to\'lov yo\'q');
}

export function registerPaymentRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  app.get('/stores/:id/orders/:oid/payments', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const oid = pid(req, 'oid');
    await requireCan(pool, auth, 'payment.manage', { storeId });
    const st = await orderPaymentState(pool, oid);
    const ps = await pool.query(
      `SELECT id, provider, method, amount, status, external_id, paid_at, created_at FROM payments WHERE order_id = $1 ORDER BY id`,
      [oid],
    );
    return { ...st, payments: ps.rows };
  });

  // Naqd yoki karta: xodim qabul qilganini qayd etadi (qisman mumkin, ortiqcha emas)
  app.post('/stores/:id/orders/:oid/payments', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const oid = pid(req, 'oid');
    await requireCan(pool, auth, 'payment.manage', { storeId });
    const body = z.object({
      method: z.enum(['cash', 'card']),
      amount: z.number().positive().max(1_000_000_000),
    }).parse(req.body);
    return withActor(pool, auth.userId, async (c) => {
      await lockOrderForStore(c, oid, storeId);
      const st = await orderPaymentState(c, oid);
      if (body.amount > st.due + 0.001) throw new HttpError(409, `ortiqcha to'lov: qolgan summa ${st.due}`);
      const amount = money(body.amount);
      const p = await c.query(
        `INSERT INTO payments (order_id, provider, method, amount, status, paid_at) VALUES ($1, 'manual', $2, $3, 'paid', now()) RETURNING id`,
        [oid, body.method, amount],
      );
      await ledgerSale(c, oid, Number(p.rows[0].id), amount);
      await audit(c, { action: 'payment.record', objectType: 'order', objectId: String(oid), newValue: { method: body.method, amount, paymentId: Number(p.rows[0].id) }, success: true, sessionId: auth.sessionId });
      return { paymentId: Number(p.rows[0].id), ...(await orderPaymentState(c, oid)) };
    });
  });

  // Qaytarish: to'langan summadan oshmaydi, sabab majburiy
  app.post('/stores/:id/payments/:pid/refund', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const paymentId = pid(req, 'pid');
    await requireCan(pool, auth, 'payment.manage', { storeId });
    const body = z.object({ amount: z.number().positive().max(1_000_000_000), reason: z.string().trim().min(3).max(300) }).parse(req.body);
    const amount = money(body.amount);
    return withActor(pool, auth.userId, async (c) => {
      const p = await c.query(
        `SELECT pm.id, pm.order_id, pm.amount, pm.status, pm.provider FROM payments pm JOIN orders o ON o.id = pm.order_id
          WHERE pm.id = $1 AND o.store_id = $2 FOR UPDATE OF pm`,
        [paymentId, storeId],
      );
      if (!p.rowCount) throw new HttpError(404, 'to\'lov topilmadi');
      if (p.rows[0].status !== 'paid' && p.rows[0].status !== 'refunded') throw new HttpError(409, 'faqat to\'langan to\'lovni qaytarish mumkin');
      // Onlayn pulni provayder orqali qaytaradi; provayder integratsiyasi yo'q bo'lsa, faqat daftarga yozish yolg'on bo'lardi
      if (p.rows[0].provider === 'online') throw new HttpError(409, 'onlayn to\'lovni qaytarish provayder integratsiyasini talab qiladi');
      const done = await c.query('SELECT coalesce(sum(amount), 0) AS s FROM refunds WHERE payment_id = $1', [paymentId]);
      const refundable = money(Number(p.rows[0].amount) - Number(done.rows[0].s));
      if (amount > refundable + 0.001) throw new HttpError(409, `qaytarish chegarasi: ${refundable}`);
      const r = await c.query(
        'INSERT INTO refunds (payment_id, amount, reason, actor_id) VALUES ($1, $2, $3, $4) RETURNING id',
        [paymentId, amount, body.reason, auth.userId],
      );
      const refundId = Number(r.rows[0].id);
      await c.query(
        `INSERT INTO finance_ledger (company_id, store_id, kind, amount, order_id, payment_id, refund_id)
         SELECT s.company_id, s.id, 'refund', $2, o.id, $3, $4 FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
        [p.rows[0].order_id, -amount, paymentId, refundId],
      );
      if (refundable - amount <= 0.001) await c.query("UPDATE payments SET status = 'refunded' WHERE id = $1", [paymentId]);
      await audit(c, { action: 'payment.refund', objectType: 'payment', objectId: String(paymentId), newValue: { amount, reason: body.reason }, success: true, sessionId: auth.sessionId });
      return { refundId, ...(await orderPaymentState(c, Number(p.rows[0].order_id))) };
    });
  });

  // Onlayn to'lov: provayder ulanmagan bo'lsa aniq rad (yolg'on ishlash yo'q)
  app.post('/me/orders/:id/payments', async (req) => {
    const auth = await who(req);
    const oid = pid(req);
    const body = z.object({ method: z.literal('online') }).parse(req.body);
    if (!process.env.PAYMENT_WEBHOOK_SECRET) throw new HttpError(503, 'onlayn to\'lov provayderi ulanmagan');
    return withActor(pool, auth.userId, async (c) => {
      const o = await c.query('SELECT status FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE', [oid, auth.userId]);
      if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
      if (['cancelled', 'rejected'].includes(o.rows[0].status)) throw new HttpError(409, 'bu buyurtma uchun to\'lov yo\'q');
      const st = await orderPaymentState(c, oid);
      if (st.due <= 0) throw new HttpError(409, 'buyurtma to\'liq to\'langan');
      const p = await c.query(
        `INSERT INTO payments (order_id, provider, method, amount, status) VALUES ($1, 'online', 'online', $2, 'pending') RETURNING id`,
        [oid, st.due],
      );
      return { paymentId: Number(p.rows[0].id), amount: st.due, status: 'pending' };
    });
  });

  // Provayder webhook (umumiy shartnoma). Imzo: X-Payment-Signature = HMAC-SHA256(kanonik JSON, secret).
  app.post('/payments/webhook', async (req, reply) => {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? '';
    if (!secret) return reply.code(503).send({ error: 'onlayn to\'lov provayderi ulanmagan' });
    const header = req.headers['x-payment-signature'] as string | undefined;
    const tsHeader = req.headers['x-payment-timestamp'] as string | undefined;
    const ts = tsHeader && /^\d{1,12}$/.test(tsHeader) ? Number(tsHeader) : NaN;
    if (!Number.isFinite(ts)) return reply.code(401).send({ error: 'vaqt belgisi yo\'q' });
    if (Math.abs(Math.floor(Date.now() / 1000) - ts) > WEBHOOK_WINDOW_SEC) return reply.code(401).send({ error: 'vaqt oynasidan tashqari' });
    if (!sigValidTs(req.body, header, secret, ts)) return reply.code(401).send({ error: 'imzo noto\'g\'ri' });
    const ev = z.object({
      paymentId: z.number().int().positive(),
      externalId: z.string().trim().min(1).max(100),
      amount: z.number().positive(),
      status: z.enum(['paid', 'failed']),
      nonce: z.string().min(8).max(100),
    }).parse(req.body);
    const out = await withActor(pool, null, async (c) => {
      // replay: har nonce bir marta. Tranzaksiya qaytsa nonce ham qaytadi (qayta urinish ishlaydi).
      await pruneWebhookNonces(c);
      const n = await c.query(`INSERT INTO payment_webhook_nonces (nonce) VALUES ($1) ON CONFLICT (nonce) DO NOTHING RETURNING nonce`, [ev.nonce]);
      if (!n.rowCount) throw new HttpError(409, 'takroriy nonce (replay)');
      const p = await c.query(
        `SELECT pm.id, pm.order_id, pm.amount, pm.status, o.store_id FROM payments pm JOIN orders o ON o.id = pm.order_id
          WHERE pm.id = $1 FOR UPDATE OF pm`,
        [ev.paymentId],
      );
      if (!p.rowCount) throw new HttpError(404, 'to\'lov topilmadi');
      const row = p.rows[0];
      if (row.status !== 'pending') {
        if (row.status === ev.status) return { duplicate: true };
        throw new HttpError(409, 'to\'lov holati allaqachon belgilangan');
      }
      if (money(Number(row.amount)) !== money(ev.amount)) {
        // Ogohlantirish tranzaksiya qaytganda ham saqlanishi shart: tashqarida yoziladi (quyida)
        return { mismatch: { expected: row.amount, got: ev.amount } };
      }
      try {
        await c.query(
          `UPDATE payments SET status = $2, external_id = $3, paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE NULL END WHERE id = $1`,
          [ev.paymentId, ev.status, ev.externalId],
        );
      } catch (err) {
        // external_id global unique (015): boshqa to'lovga biriktirilgan provayder ID
        if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'external_id boshqa to\'lovga biriktirilgan');
        throw err;
      }
      if (ev.status === 'paid') await ledgerSale(c, Number(row.order_id), ev.paymentId, money(ev.amount));
      await audit(c, { action: 'payment.webhook', objectType: 'payment', objectId: String(ev.paymentId), newValue: { status: ev.status, externalId: ev.externalId }, success: true, sessionId: null });
      return { duplicate: false };
    });
    if ('mismatch' in out && out.mismatch) {
      await pool.query(
        `INSERT INTO security_alerts (kind, severity, payload) VALUES ('payment_amount_mismatch', 'critical', $1::jsonb)`,
        [JSON.stringify({ paymentId: ev.paymentId, expected: out.mismatch.expected, got: out.mismatch.got })],
      );
      throw new HttpError(409, 'summa mos kelmadi');
    }
    return reply.code(200).send({ ok: true, duplicate: out.duplicate });
  });

  app.get('/me/orders/:id/payments', async (req) => {
    const auth = await who(req);
    const oid = pid(req);
    const o = await pool.query('SELECT 1 FROM orders WHERE id = $1 AND user_id = $2', [oid, auth.userId]);
    if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
    return orderPaymentState(pool, oid);
  });

  // Do'kon moliyasi: daftar qoldig'i (faqat qo'shiladi, shuning uchun ishonchli)
  app.get('/stores/:id/ledger', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    await requireCan(pool, auth, 'report.view', { storeId });
    const b = await pool.query('SELECT coalesce(sum(amount), 0) AS balance FROM finance_ledger WHERE store_id = $1', [storeId]);
    const e = await pool.query(
      `SELECT id, kind, amount, order_id, payment_id, refund_id, created_at FROM finance_ledger WHERE store_id = $1 ORDER BY id DESC LIMIT 100`,
      [storeId],
    );
    return { balance: money(Number(b.rows[0].balance)), entries: e.rows };
  });

  // Firma moliyasi: har do'kon alohida (§25: hisoblar alohida)
  app.get('/companies/:id/ledger', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    await requireCan(pool, auth, 'report.view', { companyId });
    const r = await pool.query(
      `SELECT s.id AS store_id, s.name, coalesce(sum(l.amount), 0) AS balance
         FROM stores s LEFT JOIN finance_ledger l ON l.store_id = s.id
        WHERE s.company_id = $1 AND s.status <> 'deleted' GROUP BY s.id, s.name ORDER BY s.id`,
      [companyId],
    );
    return { stores: r.rows.map((x) => ({ ...x, balance: money(Number(x.balance)) })) };
  });
}
