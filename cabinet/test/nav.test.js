import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNav, firstPage, permissionCodes, permCheckFor, SUPER_ADMIN_ONLY, NAV } from '../js/nav.js';

const ids = (items) => items.map((i) => i.id);

test('Super Admin: barcha SA bo\'limlari', () => {
  const n = ids(buildNav({ isSuperAdmin: true }));
  for (const id of ['sa-dashboard', 'sa-companies', 'sa-ops', 'sa-users', 'sa-catalog', 'sa-broadcast', 'sa-roles', 'sa-security', 'sa-audit', 'sa-reports', 'sa-crm']) assert.ok(n.includes(id), id);
  assert.ok(!n.some((i) => i.startsWith('co-') || i.startsWith('st-')));
});

test('yordamchi: faqat berilgan ruxsatlar bo\'limlari', () => {
  assert.deepEqual(ids(buildNav({ helperPermissions: ['companies.view'] })), ['sa-companies', 'sa-map']);
});

test('firma egasi (string ruxsatlar): company.* va do\'konlar tasdig\'i', () => {
  const n = ids(buildNav({ permissions: ['company.view', 'store.approve', 'order.view'] }));
  assert.deepEqual(n, ['co-dashboard', 'co-approvals', 'co-orders', 'st-orders']);
});

test('REGRESSIYA: /me/permissions server shakli (obyektlar) bilan ham menyu chiqadi', () => {
  // role-routes.ts /me/permissions shu shaklda qaytaradi (me-permissions.ts EffectivePermissions)
  const serverShape = {
    isSuperAdmin: false,
    helperPermissions: [],
    roles: [{ code: 'company_owner', scopeType: 'company', scopeId: 1 }],
    permissions: [
      { code: 'company.view', scopeType: 'company', scopeId: 1, source: 'role' },
      { code: 'store.approve', scopeType: 'company', scopeId: 1, source: 'role' },
      { code: 'order.view', scopeType: 'company', scopeId: 1, source: 'role' },
    ],
  };
  assert.deepEqual(ids(buildNav(serverShape)), ['co-dashboard', 'co-approvals', 'co-orders', 'st-orders']);
});

test('permissionCodes: string va obyekt aralash bo\'lsa ham', () => {
  assert.deepEqual([...permissionCodes(['a.x', { code: 'b.y' }])].sort(), ['a.x', 'b.y']);
  assert.equal(permissionCodes().size, 0);
});

test('report.view + inventory.manage + store.view: firma va do\'kon bo\'limlari', () => {
  const n = ids(buildNav({ permissions: ['store.view', 'report.view', 'inventory.manage'] }));
  assert.deepEqual(n, ['co-finance', 'co-reports', 'st-dashboard', 'st-inventory', 'st-finance', 'st-reports', 'st-password']);
});

test('faqat store.view: dashboard yashirin (summary report.view talab qiladi)', () => {
  assert.deepEqual(ids(buildNav({ permissions: ['store.view'] })), ['st-password']);
});

test('iste\'molchi: hech narsa', () => {
  assert.deepEqual(buildNav({ permissions: [] }), []);
  assert.equal(firstPage([]), null);
});

test('oddiy foydalanuvchi SA bo\'limini ko\'rmaydi', () => {
  assert.deepEqual(ids(buildNav({ isSuperAdmin: false, permissions: [] })), []);
});

test('NAV: har id va page noyob', () => {
  const ids2 = NAV.map((i) => i.id);
  assert.equal(new Set(ids2).size, ids2.length);
  assert.equal(new Set(NAV.map((i) => i.page)).size, NAV.length);
});

test('permCheckFor: server shakli (obyekt) va string, any-of', () => {
  const can = permCheckFor({ permissions: [{ code: 'product.edit' }, { code: 'order.view' }] });
  assert.equal(can('product.edit'), true);
  assert.equal(can('product.price.update'), false);
  assert.equal(can(['order.accept', 'order.view']), true);
  assert.equal(can(['order.accept', 'order.reject']), false);
});

test('permCheckFor: super admin hammasiga ruxsat', () => {
  const can = permCheckFor({ isSuperAdmin: true, permissions: [] });
  assert.equal(can('anything.at.all'), true);
});

test('permCheckFor: ruxsatsiz foydalanuvchi hech narsa', () => {
  const can = permCheckFor({ permissions: [] });
  assert.equal(can('product.edit'), false);
  assert.equal(can(['order.accept']), false);
});

test('permCheckFor: yordamchi helperPermissions bilan (users.manage) yozish formasini ochadi', () => {
  const can = permCheckFor({ permissions: [], helperPermissions: ['users.manage'] });
  assert.equal(can('users.manage'), true);
  assert.equal(can('companies.edit'), false);
});

test('permCheckFor: super_admin tokeni faqat haqiqiy Super Admin uchun', () => {
  assert.equal(permCheckFor({ isSuperAdmin: false, helperPermissions: ['users.manage'] })(SUPER_ADMIN_ONLY), false);
  assert.equal(permCheckFor({ isSuperAdmin: true })(SUPER_ADMIN_ONLY), true);
});
