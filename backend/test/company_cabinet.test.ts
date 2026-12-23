// 5-bosqich testlari: firma egasi kabineti. Izolyatsiya, narx tarixi, chegirma, buyurtma o'tishlari, xodimlar.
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
const BOT = 'test-bot-token:AAH-company';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerA = '';
let ownerB = '';
let managerTok = '';
let customerTok = '';
let companyA = 0;
let companyB = 0;
let storeA = 0;
let regionId = 0;
let productOk = 0;
let productNotAssigned = 0;
let variantOk = 0;
let variantNotAssigned = 0;
let orderId = 0;
let orderId2 = 0;
const MANAGER_TG = 8200;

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
const jsonOf = <T = any>(r: { json: () => unknown }) => r.json() as T;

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
  regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Test viloyat') RETURNING id`, [reg.rows[0].id])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerA = await tgLogin(8001);
  ownerB = await tgLogin(8002);
  customerTok = await tgLogin(8100);
  managerTok = await tgLogin(MANAGER_TG);

  // Firmalar: egasi yaratadi, SA tasdiqlaydi, obuna
  const mk = async (ownerTg: number, name: string) => jsonOf<{ id: number }>(await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: ownerTg, name, regionId } }));
  companyA = (await mk(8001, 'Firma A')).id;
  companyB = (await mk(8002, 'Firma B')).id;
  for (const id of [companyA, companyB]) {
    await app.inject({ method: 'POST', url: `/admin/companies/${id}/approve`, headers: bearer(saToken) });
    await app.inject({ method: 'POST', url: `/admin/companies/${id}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: `T-${id}` } });
  }
  const st = await app.inject({ method: 'POST', url: `/companies/${companyA}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } });
  storeA = jsonOf<{ id: number }>(st).id;
  await app.inject({ method: 'POST', url: `/admin/stores/${storeA}/approve`, headers: bearer(saToken) });

  // Mahsulotlar: biri firmaga biriktirilgan va ko'rinadigan, biri biriktirilmagan
  const mkProd = async (name: string) => Number(jsonOf<{ id: number }>(await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name } })).id);
  productOk = await mkProd('Non');
  productNotAssigned = await mkProd('Yashirin mahsulot');
  for (const p of [productOk, productNotAssigned]) {
    await app.inject({ method: 'POST', url: `/admin/products/${p}/activate`, headers: bearer(saToken) });
  }
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId: companyA, productId: productOk } });
  await app.inject({ method: 'POST', url: `/companies/${companyA}/products/${productOk}/visibility`, headers: bearer(ownerA), payload: { visible: true } });

  // Variantlar (variant CRUD hali yo'q — 9-bosqich; test uchun to'g'ridan-to'g'ri)
  variantOk = Number((await pool.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [productOk, 'NON-1'])).rows[0].id);
  variantNotAssigned = Number((await pool.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [productNotAssigned, 'Y-1'])).rows[0].id);

  // Buyurtmalar: mijoz do'konga buyurtma beradi (savat oqimi — 10-bosqich; test uchun to'g'ridan-to'g'ri)
  const cust = Number((await pool.query(`SELECT id FROM users WHERE telegram_id = 8100`)).rows[0].id);
  orderId = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 50000) RETURNING id`, [cust, storeA])).rows[0].id);
  orderId2 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 20000) RETURNING id`, [cust, storeA])).rows[0].id);
});

after(async () => { await app.close(); await pool.end(); });

describe('kirish va izolyatsiya (§10)', () => {
  test('har egasi faqat o\'z firmasini ko\'radi', async () => {
    const a = jsonOf<{ companies: { id: number }[] }>(await app.inject({ method: 'GET', url: '/me/companies', headers: bearer(ownerA) }));
    const b = jsonOf<{ companies: { id: number }[] }>(await app.inject({ method: 'GET', url: '/me/companies', headers: bearer(ownerB) }));
    assert.deepEqual(a.companies.map((c) => c.id), [companyA]);
    assert.deepEqual(b.companies.map((c) => c.id), [companyB]);
  });

  test('egasi boshqa firma ma\'lumotiga kira olmaydi (summary, products, orders, staff)', async () => {
    for (const url of [`/companies/${companyB}/summary`, `/companies/${companyB}/products`, `/companies/${companyB}/orders`, `/companies/${companyB}/staff`]) {
      const r = await app.inject({ method: 'GET', url, headers: bearer(ownerA) });
      assert.equal(r.statusCode, 403, url);
    }
  });

  test('tasdiqlanmagan mahsulot egasiga ko\'rinmaydi', async () => {
    const r = jsonOf<{ products: { id: number; name: string }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/products`, headers: bearer(ownerA) }));
    assert.deepEqual(r.products.map((p) => p.id), [productOk]);
  });

  test('summary faqat o\'z firmasi uchun ishlaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/companies/${companyA}/summary`, headers: bearer(ownerA) });
    assert.equal(r.statusCode, 200);
    assert.equal(jsonOf(r).orders_new, 2);
  });

  test('umumiy hisobot (§10): o\'z firmalari kesimida', async () => {
    const r = jsonOf<{ companies: { id: number; orders_new: number }[] }>(await app.inject({ method: 'GET', url: '/me/companies/summary', headers: bearer(ownerA) }));
    assert.deepEqual(r.companies.map((c) => c.id), [companyA]);
    assert.equal(r.companies[0].orders_new, 2);
  });

  test('firma nomi o\'zgartiriladi, boshqa egasi o\'zgartira olmaydi', async () => {
    const bad = await app.inject({ method: 'PUT', url: `/companies/${companyA}`, headers: bearer(ownerB), payload: { name: 'Hack' } });
    assert.equal(bad.statusCode, 403);
    const ok = await app.inject({ method: 'PUT', url: `/companies/${companyA}`, headers: bearer(ownerA), payload: { name: 'Firma A yangi' } });
    assert.equal(ok.statusCode, 200);
  });
});

describe('narx tarixi (§19, §43)', () => {
  test('narx o\'rnatiladi, keyingi narx eskisini yopadi', async () => {
    const r1 = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantOk}/price`, headers: bearer(ownerA), payload: { amount: 15000 } });
    assert.equal(r1.statusCode, 200, r1.body);
    const r2 = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantOk}/price`, headers: bearer(ownerA), payload: { amount: 16000 } });
    assert.equal(r2.statusCode, 200);
    const open = await pool.query(`SELECT amount FROM prices WHERE variant_id = $1 AND company_id = $2 AND price_type='base' AND valid_to IS NULL`, [variantOk, companyA]);
    assert.equal(open.rowCount, 1);
    assert.equal(Number(open.rows[0].amount), 16000);
    const all = await pool.query(`SELECT count(*)::int n FROM prices WHERE variant_id = $1 AND company_id = $2`, [variantOk, companyA]);
    assert.equal(all.rows[0].n, 2, 'tarix saqlanishi kerak');
  });

  test('joriy narx mahsulotlar ro\'yxatida ko\'rinadi', async () => {
    const r = jsonOf<{ products: { id: number; variants: { price: string }[] }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/products`, headers: bearer(ownerA) }));
    assert.equal(Number(r.products[0].variants[0].price), 16000);
  });

  test('biriktirilmagan mahsulot varianti narxlanmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantNotAssigned}/price`, headers: bearer(ownerA), payload: { amount: 1 } });
    assert.equal(r.statusCode, 409);
  });

  test('boshqa firma egasi bu firma variantiga narx qo\'ya olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyB}/variants/${variantOk}/price`, headers: bearer(ownerB), payload: { amount: 1 } });
    assert.equal(r.statusCode, 409, 'B firmaga bu mahsulot biriktirilmagan');
  });

  test('manfiy narx va noto\'g\'ri valyuta rad etiladi', async () => {
    const neg = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantOk}/price`, headers: bearer(ownerA), payload: { amount: -5 } });
    assert.equal(neg.statusCode, 400);
    const cur = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantOk}/price`, headers: bearer(ownerA), payload: { amount: 5, currency: 'EUR' } });
    assert.equal(cur.statusCode, 400);
  });
});

describe('chegirmalar (§19)', () => {
  let discountId = 0;

  test('foiz 0..100 oralig\'ida bo\'lishi shart', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/discounts`, headers: bearer(ownerA), payload: { productId: productOk, percent: 150 } });
    assert.equal(r.statusCode, 400);
  });

  test('chegirma yaratiladi va ro\'yxatda ko\'rinadi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/discounts`, headers: bearer(ownerA), payload: { productId: productOk, percent: 10 } });
    assert.equal(r.statusCode, 200, r.body);
    discountId = jsonOf<{ id: number }>(r).id;
    const list = jsonOf<{ discounts: { id: number }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/discounts`, headers: bearer(ownerA) }));
    assert.ok(list.discounts.some((d) => d.id === discountId));
  });

  test('biriktirilmagan mahsulotga chegirma yo\'q', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/discounts`, headers: bearer(ownerA), payload: { productId: productNotAssigned, percent: 5 } });
    assert.equal(r.statusCode, 409);
  });

  test('chegirma tugatiladi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/discounts/${discountId}/end`, headers: bearer(ownerA) });
    assert.equal(r.statusCode, 200);
    const list = jsonOf<{ discounts: { id: number }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/discounts`, headers: bearer(ownerA) }));
    assert.ok(!list.discounts.some((d) => d.id === discountId));
  });
});

describe('buyurtmalar (§23)', () => {
  test('firmaning do\'konlaridan buyurtmalar ko\'rinadi, boshqasiniki yo\'q', async () => {
    const r = jsonOf<{ orders: { id: number }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/orders`, headers: bearer(ownerA) }));
    assert.deepEqual(r.orders.map((o) => o.id).sort(), [orderId, orderId2].sort());
    const b = jsonOf<{ orders: unknown[] }>(await app.inject({ method: 'GET', url: `/companies/${companyB}/orders`, headers: bearer(ownerB) }));
    assert.equal(b.orders.length, 0);
  });

  test('ruxsat etilgan o\'tish: new → accepted → preparing → shipped → delivered', async () => {
    for (const to of ['accepted', 'preparing', 'shipped', 'delivered']) {
      const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/orders/${orderId}/status`, headers: bearer(ownerA), payload: { status: to } });
      assert.equal(r.statusCode, 200, `${to}: ${r.body}`);
    }
  });

  test('terminal holatdan chiqib bo\'lmaydi, o\'tkazib yuborib bo\'lmaydi', async () => {
    const skip = await app.inject({ method: 'POST', url: `/companies/${companyA}/orders/${orderId2}/status`, headers: bearer(ownerA), payload: { status: 'shipped' } });
    assert.equal(skip.statusCode, 409);
    const rej = await app.inject({ method: 'POST', url: `/companies/${companyA}/orders/${orderId2}/status`, headers: bearer(ownerA), payload: { status: 'rejected' } });
    assert.equal(rej.statusCode, 200);
    const back = await app.inject({ method: 'POST', url: `/companies/${companyA}/orders/${orderId2}/status`, headers: bearer(ownerA), payload: { status: 'accepted' } });
    assert.equal(back.statusCode, 409);
  });

  test('boshqa firma egasi buyurtmani o\'zgartira olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyB}/orders/${orderId}/status`, headers: bearer(ownerB), payload: { status: 'accepted' } });
    assert.equal(r.statusCode, 404, 'buyurtma B firmaning do\'koniga tegishli emas');
  });
});

describe('xodimlar (§12)', () => {
  let managerRoleId = 0;

  test('egasi menejer qo\'shadi, menejer firma buyurtmalarini ko\'radi', async () => {
    const add = await app.inject({ method: 'POST', url: `/companies/${companyA}/staff`, headers: bearer(ownerA), payload: { telegramId: MANAGER_TG, roleCode: 'manager' } });
    assert.equal(add.statusCode, 200, add.body);
    const list = await app.inject({ method: 'GET', url: `/companies/${companyA}/orders`, headers: bearer(managerTok) });
    assert.equal(list.statusCode, 200);
  });

  test('menejerda narx o\'zgartirish huquqi yo\'q', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${variantOk}/price`, headers: bearer(managerTok), payload: { amount: 1 } });
    assert.equal(r.statusCode, 403);
  });

  test('egasi xodimlar ro\'yxatini ko\'radi va menejerni olib tashlaydi', async () => {
    const list = jsonOf<{ staff: { id: number; role: string }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/staff`, headers: bearer(ownerA) }));
    const m = list.staff.find((s) => s.role === 'manager');
    assert.ok(m);
    managerRoleId = m.id;
    const del = await app.inject({ method: 'DELETE', url: `/companies/${companyA}/staff/${managerRoleId}`, headers: bearer(ownerA) });
    assert.equal(del.statusCode, 200);
  });

  test('olib tashlangan xodim endi kira olmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/companies/${companyA}/orders`, headers: bearer(managerTok) });
    assert.equal(r.statusCode, 403);
  });

  test('firma egasini olib tashlab bo\'lmaydi', async () => {
    const owner = jsonOf<{ staff: { id: number; role: string }[] }>(await app.inject({ method: 'GET', url: `/companies/${companyA}/staff`, headers: bearer(ownerA) })).staff.find((s) => s.role === 'company_owner');
    assert.ok(owner);
    const r = await app.inject({ method: 'DELETE', url: `/companies/${companyA}/staff/${owner.id}`, headers: bearer(ownerA) });
    assert.equal(r.statusCode, 409);
  });
});
