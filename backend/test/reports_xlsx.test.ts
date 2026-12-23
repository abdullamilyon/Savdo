// §33 + §20: xlsx eksport (zavisimliksiz yozuvchi: zip yaxlitligi va XML tekshiruvi), minimal qoldiq ogohlantirishi.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { adapter, openMigrated } from './_pglite.js';
import * as rep from '../src/reports.js';

let db: PGlite;
let pool: ReturnType<typeof adapter>;
let dir = '';

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
  db = await openMigrated();
  pool = adapter(db);
  await db.exec(`
    INSERT INTO users (id, telegram_id, full_name, status) VALUES (1, 1001, 'Egasi', 'active');
    INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'X');
    INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'T');
    INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma', 1, 'active');
    INSERT INTO stores (id, company_id, name, region_id, status, currency) VALUES (1, 1, 'Baraka', 1, 'active', 'UZS');
    INSERT INTO products (id, name) VALUES (1, 'Coca-Cola'), (2, 'Fanta'), (3, 'Sprite');
    INSERT INTO product_variants (id, product_id) VALUES (1, 1), (2, 2), (3, 3);
    INSERT INTO inventory (store_id, variant_id, qty, min_qty) VALUES (1, 1, 0, 0), (1, 2, 12, 20), (1, 3, 50, 10);
  `);
});
after(async () => { await db.close(); rmSync(dir, { recursive: true, force: true }); });

// xlsx ni faylga yozib, tizim unzip bilan tekshiramiz (yaxlitlik + kerakli qismlar)
function unpack(buf: Buffer, name: string): { test: string; xml: (part: string) => string } {
  const f = join(dir, name);
  writeFileSync(f, buf);
  const t = execFileSync('unzip', ['-tq', f], { encoding: 'utf8' });
  return { test: t, xml: (part) => execFileSync('unzip', ['-p', f, part], { encoding: 'utf8' }) };
}

test('ombor: min dan kam qoldiq belowMin, tugagan outOfStock', async () => {
  const rows = await rep.inventoryReport(pool as never, 1);
  const by = Object.fromEntries(rows.map((r) => [r.variantId, r]));
  assert.equal(by[2].belowMin, true);          // 12 < 20
  assert.equal(by[2].minQty, 20);
  assert.equal(by[3].belowMin, false);         // 50 >= 10
  assert.equal(by[1].outOfStock, true);
  assert.equal(by[1].belowMin, false);         // 0 < 0 emas
});

test('xlsx: zip yaxlit, barcha kerakli qismlar bor', () => {
  const buf = rep.toXlsx('x', ['a'], [[1]]);
  const u = unpack(buf, 'parts.xlsx');
  assert.match(u.test, /No errors detected/);
  const listing = execFileSync('unzip', ['-Z1', join(dir, 'parts.xlsx')], { encoding: 'utf8' });
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']) {
    assert.ok(listing.split('\n').includes(part), part);
  }
});

test('xlsx: sarlavha va qiymatlar sheet1 da (matn inlineStr, raqam <v>)', () => {
  const u = unpack(rep.toXlsx('do\'kon-1-qoldiq', ['mahsulot', 'qoldiq'], [['Fanta', 12], ['Sprite', 50]]), 'vals.xlsx');
  const sheet = u.xml('xl/worksheets/sheet1.xml');
  assert.ok(sheet.includes('<c r="A1" t="inlineStr"><is><t xml:space="preserve">mahsulot</t></is></c>'));
  assert.ok(sheet.includes('<c r="A2" t="inlineStr"><is><t xml:space="preserve">Fanta</t></is></c>'));
  assert.ok(sheet.includes('<c r="B2"><v>12</v></c>'));
  assert.ok(sheet.includes('<c r="B3"><v>50</v></c>'));
});

test('xlsx: formulaga o\'xshash matn formula bo\'lib qolmaydi (<f> yo\'q, inlineStr)', () => {
  const u = unpack(rep.toXlsx('x', ['v'], [['=HYPERLINK("http://evil")'], ['+1'], ['-2'], ['@cmd']]), 'inj.xlsx');
  const sheet = u.xml('xl/worksheets/sheet1.xml');
  assert.ok(!sheet.includes('<f>'), 'formula elementi bor');
  for (const r of ['A2', 'A3', 'A4', 'A5']) assert.ok(sheet.includes(`<c r="${r}" t="inlineStr">`), r);
});

test('xlsx: XML maxsus belgilar qochiriladi (& < > " \')', () => {
  const u = unpack(rep.toXlsx('x', ['v'], [['a & <b> "c" \'d\'']]), 'esc.xlsx');
  const sheet = u.xml('xl/worksheets/sheet1.xml');
  assert.ok(sheet.includes('a &amp; &lt;b&gt; &quot;c&quot; &apos;d&apos;'));
});

test('xlsx: varaq nomi taqiqlangan belgilarsiz va 31 belgidan oshmaydi', () => {
  const u = unpack(rep.toXlsx('a[b]:c*d?e/f\\g' + 'x'.repeat(40), ['v'], [[1]]), 'name.xlsx');
  const wb = u.xml('xl/workbook.xml');
  const m = wb.match(/<sheet name="([^"]+)"/);
  assert.ok(m);
  assert.ok(m[1].length <= 31);
  assert.ok(!/[[\]:*?/\\]/.test(m[1]), m[1]);
});

test('csv: o\'zgarmagan (regressiya), formula injection qochiriladi', () => {
  const csv = rep.toCsv(['a'], [['=1+1']]);
  assert.ok(csv.includes("'=1+1"));
  assert.ok(csv.startsWith('\uFEFF'));
});
