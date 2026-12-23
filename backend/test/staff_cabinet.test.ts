// 7-bosqich testlari: menejer va yordamchi xodimlar. Ish joylari, egasi tomonidan huquq berish/bekor qilish,
// o'z-o'ziga huquq berish bloki, egasining maxfiy parolidan uzoqlik.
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
const BOT = 'test-bot-token:AAH-staff';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let storeOwnerTok = '';
let managerTok = '';
let assistantTok = '';
let storeAssistantTok = '';
let customerTok = '';
let companyId = 0;
let storeA = 0;
let regionId = 0;
let variantId = 0;
let oA = 0;
let oB = 0;
let oC = 0;
let urManager = 0;
let urAssistant = 0;
let urStoreAssistant = 0;

const TG = { owner: 8601, storeOwner: 8602, manager: 8603, assistant: 8604, storeAssistant: 8605, customer: 8690 };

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
async function staffRowId(url: string, token: string, role: string, userTg?: number): Promise<number> {
  const body = (await app.inject({ method: 'GET', url, headers: bearer(token) })).json();
  const row = body.staff.find((s: { role: string; telegram_id: number }) => s.role === role && (userTg === undefined || s.telegram_id === userTg));
  assert.ok(row, `${role} topilmadi`);
  return row.id;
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
  regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Test viloyat') RETURNING id`, [reg.rows[0].id])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(TG.owner);
  storeOwnerTok = await tgLogin(TG.storeOwner);
  managerTok = await tgLogin(TG.manager);
  assistantTok = await tgLogin(TG.assistant);
  storeAssistantTok = await tgLogin(TG.storeAssistant);
  customerTok = await tgLogin(TG.customer);

  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: TG.owner, name: 'Firma', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'ST-1' } });
  storeA = (await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Do\'kon A', regionId } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/stores/${storeA}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/users/${await userIdOf(TG.storeOwner)}/roles`, headers: bearer(saToken), payload: { roleCode: 'store_owner', scopeType: 'store', scopeId: storeA } });

  // Mahsulot va variant (narx grant testi uchun)
  const p = Number((await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Non' } })).json().id);
  await app.inject({ method: 'POST', url: `/admin/products/${p}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: p } });
  variantId = Number((await pool.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [p, 'N-1'])).rows[0].id);

  // Xodimlar: menejer va yordamchi firma darajasida, do'kon yordamchisi do'kon darajasida.
  // Bepul limit 2 — uchinchi xodim uchun sotib olingan limit (§41.7 limit ishlashi boshqa testda)
  await pool.query('UPDATE company_staff_limits SET purchased_limit = 3 WHERE company_id = $1', [companyId]);
  await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(ownerTok), payload: { telegramId: TG.manager, roleCode: 'manager' } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(ownerTok), payload: { telegramId: TG.assistant, roleCode: 'assistant' } });
  await app.inject({ method: 'POST', url: `/companies/${companyId}/staff`, headers: bearer(ownerTok), payload: { telegramId: TG.storeAssistant, roleCode: 'assistant', storeId: storeA } });

  // Buyurtmalar (savat oqimi yo'q — to'g'ridan-to'g'ri)
  const cust = await userIdOf(TG.customer);
  oA = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 1000) RETURNING id`, [cust, storeA])).rows[0].id);
  oB = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 1000) RETURNING id`, [cust, storeA])).rows[0].id);
  oC = Number((await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 1000) RETURNING id`, [cust, storeA])).rows[0].id);

  urManager = await staffRowId(`/companies/${companyId}/staff`, ownerTok, 'manager');
  urAssistant = await staffRowId(`/companies/${companyId}/staff`, ownerTok, 'assistant');
  urStoreAssistant = await staffRowId(`/stores/${storeA}/staff`, storeOwnerTok, 'assistant');
});

after(async () => { await app.close(); await pool.end(); });

describe('ish joylari (§12)', () => {
  test('menejer o\'z ish joyini ko\'radi, rol huquqlari bilan', async () => {
    const r = (await app.inject({ method: 'GET', url: '/me/workplaces', headers: bearer(managerTok) })).json();
    assert.equal(r.workplaces.length, 1);
    assert.equal(r.workplaces[0].role, 'manager');
    assert.equal(r.workplaces[0].scope_type, 'company');
    assert.ok(r.workplaces[0].role_permissions.includes('order.accept'));
    assert.ok(!r.workplaces[0].role_permissions.includes('product.price.update'));
  });

  test('do\'kon yordamchisi do\'kon ish joyini ko\'radi', async () => {
    const r = (await app.inject({ method: 'GET', url: '/me/workplaces', headers: bearer(storeAssistantTok) })).json();
    assert.equal(r.workplaces.length, 1);
    assert.equal(r.workplaces[0].scope_type, 'store');
    assert.equal(r.workplaces[0].name, 'Do\'kon A');
  });

  test('mijoz uchun ish joyi yo\'q', async () => {
    const r = (await app.inject({ method: 'GET', url: '/me/workplaces', headers: bearer(customerTok) })).json();
    assert.equal(r.workplaces.length, 0);
  });
});

describe('rol huquqlari chegarasi', () => {
  test('menejer buyurtmani qabul qila oladi (rol huquqi)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/orders/${oA}/status`, headers: bearer(managerTok), payload: { status: 'accepted' } });
    assert.equal(r.statusCode, 200, r.body);
  });

  test('yordamchi buyurtmani ko\'radi, lekin qabul qila olmaydi', async () => {
    const view = await app.inject({ method: 'GET', url: `/companies/${companyId}/orders`, headers: bearer(assistantTok) });
    assert.equal(view.statusCode, 200);
    const acc = await app.inject({ method: 'POST', url: `/companies/${companyId}/orders/${oB}/status`, headers: bearer(assistantTok), payload: { status: 'accepted' } });
    assert.equal(acc.statusCode, 403);
  });
});

describe('egasi huquq beradi, bekor qiladi (§12)', () => {
  test('xodim o\'zi o\'ziga huquq bera olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(assistantTok), payload: { permission: 'order.accept' } });
    assert.equal(r.statusCode, 403);
    const m = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urManager}/grants`, headers: bearer(managerTok), payload: { permission: 'order.accept' } });
    assert.equal(m.statusCode, 403);
  });

  test('egasi yordamchiga order.accept beradi; yordamchi endi qabul qiladi', async () => {
    const g = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok), payload: { permission: 'order.accept' } });
    assert.equal(g.statusCode, 200, g.body);
    const acc = await app.inject({ method: 'POST', url: `/companies/${companyId}/orders/${oB}/status`, headers: bearer(assistantTok), payload: { status: 'accepted' } });
    assert.equal(acc.statusCode, 200, acc.body);
    const wp = (await app.inject({ method: 'GET', url: '/me/workplaces', headers: bearer(assistantTok) })).json();
    assert.ok(wp.workplaces[0].granted_permissions.includes('order.accept'));
  });

  test('egasi berilgan huquqlar ro\'yxatini ko\'radi', async () => {
    const r = (await app.inject({ method: 'GET', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok) })).json();
    assert.deepEqual(r.grants.map((g: { permission: string }) => g.permission), ['order.accept']);
  });

  test('bir xil faol huquq ikki marta berilmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok), payload: { permission: 'order.accept' } });
    assert.equal(r.statusCode, 409);
  });

  test('bekor qilingach huquq yo\'qoladi, keyin qayta berish mumkin', async () => {
    const rev = await app.inject({ method: 'DELETE', url: `/companies/${companyId}/staff/${urAssistant}/grants/order.accept`, headers: bearer(ownerTok) });
    assert.equal(rev.statusCode, 200);
    const denied = await app.inject({ method: 'POST', url: `/companies/${companyId}/orders/${oC}/status`, headers: bearer(assistantTok), payload: { status: 'accepted' } });
    assert.equal(denied.statusCode, 403);
    const again = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok), payload: { permission: 'order.accept' } });
    assert.equal(again.statusCode, 200);
    await app.inject({ method: 'DELETE', url: `/companies/${companyId}/staff/${urAssistant}/grants/order.accept`, headers: bearer(ownerTok) });
  });

  test('narx o\'zgartirish huquqi berilsa, yordamchi narx qo\'yadi', async () => {
    const before = await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${variantId}/price`, headers: bearer(assistantTok), payload: { amount: 100 } });
    assert.equal(before.statusCode, 403);
    await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok), payload: { permission: 'product.price.update' } });
    const after = await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${variantId}/price`, headers: bearer(assistantTok), payload: { amount: 100 } });
    assert.equal(after.statusCode, 200, after.body);
    await app.inject({ method: 'DELETE', url: `/companies/${companyId}/staff/${urAssistant}/grants/product.price.update`, headers: bearer(ownerTok) });
  });
});

describe('cheklovlar', () => {
  test('ruxsat etilmagan huquq kodi rad (admin, backup, region)', async () => {
    for (const permission of ['admin.manage_roles', 'backup.manage', 'region.manage', 'subscription.manage']) {
      const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${urAssistant}/grants`, headers: bearer(ownerTok), payload: { permission } });
      assert.equal(r.statusCode, 400, permission);
    }
  });

  test('egasiga alohida huquq berib bo\'lmaydi, mavjud bo\'lmagan xodim 404', async () => {
    const owner = await staffRowId(`/companies/${companyId}/staff`, ownerTok, 'company_owner');
    const r1 = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/${owner}/grants`, headers: bearer(ownerTok), payload: { permission: 'order.view' } });
    assert.equal(r1.statusCode, 409);
    const r2 = await app.inject({ method: 'POST', url: `/companies/${companyId}/staff/999999/grants`, headers: bearer(ownerTok), payload: { permission: 'order.view' } });
    assert.equal(r2.statusCode, 404);
  });

  test('menejer do\'kon maxfiy parolini o\'rnata olmaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeA}/passwords/private_cabinet`, headers: bearer(managerTok), payload: { password: 'yangi-parol-123' } });
    assert.equal(r.statusCode, 403);
  });

  test('firma egasi do\'kon yordamchisiga do\'kon huquqi bera olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/staff/${urStoreAssistant}/grants`, headers: bearer(ownerTok), payload: { permission: 'report.view' } });
    assert.equal(r.statusCode, 403);
  });
});

describe('do\'kon darajasidagi xodim (§12)', () => {
  test('do\'kon egasi yordamchiga hisobot huquqini beradi', async () => {
    const before = await app.inject({ method: 'GET', url: `/stores/${storeA}/summary`, headers: bearer(storeAssistantTok) });
    assert.equal(before.statusCode, 403, 'report.view boshida yo\'q');
    const g = await app.inject({ method: 'POST', url: `/stores/${storeA}/staff/${urStoreAssistant}/grants`, headers: bearer(storeOwnerTok), payload: { permission: 'report.view' } });
    assert.equal(g.statusCode, 200, g.body);
    const after = await app.inject({ method: 'GET', url: `/stores/${storeA}/summary`, headers: bearer(storeAssistantTok) });
    assert.equal(after.statusCode, 200);
    const wp = (await app.inject({ method: 'GET', url: '/me/workplaces', headers: bearer(storeAssistantTok) })).json();
    assert.ok(wp.workplaces[0].granted_permissions.includes('report.view'));
  });

  test('do\'kon yordamchisi do\'kon huquqini o\'zi bera olmaydi', async () => {
    // Avval ruxsat, keyin validatsiya: yordamchi uchun 403 (400 emas)
    const r = await app.inject({ method: 'POST', url: `/stores/${storeA}/staff/${urStoreAssistant}/grants`, headers: bearer(storeAssistantTok), payload: { permission: 'store.manage' } });
    assert.equal(r.statusCode, 403);
    const r2 = await app.inject({ method: 'POST', url: `/stores/${storeA}/staff/${urStoreAssistant}/grants`, headers: bearer(storeAssistantTok), payload: { permission: 'report.view' } });
    assert.equal(r2.statusCode, 403);
  });
});
