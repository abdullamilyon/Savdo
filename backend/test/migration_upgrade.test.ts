// 016 → 023 yangilash: jonli ma'lumot saqlanadi, standart ustama 20, qayta ishga tushirish ta'sirsiz (real PostgreSQL).
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { migrate } from '../src/migrate.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
const SRC = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const OLD = join(tmpdir(), `mig_old_${process.pid}`);
let pool: pg.Pool;

before(async () => {
  rmSync(OLD, { recursive: true, force: true });
  mkdirSync(OLD, { recursive: true });
  for (const f of readdirSync(SRC).filter((x) => x.endsWith('.sql')).sort()) {
    if (f.slice(0, 3) <= '016') copyFileSync(join(SRC, f), join(OLD, f));
  }
  const url = new URL(DB);
  const admin = new pg.Client({ connectionString: DB.replace(url.pathname, '/postgres') });
  await admin.connect();
  const name = `${url.pathname.slice(1)}_mig`;
  await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  pool = new pg.Pool({ connectionString: DB.replace(url.pathname, `/${name}`), max: 2 });
});
after(async () => { await pool.end(); rmSync(OLD, { recursive: true, force: true }); });

test('016 sxemasi + jonli ma\'lumot → 017–023 saqlaydi', async () => {
  const first = await migrate(pool as never, OLD);
  assert.equal(first.length, 16);
  const c = await pool.connect();
  try {
    await c.query(`INSERT INTO users (telegram_id, full_name, status) VALUES (1001, 'Firma egasi', 'active'), (1002, 'Mijoz', 'active')`);
    await c.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston')`);
    await c.query(`INSERT INTO regions (country_id, name) SELECT id, 'Toshkent' FROM countries WHERE code = 'UZ'`);
    await c.query(`INSERT INTO companies (name, owner_id, status) SELECT 'Eski firma', id, 'active' FROM users WHERE telegram_id = 1001`);
    await c.query(`INSERT INTO stores (company_id, name, region_id, status) SELECT co.id, 'Eski do''kon', r.id, 'active' FROM companies co, regions r`);
    await c.query(`INSERT INTO categories (name, is_active) VALUES ('Ichimliklar', true)`);
    await c.query(`INSERT INTO products (owner_company_id, category_id, name, status) SELECT co.id, cat.id, 'Cola', 'active' FROM companies co, categories cat`);
    await c.query(`INSERT INTO product_variants (product_id, sku) SELECT id, 'COLA' FROM products`);
    await c.query(`INSERT INTO company_products (company_id, product_id, approved_by_super_admin, is_visible) SELECT co.id, p.id, true, true FROM companies co, products p`);
    await c.query(`INSERT INTO prices (variant_id, company_id, price_type, amount) SELECT pv.id, co.id, 'base', 5000 FROM product_variants pv, companies co`);
  } finally { c.release(); }

  const snap = async () => ({
    users: (await pool.query('SELECT count(*)::int n FROM users')).rows[0].n,
    companies: (await pool.query('SELECT count(*)::int n FROM companies')).rows[0].n,
    stores: (await pool.query('SELECT count(*)::int n FROM stores')).rows[0].n,
    products: (await pool.query('SELECT count(*)::int n FROM products')).rows[0].n,
    prices: (await pool.query('SELECT count(*)::int n, sum(amount)::text s FROM prices')).rows[0],
  });
  const before = await snap();

  const ran = await migrate(pool as never, SRC);
  assert.equal(ran.length, 7, ran.join(','));
  assert.deepEqual(await snap(), before, 'mavjud ma\'lumot o\'zgardi');
  const co = (await pool.query('SELECT markup_percent, status FROM companies')).rows[0];
  assert.equal(Number(co.markup_percent), 20);
  assert.equal(co.status, 'active');

  assert.deepEqual(await migrate(pool as never, SRC), [], 'qayta ishga tushirish yangi narsa qo\'llamasligi kerak');
});
