// SA-only firma/do'kon boshqaruvi (spec §2): owner yarata olmaydi; SA yaratadi, tahrirlaydi, o'chiradi.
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
const SA_TG = 9700, OWNER_TG = 9701, CUST_TG = 9702;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', custTok = '';
let regionId = 0, companyId = 0, storeId = 0;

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
});
after(async () => { await app.close(); await pool.end(); });

describe('firma yaratish: faqat Super Admin', () => {
  test('firma egasi firma yarata olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(ownerTok), payload: { name: 'Egasi firma', ownerTelegramId: OWNER_TG, regionId } });
    assert.equal(r.statusCode, 403);
  });

  test('oddiy mijoz firma yarata olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(custTok), payload: { name: 'Mijoz firma', ownerTelegramId: CUST_TG, regionId } });
    assert.equal(r.statusCode, 403);
  });

  test('SA firma yaratadi: mas\'ul, telefon, manzil, qo\'shimcha, faol', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'SA firma', ownerTelegramId: OWNER_TG, regionId, phone: '+998901112233', address: 'Toshkent, Chilonzor', extraInfo: 'izoh', active: true } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'active');
    companyId = Number(r.json().id);
    const row = (await pool.query('SELECT owner_id, phone, address, extra_info FROM companies WHERE id = $1', [companyId])).rows[0];
    assert.equal(Number(row.owner_id), Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [OWNER_TG])).rows[0].id));
    assert.equal(row.phone, '+998901112233');
    assert.equal(row.address, 'Toshkent, Chilonzor');
    assert.equal(row.extra_info, 'izoh');
  });

  test('ro\'yxatda bo\'lmagan mas\'ul shaxs rad etiladi', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Yolg\'on', ownerTelegramId: 1, regionId } });
    assert.equal(r.statusCode, 404);
  });

  test('noto\'g\'ri telefon rad etiladi', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Tel firma', ownerTelegramId: OWNER_TG, regionId, phone: 'abc' } });
    assert.equal(r.statusCode, 400);
  });

  test('nofaol qilib yaratiladi (blocked)', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Nofaol firma', ownerTelegramId: OWNER_TG, regionId, active: false } });
    assert.equal(r.json().status, 'blocked');
  });
});

describe('do\'kon yaratish va tahrirlash: faqat Super Admin', () => {
  test('firma egasi do\'kon yarata olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(ownerTok), payload: { name: 'Egasi do\'kon', regionId } });
    assert.equal(r.statusCode, 403);
  });

  test('SA do\'kon yaratadi, telefon/manzil saqlanadi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon 1', regionId, phone: '+998901234567', address: 'Yunusobod', active: true } });
    assert.equal(r.statusCode, 200, r.body);
    storeId = Number(r.json().id);
    const row = (await pool.query('SELECT status, phone, address FROM stores WHERE id = $1', [storeId])).rows[0];
    assert.equal(row.status, 'active');
    assert.equal(row.phone, '+998901234567');
  });

  test('SA firmani tahrirlaydi: nomi, manzil, egasi, holati', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}`, headers: bearer(saToken), payload: { name: 'Yangi nom', address: 'Yangi manzil', active: false } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await pool.query('SELECT name, address, status FROM companies WHERE id = $1', [companyId])).rows[0];
    assert.equal(row.name, 'Yangi nom');
    assert.equal(row.address, 'Yangi manzil');
    assert.equal(row.status, 'blocked');
    await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}`, headers: bearer(saToken), payload: { active: true } });
  });

  test('SA do\'konni tahrirlaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/stores/${storeId}`, headers: bearer(saToken), payload: { name: 'Do\'kon yangi', phone: '+998907654321' } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await pool.query('SELECT name, phone FROM stores WHERE id = $1', [storeId])).rows[0];
    assert.equal(row.name, 'Do\'kon yangi');
    assert.equal(row.phone, '+998907654321');
  });

  test('firma egasi tahrirlay olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}`, headers: bearer(ownerTok), payload: { name: 'Hack' } });
    assert.equal(r.statusCode, 403);
  });
});

describe('o\'chirish: yumshoq (status = deleted)', () => {
  test('SA do\'konni o\'chiradi, ro\'yxatdan yo\'qoladi, yozuv qoladi', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/admin/stores/${storeId}`, headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await pool.query('SELECT status FROM stores WHERE id = $1', [storeId])).rows[0];
    assert.equal(row.status, 'deleted');
    const again = await app.inject({ method: 'DELETE', url: `/admin/stores/${storeId}`, headers: bearer(saToken) });
    assert.equal(again.statusCode, 404);
  });

  test('firma egasi o\'chira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/admin/companies/${companyId}`, headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 403);
  });

  test('SA firmani o\'chiradi', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/admin/companies/${companyId}`, headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await pool.query('SELECT status FROM companies WHERE id = $1', [companyId])).rows[0];
    assert.equal(row.status, 'deleted');
  });
});
