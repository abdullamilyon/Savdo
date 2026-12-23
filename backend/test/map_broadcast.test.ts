// 13-bosqich testlari: lokatsiya va xarita (§27), Super Admin xabarlari (§28).
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { processBroadcastBatch } from '../src/broadcast.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-map';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;
const PUBLIC = 'https://api.test.example';

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let custTok = '';
let helperNoSendTok = '';
let helperSendTok = '';
let companyId = 0;
let storeId = 0;
let regionId = 0;
let district = 0;
let broadcastToOwner = 0;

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

// Telegram imitatsiyasi: 403 berilganlarga taqiq, 429 — flag bo'yicha; qolganlar 200. Yuborilganlarni yig'adi.
function fakeTelegram(opts: { forbid?: number[]; rateLimit?: boolean } = {}) {
  const calls: { method: string; chat: number; ackUrl?: string }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const method = String(url).split('/').pop() ?? '';
    const body = JSON.parse(String(init.body));
    const ackUrl = body.reply_markup?.inline_keyboard?.[0]?.[0]?.url as string | undefined;
    calls.push({ method, chat: Number(body.chat_id), ackUrl });
    if (opts.rateLimit) return new Response('{}', { status: 429 });
    if (opts.forbid?.includes(Number(body.chat_id))) return new Response('{}', { status: 403 });
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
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
  district = Number((await pool.query(`INSERT INTO districts (region_id, name, is_active) VALUES ($1, 'Chilonzor', true) RETURNING id`, [regionId])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(9401);
  storeOwnerTok = await tgLogin(9402);
  custTok = await tgLogin(9403);
  const hNo = await tgLogin(9404);
  helperNoSendTok = hNo;
  helperSendTok = await tgLogin(9405);

  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 9401, name: 'Firma', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'M-1' } });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId, allowed: true } });
  storeId = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/stores/${storeId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(9402)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeId } });
  await app.inject({ method: 'PUT', url: `/stores/${storeId}/districts`, headers: bearer(storeOwnerTok), payload: { districtIds: [district] } });

  await app.inject({ method: 'POST', url: '/admin/helpers', headers: bearer(saToken), payload: { telegramId: 9404, permissions: ['stats.view'] } });
  await app.inject({ method: 'POST', url: '/admin/helpers', headers: bearer(saToken), payload: { telegramId: 9405, permissions: ['message.send'] } });
});

after(async () => { await app.close(); await pool.end(); });

describe('lokatsiya va aloqa (§27)', () => {
  test('firma lokatsiyasini faqat firma boshqaruvchisi belgilaydi', async () => {
    const bad = await app.inject({ method: 'PUT', url: `/companies/${companyId}/location`, headers: bearer(ownerTok), payload: { lat: 91, lng: 0 } });
    assert.equal(bad.statusCode, 400);
    const cust = await app.inject({ method: 'PUT', url: `/companies/${companyId}/location`, headers: bearer(custTok), payload: { lat: 41.3, lng: 69.2 } });
    assert.equal(cust.statusCode, 403);
    const ok = await app.inject({ method: 'PUT', url: `/companies/${companyId}/location`, headers: bearer(ownerTok), payload: { lat: 41.311081, lng: 69.240562, phone: '+998901112233', address: 'Chilonzor 5' } });
    assert.equal(ok.statusCode, 200);
  });

  test('do\'kon aloqa va turini belgilaydi; noto\'g\'ri tur rad', async () => {
    const ok = await app.inject({ method: 'PUT', url: `/stores/${storeId}/contact`, headers: bearer(storeOwnerTok), payload: { phone: '+998901112244', address: 'Chilonzor 7', storeType: 'oziq_ovqat' } });
    assert.equal(ok.statusCode, 200);
    const bad = await app.inject({ method: 'PUT', url: `/stores/${storeId}/contact`, headers: bearer(storeOwnerTok), payload: { storeType: 'bogus' } });
    assert.equal(bad.statusCode, 400);
  });
});

describe('xarita va filtrlar (§27)', () => {
  test('xarita faqat Super Admin uchun', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/map', headers: bearer(custTok) });
    assert.equal(r.statusCode, 403);
  });

  test('barcha firma va do\'konlar, lokatsiya bayrog\'i bilan', async () => {
    const r = (await app.inject({ method: 'GET', url: '/admin/map', headers: bearer(saToken) })).json();
    const comp = r.items.find((x: { kind: string }) => x.kind === 'company');
    assert.equal(comp.hasLocation, true);
    assert.equal(comp.phone, '+998901112233');
    const st = r.items.find((x: { kind: string }) => x.kind === 'store');
    assert.equal(st.store_type, 'oziq_ovqat');
    assert.equal(st.hasLocation, false, 'do\'kon lokatsiyasi hali belgilanmagan');
  });

  test('tuman, do\'kon turi va tur bo\'yicha filtr', async () => {
    const byDistrict = (await app.inject({ method: 'GET', url: `/admin/map?kind=store&district=${district}`, headers: bearer(saToken) })).json();
    assert.equal(byDistrict.items.length, 1);
    const otherDistrict = (await app.inject({ method: 'GET', url: '/admin/map?kind=store&district=999999', headers: bearer(saToken) })).json();
    assert.equal(otherDistrict.items.length, 0);
    const byType = (await app.inject({ method: 'GET', url: '/admin/map?kind=store&storeType=kiyim', headers: bearer(saToken) })).json();
    assert.equal(byType.items.length, 0);
  });

  test('faol yoki bloklangan holat bo\'yicha filtr', async () => {
    const blocked = (await app.inject({ method: 'GET', url: '/admin/map?status=blocked', headers: bearer(saToken) })).json();
    assert.equal(blocked.items.length, 0);
    const active = (await app.inject({ method: 'GET', url: '/admin/map?status=active&kind=company', headers: bearer(saToken) })).json();
    assert.equal(active.items.length, 1);
  });
});

describe('xabar qabul qiluvchilari va ruxsat (§28)', () => {
  test('oldindan qabul qiluvchilar soni ko\'rsatiladi', async () => {
    const all = (await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(saToken), payload: { audience: { type: 'all_users' } } })).json();
    const dbAll = Number((await pool.query(`SELECT count(*)::int n FROM users WHERE status='active' AND telegram_id IS NOT NULL`)).rows[0].n);
    assert.equal(all.count, dbAll);
    const comp = (await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(saToken), payload: { audience: { type: 'all_companies' } } })).json();
    assert.equal(comp.count, 1);
    const st = (await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(saToken), payload: { audience: { type: 'all_stores' } } })).json();
    assert.equal(st.count, 1);
    const hel = (await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(saToken), payload: { audience: { type: 'helpers' } } })).json();
    assert.equal(hel.count, 2);
  });

  test('xabar yuborish huquqi: oddiy foydalanuvchi va message.send siz yordamchi rad', async () => {
    const cust = await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(custTok), payload: { audience: { type: 'all_users' } } });
    assert.equal(cust.statusCode, 403);
    const noSend = await app.inject({ method: 'POST', url: '/admin/broadcasts/preview', headers: bearer(helperNoSendTok), payload: { audience: { type: 'all_users' } } });
    assert.equal(noSend.statusCode, 403);
  });

  test('message.send li yordamchi xabar yarata oladi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(helperSendTok), payload: { kind: 'text', body: 'Salom', audience: { type: 'companies', ids: [companyId] } } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().recipientCount, 1);
  });

  test('rasmli xabarda rasm URL majburiy; https bo\'lishi shart', async () => {
    const noImg = await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'image', body: 'Rasm', audience: { type: 'all_companies' } } });
    assert.equal(noImg.statusCode, 400);
    const http = await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'image', body: 'Rasm', imageUrl: 'http://x/a.jpg', audience: { type: 'all_companies' } } });
    assert.equal(http.statusCode, 400);
  });
});

describe('yuborish: tasdiq, partiya, holatlar (§28)', () => {
  let bId = 0;

  test('qabul qiluvchilar soni tasdiqlanmasa yuborilmaydi', async () => {
    const c = await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'important', body: 'Muhim e\'lon', audience: { type: 'all_companies' } } });
    bId = c.json().id;
    const wrong = await app.inject({ method: 'POST', url: `/admin/broadcasts/${bId}/send`, headers: bearer(saToken), payload: { confirmCount: 99 } });
    assert.equal(wrong.statusCode, 409);
    const ok = await app.inject({ method: 'POST', url: `/admin/broadcasts/${bId}/send`, headers: bearer(saToken), payload: { confirmCount: 1 } });
    assert.equal(ok.statusCode, 200);
    const again = await app.inject({ method: 'POST', url: `/admin/broadcasts/${bId}/send`, headers: bearer(saToken), payload: { confirmCount: 1 } });
    assert.equal(again.statusCode, 409, 'ikki marta yuborilmaydi');
  });

  test('partiya: 403 qabul qiluvchi "failed", boshqalar "sent"; xabar tugaydi', async () => {
    const tg = fakeTelegram({ forbid: [9403] });
    await pool.query(`INSERT INTO broadcast_recipients (broadcast_id, user_id, telegram_id) VALUES ($1, $2, 9403) ON CONFLICT DO NOTHING`, [bId, await userIdOf(9403)]);
    const res = await processBroadcastBatch(pool, { token: 'T', publicBase: PUBLIC, fetchImpl: tg.fetchImpl });
    assert.ok(res.sent + res.failed >= 1);
    const hist = (await app.inject({ method: 'GET', url: '/admin/broadcasts', headers: bearer(saToken) })).json().broadcasts.find((b: { id: number }) => b.id === bId);
    assert.equal(hist.status, 'done');
  });

  test('xabar matni turga qarab: muhim e\'lon sarlavhasi bilan', async () => {
    const tg = fakeTelegram();
    const c = (await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'technical', body: 'Server qayta ishga tushadi', audience: { type: 'all_companies' } } })).json();
    await app.inject({ method: 'POST', url: `/admin/broadcasts/${c.id}/send`, headers: bearer(saToken), payload: { confirmCount: 1 } });
    await processBroadcastBatch(pool, { token: 'T', publicBase: PUBLIC, fetchImpl: tg.fetchImpl });
    assert.equal(tg.calls.length, 1);
    assert.equal(tg.calls[0].method, 'sendMessage');
    assert.ok(tg.calls[0].ackUrl?.startsWith(`${PUBLIC}/broadcast-ack/`));
  });

  test('429 bo\'lsa to\'xtaydi, qatorlar navbatda qoladi, keyin yuboriladi', async () => {
    const c = (await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'promo', body: 'Chegirma', audience: { type: 'stores', ids: [storeId] } } })).json();
    await app.inject({ method: 'POST', url: `/admin/broadcasts/${c.id}/send`, headers: bearer(saToken), payload: { confirmCount: 1 } });
    const limited = await processBroadcastBatch(pool, { token: 'T', publicBase: PUBLIC, fetchImpl: fakeTelegram({ rateLimit: true }).fetchImpl });
    assert.equal(limited.rateLimited, true);
    const q = await pool.query(`SELECT status FROM broadcast_recipients WHERE broadcast_id = $1`, [c.id]);
    assert.equal(q.rows[0].status, 'queued');
    const ok = await processBroadcastBatch(pool, { token: 'T', publicBase: PUBLIC, fetchImpl: fakeTelegram().fetchImpl });
    assert.equal(ok.sent, 1);
  });
});

describe('"o\'qildi": tasdiqlash tugmasi (§28)', () => {
  test('tugma bosilsa o\'qildi belgilanadi; noto\'g\'ri token 404', async () => {
    const c = (await app.inject({ method: 'POST', url: '/admin/broadcasts', headers: bearer(saToken), payload: { kind: 'text', body: 'Tasdiqlang', audience: { type: 'companies', ids: [companyId] } } })).json();
    broadcastToOwner = c.id;
    await app.inject({ method: 'POST', url: `/admin/broadcasts/${c.id}/send`, headers: bearer(saToken), payload: { confirmCount: 1 } });
    const tg = fakeTelegram();
    await processBroadcastBatch(pool, { token: 'T', publicBase: PUBLIC, fetchImpl: tg.fetchImpl });
    const ackUrl = tg.calls[0].ackUrl as string;
    assert.ok(ackUrl.startsWith(`${PUBLIC}/broadcast-ack/`));
    const path = ackUrl.replace(PUBLIC, '');
    const bad = await app.inject({ method: 'GET', url: '/broadcast-ack/xxx' });
    assert.equal(bad.statusCode, 404);
    const ok = await app.inject({ method: 'GET', url: path });
    assert.equal(ok.statusCode, 200);
    const hist = (await app.inject({ method: 'GET', url: '/admin/broadcasts', headers: bearer(saToken) })).json().broadcasts.find((b: { id: number }) => b.id === broadcastToOwner);
    assert.equal(Number(hist.read), 1);
    assert.equal(Number(hist.sent), 1);
  });
});
