// 13-bosqich: do'kon tasdiqlash, parol bir marta, assortiment, rol katalogi, tarix. Haqiqiy SQL (PGlite).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { adapter, openMigrated, setActor } from './_pglite.js';
import { approveStoreByCompany, revealStorePassword, requestStoreProduct, decideStoreProduct, generateStorePassword } from '../src/store-approval.js';
import { createCustomRole, setRolePermissions, deleteCustomRole, listRoles } from '../src/role-catalog.js';
import { checkStorePassword } from '../src/passwords.js';
import { HttpError } from '../src/errors.js';

let db: PGlite;
let pool: ReturnType<typeof adapter>;
const SID = '00000000-0000-4000-8000-000000000001';

async function expectHttp(p: Promise<unknown>, status: number): Promise<void> {
  await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status);
}

before(async () => {
  db = await openMigrated();
  pool = adapter(db);
  // Fixtures: super admin (aktor), firma egasi, do'kon egasi, ikkinchi firma egasi
  await db.exec(`
    INSERT INTO users (id, telegram_id, full_name, status, is_super_admin) VALUES
      (1, 1001, 'Admin', 'active', false),
      (2, 2001, 'Firma egasi', 'active', false),
      (3, 3001, 'Do''kon egasi', 'active', false),
      (4, 4001, 'Boshqa firma', 'active', false);
    INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'O''zbekiston');
    INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'Toshkent');
    INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma A', 2, 'active'), (2, 'Firma B', 4, 'active');
    INSERT INTO products (id, name) VALUES (1, 'Coca-Cola'), (2, 'Fanta');
    INSERT INTO company_products (company_id, product_id, is_visible) VALUES (1, 1, true), (1, 2, true);
  `);
  await db.query(
    `INSERT INTO stores (id, company_id, name, region_id, status) VALUES (1, 1, 'Baraka', 1, 'pending')`,
  );
});

after(async () => { await db.close(); });

test('firma egasi do\'konni tasdiqlaydi: active, store_owner roli, parol ruxsati', async () => {
  await setActor(db, 2);
  // firma B egasi firma A do'konini tasdiqlay olmaydi
  await db.query("SELECT set_config('app.actor_id', '4', false)");
  await expectHttp(approveStoreByCompany(pool as never, 2, 1, { telegramId: 3001 }, SID), 404);

  await setActor(db, 2);
  const r = await approveStoreByCompany(pool as never, 1, 1, { telegramId: 3001 }, SID).catch((e) => e);
  assert.ok(r && typeof r === 'object' && 'storeOwnerUserId' in r, `approve xato: ${String(r)}`);
  const st = await db.query("SELECT status FROM stores WHERE id = 1");
  assert.equal(st.rows[0].status, 'active');
  const ur = await db.query(
    `SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = 3 AND r.code = 'store_owner' AND ur.scope_type = 'store' AND ur.scope_id = 1`,
  );
  assert.equal(ur.rows.length, 1);
});

test('tasdiqlangan do\'kon qayta tasdiqlanmaydi', async () => {
  await setActor(db, 2);
  await expectHttp(approveStoreByCompany(pool as never, 1, 1, { telegramId: 3001 }, SID), 409);
});

test('parol faqat do\'kon egasiga, bir marta ko\'rsatiladi, keyin ishlaydi', async () => {
  await setActor(db, 2);
  await expectHttp(revealStorePassword(pool as never, 2, 1, SID), 404); // firma egasi ko'ra olmaydi

  await setActor(db, 3);
  const pw = await revealStorePassword(pool as never, 3, 1, SID);
  assert.equal(pw.length, 12);
  // DB da ochiq matn yo'q, faqat hash
  const row = await db.query("SELECT password_hash FROM store_access_passwords WHERE store_id = 1 AND kind = 'private_cabinet' AND is_active");
  assert.equal(row.rows.length, 1);
  assert.ok(!String(row.rows[0].password_hash).includes(pw));
  // parol haqiqatan tekshiriladi
  await checkStorePassword(pool as never, 1, 'private_cabinet', pw, null);

  await expectHttp(revealStorePassword(pool as never, 3, 1, SID), 409); // ikkinchi marta yo'q
});

test('parol muddati o\'tgan bo\'lsa ko\'rsatilmaydi', async () => {
  await db.query(
    `INSERT INTO stores (id, company_id, name, region_id, status) VALUES (2, 1, 'Olimjon', 1, 'pending')`,
  );
  await setActor(db, 2);
  await approveStoreByCompany(pool as never, 1, 2, { telegramId: 3001 }, SID);
  await db.query("UPDATE store_password_reveals SET expires_at = now() - interval '1 minute' WHERE store_id = 2");
  await setActor(db, 3);
  await expectHttp(revealStorePassword(pool as never, 3, 2, SID), 410);
});

test('parol generatori: 12 belgi, har safar boshqa', () => {
  const a = generateStorePassword();
  const b = generateStorePassword();
  assert.equal(a.length, 12);
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9]+$/);
});

test('assortiment: do\'kon so\'raydi, firma qaror qiladi, qayta so\'rov takrorlanmaydi', async () => {
  await setActor(db, 3);
  // firma biriktirmagan mahsulot (Fanta=2 biriktirilgan; 999 yo'q)
  await expectHttp(requestStoreProduct(pool as never, 1, 999, 3, SID), 409);
  const req = await requestStoreProduct(pool as never, 1, 1, 3, SID);
  assert.equal(req.status, 'pending');

  await expectHttp(requestStoreProduct(pool as never, 1, 1, 3, SID), 409); // pending ustiga yana

  await setActor(db, 4);
  await expectHttp(decideStoreProduct(pool as never, 2, req.requestId, true, SID), 404); // boshqa firma
  await setActor(db, 2);
  const d = await decideStoreProduct(pool as never, 1, req.requestId, true, SID);
  assert.equal(d.status, 'accepted');
  await expectHttp(decideStoreProduct(pool as never, 1, req.requestId, false, SID), 409);
  await expectHttp(requestStoreProduct(pool as never, 1, 1, 3, SID), 409); // qabul qilingan
});

test('rad etilgan so\'rovni qayta yuborish mumkin', async () => {
  await setActor(db, 3);
  const r1 = await requestStoreProduct(pool as never, 1, 2, 3, SID);
  await setActor(db, 2);
  await decideStoreProduct(pool as never, 1, r1.requestId, false, SID);
  await setActor(db, 3);
  const r2 = await requestStoreProduct(pool as never, 1, 2, 3, SID);
  assert.equal(r2.requestId, r1.requestId);
  assert.equal(r2.status, 'pending');
});

test('rol katalogi: tizim roli o\'chmaydi, custom rol yaratiladi, tarix yoziladi', async () => {
  await setActor(db, 1);
  await expectHttp(deleteCustomRole(pool as never, 'finance', SID), 403);
  await expectHttp(setRolePermissions(pool as never, 'super_admin', ['order.view'], 'test sababi', SID), 403);
  await expectHttp(createCustomRole(pool as never, { code: 'B@D', nameUz: 'x', nameRu: 'x', permissions: [] }, SID), 400);
  await expectHttp(createCustomRole(pool as never, { code: 'kassir', nameUz: 'Kassir', nameRu: 'Кассир', permissions: ['yo.q'] }, SID), 400);

  await createCustomRole(pool as never, { code: 'kassir', nameUz: 'Kassir', nameRu: 'Кассир', permissions: ['order.view'] }, SID);
  await expectHttp(createCustomRole(pool as never, { code: 'kassir', nameUz: 'K', nameRu: 'K', permissions: [] }, SID), 409);

  const diff = await setRolePermissions(pool as never, 'kassir', ['order.view', 'report.view'], 'kengaytirildi', SID);
  assert.deepEqual(diff.added, ['report.view']);
  assert.deepEqual(diff.removed, []);
  await expectHttp(setRolePermissions(pool as never, 'kassir', ['order.view'], 'qisq', SID), 400);

  const hist = await db.query("SELECT change_type FROM role_change_history WHERE role_code = 'kassir' ORDER BY id");
  assert.deepEqual(hist.rows.map((r) => r.change_type), ['role_created', 'role_permissions_changed']);
  await assert.rejects(db.query("UPDATE role_change_history SET reason = 'x'"), /o'zgartirilmaydi|o''zgartirilmaydi/);
  await assert.rejects(db.query("DELETE FROM role_change_history"), /o'zgartirilmaydi|o''zgartirilmaydi/);

  const roles = await listRoles(pool as never);
  assert.ok(roles.some((r) => r.code === 'kassir' && !r.isSystem && r.permissions.includes('order.view')));
  await deleteCustomRole(pool as never, 'kassir', SID);
  assert.equal((await db.query("SELECT 1 FROM roles WHERE code = 'kassir'")).rows.length, 0);
});

test('tizim roli bazada ham o\'chirilmaydi (trigger)', async () => {
  await assert.rejects(db.query("DELETE FROM roles WHERE code = 'marketing'"), /tizim roli/);
});

test('rol ruxsatlari: company_owner store.approve oladi, boshqa firma egasi yo\'q, store_owner yo\'q', async () => {
  const { can } = await import('../src/policy.js');
  await db.query(
    `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
     SELECT 2, r.id, 'company', 1 FROM roles r WHERE r.code = 'company_owner'`,
  );
  assert.equal(await can(pool as never, 2, 'store.approve', { companyId: 1 }), true);
  assert.equal(await can(pool as never, 4, 'store.approve', { companyId: 1 }), false);
  assert.equal(await can(pool as never, 3, 'store.approve', { companyId: 1 }), false);
  // store_owner (do'kon 1) faqat o'z do'koni assortimentini so'raydi
  assert.equal(await can(pool as never, 3, 'store.assortment.request', { storeId: 1 }), true);
  assert.equal(await can(pool as never, 3, 'store.assortment.request', { storeId: 999 }), false);
  assert.equal(await can(pool as never, 3, 'store.assortment.decide', { companyId: 1 }), false);
});

test('/me/permissions va kabinet tanlash; firma tasdiqlash ro\'yxati', async () => {
  const { effectivePermissions, pickCabinet } = await import('../src/me-permissions.js');
  const { listCompanyApprovals } = await import('../src/store-approval.js');
  const p2 = await effectivePermissions(pool as never, { userId: 2, sessionId: SID, isSuperAdmin: false, mfaVerified: false });
  assert.ok(p2.permissions.some((x) => x.code === 'store.approve' && x.scopeType === 'company' && x.scopeId === 1));
  assert.equal(pickCabinet(p2), 'company');
  const p1 = await effectivePermissions(pool as never, { userId: 1, sessionId: SID, isSuperAdmin: true, mfaVerified: true });
  assert.equal(pickCabinet(p1), 'super_admin');
  const p4 = await effectivePermissions(pool as never, { userId: 4, sessionId: SID, isSuperAdmin: false, mfaVerified: false });
  assert.equal(pickCabinet(p4), 'customer'); // firma yaratilmagan (createCompany user_roles yozadi)

  await db.query(`INSERT INTO stores (id, company_id, name, region_id, status) VALUES (3, 1, 'Yangi do''kon', 1, 'pending')`);
  const ap = await listCompanyApprovals(pool as never, 1);
  assert.ok(ap.pendingStores.some((s) => s.id === 3));
  assert.ok(!ap.pendingStores.some((s) => s.id === 1));
});
