// Menyu bo'limi (needs) va uning asosiy GET/PUT endpointi policy-map da bir xil ruxsatni talab qilishi shart.
// Aks holda menyu sahifani ko'rsatadi, lekin backend 403 beradi (yoki aksincha).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routePolicy } from '../src/policy-map.js';

const navSrc = readFileSync(new URL('../../cabinet/js/nav.js', import.meta.url), 'utf8');
const needsOf = (id: string): string => {
  const line = navSrc.split('\n').find((l) => l.includes(`id: '${id}'`));
  const m = line?.match(/needs: '([^']+)'/);
  assert.ok(m, `nav: ${id} da needs yo'q`);
  return m![1];
};

// menyu id -> bo'limning asosiy endpointi (cabinet/js/pages/*.js dan)
const PRIMARY: Array<[string, string]> = [
  ['co-dashboard', 'GET /companies/:id/summary'],
  ['co-company', 'PUT /companies/:id'],
  ['co-approvals', 'GET /companies/:id/store-approvals'],
  ['co-products', 'GET /companies/:id/products'],
  ['co-discounts', 'GET /companies/:id/discounts'],
  ['co-orders', 'GET /companies/:id/orders'],
  ['co-staff', 'GET /companies/:id/staff'],
  ['co-finance', 'GET /companies/:id/ledger'],
  ['co-reports', 'GET /companies/:id/reports/sales'],
  ['st-dashboard', 'GET /stores/:id/summary'],
  ['st-orders', 'GET /stores/:id/orders'],
  ['st-settings', 'PUT /stores/:id/settings'],
  ['st-inventory', 'GET /stores/:id/inventory'],
  ['st-payments', 'GET /stores/:id/orders/:oid/payments'],
  ['st-delivery', 'GET /stores/:id/deliveries'],
  ['st-finance', 'GET /stores/:id/finance'],
  ['st-staff', 'GET /stores/:id/staff'],
  ['st-reports', 'GET /stores/:id/reports/sales'],
];
// st-password: AUTH_SELF (faqat tasdiqlangan do'kon egasi), perm emas — alohida tekshiriladi, bu yerda yo'q.

for (const [id, endpoint] of PRIMARY) {
  test(`menyu ${id} -> ${endpoint} ruxsatiga mos`, () => {
    const pol = routePolicy[endpoint];
    assert.ok(pol, `policy-map da yo'q: ${endpoint}`);
    assert.equal(pol.kind, 'perm', `${endpoint} perm emas (${pol.kind})`);
    const perms = (pol as { perms: readonly string[] }).perms;
    const need = needsOf(id);
    assert.ok(perms.includes(need), `${id} menyusi '${need}' talab qiladi, ${endpoint} esa ${perms.join('|')} talab qiladi`);
  });
}
