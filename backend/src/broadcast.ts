// Super Admin xabar yuborish (§28). Qabul qiluvchilar soni yuborishdan oldin ko'rsatiladi va tasdiqlanadi.
// Yuborish fonda: worker har partiyada Telegram Bot API orqali yuboradi. "O'qildi" — tasdiqlash tugmasi bosilganda.
import { randomBytes, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { requireAdminPerm } from './admin-cabinet.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';

type Q = { query: Pool['query'] };
export const AUDIENCE_TYPES = ['all_users', 'all_companies', 'all_stores', 'companies', 'stores', 'users', 'helpers'] as const;
export const KINDS = ['text', 'image', 'important', 'promo', 'technical'] as const;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

const audienceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all_users') }),
  z.object({ type: z.literal('all_companies') }),
  z.object({ type: z.literal('all_stores') }),
  z.object({ type: z.literal('companies'), ids: z.array(z.number().int().positive()).min(1).max(500) }),
  z.object({ type: z.literal('stores'), ids: z.array(z.number().int().positive()).min(1).max(500) }),
  z.object({ type: z.literal('users'), telegramIds: z.array(z.number().int().positive()).min(1).max(500) }),
  z.object({ type: z.literal('helpers') }),
]);
export type Audience = z.infer<typeof audienceSchema>;

// Qabul qiluvchilar: takrorsiz foydalanuvchilar (telegram_id bor, faol)
export async function resolveAudience(c: Q, a: Audience): Promise<{ userId: number; telegramId: number }[]> {
  let sql: string;
  let params: unknown[] = [];
  switch (a.type) {
    case 'all_users':
      sql = `SELECT id, telegram_id FROM users WHERE status = 'active' AND telegram_id IS NOT NULL`; break;
    case 'all_companies':
      sql = `SELECT DISTINCT u.id, u.telegram_id FROM companies co JOIN users u ON u.id = co.owner_id
              WHERE co.status = 'active' AND u.status = 'active' AND u.telegram_id IS NOT NULL`; break;
    case 'all_stores':
      sql = `SELECT DISTINCT u.id, u.telegram_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.code = 'store_owner'
               JOIN stores s ON s.id = ur.scope_id AND ur.scope_type = 'store' JOIN users u ON u.id = ur.user_id
              WHERE s.status = 'active' AND u.status = 'active' AND u.telegram_id IS NOT NULL`; break;
    case 'companies':
      sql = `SELECT DISTINCT u.id, u.telegram_id FROM companies co JOIN users u ON u.id = co.owner_id
              WHERE co.id = ANY($1::bigint[]) AND co.status = 'active' AND u.status = 'active' AND u.telegram_id IS NOT NULL`;
      params = [a.ids]; break;
    case 'stores':
      sql = `SELECT DISTINCT u.id, u.telegram_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.code = 'store_owner'
               JOIN stores s ON s.id = ur.scope_id AND ur.scope_type = 'store' JOIN users u ON u.id = ur.user_id
              WHERE s.id = ANY($1::bigint[]) AND s.status = 'active' AND u.status = 'active' AND u.telegram_id IS NOT NULL`;
      params = [a.ids]; break;
    case 'users':
      sql = `SELECT id, telegram_id FROM users WHERE telegram_id = ANY($1::bigint[]) AND status = 'active'`;
      params = [a.telegramIds]; break;
    case 'helpers':
      sql = `SELECT u.id, u.telegram_id FROM super_admin_helpers h JOIN users u ON u.id = h.user_id
              WHERE h.is_active AND u.status = 'active' AND u.telegram_id IS NOT NULL`; break;
  }
  const r = await c.query(sql, params);
  return r.rows.map((x) => ({ userId: Number(x.id), telegramId: Number(x.telegram_id) }));
}

// Xabar matni: tur sarlavhasi bilan. Telegram: rasm sarlavhasi 1024 belgi bilan chegaralangan.
export function composeText(kind: string, title: string | null, body: string): string {
  const prefix = { text: '', image: '', important: '❗ Muhim e\'lon', promo: '🎁 Aksiya va chegirma', technical: '⚠️ Texnik ogohlantirish' }[kind] ?? '';
  return [prefix, title ?? '', body].filter((x) => x && x.length).join('\n\n');
}

function ackUrl(publicBase: string, token: string): string {
  return `${publicBase.replace(/\/+$/, '')}/broadcast-ack/${token}`;
}

// Partiya: queued qatorlarni olib yuboradi. 403 → failed. 429 → to'xtaydi, qatorlar queued qoladi.
export async function processBroadcastBatch(
  pool: Pool,
  opts: { token: string; publicBase: string; batch?: number; fetchImpl?: typeof fetch },
): Promise<{ sent: number; failed: number; rateLimited: boolean }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const batch = opts.batch ?? 25;
  const rows = await pool.query(
    `SELECT r.id, r.telegram_id, b.kind, b.title, b.body, b.image_url
       FROM broadcast_recipients r JOIN broadcasts b ON b.id = r.broadcast_id
      WHERE r.status = 'queued' AND b.status = 'sending'
      ORDER BY r.id LIMIT $1`,
    [batch],
  );
  let sent = 0;
  let failed = 0;
  let rateLimited = false;
  for (const row of rows.rows) {
    const ack = randomBytes(24).toString('base64url');
    await pool.query('UPDATE broadcast_recipients SET ack_hash = $2 WHERE id = $1', [row.id, sha(ack)]);
    const text = composeText(row.kind, row.title, row.body);
    const markup = { inline_keyboard: [[{ text: 'Tasdiqlayman ✓', url: ackUrl(opts.publicBase, ack) }]] };
    const isPhoto = row.kind === 'image' && row.image_url;
    const method = isPhoto ? 'sendPhoto' : 'sendMessage';
    const payload = isPhoto
      ? { chat_id: Number(row.telegram_id), photo: row.image_url, caption: text.slice(0, 1024), reply_markup: markup }
      : { chat_id: Number(row.telegram_id), text: text.slice(0, 4096), reply_markup: markup };
    let res: Response | null = null;
    try {
      res = await fetchImpl(`https://api.telegram.org/bot${opts.token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      });
    } catch {
      await pool.query(`UPDATE broadcast_recipients SET status = 'failed', error = 'tarmoq xatosi' WHERE id = $1`, [row.id]);
      failed += 1;
      continue;
    }
    if (res.status === 429) { rateLimited = true; break; }
    if (res.ok) {
      await pool.query(`UPDATE broadcast_recipients SET status = 'sent', sent_at = now() WHERE id = $1`, [row.id]);
      sent += 1;
    } else {
      const reason = res.status === 403 ? 'bot bloklangan yoki yozish taqiqlangan' : `Telegram HTTP ${res.status}`;
      await pool.query(`UPDATE broadcast_recipients SET status = 'failed', error = $2 WHERE id = $1`, [row.id, reason]);
      failed += 1;
    }
  }
  // Tugagan xabarlarni yopish
  await pool.query(
    `UPDATE broadcasts b SET status = 'done', sent_at = now()
      WHERE b.status = 'sending' AND NOT EXISTS (SELECT 1 FROM broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status = 'queued')`,
  );
  return { sent, failed, rateLimited };
}

// Fon worker: BROADCAST_BOT_TOKEN va PUBLIC_API_URL bo'lsa ishga tushadi
export function startBroadcastWorker(pool: Pool, token: string, publicBase: string, intervalMs = 1500): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await processBroadcastBatch(pool, { token, publicBase }); }
    catch (err) { console.error('broadcast worker:', (err as Error).message); }
    finally { busy = false; }
  }, intervalMs);
  return () => clearInterval(timer);
}

export function registerBroadcastRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  app.post('/admin/broadcasts/preview', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'message.send');
    const a = audienceSchema.parse((req.body as { audience?: unknown })?.audience);
    const list = await resolveAudience(pool, a);
    return { count: list.length };
  });

  app.post('/admin/broadcasts', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'message.send');
    const body = z.object({
      kind: z.enum(KINDS),
      title: z.string().trim().max(120).optional(),
      body: z.string().trim().min(1).max(3500),
      imageUrl: z.string().max(2000).regex(/^https:\/\/\S+$/).optional(),
      audience: audienceSchema,
    }).superRefine((v, ctx) => {
      if (v.kind === 'image' && !v.imageUrl) ctx.addIssue({ code: 'custom', message: 'rasmli xabar uchun rasm URL kerak' });
      if (v.kind === 'image' && v.body.length > 1024) ctx.addIssue({ code: 'custom', message: 'rasm izohi 1024 belgidan oshmasin' });
    }).parse(req.body);

    return withActor(pool, auth.userId, async (c) => {
      const list = await resolveAudience(c, body.audience);
      if (!list.length) throw new HttpError(409, 'qabul qiluvchilar yo\'q');
      const b = await c.query(
        `INSERT INTO broadcasts (kind, title, body, image_url, audience_type, audience_detail, recipient_count, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) RETURNING id`,
        [body.kind, body.title ?? null, body.body, body.imageUrl ?? null, body.audience.type,
         JSON.stringify(body.audience), list.length, auth.userId],
      );
      const id = Number(b.rows[0].id);
      for (const r of list) {
        await c.query('INSERT INTO broadcast_recipients (broadcast_id, user_id, telegram_id) VALUES ($1, $2, $3)', [id, r.userId, r.telegramId]);
      }
      await audit(c, { action: 'broadcast.create', objectType: 'broadcast', objectId: String(id), newValue: { kind: body.kind, audience: body.audience.type, count: list.length }, success: true, sessionId: auth.sessionId });
      return { id, recipientCount: list.length };
    });
  });

  // Yuborish faqat aniq tasdiqlangan soni bilan (tasodifiy ommaviy yuborish oldini olish)
  app.post('/admin/broadcasts/:id/send', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'message.send');
    const id = pid(req);
    const body = z.object({ confirmCount: z.number().int().min(1) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const b = await c.query('SELECT status, recipient_count FROM broadcasts WHERE id = $1 FOR UPDATE', [id]);
      if (!b.rowCount) throw new HttpError(404, 'xabar topilmadi');
      if (b.rows[0].status !== 'draft') throw new HttpError(409, 'xabar allaqachon yuborilgan');
      if (body.confirmCount !== Number(b.rows[0].recipient_count)) throw new HttpError(409, `tasdiqlangan soni (${body.confirmCount}) mos emas: ${b.rows[0].recipient_count}`);
      await c.query(`UPDATE broadcasts SET status = 'sending' WHERE id = $1`, [id]);
      await audit(c, { action: 'broadcast.send', objectType: 'broadcast', objectId: String(id), newValue: { count: body.confirmCount }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.get('/admin/broadcasts', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'message.send');
    const r = await pool.query(
      `SELECT b.id, b.kind, b.title, b.audience_type, b.recipient_count, b.status, b.created_at, b.sent_at,
              count(r.id) FILTER (WHERE r.status = 'sent') AS sent,
              count(r.id) FILTER (WHERE r.status = 'failed') AS failed,
              count(r.id) FILTER (WHERE r.read_at IS NOT NULL) AS read
         FROM broadcasts b LEFT JOIN broadcast_recipients r ON r.broadcast_id = b.id
        GROUP BY b.id ORDER BY b.id DESC LIMIT 100`,
    );
    return { broadcasts: r.rows };
  });

  // Tasdiqlash tugmasi: foydalanuvchi bosadi → o'qildi. Token bir martalik emas, lekin faqat shu qabul qiluvchiga tegishli.
  app.get('/broadcast-ack/:token', async (req, reply) => {
    const token = String((req.params as { token: string }).token);
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return reply.code(404).type('text/plain').send('topilmadi');
    await pool.query('UPDATE broadcast_recipients SET read_at = coalesce(read_at, now()) WHERE ack_hash = $1', [sha(token)]);
    return reply.type('text/html; charset=utf-8').send('<meta charset="utf-8"><p>Rahmat, tasdiqlandi.</p>');
  });
}
