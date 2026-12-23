// 4-bosqich testlari: Super Admin mustaqil kirishi, TOTP, qurilma, favqulodda bloklash, sessiyalar, yordamchilar, limitlar.
// TEST_DATABASE_URL nomida "test" bo'lishi shart — sxema tozalanadi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { encryptSecret, hashPassword } from '../src/crypto.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { base32Encode, currentStep, newTotpSecret, totpAt } from '../src/totp.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-sa';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;
const SA_PW = 'Sa-parol-123456';
const SECRET = newTotpSecret();
const UA = 'savdo-test-device-1';

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let tgSaToken = '';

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

async function saPassword(ua = UA) {
  return app.inject({ method: 'POST', url: '/admin/auth/password', payload: { telegramId: SA_TG, password: SA_PW }, headers: { 'user-agent': ua } });
}

async function saFullLogin(ua = UA, code?: string): Promise<string> {
  // Test uchun: oldingi qadam replay belgisini tozalaymiz (real oqimda har 30s da yangi kod)
  await pool.query('UPDATE users SET totp_last_step = NULL WHERE telegram_id = $1', [SA_TG]);
  const p = await saPassword(ua);
  assert.equal(p.statusCode, 200, p.body);
  const t = await app.inject({
    method: 'POST', url: '/admin/auth/totp',
    payload: { challenge: p.json().challenge, code: code ?? totpAt(SECRET, currentStep()) },
    headers: { 'user-agent': ua },
  });
  assert.equal(t.statusCode, 200, t.body);
  return t.json().token;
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
  } finally {
    c.release();
  }
  await pool.query('UPDATE users SET password_hash = $1, totp_secret_enc = $2 WHERE telegram_id = $3',
    [await hashPassword(SA_PW), encryptSecret(base32Encode(SECRET)), SA_TG]);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Test viloyat')`, [reg.rows[0].id]);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  tgSaToken = await tgLogin(SA_TG);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('Super Admin mustaqil kirishi (§4, §12, §13)', () => {
  test('Telegram-only sessiya kabinet route\'lariga kirmaydi', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(tgSaToken) });
    assert.equal(r.statusCode, 403);
    const l = await app.inject({ method: 'POST', url: '/admin/emergency-lock', headers: bearer(tgSaToken), payload: { enabled: true, reason: 'test sababi' } });
    assert.equal(l.statusCode, 403);
  });

  test('parol to\'g\'ri → TOTP challenge; sessiya emas, route ochmaydi', async () => {
    const p = await saPassword();
    assert.equal(p.statusCode, 200, p.body);
    const challenge = p.json().challenge as string;
    const r = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(challenge) });
    assert.equal(r.statusCode, 401, 'challenge token sessiya sifatida ishlamasligi kerak');
  });

  test('noto\'g\'ri TOTP rad etiladi; replay ham rad etiladi', async () => {
    const p1 = await saPassword();
    const bad = await app.inject({ method: 'POST', url: '/admin/auth/totp', payload: { challenge: p1.json().challenge, code: '000000' }, headers: { 'user-agent': UA } });
    assert.equal(bad.statusCode, 401);

    saToken = await saFullLogin();
    const code = totpAt(SECRET, currentStep());
    const p2 = await saPassword();
    const replay = await app.inject({ method: 'POST', url: '/admin/auth/totp', payload: { challenge: p2.json().challenge, code }, headers: { 'user-agent': UA } });
    assert.equal(replay.statusCode, 401, 'bir kod ikki marta ishlamasligi kerak');
  });

  test('challenge bir marta ishlatiladi', async () => {
    await pool.query('UPDATE users SET totp_last_step = NULL WHERE telegram_id = $1', [SA_TG]);
    const p = await saPassword();
    const ch = p.json().challenge;
    const first = await app.inject({ method: 'POST', url: '/admin/auth/totp', payload: { challenge: ch, code: totpAt(SECRET, currentStep()) }, headers: { 'user-agent': UA } });
    assert.equal(first.statusCode, 200, first.body);
    const second = await app.inject({ method: 'POST', url: '/admin/auth/totp', payload: { challenge: ch, code: totpAt(SECRET, currentStep()) }, headers: { 'user-agent': UA } });
    assert.equal(second.statusCode, 401);
  });

  test('MFA sessiya kabinet xavfsizlik panelini ochadi', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().brokenAuditRows, 0);
    assert.equal(r.json().emergencyLock, false);
  });

  test('yangi qurilma bloklanadi, SA tasdiqlagach kirish ochiladi', async () => {
    const r = await saPassword('yangi-telefon');
    assert.equal(r.statusCode, 403);
    assert.match(r.json().error, /yangi qurilma/);

    const alerts = await app.inject({ method: 'GET', url: '/admin/alerts?open=1', headers: bearer(saToken) });
    const alert = alerts.json().alerts.find((a: { kind: string }) => a.kind === 'sa_new_device');
    assert.ok(alert, 'sa_new_device ogohlantirishi yozilishi kerak');

    const dev = await app.inject({ method: 'GET', url: '/admin/devices', headers: bearer(saToken) });
    const pending = dev.json().devices.find((d: { approved_at: unknown }) => d.approved_at === null);
    assert.ok(pending);
    const ap = await app.inject({ method: 'POST', url: `/admin/devices/${pending.id}/approve`, headers: bearer(saToken) });
    assert.equal(ap.statusCode, 200, ap.body);

    const again = await saPassword('yangi-telefon');
    assert.equal(again.statusCode, 200, again.body);
  });

  test('ogohlantirish ko\'rildi deb belgilanadi; ikkinchi marta 409', async () => {
    const alerts = await app.inject({ method: 'GET', url: '/admin/alerts?open=1', headers: bearer(saToken) });
    const id = alerts.json().alerts[0].id;
    const a1 = await app.inject({ method: 'POST', url: `/admin/alerts/${id}/ack`, headers: bearer(saToken) });
    assert.equal(a1.statusCode, 200);
    const a2 = await app.inject({ method: 'POST', url: `/admin/alerts/${id}/ack`, headers: bearer(saToken) });
    assert.equal(a2.statusCode, 409);
  });
});

describe('favqulodda bloklash, sessiyalar (§10, §34)', () => {
  let ownerToken = '';

  before(async () => {
    ownerToken = await tgLogin(7001);
  });

  test('sababsiz favqulodda bloklash rad etiladi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/emergency-lock', headers: bearer(saToken), payload: { enabled: true, reason: 'x' } });
    assert.equal(r.statusCode, 400);
  });

  test('bloklash yoqilganda oddiy foydalanuvchi kira olmaydi, SA ishlaydi', async () => {
    const on = await app.inject({ method: 'POST', url: '/admin/emergency-lock', headers: bearer(saToken), payload: { enabled: true, reason: 'shubhali faollik aniqlandi' } });
    assert.equal(on.statusCode, 200, on.body);

    const user = await app.inject({ method: 'GET', url: '/me', headers: bearer(ownerToken) });
    assert.equal(user.statusCode, 503);

    const sa = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(saToken) });
    assert.equal(sa.statusCode, 200);
    assert.equal(sa.json().emergencyLock, true);
  });

  test('bloklash o\'chirilgach oddiy kirish qaytadi', async () => {
    const off = await app.inject({ method: 'POST', url: '/admin/emergency-lock', headers: bearer(saToken), payload: { enabled: false, reason: 'tekshiruv tugadi' } });
    assert.equal(off.statusCode, 200);
    const user = await app.inject({ method: 'GET', url: '/me', headers: bearer(ownerToken) });
    assert.equal(user.statusCode, 200);
  });

  test('boshqa SA sessiyalari bekor qilinadi, joriy sessiya qoladi', async () => {
    const other = await saFullLogin('yangi-telefon');
    const r = await app.inject({ method: 'POST', url: '/admin/sessions/revoke-admins', headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(r.json().revoked >= 1);
    const dead = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(other) });
    assert.equal(dead.statusCode, 401);
    const alive = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(saToken) });
    assert.equal(alive.statusCode, 200);
  });

  test('foydalanuvchi bloklanganda sessiyalari darhol bekor bo\'ladi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/users/' + (await userIdOf(7001)) + '/status', headers: bearer(saToken), payload: { status: 'blocked' } });
    assert.equal(r.statusCode, 200, r.body);
    const me = await app.inject({ method: 'GET', url: '/me', headers: bearer(ownerToken) });
    assert.equal(me.statusCode, 401);
    await app.inject({ method: 'POST', url: '/admin/users/' + (await userIdOf(7001)) + '/status', headers: bearer(saToken), payload: { status: 'active' } });
  });

  test('Super Admin o\'zini bloklay olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/users/' + (await userIdOf(SA_TG)) + '/status', headers: bearer(saToken), payload: { status: 'blocked' } });
    assert.equal(r.statusCode, 409);
  });

  test('SA rolini oddiy API orqali berib bo\'lmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/users/' + (await userIdOf(7001)) + '/roles', headers: bearer(saToken), payload: { roleCode: 'super_admin', scopeType: 'global' } });
    assert.equal(r.statusCode, 400, 'zod enum super_admin ni rad etadi');
  });
});

describe('yordamchilar (§9)', () => {
  let helperToken = '';

  before(async () => {
    helperToken = await tgLogin(7002);
    await tgLogin(7003);
  });

  test('yordamchi Super Admin bo\'la olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/helpers', headers: bearer(saToken), payload: { telegramId: SA_TG, permissions: ['stats.view'] } });
    assert.equal(r.statusCode, 409);
  });

  test('SA yordamchi qo\'shadi, faqat berilgan ruxsatlar ishlaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/helpers', headers: bearer(saToken), payload: { telegramId: 7002, permissions: ['stats.view', 'companies.view'] } });
    assert.equal(r.statusCode, 200, r.body);

    const stats = await app.inject({ method: 'GET', url: '/admin/stats', headers: bearer(helperToken) });
    assert.equal(stats.statusCode, 200, stats.body);
    const companies = await app.inject({ method: 'GET', url: '/admin/companies', headers: bearer(helperToken) });
    assert.equal(companies.statusCode, 200);
    const users = await app.inject({ method: 'GET', url: '/admin/users', headers: bearer(helperToken) });
    assert.equal(users.statusCode, 403, 'users.manage berilmagan');
  });

  test('yordamchi SA panelga, yordamchi qo\'shishga va limitga kira olmaydi', async () => {
    const sec = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(helperToken) });
    assert.equal(sec.statusCode, 403);
    const add = await app.inject({ method: 'POST', url: '/admin/helpers', headers: bearer(helperToken), payload: { telegramId: 7003, permissions: ['stats.view'] } });
    assert.equal(add.statusCode, 403);
    const lim = await app.inject({ method: 'PUT', url: '/admin/limits', headers: bearer(helperToken), payload: { max_companies: 1, max_stores_per_company: 1 } });
    assert.equal(lim.statusCode, 403);
  });

  test('SA yordamchi ruxsatini o\'chiradi — darhol kuchga kiradi', async () => {
    const h = await app.inject({ method: 'GET', url: '/admin/helpers', headers: bearer(saToken) });
    const uid = h.json().helpers[0].user_id;
    await app.inject({ method: 'PUT', url: `/admin/helpers/${uid}`, headers: bearer(saToken), payload: { isActive: false } });
    const stats = await app.inject({ method: 'GET', url: '/admin/stats', headers: bearer(helperToken) });
    assert.equal(stats.statusCode, 403);
  });
});

describe('firma va do\'kon limitlari (§8)', () => {
  let ownerToken = '';
  let companyId = 0;

  before(async () => {
    ownerToken = await tgLogin(7101);
    const c = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 7101, name: 'Limit firma' } });
    companyId = c.json().id;
    await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  });

  test('pending firma status o\'zgartirish bilan tasdiqlanmaydi', async () => {
    const pendingC = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 7101, name: 'Kutayotgan firma' } });
    const r = await app.inject({ method: 'POST', url: `/admin/companies/${pendingC.json().id}/status`, headers: bearer(saToken), payload: { status: 'active' } });
    assert.equal(r.statusCode, 409);
  });

  test('do\'kon limiti tugagach yangi do\'kon rad etiladi', async () => {
    const put = await app.inject({ method: 'PUT', url: '/admin/limits', headers: bearer(saToken), payload: { max_companies: 1000, max_stores_per_company: 1 } });
    assert.equal(put.statusCode, 200);

    const s1 = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Birinchi', regionId: await regionId() } });
    assert.equal(s1.statusCode, 200, s1.body);
    const s2 = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Ikkinchi', regionId: await regionId() } });
    assert.equal(s2.statusCode, 409);
    assert.match(s2.json().error, /limiti/);
  });

  test('firma limiti: yangi firma yaratib bo\'lmaydi', async () => {
    await app.inject({ method: 'PUT', url: '/admin/limits', headers: bearer(saToken), payload: { max_companies: 1, max_stores_per_company: 20 } });
    await tgLogin(7102); // mas'ul shaxs botda ro'yxatdan o'tgan bo'lishi kerak
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 7102, name: 'Ortiqcha' } });
    assert.equal(r.statusCode, 409);
    await app.inject({ method: 'PUT', url: '/admin/limits', headers: bearer(saToken), payload: { max_companies: 1000, max_stores_per_company: 20 } });
  });
});

describe('audit va xavfsizlik panelining yakuniy holati (§32, §14)', () => {
  test('audit jurnali o\'qiladi va zanjir buzilmagan', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/audit?limit=200', headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(r.json().entries.length > 0);
    const actions = r.json().entries.map((e: { action: string }) => e.action);
    assert.ok(actions.includes('emergency_lock.enable'));
    assert.ok(actions.includes('helper.add'));
    const sec = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(saToken) });
    assert.equal(sec.json().brokenAuditRows, 0);
  });

  test('oddiy Telegram sessiya audit va SA amallariga kira olmaydi', async () => {
    const ownerToken = await tgLogin(7101);
    const r = await app.inject({ method: 'GET', url: '/admin/audit', headers: bearer(ownerToken) });
    assert.equal(r.statusCode, 403);
  });

  test('chiqish sessiyani bekor qiladi', async () => {
    const t = await saFullLogin('yangi-telefon');
    const out = await app.inject({ method: 'POST', url: '/admin/auth/logout', headers: bearer(t) });
    assert.equal(out.statusCode, 200);
    const after1 = await app.inject({ method: 'GET', url: '/admin/security/status', headers: bearer(t) });
    assert.equal(after1.statusCode, 401);
  });
});

describe('parol bruteforce himoyasi (§12)', () => {
  test('noto\'g\'ri urinishlar 15 daqiqada chegaralanadi; to\'g\'ri parol ham 429', async () => {
    let locked = false;
    for (let i = 0; i < 6 && !locked; i++) {
      const r = await app.inject({ method: 'POST', url: '/admin/auth/password', payload: { telegramId: SA_TG, password: 'xato-parol' }, headers: { 'user-agent': UA } });
      if (r.statusCode === 429) locked = true;
      else assert.equal(r.statusCode, 401, r.body);
    }
    assert.ok(locked, 'noto\'g\'ri urinishlar 429 bilan to\'xtatilishi kerak');
    const r = await saPassword();
    assert.equal(r.statusCode, 429, r.body);
  });
});

async function userIdOf(telegramId: number): Promise<number> {
  const r = await pool.query('SELECT id FROM users WHERE telegram_id = $1', [telegramId]);
  return Number(r.rows[0].id);
}

async function regionId(): Promise<number> {
  const r = await pool.query('SELECT id FROM regions LIMIT 1');
  return Number(r.rows[0].id);
}
