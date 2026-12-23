// 016 nonce tozalash: 48 soatdan eski yozuvlar o'chadi, yangilari qoladi. PGlite, haqiqiy SQL.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adapter, openMigrated } from './_pglite.js';
import { pruneWebhookNonces } from '../src/payments.js';

test('nonce tozalash: eski o\'chadi, yangi qoladi', async () => {
  const db = await openMigrated();
  const pool = adapter(db);
  await db.exec(`
    INSERT INTO payment_webhook_nonces (nonce, created_at) VALUES
      ('old-1', now() - interval '3 days'),
      ('old-2', now() - interval '49 hours'),
      ('new-1', now() - interval '1 hour'),
      ('new-2', now());
  `);
  const removed = await pruneWebhookNonces(pool as never);
  assert.equal(removed, 2);
  const left = (await db.query('SELECT nonce FROM payment_webhook_nonces ORDER BY nonce')).rows.map((r) => (r as { nonce: string }).nonce);
  assert.deepEqual(left, ['new-1', 'new-2']);
  await db.close();
});

test('nonce tozalash: bo\'sh jadval — 0, xato yo\'q', async () => {
  const db = await openMigrated();
  const pool = adapter(db);
  assert.equal(await pruneWebhookNonces(pool as never), 0);
  await db.close();
});
