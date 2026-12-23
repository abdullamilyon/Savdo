// Super Admin mustaqil kirishi (§4, §12, §13, §17): telegram_id + parol → yangi qurilma tekshiruvi → TOTP.
// Parol bosqichidan keyingi token (challenge) hech qanday route'ni ochmaydi: u sessions jadvalida emas.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit } from './audit.js';
import { decryptSecret, newToken, sha256Hex, verifyPassword } from './crypto.js';
import { withActor, type Pool } from './db.js';
import { HttpError } from './errors.js';
import { authenticate } from './auth.js';
import { base32Decode, matchTotp } from './totp.js';

export const SA_MAX_FAILED = 5;
export const SA_LOCK_MIN = 15;
export const SA_CHALLENGE_MIN = 5;
export const SA_SESSION_HOURS = 4;

const generic = () => new HttpError(401, 'login yoki parol noto\'g\'ri');

function deviceHashOf(req: FastifyRequest): string {
  const ua = String(req.headers['user-agent'] ?? '');
  return createHash('sha256').update(ua).digest('hex');
}

async function assertNotRateLimited(pool: Pool, identifierHash: string): Promise<void> {
  const r = await pool.query(
    `SELECT count(*)::int AS n FROM login_attempts
      WHERE identifier_hash = $1 AND success = false AND created_at > now() - interval '15 minutes'`,
    [identifierHash],
  );
  if (r.rows[0].n >= SA_MAX_FAILED) throw new HttpError(429, 'juda ko\'p noto\'g\'ri urinish, keyinroq urinib ko\'ring');
}

export function registerSaAuthRoutes(app: FastifyInstance, pool: Pool, guardSa: (req: FastifyRequest) => void = () => {}): void {
  app.post('/admin/auth/password', async (req) => {
    guardSa(req);
    const body = z.object({
      telegramId: z.number().int().positive(),
      password: z.string().min(1).max(200),
    }).parse(req.body);
    const identifierHash = sha256Hex(String(body.telegramId));
    await assertNotRateLimited(pool, identifierHash);

    const u = await pool.query(
      `SELECT id, status, password_hash, locked_until, is_super_admin
         FROM users WHERE telegram_id = $1`,
      [body.telegramId],
    );
    const user = u.rows[0];
    const isLocked = user?.locked_until && new Date(user.locked_until) > new Date();

    const passOk = user?.is_super_admin && user.status === 'active' && !isLocked && user.password_hash
      ? await verifyPassword(body.password, user.password_hash)
      : false;

    if (!passOk) {
      await pool.query(
        'INSERT INTO login_attempts (user_id, identifier_hash, ip, channel, success) VALUES ($1, $2, $3, $4, false)',
        [user?.id ?? null, identifierHash, req.ip ?? null, 'password'],
      );
      if (user?.is_super_admin) {
        await pool.query(
          `UPDATE users SET failed_login_count = failed_login_count + 1,
                  locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
            WHERE id = $1`,
          [user.id, SA_MAX_FAILED, SA_LOCK_MIN],
        );
      }
      throw generic();
    }

    const userId = Number(user.id);
    const dev = deviceHashOf(req);

    // Birinchi kirishda qurilma avtomatik tasdiqlanadi (bootstrap); keyingi yangi qurilma — boshqa SA tasdig'i kerak
    const approved = await pool.query(
      'SELECT count(*)::int AS n FROM trusted_devices WHERE user_id = $1 AND approved_at IS NOT NULL AND revoked_at IS NULL',
      [userId],
    );
    const knownDev = await pool.query(
      `SELECT approved_at FROM trusted_devices WHERE user_id = $1 AND device_hash = $2 AND revoked_at IS NULL`,
      [userId, dev],
    );
    const isApproved = knownDev.rowCount && knownDev.rows[0].approved_at !== null;

    if (!isApproved) {
      if (approved.rows[0].n === 0) {
        await withActor(pool, userId, async (c) => {
          await c.query(
            `INSERT INTO trusted_devices (user_id, device_hash, label, approved_at)
             VALUES ($1, $2, 'birinchi qurilma', now())
             ON CONFLICT (user_id, device_hash) DO UPDATE SET approved_at = now(), revoked_at = NULL`,
            [userId, dev],
          );
          await audit(c, { action: 'sa.device.bootstrap', objectType: 'user', objectId: String(userId), success: true });
        });
      } else {
        await withActor(pool, userId, async (c) => {
          await c.query(
            `INSERT INTO trusted_devices (user_id, device_hash, label)
             VALUES ($1, $2, 'yangi qurilma') ON CONFLICT (user_id, device_hash) DO NOTHING`,
            [userId, dev],
          );
          await c.query(
            `INSERT INTO security_alerts (kind, severity, user_id, payload)
             VALUES ('sa_new_device', 'critical', $1, jsonb_build_object('ip', $2::text))`,
            [userId, req.ip ?? null],
          );
          await audit(c, { action: 'sa.login.new_device', objectType: 'user', objectId: String(userId), success: false });
        });
        throw new HttpError(403, 'yangi qurilma: boshqa Super Admin tasdiqlashi kerak');
      }
    }

    await pool.query(
      'INSERT INTO login_attempts (user_id, identifier_hash, ip, channel, success) VALUES ($1, $2, $3, $4, true)',
      [userId, identifierHash, req.ip ?? null, 'password'],
    );
    await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1', [userId]);

    const challenge = newToken();
    await pool.query(
      `INSERT INTO sa_login_challenges (user_id, token_hash, device_hash, ip, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [userId, sha256Hex(challenge), dev, req.ip ?? null, SA_CHALLENGE_MIN],
    );
    return { challenge, next: 'totp' };
  });

  app.post('/admin/auth/totp', async (req) => {
    guardSa(req);
    const body = z.object({
      challenge: z.string().min(20).max(200),
      code: z.string().regex(/^\d{6}$/),
    }).parse(req.body);

    const ch = await pool.query(
      `SELECT id, user_id, device_hash, ip FROM sa_login_challenges
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
      [sha256Hex(body.challenge)],
    );
    if (!ch.rowCount) throw generic();
    const { id: chId, user_id: userId, device_hash: dev, ip } = ch.rows[0];

    const u = await pool.query('SELECT telegram_id, totp_secret_enc, totp_last_step, locked_until FROM users WHERE id = $1', [userId]);
    const user = u.rows[0];
    if (!user.totp_secret_enc) throw new HttpError(403, 'TOTP sozlanmagan — favqulodda tiklash kerak');
    if (user.locked_until && new Date(user.locked_until) > new Date()) throw new HttpError(429, 'akkaunt vaqtincha bloklangan');

    const secret = base32Decode(decryptSecret(user.totp_secret_enc));
    const step = matchTotp(secret, body.code);
    if (step === null) {
      await pool.query(
        'INSERT INTO login_attempts (user_id, identifier_hash, ip, channel, success) VALUES ($1, $2, $3, $4, false)',
        [userId, sha256Hex(String(user.telegram_id)), ip, 'mfa_totp'],
      );
      await pool.query(
        `UPDATE users SET failed_login_count = failed_login_count + 1,
                locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
          WHERE id = $1`,
        [userId, SA_MAX_FAILED, SA_LOCK_MIN],
      );
      throw generic();
    }

    const token = newToken();
    return withActor(pool, userId, async (c) => {
      // Replay: bir qadamdagi kod faqat bir marta
      const replay = await c.query(
        `UPDATE users SET totp_last_step = $2
          WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id`,
        [userId, step],
      );
      if (!replay.rowCount) throw generic();

      const used = await c.query('UPDATE sa_login_challenges SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id', [chId]);
      if (!used.rowCount) throw generic();

      const s = await c.query(
        `INSERT INTO sessions (user_id, token_hash, device_hash, ip, expires_at, auth_method, mfa_verified_at,
                               is_admin_session, last_seen_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5), 'mfa_totp', now(), true, now())
         RETURNING id`,
        [userId, sha256Hex(token), dev, ip, SA_SESSION_HOURS],
      );
      await audit(c, { action: 'sa.login', objectType: 'user', objectId: String(userId), newValue: { method: 'password+totp' }, success: true, sessionId: s.rows[0].id });
      return { token, expiresInHours: SA_SESSION_HOURS };
    });
  });

  app.post('/admin/auth/logout', async (req) => {
    const auth = await authenticate(pool, req);
    await withActor(pool, auth.userId, async (c) => {
      await c.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [auth.sessionId]);
      await audit(c, { action: 'sa.logout', objectType: 'session', objectId: auth.sessionId, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
