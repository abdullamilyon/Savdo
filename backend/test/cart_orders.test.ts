// 10-bosqich testlari: savat va buyurtma. Narx serverda qayta hisoblanadi, narx o'zgarishi tasdig'i,
// minimal summa, qoldiq chegarasi, idempotentlik, izolyatsiya, bekor qilish.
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
const BOT = 'test-bot-token:AAH-cart';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;
const PW = 'savat-parol-1';

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let custTok = '';
let cust2Tok = '';
let regionId = 0;
let companyId = 0;
let storeA = 0;
let storeB = 0;
let product = 0;
let v1 = 0;
let v2 = 0;
let vOut = 0;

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
const pwHeader = (pw = PW) => ({ ...bearer(custTok), 'x-store-password': pw });
async function userIdOf(tg: number): Promise<number> {
  return Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);
}
async function cartOf(token: string, storeId: number, pw = PW) {
  return (await app.inject({ method: 'GET', url: `/stores/${storeId}/cart`, headers: { ...bearer(token), 'x-store-password': pw } })).json();
}
async function addItem(token: string, storeId: number, variantId: number, qty: number, pw = PW) {
  return app.inject({ method: 'POST', url: `/stores/${storeId}/cart/items`, headers: bearer(token), payload: { password: pw, variantId, qty } });
}
async function checkout(token: string, storeId: number, key: string, accept = false) {
  return app.inject({ method: 'POST', url: `/stores/${storeId}/orders`, headers: bearer(token), payload: { password: PW, idempotencyKey: key, acceptPriceChanges: accept } });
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
  ownerTok = await tgLogin(8901);
  storeOwnerTok = await tgLogin(8902);
  custTok = await tgLogin(8990);
  cust2Tok = await tgLogin(8991);

  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 8901, name: 'Firma', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'CA-1' } });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId, allowed: true } });
  await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/inventory`, headers: bearer(saToken), payload: { enabled: true } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } })).json().id;
  storeB = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon B', regionId } })).json().id;
  for (const s of [storeA, storeB]) {
    await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: bearer(saToken) });
    await app.inject({ method: 'PUT', url: `/stores/${s}/passwords/public_customer`, headers: bearer(saToken), payload: { password: PW } });
  }
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(8902)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });

  product = (await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Non' } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/products/${product}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: product } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${product}/visibility`, headers: bearer(ownerTok), payload: { visible: true } });
  await pool.query(`INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin)
                    VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = 9000), true)`, [companyId, product, regionId]);
  v1 = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'N-1', attributes: { hajm: '1 kg' } } })).json().id;
  v2 = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'N-2', attributes: { hajm: '2 kg' } } })).json().id;
  vOut = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'N-0', attributes: { hajm: '0.5 kg' } } })).json().id;
  await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${v1}/price`, headers: bearer(ownerTok), payload: { amount: 5000 } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${v2}/price`, headers: bearer(ownerTok), payload: { amount: 8000 } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${vOut}/price`, headers: bearer(ownerTok), payload: { amount: 3000 } });
  for (const [v, q] of [[v1, 50], [v2, 50], [vOut, 0]] as const) {
    if (q > 0) await app.inject({ method: 'POST', url: `/stores/${storeA}/inventory/${v}/movements`, headers: bearer(storeOwnerTok), payload: { kind: 'in', qty: q, reason: 'boshlang\'ich qoldiq' } });
  }
  // Do'kon B da narx va qoldiq yo'q: savat izolyatsiyasi uchun
  await app.inject({ method: 'PUT', url: `/stores/${storeB}/settings`, headers: bearer(saToken), payload: { minOrderAmount: 0 } }).catch(() => undefined);
});

after(async () => { await app.close(); await pool.end(); });

describe('savat (§21)', () => {
  test('noto\'g\'ri parol savatni ochmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/cart`, headers: { ...bearer(custTok), 'x-store-password': 'xato' } });
    assert.equal(r.statusCode, 401);
    const add = await addItem(custTok, storeA, v1, 1, 'xato');
    assert.equal(add.statusCode, 401);
  });

  test('bo\'shliqda parolsiz so\'rov ham rad (header yo\'q)', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/cart`, headers: bearer(custTok) });
    assert.equal(r.statusCode, 400);
  });

  test('bu do\'konda yo\'q variant savatga tushmaydi, qoldig\'i yo\'q variant ham', async () => {
    const r = await addItem(custTok, storeA, 999999, 1);
    assert.equal(r.statusCode, 409);
    const out = await addItem(custTok, storeA, vOut, 1);
    assert.equal(out.statusCode, 409);
  });

  test('qo\'shiladi, qator va jami avtomatik hisoblanadi', async () => {
    assert.equal((await addItem(custTok, storeA, v1, 2)).statusCode, 200);
    assert.equal((await addItem(custTok, storeA, v2, 1)).statusCode, 200);
    const c = await cartOf(custTok, storeA);
    assert.equal(c.lines.length, 2);
    assert.equal(c.total, 21600, '(2×5000 + 8000) × 1.2 ustama');
    assert.equal(c.canCheckout, true);
  });

  test('qoldiqdan ortiq miqdor rad', async () => {
    const r = await addItem(custTok, storeA, v1, 100);
    assert.equal(r.statusCode, 409);
  });

  test('miqdor yangilanadi; 0 bo\'lsa qator o\'chadi', async () => {
    const put = await app.inject({ method: 'PUT', url: `/stores/${storeA}/cart/items/${v2}`, headers: bearer(custTok), payload: { password: PW, qty: 2 } });
    assert.equal(put.statusCode, 200);
    assert.equal((await cartOf(custTok, storeA)).total, 31200);
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/cart/items/${v2}`, headers: bearer(custTok), payload: { password: PW, qty: 1 } });
    assert.equal((await cartOf(custTok, storeA)).total, 21600);
  });
});

describe('buyurtma: narx, minimal summa, tasdiq (§22, §23)', () => {
  test('minimal summa bajarilmasa buyurtma rad', async () => {
    await pool.query('UPDATE stores SET min_order_amount = 50000 WHERE id = $1', [storeA]);
    const r = await checkout(custTok, storeA, 'key-min-0000001');
    assert.equal(r.statusCode, 409);
    assert.match(r.json().error, /minimal/);
    await pool.query('UPDATE stores SET min_order_amount = 0 WHERE id = $1', [storeA]);
  });

  test('narx o\'zgarganda xaridor tasdig\'isiz buyurtma rad; tafsilot qaytadi', async () => {
    await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${v2}/price`, headers: bearer(ownerTok), payload: { amount: 9000 } });
    const c = await cartOf(custTok, storeA);
    assert.equal(c.hasPriceChanges, true);
    const line = c.lines.find((l: { variantId: number }) => l.variantId === v2);
    assert.equal(line.priceChanged, true);
    assert.equal(line.unitPrice, 10800, '9000 + 20% ustama');
    const r = await checkout(custTok, storeA, 'key-price-000001');
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().details[0].variantId, v2);
  });

  test('tasdiqlangach buyurtma yaratiladi: narx serverdan, jami to\'g\'ri', async () => {
    const r = await checkout(custTok, storeA, 'key-ok-00000001', true);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().total, 22800, '(2×5000 + 1×9000) × 1.2');
    const detail = (await app.inject({ method: 'GET', url: `/me/orders/${r.json().orderId}`, headers: bearer(custTok) })).json();
    assert.equal(detail.status, 'new');
    const byVar = Object.fromEntries(detail.items.map((i: { variant_id: number; unit_price: string }) => [i.variant_id, Number(i.unit_price)]));
    assert.equal(byVar[v1], 6000);
    assert.equal(byVar[v2], 10800);
  });

  test('savat buyurtmadan keyin bo\'shaydi', async () => {
    const c = await cartOf(custTok, storeA);
    assert.equal(c.lines.length, 0);
    assert.equal(c.canCheckout, false);
  });

  test('bo\'sh savatdan buyurtma rad', async () => {
    const r = await checkout(custTok, storeA, 'key-empty-00001', true);
    assert.equal(r.statusCode, 409);
  });

  test('bir xil idempotency kaliti — takroriy buyurtma yaratmaydi', async () => {
    await addItem(custTok, storeA, v1, 1);
    const first = await checkout(custTok, storeA, 'key-idem-000001');
    assert.equal(first.statusCode, 200, first.body);
    await addItem(custTok, storeA, v1, 1);
    const again = await checkout(custTok, storeA, 'key-idem-000001');
    assert.equal(again.json().orderId, first.json().orderId);
    assert.equal(again.json().duplicate, true);
    const n = await pool.query(`SELECT count(*)::int n FROM orders WHERE idempotency_key = 'key-idem-000001'`);
    assert.equal(n.rows[0].n, 1);
  });
});

describe('izolyatsiya va bekor qilish', () => {
  test('savatlar do\'konlar bo\'yicha alohida; parol bir do\'konniki ikkinchisini ochmaydi', async () => {
    // Oldingi testlardan qolgan qatorni tozalaymiz: izolyatsiya tekshiriladi, qoldiq emas
    await app.inject({ method: 'PUT', url: `/stores/${storeA}/cart/items/${v1}`, headers: bearer(custTok), payload: { password: PW, qty: 0 } });
    const r = await app.inject({ method: 'GET', url: `/stores/${storeB}/cart`, headers: { ...bearer(custTok), 'x-store-password': 'parol-yo\'q-bu-yerda' } });
    assert.equal(r.statusCode, 401);
    const cA = await cartOf(custTok, storeA);
    const cB = await cartOf(custTok, storeB);
    assert.equal(cA.lines.length, 0);
    assert.equal(cB.lines.length, 0);
  });

  test('boshqa xaridor buyurtmasini ko\'ra olmaydi va bekor qila olmaydi', async () => {
    await addItem(custTok, storeA, v1, 1);
    const r = await checkout(custTok, storeA, 'key-own-0000001', true);
    const id = r.json().orderId;
    assert.equal((await app.inject({ method: 'GET', url: `/me/orders/${id}`, headers: bearer(cust2Tok) })).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: `/me/orders/${id}/cancel`, headers: bearer(cust2Tok) })).statusCode, 404);
  });

  test('\'new\' buyurtmani xaridor bekor qiladi, ikkinchi marta 409', async () => {
    await addItem(custTok, storeA, v1, 1);
    const r = await checkout(custTok, storeA, 'key-cancel-00001');
    const id = r.json().orderId;
    const c1 = await app.inject({ method: 'POST', url: `/me/orders/${id}/cancel`, headers: bearer(custTok) });
    assert.equal(c1.statusCode, 200);
    const c2 = await app.inject({ method: 'POST', url: `/me/orders/${id}/cancel`, headers: bearer(custTok) });
    assert.equal(c2.statusCode, 409);
    const list = (await app.inject({ method: 'GET', url: '/me/orders', headers: bearer(custTok) })).json();
    assert.ok(list.orders.some((o: { id: number; status: string }) => o.id === id && o.status === 'cancelled'));
  });

  test('qabul qilingan buyurtmani xaridor bekor qila olmaydi', async () => {
    await addItem(custTok, storeA, v1, 1);
    const r = await checkout(custTok, storeA, 'key-accept-0001');
    const id = r.json().orderId;
    const acc = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${id}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    assert.equal(acc.statusCode, 200, acc.body);
    const c = await app.inject({ method: 'POST', url: `/me/orders/${id}/cancel`, headers: bearer(custTok) });
    assert.equal(c.statusCode, 409);
  });

  test('bekor qilingan buyurtma qoldiqni o\'zgartirmaydi (qabul qilinmagan)', async () => {
    const before = await pool.query('SELECT qty FROM inventory WHERE store_id = $1 AND variant_id = $2', [storeA, v1]);
    await addItem(custTok, storeA, v1, 1);
    const r = await checkout(custTok, storeA, 'key-stock-00001');
    await app.inject({ method: 'POST', url: `/me/orders/${r.json().orderId}/cancel`, headers: bearer(custTok) });
    const after = await pool.query('SELECT qty FROM inventory WHERE store_id = $1 AND variant_id = $2', [storeA, v1]);
    assert.equal(Number(after.rows[0].qty), Number(before.rows[0].qty), 'faqat qabul qilinganda chiqadi');
  });
});
