// 015: takroriy external_id bor bazada migratsiya to'xtaydi; tuzatilgach o'tadi. Minimal payments jadvali bilan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const SQL = readFileSync(fileURLToPath(new URL('../../db/migrations/015_payments_external_id_unique.sql', import.meta.url)), 'utf8');

test('015: takroriy external_id bo\'lsa migratsiya to\'xtaydi', async () => {
  const db = await PGlite.create();
  await db.exec(`CREATE TABLE payments (id serial PRIMARY KEY, external_id text);
    INSERT INTO payments (external_id) VALUES ('dup'), ('dup'), (NULL), (NULL);`);
  await assert.rejects(db.exec(SQL), /takroriy qiymatlar/);
  await db.close();
});

test('015: takror tuzatilgach o\'tadi; NULL lar takrorlanishi mumkin; indeks unique', async () => {
  const db = await PGlite.create();
  await db.exec(`CREATE TABLE payments (id serial PRIMARY KEY, external_id text);
    INSERT INTO payments (external_id) VALUES ('a'), (NULL), (NULL);`);
  await db.exec(SQL);
  await assert.rejects(db.exec(`INSERT INTO payments (external_id) VALUES ('a')`), /unique|duplicate/i);
  await db.exec(`INSERT INTO payments (external_id) VALUES (NULL)`);   // NULL: ruxsat
  await db.close();
});

test('015: qayta ishga tushirish xavfsiz (idempotent)', async () => {
  const db = await PGlite.create();
  await db.exec(`CREATE TABLE payments (id serial PRIMARY KEY, external_id text);`);
  await db.exec(SQL);
  await db.exec(SQL);
  await db.close();
});
