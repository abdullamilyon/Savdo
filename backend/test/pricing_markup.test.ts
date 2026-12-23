// 017 testlari: ustama formulasi (sof) va migratsiya/trigger (PGlite, in-process).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { consumerBasePrice, finalConsumerPrice, DEFAULT_MARKUP_PERCENT, money } from '../src/pricing.js';
import { openMigrated } from './_pglite.js';

describe('ustama formulasi', () => {
  test('standart 20%: 100 000 → 120 000', () => {
    assert.equal(DEFAULT_MARKUP_PERCENT, 20);
    assert.equal(consumerBasePrice(100_000, 20), 120_000);
  });
  test('foiz o\'zgarganda qayta hisoblanadi (15%, 25%, 10%)', () => {
    assert.equal(consumerBasePrice(100_000, 15), 115_000);
    assert.equal(consumerBasePrice(100_000, 25), 125_000);
    assert.equal(consumerBasePrice(100_000, 10), 110_000);
  });
  test('chegirma ustamadan keyin qo\'llanadi', () => {
    assert.equal(finalConsumerPrice({ base: 5000, markupPercent: 20, discountPercent: 10, override: null }), 5400);
  });
  test('do\'kon override ustama va chegirmadan ustun', () => {
    assert.equal(finalConsumerPrice({ base: 5000, markupPercent: 20, discountPercent: 10, override: 10_000 }), 10_000);
  });
  test('ustama 0% bo\'lsa baza narx o\'zi', () => {
    assert.equal(consumerBasePrice(7777, 0), 7777);
  });
  test('kasr narx 2 xonagacha yaxlitlanadi', () => {
    assert.equal(consumerBasePrice(333.33, 20), 400);
    assert.equal(money(10.005), 10.01);
  });
});

describe('migratsiya 017 (haqiqiy SQL, PGlite)', () => {
  test('companies.markup_percent standart 20 va diapazon cheklovi', async () => {
    const db = await openMigrated();
    await db.query(`INSERT INTO users (telegram_id, full_name, status) VALUES (1, 'O', 'active')`);
    await db.query(`INSERT INTO companies (name, owner_id, status) VALUES ('F1', 1, 'active')`);
    const r = await db.query('SELECT markup_percent FROM companies WHERE name = $1', ['F1']);
    assert.equal(Number(r.rows[0].markup_percent), 20);
    await assert.rejects(db.query(`UPDATE companies SET markup_percent = 600 WHERE name = 'F1'`));
    await db.close?.();
  });

  test('price_change_history o\'zgartirilmaydi va o\'chirilmaydi', async () => {
    const db = await openMigrated();
    await db.query(`INSERT INTO users (telegram_id, full_name, status) VALUES (2, 'O2', 'active')`);
    await db.query(`INSERT INTO companies (name, owner_id, status) VALUES ('F2', 1, 'active')`);
    await db.query(`INSERT INTO price_change_history (kind, company_id, old_value, new_value) VALUES ('markup', 1, 20, 25)`);
    await assert.rejects(db.query(`UPDATE price_change_history SET new_value = 1`), /o'zgartirilmaydi/);
    await assert.rejects(db.query(`DELETE FROM price_change_history`), /o'zgartirilmaydi/);
    await db.close?.();
  });
});
