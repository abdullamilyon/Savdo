// Do'kon tasdiqlash oqimi (13-bosqich).
// 1) do'kon egasi ro'yxatdan o'tadi -> stores.status = 'pending' (createStore, mavjud)
// 2) firma egasi do'konni tasdiqlaydi, do'kon egasini belgilaydi -> do'kon active, store_owner roli, bir martalik parol ruxsati
// 3) do'kon egasi parolni BIR MARTA ko'radi (hash saqlanadi, ochiq matn saqlanmaydi; Telegram'ga yuborilmaydi)
// 4) do'kon firma mahsulotini so'raydi, firma qaror qiladi (§46.11.2)
import { randomInt } from 'node:crypto';
import { audit } from './audit.js';
import type { Client } from './db.js';
import { HttpError } from './errors.js';
import { setStorePassword } from './passwords.js';

export const REVEAL_TTL_HOURS = 72;
const PW_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PW_LENGTH = 12;

export function generateStorePassword(): string {
  let out = '';
  for (let i = 0; i < PW_LENGTH; i++) out += PW_ALPHABET[randomInt(PW_ALPHABET.length)];
  return out;
}

export async function approveStoreByCompany(
  c: Client,
  companyId: number,
  storeId: number,
  owner: { telegramId: number },
  sessionId: string,
): Promise<{ storeOwnerUserId: number }> {
  const s = await c.query('SELECT id, company_id, status FROM stores WHERE id = $1 FOR UPDATE', [storeId]);
  if (!s.rowCount || Number(s.rows[0].company_id) !== companyId) throw new HttpError(404, 'do\'kon topilmadi');
  if (s.rows[0].status !== 'pending') throw new HttpError(409, 'do\'kon tasdiqlash kutilayotgan holatda emas');

  const u = await c.query('SELECT id, status FROM users WHERE telegram_id = $1', [owner.telegramId]);
  if (!u.rowCount) throw new HttpError(404, 'do\'kon egasi botda ro\'yxatdan o\'tmagan');
  if (u.rows[0].status !== 'active') throw new HttpError(403, 'do\'kon egasi akkaunti faol emas');
  const ownerId = Number(u.rows[0].id);

  await c.query(
    `UPDATE stores SET status = 'active', approved_by = current_actor_id(), approved_at = now() WHERE id = $1`,
    [storeId],
  );
  await c.query(
    `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id, granted_by)
     SELECT $1, r.id, 'store', $2, current_actor_id() FROM roles r
      WHERE r.code = 'store_owner'
        AND NOT EXISTS (SELECT 1 FROM user_roles ur
                         WHERE ur.user_id = $1 AND ur.role_id = r.id
                           AND ur.scope_type = 'store' AND ur.scope_id = $2)`,
    [ownerId, storeId],
  );
  await c.query(
    `INSERT INTO store_password_reveals (store_id, user_id, expires_at, created_by)
     VALUES ($1, $2, now() + make_interval(hours => $3), current_actor_id())
     ON CONFLICT (store_id) DO UPDATE
        SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at,
            consumed_at = NULL, created_by = EXCLUDED.created_by`,
    [storeId, ownerId, REVEAL_TTL_HOURS],
  );
  await audit(c, {
    action: 'store.approve', objectType: 'store', objectId: String(storeId),
    newValue: { store_owner_user_id: ownerId, password_reveal_ttl_h: REVEAL_TTL_HOURS },
    success: true, sessionId,
  });
  return { storeOwnerUserId: ownerId };
}


// Parol faqat tayinlangan do'kon egasiga, bir marta. Super Admin va firma egasi ko'ra olmaydi.
// Ochiq (iste'molchi) parol faqat Super Admin tomonidan belgilanadi (§13.2, DB trigger); bu yerda faqat kabinet paroli.
export async function revealStorePassword(c: Client, userId: number, storeId: number, sessionId: string): Promise<string> {
  const r = await c.query(
    `SELECT user_id, consumed_at, expires_at > now() AS live
       FROM store_password_reveals WHERE store_id = $1 FOR UPDATE`,
    [storeId],
  );
  if (!r.rowCount || Number(r.rows[0].user_id) !== userId) throw new HttpError(404, 'parol ko\'rsatish mavjud emas');
  if (r.rows[0].consumed_at) throw new HttpError(409, 'parol allaqachon ko\'rsatilgan; firma egasidan yangi parol so\'rang');
  if (!r.rows[0].live) throw new HttpError(410, 'parol ko\'rsatish muddati tugagan; firma egasidan yangi parol so\'rang');

  const pw = generateStorePassword();
  await setStorePassword(c, storeId, 'private_cabinet', pw, userId);
  await c.query('UPDATE store_password_reveals SET consumed_at = now() WHERE store_id = $1', [storeId]);
  await audit(c, { action: 'store_password.reveal', objectType: 'store', objectId: String(storeId), success: true, sessionId });
  return pw;
}

export async function requestStoreProduct(
  c: Client,
  storeId: number,
  productId: number,
  actorId: number,
  sessionId: string,
): Promise<{ requestId: number; status: 'pending' }> {
  const s = await c.query('SELECT company_id, status FROM stores WHERE id = $1', [storeId]);
  if (!s.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
  if (s.rows[0].status !== 'active') throw new HttpError(409, 'do\'kon faol emas');
  const companyId = Number(s.rows[0].company_id);

  const cp = await c.query(
    'SELECT 1 FROM company_products WHERE company_id = $1 AND product_id = $2 AND is_visible',
    [companyId, productId],
  );
  if (!cp.rowCount) throw new HttpError(409, 'firma bu mahsulotni katalogiga biriktirmagan');

  const ins = await c.query(
    `INSERT INTO store_assortment_requests (company_id, store_id, product_id, status, requested_by)
     VALUES ($1, $2, $3, 'pending', $4)
     ON CONFLICT (store_id, product_id) DO UPDATE
        SET status = 'pending', requested_by = EXCLUDED.requested_by,
            decided_by = NULL, decided_at = NULL, updated_at = now()
        WHERE store_assortment_requests.status = 'rejected'
     RETURNING id`,
    [companyId, storeId, productId, actorId],
  );
  if (!ins.rowCount) {
    const cur = await c.query('SELECT status FROM store_assortment_requests WHERE store_id = $1 AND product_id = $2', [storeId, productId]);
    throw new HttpError(409, `so'rov allaqachon ${cur.rows[0].status === 'accepted' ? 'qabul qilingan' : 'ko\'rib chiqilmoqda'}`);
  }
  const requestId = Number(ins.rows[0].id);
  await audit(c, { action: 'assortment.request', objectType: 'store_assortment_request', objectId: String(requestId), newValue: { storeId, productId }, success: true, sessionId });
  return { requestId, status: 'pending' };
}

export async function decideStoreProduct(
  c: Client,
  companyId: number,
  requestId: number,
  accept: boolean,
  sessionId: string,
): Promise<{ status: 'accepted' | 'rejected' }> {
  const r = await c.query(
    'SELECT id, company_id, status FROM store_assortment_requests WHERE id = $1 FOR UPDATE',
    [requestId],
  );
  if (!r.rowCount || Number(r.rows[0].company_id) !== companyId) throw new HttpError(404, 'so\'rov topilmadi');
  if (r.rows[0].status !== 'pending') throw new HttpError(409, 'so\'rov allaqachon ko\'rib chiqilgan');
  const status = accept ? 'accepted' : 'rejected';
  await c.query(
    `UPDATE store_assortment_requests
        SET status = $2, decided_by = current_actor_id(), decided_at = now(), updated_at = now()
      WHERE id = $1`,
    [requestId, status],
  );
  await audit(c, { action: 'assortment.decide', objectType: 'store_assortment_request', objectId: String(requestId), newValue: { status }, success: true, sessionId });
  return { status };
}


// Firma kabineti uchun: kutilayotgan do'konlar va assortiment so'rovlari
export async function listCompanyApprovals(
  c: Client,
  companyId: number,
): Promise<{
  pendingStores: Array<{ id: number; name: string; regionId: number | null; createdAt: string }>;
  pendingAssortment: Array<{ id: number; storeId: number; storeName: string; productId: number; productName: string }>;
}> {
  const stores = await c.query(
    `SELECT id, name, region_id, created_at FROM stores
      WHERE company_id = $1 AND status = 'pending' ORDER BY id`,
    [companyId],
  );
  const asr = await c.query(
    `SELECT r.id, r.store_id, s.name AS store_name, r.product_id, p.name AS product_name
       FROM store_assortment_requests r
       JOIN stores s ON s.id = r.store_id
       JOIN products p ON p.id = r.product_id
      WHERE r.company_id = $1 AND r.status = 'pending' ORDER BY r.id`,
    [companyId],
  );
  return {
    pendingStores: stores.rows.map((r) => ({ id: Number(r.id), name: String(r.name), regionId: r.region_id === null ? null : Number(r.region_id), createdAt: String(r.created_at) })),
    pendingAssortment: asr.rows.map((r) => ({ id: Number(r.id), storeId: Number(r.store_id), storeName: String(r.store_name), productId: Number(r.product_id), productName: String(r.product_name) })),
  };
}
