// Telegram xabarnomalari (022): navbat, yuborish, qayta urinish, parol matnda yo'q; do'kon tasdig'i va parol ko'rsatish.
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
const SA_TG = 9800, OWNER_TG = 9801, OTHER_TG = 9802, CUST_TG = 9803, STORE_OWNER_TG = 9804, LIMITED_TG = 9805;
const sent: { chat: number; text: string }[] = [];
let failNext = 0;
const stubFetch = async (_url: string, init: { body: string }) => {
  if (failNext > 0) { failNext--; return { ok: false, status: 500 }; }
  const b = JSON.parse(init.body) as { chat_id: number; text: string };
  sent.push({ chat: b.chat_id, text: b.text });
  return { ok: true, status: 200 };
};

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', otherTok = '', custTok = '', storeOwnerTok = '';
let storeId = 0, pendingStoreId = 0;
let productId = 0, variantId = 0, otherCompanyId = 0, categoryId = 0;
let companyId = 0;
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
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300, notifications: 'off', notifyFetch: stubFetch });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(OWNER_TG);
  otherTok = await tgLogin(OTHER_TG);
  custTok = await tgLogin(CUST_TG);
  storeOwnerTok = await tgLogin(STORE_OWNER_TG);

  const co = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Katalog firma', ownerTelegramId: OWNER_TG, regionId, active: true } });
  companyId = Number(co.json().id);
  const oc = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Boshqa firma', ownerTelegramId: OTHER_TG, regionId, active: true } });
  otherCompanyId = Number(oc.json().id);
  productId = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Coca-Cola 1L', 'active') RETURNING id`, [companyId])).rows[0].id);
  variantId = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'COLA-1L') RETURNING id`, [productId])).rows[0].id);
  categoryId = Number((await pool.query(`INSERT INTO categories (name, is_active) VALUES ('Ichimliklar', true) RETURNING id`)).rows[0].id);
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [companyId, productId]);
  const st = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Yangi do\'kon', regionId } });
  pendingStoreId = Number(st.json().id);
});
after(async () => { await app.close(); await pool.end(); });

const flush = () => app.inject({ method: 'POST', url: '/admin/notifications/flush', headers: bearer(saToken) });
const uidOf = async (tg: number) => Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);

describe('xabarnoma navbati va yuborish', () => {
  test('firma yaratilganda egasiga xabar navbatga tushadi va yuboriladi', async () => {
    const r = await flush();
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(sent.some((m) => m.chat === OWNER_TG && m.text.includes('Firmangiz yaratildi')), JSON.stringify(sent));
  });

  test('qayta yuborish takror xabar yubormaydi', async () => {
    const before = sent.length;
    await flush();
    assert.equal(sent.length, before);
  });

  test('do\'kon tasdiqlanganda egasi va Super Admin xabar oladi; matnda parol yo\'q', async () => {
    const ap = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores/${pendingStoreId}/approve`, headers: bearer(ownerTok), payload: { storeOwnerTelegramId: STORE_OWNER_TG } });
    assert.equal(ap.statusCode, 200, ap.body);
    await flush();
    assert.ok(sent.some((m) => m.chat === STORE_OWNER_TG && m.text.includes('tasdiqlandi')));
    assert.ok(sent.some((m) => m.chat === SA_TG && m.text.includes('Ikki parolni yaratib')));
  });

  test('parol ko\'rsatilganda SA xabar oladi, lekin parol matnda yo\'q', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${pendingStoreId}/password/reveal`, headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 200, r.body);
    const pw = r.json().password as string;
    assert.equal(pw.length, 12);
    await flush();
    assert.ok(sent.some((m) => m.chat === SA_TG && m.text.includes('paroli egasi tomonidan ko\'rsatildi')));
    for (const m of sent) assert.ok(!m.text.includes(pw), 'parol Telegram matnida!');
    const stored = (await pool.query('SELECT text FROM telegram_notifications')).rows.map((x: { text: string }) => x.text);
    for (const t of stored) assert.ok(!t.includes(pw), 'parol navbatda!');
  });

  test('ikkinchi marta ko\'rsatish rad etiladi (409)', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${pendingStoreId}/password/reveal`, headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 409);
  });

  test('yuborish xatosi qayta uriniladi; 5 marta muvaffaqiyatsiz bo\'lsa failed', async () => {
    await pool.query(`INSERT INTO telegram_notifications (recipient_user_id, text, dedupe_key) VALUES ($1, 'sinov', 'retry-test')`, [await uidOf(OWNER_TG)]);
    failNext = 100;
    for (let i = 0; i < 5; i++) await flush();
    const row = (await pool.query(`SELECT status, attempts, last_error FROM telegram_notifications WHERE dedupe_key = 'retry-test'`)).rows[0];
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, 5);
    assert.ok(row.last_error.includes('500'));
    failNext = 0;
  });

  test('faqat Super Admin navbatni qo\'lda yuboradi (403 firma uchun)', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/notifications/flush', headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 403);
  });

  test('rasm so\'rovi: SA xabar oladi, qaror bo\'lsa firma egasi xabar oladi', async () => {
    const rq = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/image-permission-requests`, headers: bearer(ownerTok), payload: {} });
    assert.equal(rq.statusCode, 200, rq.body);
    const rid = Number(rq.json().id);
    await flush();
    assert.ok(sent.some((m) => m.chat === SA_TG && m.text.includes('Rasm ruxsati so\'rovi')));
    await app.inject({ method: 'POST', url: `/admin/image-permission-requests/${rid}/decision`, headers: bearer(saToken), payload: { approve: true } });
    await flush();
    assert.ok(sent.some((m) => m.chat === OWNER_TG && m.text.includes('tasdiqlandi, endi rasm')));
  });
});
