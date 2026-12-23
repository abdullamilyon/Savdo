// Umumiy test yordamchisi: Super Admin mustaqil parol + TOTP bilan kiradi (§17)
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { encryptSecret, hashPassword } from '../src/crypto.js';
import type { Pool } from '../src/db.js';
import { base32Encode, currentStep, newTotpSecret, totpAt } from '../src/totp.js';

export const SA_PASSWORD = 'Sa-test-parol-1';
export const SA_SECRET = newTotpSecret();
export const SA_UA = 'savdo-test-sa-device';

export async function provisionSa(pool: Pool, telegramId: number): Promise<void> {
  process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
  await pool.query('UPDATE users SET password_hash = $1, totp_secret_enc = $2 WHERE telegram_id = $3',
    [await hashPassword(SA_PASSWORD), encryptSecret(base32Encode(SA_SECRET)), telegramId]);
}

export async function saMfaLogin(app: FastifyInstance, pool: Pool, telegramId: number): Promise<string> {
  await pool.query('UPDATE users SET totp_last_step = NULL WHERE telegram_id = $1', [telegramId]);
  const p = await app.inject({ method: 'POST', url: '/admin/auth/password', payload: { telegramId, password: SA_PASSWORD }, headers: { 'user-agent': SA_UA } });
  if (p.statusCode !== 200) throw new Error(`SA password: ${p.body}`);
  const t = await app.inject({ method: 'POST', url: '/admin/auth/totp', payload: { challenge: p.json().challenge, code: totpAt(SA_SECRET, currentStep()) }, headers: { 'user-agent': SA_UA } });
  if (t.statusCode !== 200) throw new Error(`SA totp: ${t.body}`);
  return t.json().token;
}
