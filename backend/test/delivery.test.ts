// 12-bosqich testlari: yetkazib berish. Hudud va narx, bepul chegara, kuryer ruxsat chegarasi,
// yetkazish holati buyurtma holatini boshqaradi, olib ketish, bekor qilish, izolyatsiya.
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
const BOT = 'test-bot-token:AAH-delivery';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;
const PW = 'yetkazish-parol-1';

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let storeOwnerBTok = '';
let courierTok = '';
let managerTok = '';
let custTok = '';
let regionId = 0;
let companyId = 0;
let storeA = 0;
let storeB = 0;
let v1 = 0;
let dIn = 0;
let dOut = 0;
const COURIER_TG = 9305;
const MANAGER_TG = 9306;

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
let keySeq = 0;
// Savatga qo'shib buyurtma berish (yetkazish parametrlari bilan)
async function placeOrder(extra: Record<string, unknown> = {}) {
  // Muvaffaqiyatsiz urinishlar savatda qoldiradi: qatorni nolga tushirib, keyin aniq 2 dona qo'shamiz
  await app.inject({ method: 'PUT', url: `/stores/${storeA}/cart/items/${v1}`, headers: bearer(custTok), payload: { password: PW, qty: 0 } });
  await app.inject({ method: 'POST', url: `/stores/${storeA}/cart/items`, headers: bearer(custTok), payload: { password: PW, variantId: v1, qty: 2 } });
  return app.inject({
    method: 'POST', url: `/stores/${storeA}/orders`, headers: bearer(custTok),
    payload: { password: PW, idempotencyKey: `dlv-key-${++keySeq}-xxxx`, acceptPriceChanges: false, ...extra },
  });
}
async function setStoreDelivery(payload: Record<string, unknown>) {
  return app.inject({ method: 'PUT', url: `/stores/${storeA}/delivery`, headers: bearer(storeOwnerTok), payload });
}
async function deliveryOf(orderId: number) {
  return (await pool.query('SELECT status, method, fee, courier_user_id FROM deliveries WHERE order_id = $1', [orderId])).rows[0];
}
async function orderStatusOf(orderId: number): Promise<string> {
  return (await pool.query('SELECT status FROM orders WHERE id = $1', [orderId])).rows[0].status;
}
async function moveDelivery(token: string, did: number, body: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: `/stores/${storeA}/deliveries/${did}/status`, headers: bearer(token), payload: body });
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
  dIn = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Chilonzor', true) RETURNING id`, [regionId])).rows[0].id);
  dOut = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Yunusobod', true) RETURNING id`, [regionId])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(9301);
  storeOwnerTok = await tgLogin(9302);
  storeOwnerBTok = await tgLogin(9303);
  courierTok = await tgLogin(COURIER_TG);
  managerTok = await tgLogin(MANAGER_TG);
  custTok = await tgLogin(9390);

  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 9301, name: 'Firma', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'D-1' } });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId, allowed: true } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } })).json().id;
  storeB = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon B', regionId } })).json().id;
  for (const s of [storeA, storeB]) {
    await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: bearer(saToken) });
    await app.inject({ method: 'PUT', url: `/stores/${s}/passwords/public_customer`, headers: bearer(saToken), payload: { password: PW } });
  }
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(9302)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(9303)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeB } });

  // Do'kon A hududi: faqat dIn. Do'kon egasi shartlarni belgilaydi.
  await app.inject({ method: 'PUT', url: `/stores/${storeA}/districts`, headers: bearer(storeOwnerTok), payload: { districtIds: [dIn] } });
  await setStoreDelivery({ fee: 5000, etaMinutes: 45 });

  const product = (await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Sut' } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/products/${product}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: product } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${product}/visibility`, headers: bearer(ownerTok), payload: { visible: true } });
  await pool.query(`INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin)
                    VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = 9000), true)`, [companyId, product, regionId]);
  v1 = (await app.inject({ method: 'POST', url: `/admin/products/${product}/variants`, headers: bearer(saToken), payload: { sku: 'S-1', attributes: { hajm: '1 l' } } })).json().id;
  await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${v1}/price`, headers: bearer(ownerTok), payload: { amount: 5000 } });

  // Kuryer: do'kon xodimi (assistant) + delivery.handle ruxsati. Menejer: delivery.manage (rol orqali).
  await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(ownerTok), payload: { telegramId: COURIER_TG, roleCode: 'assistant', storeId: storeA } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(ownerTok), payload: { telegramId: MANAGER_TG, roleCode: 'manager', storeId: storeA } });
  const staff = (await app.inject({ method: 'GET', url: `/stores/${storeA}/staff`, headers: bearer(storeOwnerTok) })).json().staff;
  const courierUr = staff.find((s: { telegram_id: number }) => s.telegram_id === COURIER_TG).id;
  await app.inject({ method: 'POST', url: `/stores/${storeA}/staff/${courierUr}/grants`, headers: bearer(storeOwnerTok), payload: { permission: 'delivery.handle' } });
});

after(async () => { await app.close(); await pool.end(); });

describe('shartlar va hudud (§26)', () => {
  test('yetkazish shartlarini faqat do\'kon egasi belgilaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/delivery`, headers: bearer(custTok), payload: { fee: 1 } });
    assert.equal(r.statusCode, 403);
    const ok = await setStoreDelivery({ fee: 5000 });
    assert.equal(ok.statusCode, 200);
  });

  test('ochiq ma\'lumot: faqat do\'kon hududi va narx', async () => {
    const r = (await app.inject({ method: 'GET', url: `/stores/${storeA}/delivery-info`, headers: bearer(custTok) })).json();
    assert.equal(r.fee, 5000);
    assert.equal(r.etaMinutes, 45);
    assert.deepEqual(r.districts.map((d: { id: number }) => d.id), [dIn]);
  });

  test('yetkazish manzilsiz rad; hududdan tashqari tuman rad', async () => {
    const noAddr = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn });
    assert.equal(noAddr.statusCode, 400);
    const out = await placeOrder({ deliveryMethod: 'delivery', districtId: dOut, address: 'Yunusobod, 12-uy' });
    assert.equal(out.statusCode, 409);
    assert.match(out.json().error, /hudud/);
  });
});

describe('narx: yetkazish fee va bepul chegara (§26)', () => {
  let orderId = 0;

  test('yetkazish: jami = tovarlar + fee; yetkazish yozuvi kutilmoqda', async () => {
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 5-kvartal, 12' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().goods, 12000, 'tovarlar: 2×5000 + 20% ustama');
    assert.equal(r.json().fee, 5000);
    assert.equal(r.json().total, 17000);
    orderId = r.json().orderId;
    const d = await deliveryOf(orderId);
    assert.equal(d.status, 'pending');
    assert.equal(d.method, 'delivery');
    const info = (await app.inject({ method: 'GET', url: `/me/orders/${orderId}/delivery`, headers: bearer(custTok) })).json();
    assert.equal(info.eta_minutes, 45);
    assert.equal(Number(info.fee), 5000);
  });

  test('bepul chegaradan oshsa fee 0', async () => {
    await setStoreDelivery({ freeThreshold: 10000 });
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 7-uy' });
    assert.equal(r.json().fee, 0);
    assert.equal(r.json().total, 12000);
    await setStoreDelivery({ freeThreshold: null });
  });

  test('yetkazish o\'chirilgan bo\'lsa rad, olib ketish esa ishlaydi', async () => {
    await setStoreDelivery({ deliveryEnabled: false });
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 9-uy' });
    assert.equal(r.statusCode, 409);
    await setStoreDelivery({ deliveryEnabled: true });
  });
});

describe('holat zanjiri: buyurtma va kuryer (§26)', () => {
  let orderId = 0;
  let did = 0;

  test('qabul qilinmagan buyurtmani kuryerga topshirib bo\'lmaydi', async () => {
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 3-uy' });
    orderId = r.json().orderId;
    did = (await pool.query('SELECT id FROM deliveries WHERE order_id = $1', [orderId])).rows[0].id;
    const res = await moveDelivery(storeOwnerTok, did, { status: 'assigned', courierTelegramId: COURIER_TG });
    assert.equal(res.statusCode, 409);
  });

  test('do\'kon buyurtmani qabul qiladi, kuryer tayinlanadi; buyurtma "preparing"', async () => {
    await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${orderId}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    const res = await moveDelivery(storeOwnerTok, did, { status: 'assigned', courierTelegramId: COURIER_TG });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(await orderStatusOf(orderId), 'preparing');
  });

  test('ruxsatsiz odam kuryer bo\'la olmaydi; kuryer boshqa yetkazishni tayinlay olmaydi', async () => {
    const notCourier = await moveDelivery(storeOwnerTok, did, { status: 'assigned', courierTelegramId: 9390 });
    assert.equal(notCourier.statusCode, 409);
    const courierAssigns = await moveDelivery(courierTok, did, { status: 'assigned', courierTelegramId: COURIER_TG });
    assert.equal(courierAssigns.statusCode, 403);
  });

  test('kuryer olib ketadi → buyurtma "shipped"; yetkazadi → "delivered"', async () => {
    const pick = await moveDelivery(courierTok, did, { status: 'picked_up' });
    assert.equal(pick.statusCode, 200, pick.body);
    assert.equal(await orderStatusOf(orderId), 'shipped');
    const done = await moveDelivery(courierTok, did, { status: 'delivered' });
    assert.equal(done.statusCode, 200);
    assert.equal(await orderStatusOf(orderId), 'delivered');
    const again = await moveDelivery(courierTok, did, { status: 'delivered' });
    assert.equal(again.statusCode, 409, 'terminal holat');
  });

  test('"assigned" dan to\'g\'ridan-to\'g\'ri "delivered" ga o\'tib bo\'lmaydi', async () => {
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 4-uy' });
    const oid = r.json().orderId;
    const dd = (await pool.query('SELECT id FROM deliveries WHERE order_id = $1', [oid])).rows[0].id;
    await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${oid}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    await moveDelivery(storeOwnerTok, dd, { status: 'assigned', courierTelegramId: COURIER_TG });
    const skip = await moveDelivery(courierTok, dd, { status: 'delivered' });
    assert.equal(skip.statusCode, 409);
  });

  test('muvaffaqiyatsizlik sababsiz rad; sabab bilan qayd etiladi', async () => {
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 6-uy' });
    const oid = r.json().orderId;
    const dd = (await pool.query('SELECT id FROM deliveries WHERE order_id = $1', [oid])).rows[0].id;
    await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${oid}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    await moveDelivery(storeOwnerTok, dd, { status: 'assigned', courierTelegramId: COURIER_TG });
    // Sababsiz rad: menejer bilan (ruxsat avval tekshiriladi, keyin sabab)
    const noReason = await moveDelivery(managerTok, dd, { status: 'failed' });
    assert.equal(noReason.statusCode, 400);
    const ok = await moveDelivery(courierTok, dd, { status: 'failed', reason: 'mijoz telefonni olmadi' });
    assert.equal(ok.statusCode, 403, 'kuryer "failed" ni boshqara olmaydi (faqat manage)');
    const mgr = await moveDelivery(managerTok, dd, { status: 'failed', reason: 'mijoz telefonni olmadi' });
    assert.equal(mgr.statusCode, 200);
    const row = (await pool.query('SELECT status, failed_reason FROM deliveries WHERE id = $1', [dd])).rows[0];
    assert.equal(row.status, 'failed');
    assert.equal(row.failed_reason, 'mijoz telefonni olmadi');
  });
});

describe('olib ketish (§26)', () => {
  test('olib ketish buyurtmasiga kuryer kerak emas: "tayyor" → "topshirildi"', async () => {
    await setStoreDelivery({ pickupEnabled: true });
    const r = await placeOrder({});
    assert.equal(r.json().fee, 0);
    assert.equal(r.json().total, 12000);
    const oid = r.json().orderId;
    const d = await deliveryOf(oid);
    assert.equal(d.method, 'pickup');
    const did = (await pool.query('SELECT id FROM deliveries WHERE order_id = $1', [oid])).rows[0].id;
    await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${oid}/status`, headers: bearer(storeOwnerTok), payload: { status: 'accepted' } });
    const kur = await moveDelivery(storeOwnerTok, did, { status: 'assigned', courierTelegramId: COURIER_TG });
    assert.equal(kur.statusCode, 409, 'olib ketishga kuryer tayinlanmaydi');
    const ready = await moveDelivery(storeOwnerTok, did, { status: 'ready' });
    assert.equal(ready.statusCode, 200);
    const handed = await moveDelivery(storeOwnerTok, did, { status: 'delivered' });
    assert.equal(handed.statusCode, 200);
    assert.equal(await orderStatusOf(oid), 'delivered');
  });

  test('olib ketish o\'chirilgan bo\'lsa rad', async () => {
    await setStoreDelivery({ pickupEnabled: false });
    const r = await placeOrder({});
    assert.equal(r.statusCode, 409);
    await setStoreDelivery({ pickupEnabled: true });
  });
});

describe('bekor qilish va izolyatsiya', () => {
  test('xaridor yangi buyurtmani bekor qilsa yetkazish ham bekor bo\'ladi', async () => {
    const r = await placeOrder({ deliveryMethod: 'delivery', districtId: dIn, address: 'Chilonzor, 8-uy' });
    const oid = r.json().orderId;
    const c = await app.inject({ method: 'POST', url: `/me/orders/${oid}/cancel`, headers: bearer(custTok) });
    assert.equal(c.statusCode, 200);
    assert.equal((await deliveryOf(oid)).status, 'cancelled');
  });

  test('boshqa do\'kon egasi bu do\'kon yetkazishlarini ko\'ra olmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/deliveries`, headers: bearer(storeOwnerBTok) });
    assert.equal(r.statusCode, 403);
  });

  test('do\'kon egasi yetkazishlar ro\'yxatini ko\'radi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/deliveries`, headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 200);
    assert.ok(r.json().deliveries.length > 0);
  });

  test('bir buyurtmaga bitta yetkazish yozuvi', async () => {
    const oid = (await pool.query('SELECT order_id FROM deliveries LIMIT 1')).rows[0].order_id;
    await assert.rejects(pool.query('INSERT INTO deliveries (order_id, status) VALUES ($1, \'pending\')', [oid]), (e: { code?: string }) => e.code === '23505');
  });
});
