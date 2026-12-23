// §3.1 CRM qatlami: backoff, idempotency, tenant izolyatsiya, shifrlash, retry/failed, redact, adapterlar holati.
import { randomBytes } from 'node:crypto';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { openMigrated, adapter, setActor } from './_pglite.js';
import { backoffMs } from '../src/crm/backoff.js';
import { CrmError, UnsupportedAdapter, CRM_OPS, type CrmAdapter, type CrmType } from '../src/crm/adapter.js';
import { getAdapter, registeredTypes } from '../src/crm/registry.js';
import { saveConnection, getConnectionForTenant } from '../src/crm/connections.js';
import { enqueueJob, redact } from '../src/crm/queue.js';
import { runOnce } from '../src/crm/worker.js';

let db: PGlite;
let pool: ReturnType<typeof adapter>;
let companyA = 0;
let companyB = 0;
let storeA = 0;

before(async () => {
  process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
  db = await openMigrated();
  pool = adapter(db);
  await db.exec(`
    INSERT INTO users (id, telegram_id, full_name, status, is_super_admin) VALUES (1, 1001, 'Admin', 'active', false), (2, 2001, 'Owner', 'active', false);
    INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'O''zbekiston');
    INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'Toshkent');
    INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma A', 2, 'active'), (2, 'Firma B', 2, 'active');
    INSERT INTO stores (id, company_id, name, region_id, status) VALUES (1, 1, 'Baraka', 1, 'active');
  `);
  companyA = 1; companyB = 2; storeA = 1;
  await setActor(db, 1);
});
after(async () => { await db.close(); });

test('backoff: eksponensial, cap bilan', () => {
  assert.equal(backoffMs(1), 30_000);
  assert.equal(backoffMs(2), 60_000);
  assert.equal(backoffMs(3), 120_000);
  assert.equal(backoffMs(20), 3_600_000);
  assert.throws(() => backoffMs(0), RangeError);
});

test('adapter: vendor tasdiqlanmagan — hamma funksiya NOT_SUPPORTED, FILL izohi bor', async () => {
  const a = getAdapter('salesdoctor') as UnsupportedAdapter;
  for (const op of CRM_OPS) assert.equal(a.supports(op), false, op);
  await assert.rejects(a.pullProducts({}), (e: unknown) => e instanceof CrmError && e.code === 'NOT_SUPPORTED' && !e.retryable && /FILL/.test(e.message));
  assert.match(a.fillNote, /FILL/);
});

test('registry: 6 CRM turi ro\'yxatda, noma\'lum tur UNKNOWN_CRM', () => {
  assert.deepEqual(registeredTypes().sort(), ['amocrm', 'bitrix24', 'iiko', 'moysklad', 'salesdoctor', 'smartup']);
  assert.throws(() => getAdapter('nomalum'), (e: unknown) => e instanceof CrmError && e.code === 'UNKNOWN_CRM');
});

test('ulanish: kredensial shifrlangan saqlanadi, ochiq matn DB da yo\'q', async () => {
  const secret = 'SUPER-SECRET-TOKEN-123';
  const { id } = await saveConnection(pool as never, { companyId: companyA }, 'bitrix24', { webhook: secret }, null);
  const raw = await db.query('SELECT credentials_enc FROM crm_connections WHERE id = $1', [id]);
  const blob = Buffer.from(raw.rows[0].credentials_enc as Uint8Array).toString('latin1');
  assert.ok(!blob.includes(secret), 'ochiq kredensial DB da');
  const got = await getConnectionForTenant(pool as never, id, { companyId: companyA });
  assert.equal(got?.credentials.webhook, secret);
});

test('ulanish: bir vaqtda firma va do\'kon egasi bo\'lsa rad', async () => {
  await assert.rejects(saveConnection(pool as never, { companyId: 1, storeId: 1 }, 'iiko', {}, null));
});

test('tenant izolyatsiya: boshqa firma ulanishini o\'qiy olmaydi', async () => {
  const { id } = await saveConnection(pool as never, { companyId: companyA }, 'amocrm', { token: 'tA-111111' }, null);
  assert.equal(await getConnectionForTenant(pool as never, id, { companyId: companyB }), null);
  assert.ok(await getConnectionForTenant(pool as never, id, { companyId: companyA }));
});

test('tenant izolyatsiya: do\'kon egasi firma ulanishini ko\'rmaydi', async () => {
  const { id } = await saveConnection(pool as never, { companyId: companyB }, 'moysklad', { token: 'tB-222222' }, null);
  assert.equal(await getConnectionForTenant(pool as never, id, { storeId: storeA }), null);
});

test('idempotency: bir xil kalit ikki marta — bitta job', async () => {
  const { id: conn } = await saveConnection(pool as never, { storeId: storeA }, 'iiko', { key: 'iiko-key-999' }, null);
  const a = await enqueueJob(pool as never, { connectionId: conn, op: 'push_order', idempotencyKey: 'order-42', payload: { n: 1 } });
  const b = await enqueueJob(pool as never, { connectionId: conn, op: 'push_order', idempotencyKey: 'order-42', payload: { n: 1 } });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(a.id, b.id);
  const n = await db.query("SELECT count(*)::int AS n FROM crm_sync_jobs WHERE idempotency_key = 'order-42'");
  assert.equal(n.rows[0].n, 1);
});

test('redact: kredensial qiymati xato matnida yashiriladi', () => {
  assert.equal(redact('auth failed for key iiko-key-999', ['iiko-key-999']), 'auth failed for key [REDACTED]');
});

const DRAIN_AT = new Date('2100-01-01T00:00:00Z');
async function drain(): Promise<void> {
  while (await runOnce(pool as never, DRAIN_AT, () => fakeAdapter('smartup', async () => {}))) { /* navbatni bo'shatish */ }
}

function fakeAdapter(type: CrmType, behavior: () => Promise<unknown>): CrmAdapter {
  return {
    type,
    supports: () => true,
    testConnection: async () => { await behavior(); },
    pullProducts: async () => [], pullStock: async () => [], pullPrices: async () => [],
    pullOrders: async () => [], pullCustomers: async () => [],
    pushOrder: async () => { await behavior(); return { externalId: 'X1' }; },
    pushOrderStatus: async () => { await behavior(); },
  };
}

test('worker: muvaffaqiyatli push — job done, log success, connection active', async () => {
  await drain();
  const { id: conn } = await saveConnection(pool as never, { storeId: storeA }, 'smartup', { key: 'smart-key-1' }, null);
  await enqueueJob(pool as never, { connectionId: conn, op: 'push_order', idempotencyKey: 'ok-1', payload: {} });
  const now = new Date();
  const r = await runOnce(pool as never, now, () => fakeAdapter('smartup', async () => {}));
  assert.equal(r?.status, 'done');
  const j = await db.query("SELECT status, attempts FROM crm_sync_jobs WHERE idempotency_key = 'ok-1'");
  assert.equal(j.rows[0].status, 'done');
  const log = await db.query("SELECT result FROM crm_sync_logs WHERE connection_id = $1 AND result = 'success'", [conn]);
  assert.ok(log.rows.length > 0);
});

test('worker: tarmoq xatosi — backoff bilan qayta navbat, max urinishdan keyin failed', async () => {
  await drain();
  const { id: conn } = await saveConnection(pool as never, { storeId: storeA }, 'bitrix24', { webhook: 'bx-hook-7777' }, null);
  await enqueueJob(pool as never, { connectionId: conn, op: 'push_order', idempotencyKey: 'net-1', payload: {} });
  const now = new Date();
  const netFail = () => fakeAdapter('bitrix24', async () => { throw new CrmError('NETWORK', 'timeout bx-hook-7777'); });
  const r1 = await runOnce(pool as never, now, () => netFail());
  assert.equal(r1?.status, 'retry');
  const j1 = await db.query("SELECT status, attempts, run_after, last_error FROM crm_sync_jobs WHERE idempotency_key = 'net-1'");
  assert.equal(j1.rows[0].status, 'queued');
  assert.equal(new Date(j1.rows[0].run_after).getTime(), now.getTime() + 30_000);
  assert.ok(!String(j1.rows[0].last_error).includes('bx-hook-7777'), 'kredensial xato matnida qoldi');
  // hali vaqti kelmagan: navbat bo'sh
  assert.equal(await runOnce(pool as never, now, () => netFail()), null);
  // max urinish (6) ga yetguncha
  let t = new Date(now);
  let last: string | undefined;
  for (let i = 0; i < 10; i++) {
    t = new Date(t.getTime() + 4 * 3_600_000);
    const r = await runOnce(pool as never, t, () => netFail());
    if (r) last = r.status;
    if (last === 'failed') break;
  }
  assert.equal(last, 'failed');
  const j2 = await db.query("SELECT status, attempts FROM crm_sync_jobs WHERE idempotency_key = 'net-1'");
  assert.equal(j2.rows[0].status, 'failed');
  assert.equal(j2.rows[0].attempts, 6);
});

test('worker: AUTH xatosi qayta urinilmaydi — darhol failed', async () => {
  await drain();
  const { id: conn } = await saveConnection(pool as never, { companyId: companyA }, 'iiko', { key: 'bad-key-5555' }, null);
  await enqueueJob(pool as never, { connectionId: conn, op: 'push_order', idempotencyKey: 'auth-1', payload: {} });
  const now = new Date();
  const r = await runOnce(pool as never, now, () => fakeAdapter('iiko', async () => { throw new CrmError('AUTH', 'bad key'); }));
  assert.equal(r?.status, 'failed');
  const c = await db.query('SELECT status, last_error_code FROM crm_connections WHERE id = $1', [conn]);
  assert.equal(c.rows[0].status, 'error');
  assert.equal(c.rows[0].last_error_code, 'AUTH');
});

test('worker: NOT_SUPPORTED adapter — job failed, soxta "sinxronlandi" yo\'q', async () => {
  await drain();
  const { id: conn } = await saveConnection(pool as never, { companyId: companyB }, 'salesdoctor', { token: 'sd-token-0000' }, null);
  await enqueueJob(pool as never, { connectionId: conn, op: 'pull_products', idempotencyKey: 'ns-1', payload: {} });
  const r = await runOnce(pool as never, new Date(), (t) => getAdapter(t));
  assert.equal(r?.status, 'failed');
  const log = await db.query("SELECT result, error_code FROM crm_sync_logs WHERE connection_id = $1 ORDER BY id DESC LIMIT 1", [conn]);
  assert.equal(log.rows[0].result, 'error');
  assert.equal(log.rows[0].error_code, 'NOT_SUPPORTED');
});
