// Har route ruxsat deklaratsiyasiga ega; deklaratsiyadagi har rol ruxsati bazada mavjud.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { routePolicy } from '../src/policy-map.js';
import { assertRoutePolicies, stalePolicies } from '../src/route-guard.js';
import { openMigrated } from './_pglite.js';

test('har route ruxsat deklaratsiyasiga ega, eskirgan yozuv yo\'q', () => {
  const app = buildApp({
    pool: {} as never, botToken: 'test', sessionTtlHours: 1, initDataMaxAgeSec: 300,
  });
  const routes = (app as unknown as { routeKeys: string[] }).routeKeys;
  assert.ok(routes.length > 100, `route lar soni kutilganidan kam: ${routes.length}`);
  assertRoutePolicies(routes);
  assert.deepEqual(stalePolicies(routes), []);
});

test('deklaratsiyadagi perm kodlar bazada bor; admin_perm lar yordamchi ro\'yxatida', async () => {
  const db = await openMigrated();
  try {
    const perms = await db.query('SELECT code FROM permissions');
    const have = new Set(perms.rows.map((r) => r.code as string));
    const helper = await db.query(
      "SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'super_admin_helper_permissions_perm_code_check'",
    );
    const helperDef = String(helper.rows[0]?.d ?? '');
    const missing: string[] = [];
    for (const [route, p] of Object.entries(routePolicy)) {
      if (p.kind === 'perm') for (const code of p.perms) if (!have.has(code)) missing.push(`${route} -> ${code}`);
      if (p.kind === 'admin_perm' && !helperDef.includes(`'${p.perm}'`)) missing.push(`${route} -> helper ${p.perm}`);
    }
    assert.deepEqual(missing, []);
  } finally {
    await db.close();
  }
});

test('deklaratsiyasiz route serverni to\'xtatadi', () => {
  assert.throws(() => assertRoutePolicies(['GET /yangi-route'], {}), /ruxsat deklaratsiyasi yo'q/);
});
