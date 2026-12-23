// 9-bosqich testlari: mahsulot va ombor (§19, §20). Qoldiq harakatlari, tarix, minimal qoldiq, buyurtma chiqimi,
// firma rasm huquqi, firmalar narxining mustaqilligi.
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
const BOT = 'test-bot-token:AAH-inventory';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let customerTok = '';
let regionId = 0;
let companyA = 0;
let companyB = 0;
let storeA = 0;
let product = 0;
let v1 = 0;
let v2 = 0;
let orderId = 0;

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
async function invRow(variantId: number) {
  const r = (await app.inject({ method: 'GET', url: `/stores/${storeA}/inventory`, headers: bearer(storeOwnerTok) })).json();
  return r.items.find((i: { variant_id: number }) => i.variant_id === variantId);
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

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(8801);
  storeOwnerTok = await tgLogin(8802);
  customerTok = await tgLogin(8890);

  companyA = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 8801, name: 'Firma A', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyA}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyA}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'I-A' } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyA}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/stores/${storeA}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyA}/regions`, headers: bearer(saToken), payload: { regionId, allowed: true } });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(8802)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });
  await app.inject({ method: 'PUT', url: `/stores/${storeA}/passwords/public_customer`, headers: bearer(saToken), payload: { password: 'inv-parol-1' } });

  product = (await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Un' } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/products/${product}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId: companyA, productId: product } });
  await app.inject({ method: 'POST', url: `/companies/${companyA}/products/${product}/visibility`, headers: bearer(ownerTok), payload: { visible: true } });
  await pool.query(`INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin)
                    VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = 9000), true)`, [companyA, product, regionId]);
  v1 = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'UN-1', attributes: { hajm: '1 kg' } } })).json().id;
  v2 = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'UN-2', attributes: { hajm: '2 kg' } } })).json().id;
  await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${v1}/price`, headers: bearer(ownerTok), payload: { amount: 7000 } });
  await app.inject({ method: 'POST', url: `/companies/${companyA}/variants/${v2}/price`, headers: bearer(ownerTok), payload: { amount: 13000 } });

  // Buyurtma: 2 × v1, 1 × v2 (savat oqimi yo'q — to'g'ridan-to'g'ri)
  const cust = await userIdOf(8890);
  orderId = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 27000) RETURNING id`, [cust, storeA])).rows[0].id);
  await pool.query(`INSERT INTO order_items (order_id, variant_id, qty, unit_price) VALUES ($1, $2, 2, 7000), ($1, $3, 1, 13000)`, [orderId, v1, v2]);
});

after(async () => { await app.close(); await pool.end(); });

describe('ombor rejimlari (§20)', () => {
  test('ombor o\'chiq: mavjudlik rejimi, qoldiq o\'zgartirib bo\'lmaydi', async () => {
    const inv = (await app.inject({ method: 'GET', url: `/stores/${storeA}/inventory`, headers: bearer(storeOwnerTok) })).json();
    assert.equal(inv.inventoryMode, 'availability');
    const q = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}`, headers: bearer(storeOwnerTok), payload: { qty: 5 } });
    assert.equal(q.statusCode, 409);
    const a = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}/availability`, headers: bearer(storeOwnerTok), payload: { available: false } });
    assert.equal(a.statusCode, 200);
  });

  test('mavjudlik katalogda ko\'rinadi (ombor o\'chiq)', async () => {
    const cat = (await app.inject({ method: 'POST', url: `/stores/${storeA}/catalog`, headers: bearer(customerTok), payload: { password: 'inv-parol-1' } })).json();
    const p = cat.products.find((x: { id: number }) => x.id === product);
    assert.equal(p.variants.find((x: { id: number }) => x.id === v1).inStock, false);
  });

  test('super admin omborni yoqadi; endi mavjudlik qo\'lda o\'zgartirilmaydi', async () => {
    const on = await app.inject({ method: 'PUT', url: `/admin/companies/${companyA}/inventory`, headers: bearer(saToken), payload: { enabled: true } });
    assert.equal(on.statusCode, 200);
    const inv = (await app.inject({ method: 'GET', url: `/stores/${storeA}/inventory`, headers: bearer(storeOwnerTok) })).json();
    assert.equal(inv.inventoryMode, 'stock');
    const a = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}/availability`, headers: bearer(storeOwnerTok), payload: { available: true } });
    assert.equal(a.statusCode, 409);
  });

  test('ombor yoqiq: qoldiq katalogda qoldiqdan hisoblanadi', async () => {
    const cat = (await app.inject({ method: 'POST', url: `/stores/${storeA}/catalog`, headers: bearer(customerTok), payload: { password: 'inv-parol-1' } })).json();
    const p = cat.products.find((x: { id: number }) => x.id === product);
    assert.equal(p.variants.find((x: { id: number }) => x.id === v1).inStock, false, 'qoldiq 0');
  });
});

describe('kirim, chiqim, inventarizatsiya, tarix', () => {
  test('kirim qoldiqni oshiradi, sabab qisqa bo\'lsa rad', async () => {
    const bad = await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v1}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'in', qty: 10, reason: 'x' } });
    assert.equal(bad.statusCode, 400);
    const ok = await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v1}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'in', qty: 10, reason: 'yetkazib berish' } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().balance, 10);
  });

  test('chiqim qoldiqni kamaytiradi; yetarli bo\'lmasa rad, qoldiq o\'zgarmaydi', async () => {
    const out = await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v1}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'out', qty: 3, reason: 'yo\'qotilgan' } });
    assert.equal(out.json().balance, 7);
    const over = await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v1}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'out', qty: 100, reason: 'katta chiqim' } });
    assert.equal(over.statusCode, 409);
    assert.equal((await invRow(v1)).qty, 7);
  });

  test('inventarizatsiya farqi \'adjust\' sifatida yoziladi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}`, headers: bearer(storeOwnerTok), payload: { qty: 5, reason: 'hisob' } });
    assert.equal(r.statusCode, 200);
    const h = (await app.inject({ method: 'GET', url: `/stores/${storeA}/inventory/${v1}/movements`, headers: bearer(storeOwnerTok) })).json();
    assert.equal(h.movements[0].kind, 'adjust');
    assert.equal(h.movements[0].qty_delta, -2);
    assert.deepEqual(h.movements.map((m: { kind: string }) => m.kind).slice(0, 3), ['adjust', 'out', 'in']);
  });

  test('harakat tarixi o\'zgartirilmaydi va o\'chirilmaydi (DB trigger)', async () => {
    await assert.rejects(pool.query('UPDATE inventory_movements SET qty_delta = 999'), /o'zgartirilmaydi/);
    await assert.rejects(pool.query('DELETE FROM inventory_movements'), /o'zgartirilmaydi/);
  });

  test('minimal qoldiq: qoldiq chegaradan past bo\'lsa belgi', async () => {
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}/min`, headers: bearer(storeOwnerTok), payload: { minQty: 6 } });
    const row = await invRow(v1);
    assert.equal(row.low, true, `qty=${row.qty} min=${row.min_qty}`);
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v1}/min`, headers: bearer(storeOwnerTok), payload: { minQty: 0 } });
    assert.equal((await invRow(v1)).low, false);
  });
});

describe('buyurtma qabul qilinganda chiqim (§20)', () => {
  test('yetarli bo\'lmasa qabul rad, buyurtma \'new\' qoladi', async () => {
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/inventory/${v2}`, headers: bearer(storeOwnerTok), payload: { qty: 0 } });
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderId}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    assert.equal(r.statusCode, 409);
    const st = await pool.query('SELECT status FROM orders WHERE id = $1', [orderId]);
    assert.equal(st.rows[0].status, 'new');
  });

  test('yetarli bo\'lganda qabul qilinadi va qoldiq buyurtma miqdoriga kamayadi', async () => {
    await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v2}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'in', qty: 1, reason: 'yetkazib berish' } });
    const before1 = (await invRow(v1)).qty;
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderId}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await invRow(v1)).qty, before1 - 2);
    assert.equal((await invRow(v2)).qty, 0);
    const mv = await pool.query(`SELECT count(*)::int n FROM inventory_movements WHERE order_id = $1 AND kind = 'order'`, [orderId]);
    assert.equal(mv.rows[0].n, 2);
  });

  test('firma egasi orqali qabul ham qoldiqni kamaytiradi (bir yo\'l)', async () => {
    // Ikkinchi buyurtma: firma yo'li, qoldiq yetarli
    const cust = await userIdOf(8890);
    const o2 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 7000) RETURNING id`, [cust, storeA])).rows[0].id);
    await pool.query(`INSERT INTO order_items (order_id, variant_id, qty, unit_price) VALUES ($1, $2, 1, 7000)`, [o2, v1]);
    const before1 = (await invRow(v1)).qty;
    const r = await app.inject({ method: 'POST', url: `/companies/${companyA}/orders/${o2}/status`, headers: bearer(ownerTok), payload: { status: 'accepted' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await invRow(v1)).qty, before1 - 1);
  });
});

describe('firma huquqi: rasm va mahsulot (§18.5, §19)', () => {
  test('firma mahsulot nomi, rasmi, kategoriyasini o\'zgartira olmaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/products/${product}`, headers: bearer(ownerTok), payload: { name: 'Hack' } });
    assert.equal(r.statusCode, 403);
  });

  test('ruxsatsiz firma rasm qo\'sha olmaydi; SA ruxsat bergach qo\'shadi', async () => {
    const no = await app.inject({ method: 'POST', url: `/companies/${companyA}/products/${product}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/firma-1.jpg' } });
    assert.equal(no.statusCode, 403);
    await app.inject({ method: 'PUT', url: `/admin/companies/${companyA}/products/${product}/images-permission`, headers: bearer(saToken), payload: { allowed: true } });
    const ok = await app.inject({ method: 'POST', url: `/companies/${companyA}/products/${product}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/firma-1.jpg', variantId: v1 } });
    assert.equal(ok.statusCode, 200, ok.body);
    const cat = (await app.inject({ method: 'POST', url: `/stores/${storeA}/catalog`, headers: bearer(customerTok), payload: { password: 'inv-parol-1' } })).json();
    assert.ok(cat.products.find((x: { id: number }) => x.id === product).images.includes('https://cdn.example.uz/firma-1.jpg'));
  });

  test('firma faqat o\'z rasmini o\'chiradi; http rad', async () => {
    const http = await app.inject({ method: 'POST', url: `/companies/${companyA}/products/${product}/images`, headers: bearer(ownerTok), payload: { url: 'http://x.example/a.jpg' } });
    assert.equal(http.statusCode, 400);
    const sa = await app.inject({ method: 'POST', url: `/admin/products/${product}/images`, headers: bearer(saToken), payload: { url: 'https://cdn.example.uz/sa.jpg' } });
    const del = await app.inject({ method: 'DELETE', url: `/companies/${companyA}/product-images/${sa.json().id}`, headers: bearer(ownerTok) });
    assert.equal(del.statusCode, 404, 'SA rasmini firma o\'chira olmaydi');
  });
});

describe('firmalar narxi mustaqil (§19)', () => {
  test('ikkinchi firma bir xil variantga o\'z narxini qo\'yadi, birinchisi o\'zgarmaydi', async () => {
    const ownerB = await tgLogin(8803);
    companyB = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 8803, name: 'Firma B', regionId } })).json().id;
    await app.inject({ method: 'POST', url: `/admin/companies/${companyB}/approve`, headers: bearer(saToken) });
    await app.inject({ method: 'POST', url: `/admin/companies/${companyB}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'I-B' } });
    await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId: companyB, productId: product } });
    await app.inject({ method: 'POST', url: `/companies/${companyB}/variants/${v1}/price`, headers: bearer(ownerB), payload: { amount: 9999 } });
    const a = (await app.inject({ method: 'GET', url: `/companies/${companyA}/products`, headers: bearer(ownerTok) })).json();
    const b = (await app.inject({ method: 'GET', url: `/companies/${companyB}/products`, headers: bearer(ownerB) })).json();
    const priceA = a.products[0].variants.find((x: { variantId: number }) => x.variantId === v1).price;
    const priceB = b.products[0].variants.find((x: { variantId: number }) => x.variantId === v1).price;
    assert.equal(Number(priceA), 7000);
    assert.equal(Number(priceB), 9999);
  });
});
