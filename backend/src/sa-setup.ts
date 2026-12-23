// Super Admin bir martalik sozlash: parol + TOTP sirini yaratadi. Mavjud sozlama qayta yozilmaydi.
// Ishlatish: SA_PASSWORD='...' npm run sa:setup -- <telegram_id>
// SA_PASSWORD muhit o'zgaruvchisi orqali beriladi — buyruq tarixiga yozilmasin.
import { hashPassword, encryptSecret } from './crypto.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { base32Encode, newTotpSecret, otpauthUri } from './totp.js';

const telegramId = Number(process.argv[2]);
const password = process.env.SA_PASSWORD ?? '';
if (!Number.isInteger(telegramId) || telegramId <= 0) throw new Error('telegram_id kerak: npm run sa:setup -- 123456');
if (password.length < 12) throw new Error('SA_PASSWORD kamida 12 belgi bo\'lishi kerak');

const pool = createPool(config.databaseUrl);
try {
  const u = await pool.query('SELECT id, is_super_admin, password_hash FROM users WHERE telegram_id = $1', [telegramId]);
  if (!u.rowCount || !u.rows[0].is_super_admin) throw new Error('bu telegram_id Super Admin emas');
  if (u.rows[0].password_hash) throw new Error('Super Admin sozlamasi allaqachon bor — qayta yozilmaydi');

  const secret = newTotpSecret();
  await pool.query(
    'UPDATE users SET password_hash = $2, totp_secret_enc = $3, mfa_enabled = true, mfa_enrolled_at = now(), password_changed_at = now() WHERE id = $1',
    [u.rows[0].id, await hashPassword(password), encryptSecret(base32Encode(secret))],
  );
  console.log('Super Admin sozlandi. TOTP URI ni authenticator ilovaga bir marta qo\'shing (bu ekran qayta ko\'rsatilmaydi):');
  console.log(otpauthUri(secret, String(telegramId)));
} finally {
  await pool.end();
}
