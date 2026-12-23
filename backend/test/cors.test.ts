import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');

let pool: Pool;
let app: ReturnType<typeof buildApp>;

before(async () => {
  pool = createPool(DB);
  app = buildApp({ pool, botToken: 'x:y', sessionTtlHours: 1, initDataMaxAgeSec: 300, corsOrigins: ['https://miniapp.example.uz'] });
});
after(async () => { await app.close(); await pool.end(); });

describe('CORS', () => {
  test('ruxsat etilgan origin preflight 204 va header oladi', async () => {
    const r = await app.inject({ method: 'OPTIONS', url: '/stores/1/catalog', headers: { origin: 'https://miniapp.example.uz', 'access-control-request-method': 'POST' } });
    assert.equal(r.statusCode, 204);
    assert.equal(r.headers['access-control-allow-origin'], 'https://miniapp.example.uz');
    assert.match(String(r.headers['access-control-allow-headers']), /authorization/);
  });
  test('ro\'yxatda yo\'q origin uchun header yo\'q', async () => {
    const r = await app.inject({ method: 'GET', url: '/me', headers: { origin: 'https://evil.example' } });
    assert.equal(r.headers['access-control-allow-origin'], undefined);
  });
});
