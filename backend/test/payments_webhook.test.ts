// Onlayn to'lov webhook (016 protokoli): imzo = HMAC("<ts>.<kanonik JSON>"), vaqt oynasi, nonce replay himoyasi,
// idempotentlik, holat o'tishlari, summa mosligi, moliya yozuvi bir marta, external_id unique (015).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { signWebhook, WEBHOOK_WINDOW_SEC } from '../src/payments.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const SECRET = 'test-payment-webhook-secret';
const BOT = 'test-bot-token:AAH-webhook';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9960;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let orderId = 0;
let payA = 0, payB = 0, payC = 0;
let nonceSeq = 0;

const nowSec = () => Math.floor(Date.now() / 1000);
const freshNonce = () => `nonce-${Date.now()}-${++nonceSeq}-${randomBytes(4).toString('hex')}`;

// Yuborish: tana nonce ga ega bo'lmasa yangisi qo'shiladi. Imzo shu tana + ts bilan hisoblanadi.
type Msg = { body: Record<string, unknown>; ts: number; sig: string };
function build(body: Record<string, unknown>, o: { ts?: number; secret?: string } = {}): Msg {
  const full = 'nonce' in body ? body : { ...body, nonce: freshNonce() };
  const ts = o.ts ?? nowSec();
  return { body: full, ts, sig: signWebhook(full, o.secret ?? SECRET, ts) };
}
async function send(m: Msg, o: { sig?: string | null; ts?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const sig = o.sig === undefined ? m.sig : o.sig;
  const ts = o.ts === undefined ? String(m.ts) : o.ts;
  if (sig) headers['x-payment-signature'] = sig;
  if (ts !== null) headers['x-payment-timestamp'] = ts;
  return app.inject({ method: 'POST', url: '/payments/webhook', headers, payload: m.body as object });
}
const hook = (body: Record<string, unknown>, o: { ts?: number; secret?: string } = {}) => send(build(body, o));

const st = async (id: number) => (await pool.query('SELECT status, external_id FROM payments WHERE id = $1', [id])).rows[0];
const ledgerFor = async (paymentId: number) => (await pool.query('SELECT count(*)::int AS n FROM finance_ledger WHERE payment_id = $1', [paymentId])).rows[0].n;
const alerts = async () => (await pool.query(`SELECT count(*)::int AS n FROM security_alerts WHERE kind = 'payment_amount_mismatch'`)).rows[0].n;

before(async () => {
  process.env.PAYMENT_WEBHOOK_SECRET = SECRET;
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'SA', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  await saMfaLogin(app, pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'X') RETURNING id`);
  const regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'T') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  const own = await pool.query(`INSERT INTO users (telegram_id, full_name, status) VALUES (9961, 'Egasi', 'active') RETURNING id`);
  const cust = await pool.query(`INSERT INTO users (telegram_id, full_name, status) VALUES (9962, 'Mijoz', 'active') RETURNING id`);
  const comp = await pool.query(`INSERT INTO companies (name, owner_id, status) VALUES ('Firma', $1, 'active') RETURNING id`, [own.rows[0].id]);
  const store = await pool.query(`INSERT INTO stores (company_id, name, region_id, status, currency) VALUES ($1, 'Dokon', $2, 'active', 'UZS') RETURNING id`, [comp.rows[0].id, regionId]);
  const o = await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'accepted', 300) RETURNING id`, [cust.rows[0].id, store.rows[0].id]);
  orderId = Number(o.rows[0].id);
  const mk = async () => Number((await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'online', 100, 'pending') RETURNING id`, [orderId])).rows[0].id);
  payA = await mk(); payB = await mk(); payC = await mk();
});
after(async () => { await app.close(); await pool.end(); delete process.env.PAYMENT_WEBHOOK_SECRET; });

test('provayder sozlanmagan: 503', async () => {
  const saved = process.env.PAYMENT_WEBHOOK_SECRET;
  delete process.env.PAYMENT_WEBHOOK_SECRET;
  try {
    const r = await hook({ paymentId: payA, externalId: 'x1', amount: 100, status: 'paid' });
    assert.equal(r.statusCode, 503);
  } finally { process.env.PAYMENT_WEBHOOK_SECRET = saved; }
  assert.equal((await st(payA)).status, 'pending');
});

test('vaqt belgisi yo\'q / eski / kelajakda: 401, holat o\'zgarmaydi', async () => {
  const body = { paymentId: payA, externalId: 'ext-A', amount: 100, status: 'paid' };
  const m = build(body);
  assert.equal((await send(m, { ts: null })).statusCode, 401, 'ts yo\'q');
  assert.equal((await send(m, { ts: 'abc' })).statusCode, 401, 'ts raqam emas');
  const old = build(body, { ts: nowSec() - WEBHOOK_WINDOW_SEC - 60 });
  assert.equal((await send(old)).statusCode, 401, 'eski');
  const future = build(body, { ts: nowSec() + WEBHOOK_WINDOW_SEC + 60 });
  assert.equal((await send(future)).statusCode, 401, 'kelajak');
  assert.equal((await st(payA)).status, 'pending');
});

test('imzo: noto\'g\'ri / boshqa secret / ts o\'zgargan / tana o\'zgargan: 401', async () => {
  const body = { paymentId: payA, externalId: 'ext-A', amount: 100, status: 'paid', nonce: freshNonce() };
  const good = build(body);
  assert.equal((await send(good, { sig: null })).statusCode, 401, 'imzo yo\'q');
  assert.equal((await send(good, { sig: 'ab'.repeat(32) })).statusCode, 401, 'noto\'g\'ri imzo');
  assert.equal((await hook(body, { secret: 'boshqa-secret' })).statusCode, 401, 'boshqa secret');
  assert.equal((await send(good, { ts: String(good.ts - 1) })).statusCode, 401, 'ts o\'zgardi, imzo eski ts da');
  assert.equal((await send({ ...good, body: { ...good.body, amount: 999 } })).statusCode, 401, 'tana o\'zgardi');
  assert.equal((await send(good, { sig: good.sig.toUpperCase() })).statusCode, 401, 'katta harf hex');
  assert.equal((await st(payA)).status, 'pending');
});

test('nonce yo\'q / qisqa: 400 (sxema)', async () => {
  const r = await send(build({ paymentId: payA, externalId: 'ext-A', amount: 100, status: 'paid', nonce: 'x' }));
  assert.equal(r.statusCode, 400);
});

test('replay: bir xil xabar (ts + nonce) ikkinchi marta 409, to\'lov bir marta', async () => {
  const m = build({ paymentId: payA, externalId: 'ext-A', amount: 100, status: 'paid' });
  const first = await send(m);
  assert.equal(first.statusCode, 200, first.body);
  const second = await send(m);
  assert.equal(second.statusCode, 409, second.body);
  assert.equal(await ledgerFor(payA), 1);
});

test('to\'g\'ri imzo: to\'lov paid, external_id saqlanadi, moliya yozuvi 1 ta', async () => {
  const s = await st(payA);
  assert.equal(s.status, 'paid');
  assert.equal(s.external_id, 'ext-A');
  assert.equal(await ledgerFor(payA), 1);
});

test('idempotentlik: yangi nonce bilan bir xil hodisa — duplicate, moliya yozuvi yana yo\'q', async () => {
  const r = await hook({ paymentId: payA, externalId: 'ext-A', amount: 100, status: 'paid' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().duplicate, true);
  assert.equal(await ledgerFor(payA), 1);
});

test('ziddiyat: paid dan keyin failed kelsa 409, holat paid qoladi', async () => {
  const r = await hook({ paymentId: payA, externalId: 'ext-A', amount: 100, status: 'failed' });
  assert.equal(r.statusCode, 409);
  assert.equal((await st(payA)).status, 'paid');
});

test('summa mos kelmasa: 409, to\'lov pending, security_alert yoziladi', async () => {
  const before = await alerts();
  const r = await hook({ paymentId: payB, externalId: 'ext-B', amount: 99, status: 'paid' });
  assert.equal(r.statusCode, 409, r.body);
  assert.equal((await st(payB)).status, 'pending');
  assert.equal(await ledgerFor(payB), 0);
  assert.equal(await alerts(), before + 1);
});

test('failed hodisa: to\'lov failed, moliya yozuvi yo\'q', async () => {
  const r = await hook({ paymentId: payC, externalId: 'ext-C', amount: 100, status: 'failed' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await st(payC)).status, 'failed');
  assert.equal(await ledgerFor(payC), 0);
});

test('noma\'lum to\'lov: 404', async () => {
  const r = await hook({ paymentId: 999999, externalId: 'ext-Z', amount: 100, status: 'paid' });
  assert.equal(r.statusCode, 404);
});

test('kanonik JSON: kalit tartibi imzoga ta\'sir qilmaydi', async () => {
  const nonce = freshNonce();
  const ts = nowSec();
  const a = { paymentId: payB, externalId: 'ext-B2', amount: 100, status: 'paid', nonce };
  const reordered = { status: 'paid', amount: 100, externalId: 'ext-B2', paymentId: payB, nonce };
  assert.equal(signWebhook(a, SECRET, ts), signWebhook(reordered, SECRET, ts));
  const r = await send({ body: reordered, ts, sig: signWebhook(a, SECRET, ts) });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await st(payB)).status, 'paid');
});

test('external_id global unique (015): boshqa to\'lovga band ID — 409, to\'lov pending qoladi', async () => {
  const d = Number((await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'online', 50, 'pending') RETURNING id`, [orderId])).rows[0].id);
  const r = await hook({ paymentId: d, externalId: 'ext-A', amount: 50, status: 'paid' });
  assert.equal(r.statusCode, 409, r.body);
  assert.equal((await st(d)).status, 'pending');
  assert.equal(await ledgerFor(d), 0);
});

test('015 indeksi sxemada bor; NULL external_id takrorlanishi mumkin', async () => {
  const idx = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'payments_external_id_uniq'`);
  assert.equal(idx.rowCount, 1);
  assert.match(String(idx.rows[0].indexdef), /UNIQUE/i);
  await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'cash', 1, 'paid'), ($1, 'cash', 1, 'paid')`, [orderId]);
});

test('016: nonce jadvali bor va xabar qayta ishlanganda yoziladi', async () => {
  const n = (await pool.query('SELECT count(*)::int AS n FROM payment_webhook_nonces')).rows[0].n;
  assert.ok(n >= 1, `nonce yozuvi: ${n}`);
});
