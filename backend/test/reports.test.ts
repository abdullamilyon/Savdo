// §33 hisobot: sotuv, valyuta ajratish, eksport, CSV injection. PGlite, haqiqiy SQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { adapter, openMigrated } from './_pglite.js';
import * as rep from '../src/reports.js';

let db: PGlite;
let pool: ReturnType<typeof adapter>;

before(async () => {
  db = await openMigrated();
  pool = adapter(db);
  await db.exec(`
    INSERT INTO users (id, telegram_id, full_name, status) VALUES (1, 1001, 'Egasi', 'active'), (2, 2001, 'Mijoz', 'active');
    INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'O''zbekiston');
    INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'Toshkent'), (2, 1, 'Samarqand');
    INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma A', 1, 'active');
    INSERT INTO stores (id, company_id, name, region_id, status, currency) VALUES
      (1, 1, 'Baraka', 1, 'active', 'UZS'), (2, 1, 'Dollar do''kon', 2, 'active', 'USD');
    INSERT INTO products (id, name) VALUES (1, 'Coca-Cola'), (2, 'Fanta');
  `);
  // variantlar (product_variants ustunlari 001 da: product_id, ...)
  await db.exec(`INSERT INTO product_variants (id, product_id) VALUES (1, 1), (2, 2)`);
  // buyurtmalar: sotuvga kirадиган va kirmaydigan holatlar
  await db.exec(`
    INSERT INTO orders (id, user_id, store_id, status, total_amount, created_at) VALUES
      (1, 2, 1, 'delivered', 100000, '2026-12-01T10:00:00Z'),
      (2, 2, 1, 'accepted',   50000, '2026-12-02T10:00:00Z'),
      (3, 2, 1, 'cancelled',  99999, '2026-12-02T11:00:00Z'),
      (4, 2, 1, 'new',        77777, '2026-12-03T10:00:00Z'),
      (5, 2, 2, 'delivered',    500, '2026-12-03T10:00:00Z');
    INSERT INTO order_items (order_id, variant_id, qty, unit_price) VALUES
      (1, 1, 2, 50000), (2, 2, 1, 50000), (3, 1, 1, 99999), (4, 2, 1, 77777), (5, 1, 1, 500);
    INSERT INTO inventory (store_id, variant_id, qty) VALUES (1, 1, 0), (1, 2, 12);
  `);
});

after(async () => { await db.close(); });

test('sana oralig\'i: standart va xato holatlari', () => {
  const r = rep.resolveRange('2026-12-01', '2026-12-10');
  assert.deepEqual(r, { from: '2026-12-01', to: '2026-12-10' });
  assert.throws(() => rep.resolveRange('2026-12-10', '2026-12-01'), /tugashidan oldin/);
  assert.throws(() => rep.resolveRange('2020-01-01', '2026-12-01'), /366/);
});

test('sotuv: faqat sotuv holatlari, valyuta alohida', async () => {
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const s = await rep.salesSeries(pool, { companyId: 1 }, range, 'day');
  const uzs = s.filter((x) => x.currency === 'UZS').reduce((a, x) => a + Number(x.turnover), 0);
  const usd = s.filter((x) => x.currency === 'USD').reduce((a, x) => a + Number(x.turnover), 0);
  assert.equal(uzs, 150000); // 100000 + 50000; cancelled va new kirmaydi
  assert.equal(usd, 500);
});

test('firma va do\'kon scope: boshqa do\'kon sotuvi aralashmaydi', async () => {
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const st1 = await rep.salesSeries(pool, { storeId: 1 }, range, 'month');
  assert.equal(st1.length, 1);
  assert.equal(st1[0].orders, 2);
  const st2 = await rep.salesSeries(pool, { storeId: 2 }, range, 'month');
  assert.equal(st2[0].currency, 'USD');
});

test('mahsulot bo\'yicha: miqdor va aylanma', async () => {
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const p = await rep.salesByProduct(pool, { companyId: 1 }, range);
  const cola = p.find((x) => x.productName === 'Coca-Cola' && x.currency === 'UZS');
  assert.equal(cola?.qty, 2);
  assert.equal(Number(cola?.turnover), 100000);
});

test('inventar hisoboti: tugagan belgisi', async () => {
  const inv = await rep.inventoryReport(pool, 1);
  assert.equal(inv.find((x) => x.variantId === 1)?.outOfStock, true);
  assert.equal(inv.find((x) => x.variantId === 2)?.outOfStock, false);
});

test('Super Admin overview: valyuta va hudud bo\'yicha', async () => {
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const o = await rep.overview(pool, range, null);
  const byCur = Object.fromEntries(o.totals.map((t) => [t.currency, t.orders]));
  assert.deepEqual(byCur, { UZS: 2, USD: 1 });
  const o2 = await rep.overview(pool, range, 2);
  assert.deepEqual(o2.totals.map((t) => t.currency), ['USD']); // hudud 2 = Samarqand, faqat do'kon 2
});

test('CSV: Excel BOM, formula injection qochiriladi, vergul/qo\'shtirnoq to\'g\'ri', () => {
  const csv = rep.toCsv(['a', 'b'], [['=HYPERLINK("x")', 'oddiy, matn'], ['+1', 'say "ok"']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes('"oddiy, matn"'));
  assert.ok(csv.includes("'+1"));
  assert.ok(csv.includes('"say ""ok"""'));
});
