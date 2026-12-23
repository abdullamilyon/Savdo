// Menyu (cabinet/js/nav.js) va backend ruxsatlari bir-biriga mos bo'lishi shart.
// needs -> permissions jadvalida bo'lishi kerak; helper -> HELPER_PERMS da bo'lishi kerak.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { openMigrated } from './_pglite.js';
import { HELPER_PERMS } from '../src/admin-cabinet.js';

const navSrc = readFileSync(new URL('../../cabinet/js/nav.js', import.meta.url), 'utf8');
const needs = [...new Set([...navSrc.matchAll(/needs: '([^']+)'/g)].map((m) => m[1]))];
const helpers = [...new Set([...navSrc.matchAll(/helper: '([^']+)'/g)].map((m) => m[1]))];

let db: PGlite;
before(async () => { db = await openMigrated(); });
after(async () => { await db.close(); });

test('nav: needs kodlari barchasi permissions jadvalida bor', async () => {
  assert.ok(needs.length > 0, 'nav.js dan needs topilmadi');
  const r = await db.query('SELECT code FROM permissions');
  const known = new Set(r.rows.map((x) => x.code as string));
  const missing = needs.filter((n) => !known.has(n));
  assert.deepEqual(missing, [], `menyuda bazada yo'q ruxsat kodlari: ${missing.join(', ')}`);
});

test('nav: helper kodlari HELPER_PERMS da bor', () => {
  const allowed = new Set<string>(HELPER_PERMS);
  const missing = helpers.filter((h) => !allowed.has(h));
  assert.deepEqual(missing, [], `yordamchi menyusida ruxsat yo'q: ${missing.join(', ')}`);
});
