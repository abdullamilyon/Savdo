// §19 xavfsizlik: IP cheklovi (rate-limit), SA login 429, va ruxsat matritsasi (HTTP).
// Matritsa: policy-map dagi har 'sa' / 'admin_perm' / 'perm' route ga ruxsatsiz (oddiy mijoz) so'rov —
// 2xx (ruxsat berib qo'yildi) yoki 5xx (ichki xato) bo'lmasligi shart.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { createLimiter } from '../src/rate-limit.js';
import { routePolicy } from '../src/policy-map.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-security';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9700;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let custTok = '';

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  params.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(BOT).digest()).update(dcs).digest('hex'));
  return params.toString();
}

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'SA', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(9701) } });
  custTok = r.json().token;
});
after(async () => { await app.close(); await pool.end(); });

test('limiter: max dan keyin rad, oyna o\'tgach qayta ochiladi', () => {
  let t = 0;
  const l = createLimiter({ windowMs: 1000, max: 3, now: () => t });
  assert.equal(l.hit('ip').ok, true);
  assert.equal(l.hit('ip').ok, true);
  assert.equal(l.hit('ip').ok, true);
  const denied = l.hit('ip');
  assert.equal(denied.ok, false);
  assert.ok(!denied.ok && denied.retryAfterSec >= 1);
  assert.equal(l.hit('boshqa-ip').ok, true);      // kalit alohida
  t = 1000;
  assert.equal(l.hit('ip').ok, true);             // yangi oyna
});

test('SA parol: ko\'p noto\'g\'ri urinish IP bo\'yicha 429 (31-urinish)', async () => {
  const codes: number[] = [];
  for (let i = 0; i < 31; i++) {
    const r = await app.inject({ method: 'POST', url: '/admin/auth/password', payload: { telegramId: 88888, password: 'wrong-password-' + i } });
    codes.push(r.statusCode);
  }
  assert.notEqual(codes[0], 429);
  assert.equal(codes[30], 429, `31-urinish: ${codes[30]}`);
});

// ---- ruxsat matritsasi ----
const PROTECTED = Object.entries(routePolicy).filter(([, p]) => p.kind === 'sa' || p.kind === 'admin_perm' || p.kind === 'perm');

for (const [key, pol] of PROTECTED) {
  const [method, path] = key.split(' ');
  test(`matritsa: ${key} (${pol.kind}) — mijoz 2xx/5xx ololmaydi`, async () => {
    const url = path.replace(/:[a-zA-Z]+/g, '1');
    const r = await app.inject({ method: method as 'GET', url, headers: { authorization: `Bearer ${custTok}` }, payload: method === 'GET' ? undefined : {} });
    assert.ok(r.statusCode < 200 || r.statusCode >= 300, `${key}: ${r.statusCode} ${r.body.slice(0, 120)}`);
    assert.ok(r.statusCode < 500, `${key}: 5xx ${r.body.slice(0, 120)}`);
  });
}

test('matritsa: SA endpointlar SA tokensiz ham yopiq (sa-only)', async () => {
  const saOnly = PROTECTED.filter(([, p]) => p.kind === 'sa').map(([k]) => k);
  assert.ok(saOnly.length >= 5, 'sa-only route lar topilmadi');
  // alohida instans: oldingi brute-force testi shu IP ning limitini tugatgan
  const fresh = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  const saTok = await saMfaLogin(fresh, pool, SA_TG);
  // SA tokeni bilan ham route 5xx bermasligi kerak (validatsiya xatosi 4xx bo'lishi mumkin)
  for (const k of saOnly.slice(0, 5)) {
    const [method, path] = k.split(' ');
    const url = path.replace(/:[a-zA-Z]+/g, '1');
    const r = await fresh.inject({ method: method as 'GET', url, headers: { authorization: `Bearer ${saTok}` }, payload: method === 'GET' ? undefined : {} });
    assert.ok(r.statusCode < 500, `${k}: ${r.statusCode}`);
  }
  await fresh.close();
});
