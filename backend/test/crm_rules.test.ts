// CRM qoidalari (audit §3.1): holat mapping, minimal summa, telefon, webhook imzosi, poll bucket, takliflar, ombor gate.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { openMigrated, adapter } from './_pglite.js';
import { mapIncomingStatus, prePushCheck, crmOrderPayload } from '../src/crm/order-rules.js';
import { verifyWebhookSignature, handleWebhook } from '../src/crm/webhook.js';
import { schedulePolls, canSyncStock } from '../src/crm/scheduler.js';
import { recordProductProposal, decideProposal } from '../src/crm/proposals.js';

let db: PGlite;
let pool: ReturnType<typeof adapter>;
let connId = 0;
const MAP = { 'vendor-accepted': 'accepted', 'vendor-preparing': 'preparing', 'vendor-shipped': 'shipped' } as const;

before(async () => {
  db = await openMigrated();
  pool = adapter(db);
  await db.exec(`
    INSERT INTO users (id, telegram_id, full_name, status, is_super_admin) VALUES (1, 1001, 'SA', 'active', false), (2, 2001, 'Owner', 'active', false);
    INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'X'); INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'T');
    INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma', 2, 'active');
    INSERT INTO stores (id, company_id, name, region_id, status) VALUES (1, 1, 'Baraka', 1, 'active');
    INSERT INTO crm_connections (id, company_id, crm_type, status) VALUES (1, 1, 'bitrix24', 'active');
  `);
  connId = 1;
});
after(async () => { await db.close(); });

test('holat mapping: ruxsat etilgan o\'tish qabul, ruxsatsiz rad', () => {
  assert.deepEqual(mapIncomingStatus('new', 'vendor-accepted', MAP), { ok: true, target: 'accepted' });
  assert.equal(mapIncomingStatus('new', 'vendor-shipped', MAP).ok, false);     // new -> shipped yo'q
  assert.equal(mapIncomingStatus('delivered', 'vendor-preparing', MAP).ok, false); // terminal
  assert.equal(mapIncomingStatus('new', 'noma-lum', MAP).ok, false);           // mapping yo'q
});

test('minimal summa: yetmasa rad; yetkazish to\'lovi minimalga qo\'shilmaydi', () => {
  assert.equal(prePushCheck({ subtotal: 90_000, deliveryFee: 0, minOrderAmount: 100_000 }).ok, false);
  assert.equal(prePushCheck({ subtotal: 100_000, deliveryFee: 20_000, minOrderAmount: 100_000 }).ok, true);
  assert.equal(prePushCheck({ subtotal: 100_000, deliveryFee: 20_000, minOrderAmount: 100_000 }).ok, true);
  assert.equal(prePushCheck({ subtotal: -1, deliveryFee: 0, minOrderAmount: 0 }).ok, false);
});

const ORDER = {
  id: 9, storeId: 1, subtotal: 150_000, deliveryFee: 10_000, status: 'accepted',
  customer: { name: 'Ali', phone: '+998901112233' }, lines: [{ productExternalId: 'P1', qty: 2, unitPrice: 75_000 }],
};
test('telefon: do\'kon buyurtmasida bor, firmaga ketmaydi', () => {
  assert.equal((crmOrderPayload(ORDER, { kind: 'store' }).customer as { phone: string }).phone, '+998901112233');
  assert.equal('customer' in crmOrderPayload(ORDER, { kind: 'company' }), false);
});

test('webhook imzosi: togri, notogri va ozgartirilgan tana', () => {
  const secret = 'whsec-test-123';
  const body = '{"event":"order","id":5}';
  const good = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyWebhookSignature(secret, body, good), true);
  assert.equal(verifyWebhookSignature(secret, body + ' ', good), false);       // tana o'zgardi
  assert.equal(verifyWebhookSignature('boshqa', body, good), false);           // kalit noto'g'ri
  assert.equal(verifyWebhookSignature(secret, body, 'abcd'), false);           // uzunlik
  assert.equal(verifyWebhookSignature(secret, body, 'zz'.repeat(32)), false);  // hex emas
});

test('webhook: notogri imzo - job yaratilmaydi; togri - bitta job (idempotent)', async () => {
  const secret = 'whsec-conn-1';
  await db.query(`UPDATE crm_connections SET credentials_enc = NULL WHERE id = $1`, [connId]);
  const parse = (raw: string) => ({ op: 'pull_products' as const, payload: JSON.parse(raw) });
  const body = '{"event":"product","id":77}';
  const bad = await handleWebhook(pool as never, { connectionId: connId, secret, rawBody: body, signatureHex: '00'.repeat(32), parse });
  assert.equal(bad.accepted, false);
  const sig = createHmac('sha256', secret).update(body).digest('hex');
  const a = await handleWebhook(pool as never, { connectionId: connId, secret, rawBody: body, signatureHex: sig, parse });
  const b = await handleWebhook(pool as never, { connectionId: connId, secret, rawBody: body, signatureHex: sig, parse });
  assert.equal(a.accepted, true);
  assert.equal(a.jobId, b.jobId);
});

test('poll: ombor o\'chirilgan firmada pull_stock yo\'q; yoqilgach bor; bucket ichida takror yo\'q', async () => {
  const now = new Date('2026-12-20T10:07:00Z');
  assert.equal(await canSyncStock(pool as never, 1), false);
  const first = await schedulePolls(pool as never, now);
  const stockJobs = await db.query("SELECT count(*)::int AS n FROM crm_sync_jobs WHERE op = 'pull_stock' AND idempotency_key LIKE 'poll:1:%'");
  assert.equal(stockJobs.rows[0].n, 0);
  assert.ok(first >= 3);
  assert.equal(await schedulePolls(pool as never, now), 0);                   // shu bucket — qayta yaratilmaydi
  await db.query('UPDATE companies SET inventory_enabled = true WHERE id = 1');
  assert.equal(await canSyncStock(pool as never, 1), true);
  await schedulePolls(pool as never, new Date('2026-12-20T10:22:00Z'));       // keyingi bucket
  const after2 = await db.query("SELECT count(*)::int AS n FROM crm_sync_jobs WHERE op = 'pull_stock' AND idempotency_key LIKE 'poll:1:%'");
  assert.equal(after2.rows[0].n, 1);
});

test('takliflar: CRM dan kelgan mahsulot pending; qayta yozilganda nomi yangilanadi; SA bo\'lmasa qaror yo\'q', async () => {
  await recordProductProposal(pool as never, connId, 'EXT-1', 'Non v1', { price: 1 });
  await recordProductProposal(pool as never, connId, 'EXT-1', 'Non v2', { price: 2 });
  const row = await db.query("SELECT id, name, status FROM crm_product_proposals WHERE external_id = 'EXT-1'");
  assert.equal(row.rows[0].name, 'Non v2');
  assert.equal(row.rows[0].status, 'pending');
  const id = Number(row.rows[0].id);
  await assert.rejects(decideProposal(pool as never, id, true, 2, false), /faqat Super Admin/);
  await decideProposal(pool as never, id, true, 1, true);
  await assert.rejects(decideProposal(pool as never, id, false, 1, true), /allaqachon/);
  await recordProductProposal(pool as never, connId, 'EXT-1', 'Non v3', {});
  const after = await db.query("SELECT name, status FROM crm_product_proposals WHERE id = $1", [id]);
  assert.equal(after.rows[0].status, 'approved');
  assert.equal(after.rows[0].name, 'Non v2');                                  // tasdiqlangan qator o'zgarmaydi
});
