// Kirish: Telegram initData → sessiya tokeni. Har so'rovda sessiya, status va favqulodda bloklash tekshiriladi.
import type { FastifyRequest } from 'fastify';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError } from './errors.js';
import { newToken, sha256Hex } from './crypto.js';
import type { Auth } from './policy.js';
import { verifyInitData } from './telegram.js';

export async function loginWithTelegram(
  pool: Pool,
  initData: string,
  botToken: string,
  maxAgeSec: number,
  ttlHours: number,
): Promise<{ token: string; userId: number }> {
  const tg = verifyInitData(initData, botToken, maxAgeSec);

  const token = newToken();
  const sessionId = await withActor(pool, null, async (c) => {
    const u = await c.query(
      `INSERT INTO users (telegram_id, full_name, status)
       VALUES ($1, $2, 'active')
       ON CONFLICT (telegram_id) DO UPDATE SET full_name = COALESCE(users.full_name, EXCLUDED.full_name)
       RETURNING id, status`,
      [tg.telegramId, [tg.firstName, tg.lastName].filter(Boolean).join(' ') || null],
    );
    const user = u.rows[0];
    if (user.status !== 'active') throw new HttpError(403, 'akkaunt faol emas');

    const s = await c.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at, auth_method, last_seen_at)
       VALUES ($1, $2, now() + make_interval(hours => $3), 'telegram', now())
       RETURNING id`,
      [user.id, sha256Hex(token), ttlHours],
    );
    await withActorAudit(c, user.id, s.rows[0].id);
    return s.rows[0].id as string;
  });

  const userRow = await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg.telegramId]);
  void sessionId;
  return { token, userId: userRow.rows[0].id };
}

async function withActorAudit(c: import('./db.js').Client, userId: number, sessionId: string) {
  await c.query("SELECT set_config('app.actor_id', $1, true)", [String(userId)]);
  await audit(c, { action: 'auth.login', objectType: 'user', objectId: String(userId), success: true, sessionId });
}

export async function authenticate(pool: Pool, req: FastifyRequest): Promise<Auth> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'token yo\'q');
  const hash = sha256Hex(header.slice(7));

  const r = await pool.query(
    `SELECT s.id AS session_id, s.user_id, u.status, u.is_super_admin,
            s.auth_method, s.mfa_verified_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [hash],
  );
  if (!r.rowCount) throw new HttpError(401, 'sessiya yaroqsiz');
  const row = r.rows[0];
  if (row.status !== 'active') throw new HttpError(403, 'akkaunt faol emas');

  const lock = await pool.query("SELECT (value->>'enabled')::boolean AS enabled FROM system_settings WHERE key = 'emergency_lock'");
  if (lock.rows[0]?.enabled && !row.is_super_admin) {
    throw new HttpError(503, 'tizim favqulodda bloklangan');
  }

  return {
    userId: Number(row.user_id),
    sessionId: row.session_id,
    isSuperAdmin: Boolean(row.is_super_admin),
    mfaVerified: row.auth_method === 'mfa_totp' && row.mfa_verified_at !== null,
  };
}
