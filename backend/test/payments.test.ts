// 11-bosqich testlari: to'lov va moliya. Qisman to'lov, ortiqcha to'lov rad, qaytarish chegarasi,
// onlayn webhook imzosi va idempotentligi, provayder ulanmagan bo'lsa aniq rad, moliyaviy daftar.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { signWebhook } from '../src/payments.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-pay';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;
const WEBHOOK_SECRET = 'test-webhook-secret-123';

// 016 protokoli: har yuborishda yangi nonce va joriy timestamp; imzo "<ts>.<kanonik JSON>" ustida.
let nonceN = 0;
function signed(body: Record<string, unknown>, sigOverride?: string): { payload: Record<string, unknown>; headers: Record<string, string> } {
  const payload = { ...body, nonce: `pay-nonce-${Date.now()}-${++nonceN}` };
  const ts = Math.floor(Date.now() / 1000);
  return { payload, headers: { 'x-payment-signature': sigOverride ?? signWebhook(payload, WEBHOOK_SECRET, ts), 'x-payment-timestamp': String(ts) } };
}

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let storeOwnerBTok = '';
let custTok = '';
let storeA = 0;
let storeB = 0;
let companyId = 0;
let o1 = 0;
let o2 = 0;
let oCancelled = 0;
let paymentCash = 0;
let paymentCard = 0;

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
async function ledgerBalance(storeId: number): Promise<number> {
  const r = (await app.inject({ method: 'GET', url: `/stores/${storeId}/ledger`, headers: bearer(storeOwnerTok) })).json();
  return r.balance;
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
  const regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Toshkent') RETURNING id`, [reg.rows[0].id])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(9101);
  storeOwnerTok = await tgLogin(9102);
  storeOwnerBTok = await tgLogin(9103);
  custTok = await tgLogin(9190);

  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 9101, name: 'Firma', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'P-1' } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } })).json().id;
  storeB = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon B', regionId } })).json().id;
  for (const s of [storeA, storeB]) await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(9102)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(9103)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeB } });

  // Buyurtmalar (to'g'ridan-to'g'ri): O1 19000 so'm, O2 7000 so'm, bekor qilingan
  const cust = await userIdOf(9190);
  o1 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'accepted', 19000) RETURNING id`, [cust, storeA])).rows[0].id);
  o2 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'accepted', 7000) RETURNING id`, [cust, storeA])).rows[0].id);
  oCancelled = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'cancelled', 5000) RETURNING id`, [cust, storeA])).rows[0].id);
});

after(async () => { await app.close(); await pool.end(); });

describe('naqd va karta to\'lovi (qisman, ortiqcha emas)', () => {
  test('do\'kon egasi qisman naqd to\'lovni qayd etadi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${o1}/payments`, headers: bearer(storeOwnerTok), payload: { method: 'cash', amount: 5000 } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'partial');
    assert.equal(r.json().due, 14000);
    paymentCash = r.json().paymentId;
  });

  test('qolgan summadan ortiq to\'lov rad', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${o1}/payments`, headers: bearer(storeOwnerTok), payload: { method: 'card', amount: 20000 } });
    assert.equal(r.statusCode, 409);
  });

  test('qolgan summa karta bilan yopiladi — buyurtma to\'liq to\'langan', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${o1}/payments`, headers: bearer(storeOwnerTok), payload: { method: 'card', amount: 14000 } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().status, 'paid');
    assert.equal(r.json().due, 0);
    paymentCard = r.json().paymentId;
  });

  test('mijoz to\'lovni qayd eta olmaydi; boshqa do\'kon egasi ham', async () => {
    const cust = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${o2}/payments`, headers: bearer(custTok), payload: { method: 'cash', amount: 100 } });
    assert.equal(cust.statusCode, 403);
    const other = await app.inject({ method: 'POST', url: `/stores/${storeB}/orders/${o2}/payments`, headers: bearer(storeOwnerBTok), payload: { method: 'cash', amount: 100 } });
    assert.equal(other.statusCode, 404, 'o2 do\'kon A ga tegishli');
  });

  test('bekor qilingan buyurtmaga to\'lov yo\'q', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/orders/${oCancelled}/payments`, headers: bearer(storeOwnerTok), payload: { method: 'cash', amount: 100 } });
    assert.equal(r.statusCode, 409);
  });
});

describe('qaytarish', () => {
  test('sabab qisqa bo\'lsa rad; summa to\'langandan oshsa rad', async () => {
    const short = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${paymentCard}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 1000, reason: 'a' } });
    assert.equal(short.statusCode, 400);
    const big = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${paymentCard}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 99999, reason: 'katta qaytarish' } });
    assert.equal(big.statusCode, 409);
  });

  test('qisman qaytarish: buyurtma qisman holatiga, daftar kamayadi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${paymentCard}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 4000, reason: 'nuqsonli mahsulot' } });
    assert.equal(r.statusCode, 200, r.body);
    // Net 15000 < jami 19000: buyurtma hali to'liq emas — 'partial'
    assert.equal(r.json().status, 'partial');
    assert.equal(await ledgerBalance(storeA), 15000);
  });

  test('bir to\'lovning qolgan qaytarish chegarasidan oshmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${paymentCard}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 10001, reason: 'qolgan chegara' } });
    assert.equal(r.statusCode, 409);
  });
});

describe('onlayn to\'lov: provayder ulanmagan bo\'lsa aniq rad', () => {
  test('webhook sirtisiz onlayn to\'lov 503, yozuv yaratilmaydi', async () => {
    delete process.env.PAYMENT_WEBHOOK_SECRET;
    const r = await app.inject({ method: 'POST', url: `/me/orders/${o2}/payments`, headers: bearer(custTok), payload: { method: 'online' } });
    assert.equal(r.statusCode, 503);
    const n = await pool.query('SELECT count(*)::int n FROM payments WHERE order_id = $1', [o2]);
    assert.equal(n.rows[0].n, 0);
  });
});

describe('onlayn webhook: imzo, idempotentlik, summa tekshiruvi', () => {
  let pid = 0;

  test('provayder ulangach onlayn to\'lov yaratiladi (kutilmoqda)', async () => {
    process.env.PAYMENT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const r = await app.inject({ method: 'POST', url: `/me/orders/${o2}/payments`, headers: bearer(custTok), payload: { method: 'online' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().amount, 7000);
    pid = r.json().paymentId;
  });

  test('noto\'g\'ri imzo rad, hech narsa o\'zgarmaydi', async () => {
    const body = { paymentId: pid, externalId: 'EXT-1', amount: 7000, status: 'paid' };
    const r = await app.inject({ method: 'POST', url: '/payments/webhook', ...signed(body, 'deadbeef') });
    assert.equal(r.statusCode, 401);
    const st = await pool.query('SELECT status FROM payments WHERE id = $1', [pid]);
    assert.equal(st.rows[0].status, 'pending');
  });

  test('summa mos kelmasa rad va kritik ogohlantirish yoziladi', async () => {
    const body = { paymentId: pid, externalId: 'EXT-BAD', amount: 6000, status: 'paid' };
    const r = await app.inject({ method: 'POST', url: '/payments/webhook', ...signed(body) });
    assert.equal(r.statusCode, 409);
    const a = await pool.query(`SELECT count(*)::int n FROM security_alerts WHERE kind = 'payment_amount_mismatch'`);
    assert.equal(a.rows[0].n, 1);
  });

  test('to\'g\'ri imzo va summa: to\'lov tasdiqlanadi, buyurtma to\'landi, daftarga yoziladi', async () => {
    const body = { paymentId: pid, externalId: 'EXT-OK-1', amount: 7000, status: 'paid' };
    const r = await app.inject({ method: 'POST', url: '/payments/webhook', ...signed(body) });
    assert.equal(r.statusCode, 200, r.body);
    const st = (await app.inject({ method: 'GET', url: `/me/orders/${o2}/payments`, headers: bearer(custTok) })).json();
    assert.equal(st.status, 'paid');
  });

  test('takroriy webhook ikki marta yozmaydi (duplicate)', async () => {
    const body = { paymentId: pid, externalId: 'EXT-OK-1', amount: 7000, status: 'paid' };
    const r = await app.inject({ method: 'POST', url: '/payments/webhook', ...signed(body) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().duplicate, true);
    const n = await pool.query(`SELECT count(*)::int n FROM finance_ledger WHERE payment_id = $1`, [pid]);
    assert.equal(n.rows[0].n, 1);
  });

  test('qarama-qarshi holat (paid → failed) rad', async () => {
    const body = { paymentId: pid, externalId: 'EXT-OK-1', amount: 7000, status: 'failed' };
    const r = await app.inject({ method: 'POST', url: '/payments/webhook', ...signed(body) });
    assert.equal(r.statusCode, 409);
  });

  test('bir xil provayder ID ikki to\'lovga bog\'lanmaydi (unikal indeks)', async () => {
    const o3 = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ((SELECT id FROM users WHERE telegram_id = 9190), $1, 'accepted', 500) RETURNING id`, [storeA])).rows[0].id);
    const p3 = await pool.query(`INSERT INTO payments (order_id, provider, method, amount, status) VALUES ($1, 'online', 'online', 500, 'pending') RETURNING id`, [o3]);
    await assert.rejects(
      pool.query(`UPDATE payments SET external_id = 'EXT-OK-1', status = 'paid' WHERE id = $1`, [p3.rows[0].id]),
      (e: { code?: string }) => e.code === '23505',
    );
  });

  test('onlayn to\'lovni qaytarish provayder integratsiyasini talab qiladi (yolg\'on qaytarish yo\'q)', async () => {
    const online = await pool.query(`SELECT id FROM payments WHERE provider = 'online' AND status = 'paid' LIMIT 1`);
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${online.rows[0].id}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 100, reason: 'mijoz so\'radi' } });
    assert.equal(r.statusCode, 409);
    assert.match(r.json().error, /provayder/);
  });

  test('muvaffaqiyatsiz to\'lovni qaytarib bo\'lmaydi', async () => {
    const init = await app.inject({ method: 'POST', url: `/me/orders/${o2}/payments`, headers: bearer(custTok), payload: { method: 'online' } });
    assert.equal(init.statusCode, 409, 'o2 to\'liq to\'langan');
    const failed = await pool.query(`INSERT INTO payments (order_id, provider, method, amount, status) VALUES ($1, 'online', 'online', 100, 'failed') RETURNING id`, [o1]);
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/payments/${failed.rows[0].id}/refund`, headers: bearer(storeOwnerTok), payload: { amount: 50, reason: 'xato to\'lov' } });
    assert.equal(r.statusCode, 409);
  });
});

describe('moliyaviy daftar (§25): har do\'kon alohida', () => {
  test('do\'kon qoldig\'i = to\'lovlar − qaytarishlar', async () => {
    // Naqd 5000 + karta 14000 − qaytarish 4000 + onlayn 7000 = 22000
    assert.equal(await ledgerBalance(storeA), 22000);
  });

  test('firma daftari do\'konlar bo\'yicha alohida ko\'rsatadi', async () => {
    const r = (await app.inject({ method: 'GET', url: `/companies/${companyId}/ledger`, headers: bearer(ownerTok) })).json();
    const a = r.stores.find((s: { store_id: number }) => s.store_id === storeA);
    const b = r.stores.find((s: { store_id: number }) => s.store_id === storeB);
    assert.equal(Number(a.balance), 22000);
    assert.equal(Number(b.balance), 0);
  });

  test('daftar UPDATE va DELETE bilan o\'zgartirilmaydi', async () => {
    await assert.rejects(pool.query('UPDATE finance_ledger SET amount = 1'), /o'zgartirilmaydi/);
    await assert.rejects(pool.query('DELETE FROM finance_ledger'), /o'zgartirilmaydi/);
  });

  test('do\'kon B egasi A do\'kon daftarini ko\'ra olmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeA}/ledger`, headers: bearer(storeOwnerBTok) });
    assert.equal(r.statusCode, 403);
  });
});
