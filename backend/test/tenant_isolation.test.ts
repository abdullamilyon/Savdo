// Tenant izolyatsiya matritsasi (§19 keyingi qadam): ruxsatli foydalanuvchi BOSHQA firma/do'kon resursiga kira olmasligi shart.
// Har 'perm' route (scope=company|store) uchun path identifikatori boshqa tenant ga almashtiriladi.
// Pozitiv nazorat: egasi o'z resursida 2xx oladi (aks holda test 401 ni izolyatsiya deb o'qiydi).
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { routePolicy } from '../src/policy-map.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-tenant';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9800;
const OWNER_A = 9801, OWNER_B = 9802, STORE_OWNER_A = 9803, STORE_OWNER_B = 9804;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saTok = '';
const tok: Record<string, string> = {};
const ids = { compA: 0, compB: 0, storeA: 0, storeB: 0 };

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  params.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(BOT).digest()).update(dcs).digest('hex'));
  return params.toString();
}
async function login(tg: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(tg) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'SA', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'X') RETURNING id`);
  const regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'T') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saTok = await saMfaLogin(app, pool, SA_TG);
  for (const tg of [OWNER_A, OWNER_B, STORE_OWNER_A, STORE_OWNER_B]) tok[tg] = await login(tg);

  // ikki firma, har birida do'kon (SA tasdiqlaydi)
  for (const [owner, key] of [[OWNER_A, 'A'], [OWNER_B, 'B']] as const) {
    const comp = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: owner, name: `Firma ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/approve`, headers: bearer(saTok) });
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: `T-${key}` } });
    const store = (await app.inject({ method: 'POST', url: `/companies/${comp}/stores`, headers: bearer(saTok), payload: { name: `Do'kon ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/stores/${store}/approve`, headers: bearer(saTok) });
    if (key === 'A') { ids.compA = comp; ids.storeA = store; } else { ids.compB = comp; ids.storeB = store; }
  }
  // do'kon egalari: faqat o'z do'konida store_owner roli (scope=store)
  for (const [tg, store] of [[STORE_OWNER_A, ids.storeA], [STORE_OWNER_B, ids.storeB]] as const) {
    const uid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);
    await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [uid, store]);
  }
});
after(async () => { await app.close(); await pool.end(); });

function fill(path: string, scopeId: number): string {
  // :id — scope identifikatori (boshqa tenant), qolgan parametrlar — mavjud bo'lmagan 999999
  // kind — enum parametr (do'kon paroli turi): haqiqiy qiymat, aks holda enum validatsiyasi ruxsatdan oldin ishlaydi
  return path.replace(/:(\w+)/g, (_m, name) => (name === 'id' ? String(scopeId) : name === 'kind' ? 'private_cabinet' : '999999'));
}

test('pozitiv nazorat: firma egasi o\'z firmasida 2xx', async () => {
  const r = await app.inject({ method: 'GET', url: `/companies/${ids.compA}/summary`, headers: bearer(tok[OWNER_A]) });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 120)}`);
});

test('pozitiv nazorat: do\'kon egasi o\'z do\'konida 2xx', async () => {
  const r = await app.inject({ method: 'GET', url: `/stores/${ids.storeA}/summary`, headers: bearer(tok[STORE_OWNER_A]) });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 120)}`);
});

// Istisno (sababi bilan): POST /companies/:id/staff — ruxsat tekshiruvi tanadagi storeId ga bog'liq
// (do'kon egasi firma darajasida ruxsatsiz, lekin o'z do'konida xodim qo'sha oladi). Tana avval tekshiriladi;
// bu faqat noto'g'ri tanada 400 beradi, ma'lumot oqmaydi. Qolgan 200-299 tekshiruvi baribir ishlaydi.
const VALIDATION_FIRST_OK = new Set(['POST /companies/:id/staff']);

const COMPANY_ROUTES = Object.entries(routePolicy).filter(([, p]) => p.kind === 'perm' && p.scope === 'company');
const STORE_ROUTES = Object.entries(routePolicy).filter(([, p]) => p.kind === 'perm' && p.scope === 'store');

test('izolyatsiya: firma egasi (A) B firmasining company-route lariga kira olmaydi', async () => {
  const leaks: string[] = [];
  for (const [key] of COMPANY_ROUTES) {
    const [method, path] = key.split(' ');
    const r = await app.inject({ method: method as 'GET', url: fill(path, ids.compB), headers: bearer(tok[OWNER_A]), payload: method === 'GET' ? undefined : {} });
    if (r.statusCode >= 200 && r.statusCode < 300) leaks.push(`${key} -> ${r.statusCode}`);
    else if (r.statusCode !== 403 && r.statusCode !== 404 && !VALIDATION_FIRST_OK.has(key)) leaks.push(`${key} -> ${r.statusCode} (ruxsat tekshiruvi oldin emas)`);
  }
  assert.deepEqual(leaks, [], `oqish: ${leaks.join('; ')}`);
});

test('izolyatsiya: firma egasi (A) B do\'konining store-route lariga kira olmaydi', async () => {
  const leaks: string[] = [];
  for (const [key] of STORE_ROUTES) {
    const [method, path] = key.split(' ');
    const r = await app.inject({ method: method as 'GET', url: fill(path, ids.storeB), headers: bearer(tok[OWNER_A]), payload: method === 'GET' ? undefined : {} });
    if (r.statusCode >= 200 && r.statusCode < 300) leaks.push(`${key} -> ${r.statusCode}`);
    else if (r.statusCode !== 403 && r.statusCode !== 404 && !VALIDATION_FIRST_OK.has(key)) leaks.push(`${key} -> ${r.statusCode} (ruxsat tekshiruvi oldin emas)`);
  }
  assert.deepEqual(leaks, [], `oqish: ${leaks.join('; ')}`);
});

test('izolyatsiya: do\'kon egasi (A) B do\'konining store-route lariga kira olmaydi', async () => {
  const leaks: string[] = [];
  for (const [key] of STORE_ROUTES) {
    const [method, path] = key.split(' ');
    const r = await app.inject({ method: method as 'GET', url: fill(path, ids.storeB), headers: bearer(tok[STORE_OWNER_A]), payload: method === 'GET' ? undefined : {} });
    if (r.statusCode >= 200 && r.statusCode < 300) leaks.push(`${key} -> ${r.statusCode}`);
    else if (r.statusCode !== 403 && r.statusCode !== 404 && !VALIDATION_FIRST_OK.has(key)) leaks.push(`${key} -> ${r.statusCode} (ruxsat tekshiruvi oldin emas)`);
  }
  assert.deepEqual(leaks, [], `oqish: ${leaks.join('; ')}`);
});

test('izolyatsiya: do\'kon egasi (A) firma darajasidagi route larga kira olmaydi (scope yo\'q)', async () => {
  const leaks: string[] = [];
  for (const [key] of COMPANY_ROUTES) {
    const [method, path] = key.split(' ');
    const r = await app.inject({ method: method as 'GET', url: fill(path, ids.compA), headers: bearer(tok[STORE_OWNER_A]), payload: method === 'GET' ? undefined : {} });
    if (r.statusCode >= 200 && r.statusCode < 300) leaks.push(`${key} -> ${r.statusCode}`);
    else if (r.statusCode !== 403 && r.statusCode !== 404 && !VALIDATION_FIRST_OK.has(key)) leaks.push(`${key} -> ${r.statusCode} (ruxsat tekshiruvi oldin emas)`);
  }
  assert.deepEqual(leaks, [], `oqish: ${leaks.join('; ')}`);
});

test('izolyatsiya: B egasi A firmasining ma\'lumotini o\'qiy olmaydi (GET summary/products/orders)', async () => {
  for (const u of [`/companies/${ids.compA}/summary`, `/companies/${ids.compA}/products`, `/companies/${ids.compA}/orders`, `/stores/${ids.storeA}/summary`, `/stores/${ids.storeA}/orders`]) {
    const r = await app.inject({ method: 'GET', url: u, headers: bearer(tok[OWNER_B]) });
    assert.ok(!(r.statusCode >= 200 && r.statusCode < 300), `${u} -> ${r.statusCode}`);
  }
});
