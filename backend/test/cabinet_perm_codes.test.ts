// Kabinet sahifalaridagi yozish-gating kodlari (perm:, actionPerm:, can()) haqiqiy ruxsat bo'lishi shart.
// Opechatka yoki eskirgan kod tugmani abadiy yashirardi yoki hech kimga ochmasdi.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { openMigrated } from './_pglite.js';
import { routePolicy } from '../src/policy-map.js';
import { HELPER_PERMS } from '../src/admin-cabinet.js';

const pagesDir = new URL('../../cabinet/js/', import.meta.url);
const sources = [
  ...readdirSync(new URL('pages/', pagesDir)).map((f) => new URL(`pages/${f}`, pagesDir)),
  new URL('crud.js', pagesDir),
].map((u) => readFileSync(u, 'utf8')).join('\n');

const codes = new Set<string>();
for (const m of sources.matchAll(/\b(?:perm|actionPerm):\s*(\[[^\]]*\]|'[^']+')/g)) {
  for (const c of m[1].matchAll(/'([^']+)'/g)) codes.add(c[1]);
}
for (const m of sources.matchAll(/\bcan\('([^']+)'\)/g)) codes.add(m[1]);

// 'super_admin' — frontend tokeni (faqat Super Admin), permissions jadvalida yo'q; tekshiruvdan chiqariladi.
codes.delete('super_admin');

let db: PGlite;
before(async () => { db = await openMigrated(); });
after(async () => { await db.close(); });

test('kabinet gating kodlari: bo\'sh emas (regex ishlayapti)', () => {
  assert.ok(codes.size >= 10, `faqat ${codes.size} ta kod topildi`);
});

test('kabinet gating kodlari permissions jadvalida bor', async () => {
  const r = await db.query('SELECT code FROM permissions');
  // ikki namespace: rol ruxsatlari (permissions jadvali) va Super Admin yordamchi ruxsatlari (HELPER_PERMS)
  const known = new Set<string>([...r.rows.map((x) => x.code as string), ...HELPER_PERMS]);
  const missing = [...codes].filter((c) => !known.has(c));
  assert.deepEqual(missing, [], `bazada va HELPER_PERMS da yo'q kodlar: ${missing.join(', ')}`);
});

test('kabinet gating kodlari hech bo\'lmaganda bitta policy-map yozuvida ishlatiladi', () => {
  const policyPerms = new Set<string>();
  for (const pol of Object.values(routePolicy) as Array<{ kind: string; perms?: readonly string[]; perm?: string }>) {
    if (pol.kind === 'perm') pol.perms?.forEach((p) => policyPerms.add(p));
    if (pol.kind === 'admin_perm' && pol.perm) policyPerms.add(pol.perm);
  }
  // SA sahifalari (admin_perm / sa) bu tekshiruvga kirmaydi: ular boshqa qatlamda
  const orphan = [...codes].filter((c) => !policyPerms.has(c) && !c.startsWith('users.') && !c.startsWith('companies.') && !c.startsWith('stores.') && !c.startsWith('stats.') && !c.startsWith('products.') && !c.startsWith('message.') && !c.startsWith('orders.') && !c.startsWith('reports.'));
  assert.deepEqual(orphan, [], `policy-map da hech qayerda yo'q: ${orphan.join(', ')}`);
});
