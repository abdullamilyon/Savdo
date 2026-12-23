// 019: iste'molchi narxini qo'lda o'zgartirish alohida ruxsat. Ruxsatlar darhol amal qiladi, pricing.manage bilan aralashmaydi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-sadir';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9760, OWNER_TG = 9761, CUST_TG = 9762, STORE_OWNER_TG = 9763, NARX_TG = 9764, LIMITED_TG = 9765;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', custTok = '', storeOwnerTok = '', narxTok = '', limitedTok = '';
let companyId = 0, storeId = 0, variantId = 0;
let regionId = 0;

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

async function tgLogin(telegramId: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(telegramId) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'Super Admin', 'active', true, true)`, [SA_TG]);
    await c.query('SET session_replication_role = DEFAULT');
  } finally { c.release(); }
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Toshkent') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(OWNER_TG);
  custTok = await tgLogin(CUST_TG);
  storeOwnerTok = await tgLogin(STORE_OWNER_TG);
  narxTok = await tgLogin(NARX_TG);
  limitedTok = await tgLogin(LIMITED_TG);

  const co = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Narx firma', ownerTelegramId: OWNER_TG, regionId, active: true } });
  companyId = Number(co.json().id);
  const st = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Narx do\'kon', regionId, active: true } });
  storeId = Number(st.json().id);
  const soUid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [STORE_OWNER_TG])).rows[0].id);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [soUid, storeId]);
  const prod = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Coca-Cola 1L', 'active') RETURNING id`, [companyId])).rows[0].id);
  variantId = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'COLA-1L') RETURNING id`, [prod])).rows[0].id);
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [companyId, prod]);
  await pool.query(`INSERT INTO prices (variant_id, company_id, price_type, amount) VALUES ($1, $2, 'base', 5000)`, [variantId, companyId]);
});
after(async () => { await app.close(); await pool.end(); });

describe('migratsiya 019', () => {
  test('do\'kon egasi va pricing.manage bor rollar yangi ruxsatni oladi', async () => {
    const r = await pool.query(`SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
        JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'price.consumer.override' ORDER BY r.code`);
    const codes = r.rows.map((x: { code: string }) => x.code);
    assert.ok(codes.includes('store_owner'), codes.join(','));
  });
});

describe('GET /admin/permissions: faqat Super Admin', () => {
  test('SA barcha kodlarni ko\'radi, yangi kod ham ichida', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/permissions', headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(r.json().permissions.includes('price.consumer.override'));
  });
  test('do\'kon egasi ko\'ra olmaydi (403)', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/permissions', headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 403);
  });
});

describe('ruxsat ajratish: iste\'molchi narxi', () => {
  const uidOf = async (tg: number) => Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);
  async function makeRole(code: string, perms: string[]): Promise<number> {
    const role = Number((await pool.query(`INSERT INTO roles (code, name_uz, name_ru, is_system) VALUES ($1, $1, $1, false) RETURNING id`, [code])).rows[0].id);
    await pool.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT $1, p.id FROM permissions p WHERE p.code = ANY($2::text[])`, [role, perms]);
    return role;
  }
  let narxRole = 0, limitedRole = 0;

  test('ruxsatsiz foydalanuvchi narxni o\'zgartira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(narxTok), payload: { amount: 1 } });
    assert.equal(r.statusCode, 403);
  });

  test('faqat price.consumer.override bo\'lgan rol narxni o\'zgartiradi va ko\'radi', async () => {
    narxRole = await makeRole('narx_operator', ['price.consumer.override']);
    await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) VALUES ($1, $2, 'store', $3)`, [await uidOf(NARX_TG), narxRole, storeId]);
    const put = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(narxTok), payload: { amount: 8000 } });
    assert.equal(put.statusCode, 200, put.body);
    const get = await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(narxTok) });
    assert.equal(get.statusCode, 200, get.body);
  });

  test('ruxsat olib tashlansa keyingi so\'rovdayoq 403 (darhol amal qiladi)', async () => {
    await pool.query(`DELETE FROM role_permissions WHERE role_id = $1`, [narxRole]);
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(narxTok), payload: { amount: 9000 } });
    assert.equal(r.statusCode, 403);
  });

  test('faqat pricing.manage bo\'lgan rol ko\'radi, lekin qo\'lda narx belgilay olmaydi', async () => {
    limitedRole = await makeRole('narx_korish', ['pricing.manage']);
    await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) VALUES ($1, $2, 'store', $3)`, [await uidOf(LIMITED_TG), limitedRole, storeId]);
    const get = await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(limitedTok) });
    assert.equal(get.statusCode, 200, get.body);
    const put = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(limitedTok), payload: { amount: 1 } });
    assert.equal(put.statusCode, 403);
  });
});
