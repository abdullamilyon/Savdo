// 6-bosqich testlari: do'kon egasi kabineti. Izolyatsiya, buyurtma, ombor, sozlama, lokatsiya, tuman, moliya, xodimlar.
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
const BOT = 'test-bot-token:AAH-store';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerFirm = '';
let storeOwner1 = '';
let storeOwner2 = '';
let managerTok = '';
let customerTok = '';
let companyId = 0;
let storeA = 0;
let storeB = 0;
let regionId = 0;
let otherRegionId = 0;
let variantOk = 0;
let variantNotAssigned = 0;
let orderA1 = 0;
let orderA2 = 0;
let orderB = 0;
let dActive = 0;
let dInactive = 0;
let dOtherRegion = 0;
const MANAGER_TG = 8400;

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
async function userIdOf(tg: number): Promise<number> {
  return Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);
}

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
  otherRegionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Samarqand') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  dActive = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Chilonzor', true) RETURNING id`, [regionId])).rows[0].id);
  dInactive = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Yunusobod', false) RETURNING id`, [regionId])).rows[0].id);
  dOtherRegion = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Kattaqo''rgon', true) RETURNING id`, [otherRegionId])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerFirm = await tgLogin(8301);
  storeOwner1 = await tgLogin(8302);
  storeOwner2 = await tgLogin(8303);
  managerTok = await tgLogin(MANAGER_TG);
  customerTok = await tgLogin(8390);

  // Firma (egasi 8301) va ikkita do'kon
  const f = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 8301, name: 'Firma', regionId } });
  companyId = f.json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'S-1' } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } })).json().id;
  storeB = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon B', regionId } })).json().id;
  for (const s of [storeA, storeB]) await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: bearer(saToken) });
  // Ombor qoldiq rejimi (9-bosqich): qoldiq o'zgartirish uchun yoqilgan bo'lishi kerak
  await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/inventory`, headers: bearer(saToken), payload: { enabled: true } });

  // Do'kon egalari: SA store_owner rolini beradi (scope=store)
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(8302)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(8303)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeB } });

  // Mahsulot: biri firmaga biriktirilgan, biri yo'q
  const mk = async (name: string) => Number((await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name } })).json().id);
  const pOk = await mk('Non');
  const pNo = await mk('Biriktirilmagan');
  for (const p of [pOk, pNo]) await app.inject({ method: 'POST', url: `/admin/products/${p}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: pOk } });
  variantOk = Number((await pool.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [pOk, 'N-1'])).rows[0].id);
  variantNotAssigned = Number((await pool.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [pNo, 'X-1'])).rows[0].id);

  // Mijoz buyurtmalari (savat oqimi 10-bosqichda; test uchun to'g'ridan-to'g'ri)
  const cust = await userIdOf(8390);
  orderA1 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 50000) RETURNING id`, [cust, storeA])).rows[0].id);
  orderA2 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 10000) RETURNING id`, [cust, storeA])).rows[0].id);
  orderB = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 30000) RETURNING id`, [cust, storeB])).rows[0].id);
});

after(async () => { await app.close(); await pool.end(); });

describe('do\'kon egasi: kirish va izolyatsiya (§11)', () => {
  test('har do\'kon egasi faqat o\'z do\'konini ko\'radi', async () => {
    const a = (await app.inject({ method: 'GET', url: '/me/stores', headers: bearer(storeOwner1) })).json();
    const b = (await app.inject({ method: 'GET', url: '/me/stores', headers: bearer(storeOwner2) })).json();
    assert.deepEqual(a.stores.map((s: { id: number }) => s.id), [storeA]);
    assert.deepEqual(b.stores.map((s: { id: number }) => s.id), [storeB]);
  });

  test('firma egasi do\'kon kabinetiga kirmaydi (store scope yo\'q)', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/orders`, headers: bearer(ownerFirm) });
    assert.equal(r.statusCode, 403);
  });

  test('boshqa do\'kon ma\'lumotiga kira olmaydi (summary, orders, inventory, finance)', async () => {
    for (const url of [`/stores/${storeB}/summary`, `/stores/${storeB}/orders`, `/stores/${storeB}/inventory`, `/stores/${storeB}/finance`]) {
      const r = await app.inject({ method: 'GET', url, headers: bearer(storeOwner1) });
      assert.equal(r.statusCode, 403, url);
    }
  });

  test('summary o\'z do\'koni uchun ishlaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/summary`, headers: bearer(storeOwner1) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().orders_new, 2);
  });
});

describe('buyurtmalar (§23)', () => {
  test('faqat o\'z do\'konining buyurtmalari', async () => {
    const r = (await app.inject({ method: 'GET', url: `/stores/${storeA}/orders`, headers: bearer(storeOwner1) })).json();
    assert.deepEqual(r.orders.map((o: { id: number }) => o.id).sort(), [orderA1, orderA2].sort());
  });

  test('holat o\'tishlari: new → accepted → preparing', async () => {
    const a = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderA1}/status`, headers: bearer(storeOwner1), payload: { status: 'accepted' } });
    assert.equal(a.statusCode, 200, a.body);
    const b = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderA1}/status`, headers: bearer(storeOwner1), payload: { status: 'preparing' } });
    assert.equal(b.statusCode, 200);
  });

  test('o\'tkazib yuborish rad, boshqa do\'kon buyurtmasini o\'zgartirib bo\'lmaydi', async () => {
    const skip = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderA2}/status`, headers: bearer(storeOwner1), payload: { status: 'delivered' } });
    assert.equal(skip.statusCode, 409);
    const other = await app.inject({ method: 'POST', url: `/stores/${storeB}/orders/${orderA2}/status`, headers: bearer(storeOwner2), payload: { status: 'accepted' } });
    assert.equal(other.statusCode, 404);
  });
});

describe('ombor (§20)', () => {
  test('biriktirilgan variantga qoldiq qo\'yiladi va ko\'rinadi', async () => {
    const put = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${variantOk}`, headers: bearer(storeOwner1), payload: { qty: 12 } });
    assert.equal(put.statusCode, 200, put.body);
    const list = (await app.inject({ method: 'GET', url: `/stores/${storeA}/inventory`, headers: bearer(storeOwner1) })).json();
    const row = list.items.find((i: { variant_id: number }) => i.variant_id === variantOk);
    assert.equal(row.qty, 12);
  });

  test('biriktirilmagan mahsulotga qoldiq qo\'yib bo\'lmaydi, manfiy qoldiq rad', async () => {
    const no = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${variantNotAssigned}`, headers: bearer(storeOwner1), payload: { qty: 1 } });
    assert.equal(no.statusCode, 409);
    const neg = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${variantOk}`, headers: bearer(storeOwner1), payload: { qty: -1 } });
    assert.equal(neg.statusCode, 400);
  });

  test('qoldiq 0 bo\'lsa out_of_stock hisobga kiradi', async () => {
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${variantOk}`, headers: bearer(storeOwner1), payload: { qty: 0 } });
    const s = (await app.inject({ method: 'GET', url: `/stores/${storeA}/summary`, headers: bearer(storeOwner1) })).json();
    assert.equal(s.out_of_stock, 1);
  });
});

describe('do\'kon sozlamalari, lokatsiya (§22, §27)', () => {
  test('minimal buyurtma summasi va nomi yangilanadi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/settings`, headers: bearer(storeOwner1), payload: { minOrderAmount: 25000, name: 'Do\'kon A yangi' } });
    assert.equal(r.statusCode, 200);
    const s = (await app.inject({ method: 'GET', url: '/me/stores', headers: bearer(storeOwner1) })).json().stores[0];
    assert.equal(Number(s.min_order_amount), 25000);
    assert.equal(s.name, 'Do\'kon A yangi');
  });

  test('manfiy minimal summa rad', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/settings`, headers: bearer(storeOwner1), payload: { minOrderAmount: -1 } });
    assert.equal(r.statusCode, 400);
  });

  test('lokatsiya saqlanadi, noto\'g\'ri koordinata rad', async () => {
    const ok = await app.inject({ method: 'PUT', url: `/stores/${storeA}/location`, headers: bearer(storeOwner1), payload: { lat: 41.311081, lng: 69.240562 } });
    assert.equal(ok.statusCode, 200);
    const s = (await app.inject({ method: 'GET', url: '/me/stores', headers: bearer(storeOwner1) })).json().stores[0];
    assert.equal(Number(s.lat), 41.311081);
    const bad = await app.inject({ method: 'PUT', url: `/stores/${storeA}/location`, headers: bearer(storeOwner1), payload: { lat: 100, lng: 0 } });
    assert.equal(bad.statusCode, 400);
  });
});

describe('yetkazib berish hududi (§26)', () => {
  test('faqat do\'kon viloyatidagi faol tumanlar ko\'rinadi', async () => {
    const d = (await app.inject({ method: 'GET', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1) })).json();
    assert.deepEqual(d.districts.map((x: { id: number }) => x.id), [dActive]);
  });

  test('faol bo\'lmagan yoki boshqa viloyat tumani biriktirilmaydi', async () => {
    const inactive = await app.inject({ method: 'PUT', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1), payload: { districtIds: [dInactive] } });
    assert.equal(inactive.statusCode, 409);
    const other = await app.inject({ method: 'PUT', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1), payload: { districtIds: [dOtherRegion] } });
    assert.equal(other.statusCode, 409);
  });

  test('to\'g\'ri tuman biriktiriladi va almashtiriladi', async () => {
    const ok = await app.inject({ method: 'PUT', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1), payload: { districtIds: [dActive, dActive] } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().count, 1);
    const d = (await app.inject({ method: 'GET', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1) })).json();
    assert.equal(d.districts[0].assigned, true);
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1), payload: { districtIds: [] } });
    const empty = (await app.inject({ method: 'GET', url: `/stores/${storeA}/districts`, headers: bearer(storeOwner1) })).json();
    assert.equal(empty.districts[0].assigned, false);
  });
});

describe('moliya (§25)', () => {
  test('to\'langan summa hisobotda, muvaffaqiyatsiz to\'lov alohida', async () => {
    await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'click', 50000, 'paid')`, [orderA1]);
    await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'click', 10000, 'failed')`, [orderA2]);
    const r = (await app.inject({ method: 'GET', url: `/stores/${storeA}/finance`, headers: bearer(storeOwner1) })).json();
    assert.equal(Number(r.days[0].paid), 50000);
    assert.equal(Number(r.days[0].failed), 10000);
  });

  test('boshqa do\'kon moliyasiga kira olmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/finance`, headers: bearer(storeOwner2) });
    assert.equal(r.statusCode, 403);
  });
});

describe('do\'kon xodimlari (§12)', () => {
  test('do\'kon egasi do\'kon menejerini qo\'shadi; menejer buyurtmani ko\'radi, sozlamani o\'zgartira olmaydi', async () => {
    const add = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(storeOwner1), payload: { telegramId: MANAGER_TG, roleCode: 'manager', storeId: storeA } });
    assert.equal(add.statusCode, 200, add.body);
    const orders = await app.inject({ method: 'GET', url: `/stores/${storeA}/orders`, headers: bearer(managerTok) });
    assert.equal(orders.statusCode, 200);
    const set = await app.inject({ method: 'PUT', url: `/stores/${storeA}/settings`, headers: bearer(managerTok), payload: { minOrderAmount: 1 } });
    assert.equal(set.statusCode, 403);
  });

  test('menejer do\'kon ro\'yxatida ko\'rinadi, do\'kon egasi xodimlarni boshqaradi, egasi olib tashlanmaydi', async () => {
    const mine = (await app.inject({ method: 'GET', url: '/me/stores', headers: bearer(managerTok) })).json();
    assert.deepEqual(mine.stores.map((s: { id: number }) => s.id), [storeA]);
    const list = (await app.inject({ method: 'GET', url: `/stores/${storeA}/staff`, headers: bearer(storeOwner1) })).json();
    const mgr = list.staff.find((s: { role: string }) => s.role === 'manager');
    const owner = list.staff.find((s: { role: string }) => s.role === 'store_owner');
    assert.ok(mgr && owner);
    const removeOwner = await app.inject({ method: 'DELETE', url: `/stores/${storeA}/staff/${owner.id}`, headers: bearer(storeOwner1) });
    assert.equal(removeOwner.statusCode, 409);
    const removeMgr = await app.inject({ method: 'DELETE', url: `/stores/${storeA}/staff/${mgr.id}`, headers: bearer(storeOwner1) });
    assert.equal(removeMgr.statusCode, 200);
  });

  test('olib tashlangan menejer endi do\'konga kira olmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/orders`, headers: bearer(managerTok) });
    assert.equal(r.statusCode, 403);
  });
});
