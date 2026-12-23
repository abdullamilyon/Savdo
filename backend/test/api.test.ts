// Integratsion testlar: haqiqiy PostgreSQL. TEST_DATABASE_URL nomida "test" bo'lishi shart —
// testlar sxemani tozalaydi, boshqa bazaga ishlatilmasin.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { fileURLToPath } from 'node:url';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
const BOT = 'test-bot-token:AAH-test';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerToken = '';
let companyId = 0;
let storeA = 0;
let storeB = 0;
let regionId = 0;
let productId = 0;

function initData(telegramId: number, authDate = Math.floor(Date.now() / 1000)): string {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

async function login(telegramId: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(telegramId) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);

  // Birinchi Super Admin: triggerlar tekshiruvidan o'tkazib (bootstrap), faqat shu sessiyada
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES (9000, 'Super Admin', 'active', true, true)`);
    await c.query('SET session_replication_role = DEFAULT');
  } finally {
    c.release();
  }
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  const r2 = await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Test viloyat') RETURNING id`, [reg.rows[0].id]);
  regionId = Number(r2.rows[0].id);
  const p = await pool.query(`INSERT INTO products (name) VALUES ('Test mahsulot') RETURNING id`);
  productId = Number(p.rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  await provisionSa(pool, 9000);
  saToken = await saMfaLogin(app, pool, 9000);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('kirish', () => {
  test('to\'g\'ri initData token beradi', async () => {
    assert.ok((await login(1001)).length > 20);
  });

  test('imzosi noto\'g\'ri initData rad etiladi', async () => {
    const bad = initData(1001).replace(/hash=[^&]+/, 'hash=deadbeef');
    const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: bad } });
    assert.equal(r.statusCode, 401);
  });

  test('eskirgan initData rad etiladi', async () => {
    const old = initData(1001, Math.floor(Date.now() / 1000) - 3600);
    const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: old } });
    assert.equal(r.statusCode, 401);
  });

  test('tokensiz so\'rov rad etiladi', async () => {
    const r = await app.inject({ method: 'GET', url: '/me' });
    assert.equal(r.statusCode, 401);
  });
});

describe('firma va tasdiqlash', () => {
  test('firma pending bo\'lib yaratiladi', async () => {
    ownerToken = await login(1001);
    const r = await app.inject({ method: 'POST', url: '/companies', headers: auth(saToken), payload: { ownerTelegramId: 1001, name: 'Test firma', regionId } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending');
    companyId = Number(r.json().id);
  });

  test('egasi o\'zini tasdiqlay olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: auth(ownerToken) });
    assert.equal(r.statusCode, 403);
  });

  test('Super Admin tasdiqlaydi, do\'kon ochadi va tasdiqlaydi', async () => {
    const ok = await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: auth(saToken) });
    assert.equal(ok.statusCode, 200, ok.body);
    const sa = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: auth(saToken), payload: { name: 'Do\'kon A', regionId } });
    storeA = Number(sa.json().id);
    const sb = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: auth(saToken), payload: { name: 'Do\'kon B', regionId } });
    storeB = Number(sb.json().id);
    for (const s of [storeA, storeB]) {
      const r = await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: auth(saToken) });
      assert.equal(r.statusCode, 200, r.body);
    }
  });
});

describe('obuna va yordamchi limiti (§41.6–§41.7)', () => {
  test('obunasiz yordamchi qo\'shilmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: auth(ownerToken), payload: { telegramId: 2000, roleCode: 'manager' } });
    assert.equal(r.statusCode, 409, r.body);
  });

  test('faol obunadan keyin parallel 5 ta so\'rovdan aynan 2 tasi o\'tadi', async () => {
    const sub = await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: auth(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'TEST-1' } });
    assert.equal(sub.statusCode, 200, sub.body);

    const results = await Promise.all([2001, 2002, 2003, 2004, 2005].map((tg) =>
      app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: auth(ownerToken), payload: { telegramId: tg, roleCode: 'assistant' } })));
    const codes = results.map((r) => r.statusCode).sort();
    assert.deepEqual(codes, [200, 200, 409, 409, 409], codes.join(','));
  });

  test('uchinchi yordamchi (limit tugagan) rad etiladi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: auth(ownerToken), payload: { telegramId: 2099, roleCode: 'assistant' } });
    assert.equal(r.statusCode, 409);
  });
});

describe('do\'kon parollari (§13)', () => {
  test('ochiq parolni firma egasi qo\'ya olmaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/passwords/public_customer`, headers: auth(ownerToken), payload: { password: 'ochiq-parol-1' } });
    assert.equal(r.statusCode, 403);
  });

  test('maxfiy kabinet paroli do\'kon egasi tomonidan o\'rnatiladi', async () => {
    await pool.query(
      `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
       SELECT (SELECT id FROM users WHERE telegram_id = 1001), id, 'store', $1 FROM roles WHERE code = 'store_owner'`, [storeA]);
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/passwords/private_cabinet`, headers: auth(ownerToken), payload: { password: 'maxfiy-parol-1' } });
    assert.equal(r.statusCode, 200, r.body);
  });

  test('5 ta noto\'g\'ri urinishdan keyin 429, to\'g\'risi ham bloklanadi', async () => {
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/passwords/public_customer`, headers: auth(saToken), payload: { password: 'ochiq-parol-A' } });
    const cust = await login(3001);
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/catalog`, headers: auth(cust), payload: { password: 'xato' } });
      assert.equal(r.statusCode, 401);
    }
    const blocked = await app.inject({ method: 'POST', url: `/stores/${storeA}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-A' } });
    assert.equal(blocked.statusCode, 429);
  });
});

describe('katalog ko\'rinishi (§41.3–§41.5, §41.10)', () => {
  test('ochiq parol SA tomonidan belgilanadi (do\'kon B)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeB}/passwords/public_customer`, headers: auth(saToken), payload: { password: 'ochiq-parol-B' } });
    assert.equal(r.statusCode, 200, r.body);
  });

  test('mahsulot SA tasdiqlamaguncha katalogda yo\'q', async () => {
    const cust = await login(3002);
    const r = await app.inject({ method: 'POST', url: `/stores/${storeB}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-B' } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().products.length, 0);
  });

  test('SA mahsulotni faollashtiradi (default yashirin)', async () => {
    const created = await app.inject({ method: 'POST', url: '/admin/products', headers: auth(saToken), payload: { name: 'Sut 1L' } });
    assert.equal(created.statusCode, 200, created.body);
    productId = Number(created.json().id);
    const act = await app.inject({ method: 'POST', url: `/admin/products/${productId}/activate`, headers: auth(saToken) });
    assert.equal(act.statusCode, 200, act.body);
  });

  test('firma ko\'rinish qo\'yolmaydi, SA tasdiqlagach ham hudud ruxsatsiz ko\'rinmaydi', async () => {
    const pre = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/visibility`, headers: auth(ownerToken), payload: { visible: true } });
    assert.equal(pre.statusCode, 403);

    const appr = await app.inject({ method: 'POST', url: '/admin/company-products', headers: auth(saToken), payload: { companyId, productId } });
    assert.equal(appr.statusCode, 200, appr.body);
    const vis = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/visibility`, headers: auth(ownerToken), payload: { visible: true } });
    assert.equal(vis.statusCode, 200, vis.body);

    const cust = await login(3002);
    const r = await app.inject({ method: 'POST', url: `/stores/${storeB}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-B' } });
    assert.equal(r.json().products.length, 0, 'hudud ruxsati yo\'q');
  });

  test('hudud ruxsat etilgach mahsulot paydo bo\'ladi, SA taqiqi hammasidan ustun', async () => {
    await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: auth(saToken), payload: { regionId, allowed: true } });
    await pool.query(
      `INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin)
       VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = 9000), true)`, [companyId, productId, regionId]);
    const cust = await login(3002);
    const open = await app.inject({ method: 'POST', url: `/stores/${storeB}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-B' } });
    assert.equal(open.json().products.length, 1);

    const block = await app.inject({ method: 'POST', url: '/admin/super-admin-blocks', headers: auth(saToken), payload: { targetType: 'product', targetId: productId, reason: 'test' } });
    assert.equal(block.statusCode, 200, block.body);
    const hidden = await app.inject({ method: 'POST', url: `/stores/${storeB}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-B' } });
    assert.equal(hidden.json().products.length, 0, 'taqiq ruxsatdan ustun');

    const rel = await app.inject({ method: 'DELETE', url: `/admin/super-admin-blocks/${block.json().id}`, headers: auth(saToken) });
    assert.equal(rel.statusCode, 200);
    const back = await app.inject({ method: 'POST', url: `/stores/${storeB}/catalog`, headers: auth(cust), payload: { password: 'ochiq-parol-B' } });
    assert.equal(back.json().products.length, 1);
  });
});

describe('ruxsat va audit (§32, §12)', () => {
  test('oddiy foydalanuvchi SA amallarini bajara olmaydi', async () => {
    const cust = await login(3003);
    const r = await app.inject({ method: 'GET', url: '/admin/audit/verify', headers: auth(cust) });
    assert.equal(r.statusCode, 403);
  });

  test('audit zanjiri buzilmagan', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/audit/verify', headers: auth(saToken) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().brokenRows, 0);
  });
});
