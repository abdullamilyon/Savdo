// Do'kon parollari (§13). Noto'g'ri urinish 15 daqiqada 5 tadan oshsa bloklanadi.
import { hashPassword, verifyPassword } from './crypto.js';
import type { Client, Pool } from './db.js';
import { HttpError } from './errors.js';

export const MAX_FAILED = 5;
export const WINDOW_MIN = 15;

export async function setStorePassword(c: Client, storeId: number, kind: 'private_cabinet' | 'public_customer', password: string, actorId: number): Promise<void> {
  const hash = await hashPassword(password);
  await c.query(
    `UPDATE store_access_passwords SET is_active = false, updated_at = now()
      WHERE store_id = $1 AND kind = $2 AND is_active`,
    [storeId, kind],
  );
  await c.query(
    `INSERT INTO store_access_passwords (store_id, password_hash, kind, set_by, is_active)
     VALUES ($1, $2, $3, $4, true)`,
    [storeId, hash, kind, actorId],
  );
}

export async function checkStorePassword(pool: Pool, storeId: number, kind: string, password: string, ip: string | null): Promise<void> {
  const failed = await pool.query(
    `SELECT count(*)::int AS n FROM store_password_attempts
      WHERE store_id = $1 AND kind = $2 AND success = false
        AND created_at > now() - make_interval(mins => $3)`,
    [storeId, kind, WINDOW_MIN],
  );
  if (failed.rows[0].n >= MAX_FAILED) throw new HttpError(429, 'juda ko\'p noto\'g\'ri urinish, keyinroq urinib ko\'ring');

  const row = await pool.query(
    'SELECT password_hash FROM store_access_passwords WHERE store_id = $1 AND kind = $2 AND is_active',
    [storeId, kind],
  );
  const ok = row.rowCount ? await verifyPassword(password, row.rows[0].password_hash) : false;
  await pool.query(
    'INSERT INTO store_password_attempts (store_id, kind, ip, success) VALUES ($1, $2, $3, $4)',
    [storeId, kind, ip, ok],
  );
  if (!ok) throw new HttpError(401, 'parol noto\'g\'ri');
}
