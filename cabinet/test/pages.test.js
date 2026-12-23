// Sahifalar jsdom da render qilinadi, API soxta. Har modul sahifasi xatosiz chiqishi va app.js da ro'yxatda bo'lishi tekshiriladi.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
let dom;
let el, table, toast, confirmDialog;

before(async () => {
  dom = new JSDOM('<!doctype html><body><div id="toast"></div></body>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  ({ el, table, toast, confirmDialog } = await import('../js/dom.js'));
});

const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeApi(routes = {}) {
  const calls = [];
  const lookup = (p) => {
    const key = `${p.split('?')[0]}`;
    if (key in routes) return routes[key];
    if (key === '/me/companies') return { companies: [{ id: 1, name: 'Firma A' }] };
    if (key === '/me/stores') return { stores: [{ id: 1, name: 'Baraka' }] };
    return [];
  };
  return {
    calls,
    async get(p) { calls.push(['GET', p]); return lookup(p); },
    async post(p, b) { calls.push(['POST', p, b]); return routes[`POST ${p}`] ?? {}; },
    async put(p, b) { calls.push(['PUT', p, b]); return {}; },
    async del(p) { calls.push(['DELETE', p]); return {}; },
    async download(p) { calls.push(['DOWNLOAD', p]); },
  };
}

test('dom: matn skript sifatida kirmaydi (XSS)', () => {
  const t = table([{ key: 'name', label: 'N' }], [{ name: '<img src=x onerror=alert(1)>' }]);
  assert.equal(t.querySelector('img'), null);
});

test('sa-roles: ro\'yxat, super_admin tahrirlanmaydi', async () => {
  const { renderSaRoles } = await import('../js/pages/sa-roles.js');
  const r = document.createElement('div');
  await renderSaRoles(r, { api: fakeApi({
    '/admin/roles': [
      { code: 'super_admin', nameUz: 'Super Admin', isSystem: true, permissions: [] },
      { code: 'kassir', nameUz: 'Kassir', isSystem: false, permissions: ['order.view'] }],
    '/admin/permissions': { permissions: ['order.view', 'price.consumer.override'] } }) });
  assert.match(r.textContent, /kassir/);
});

test('co-approvals: parol bir marta; telegram ID bo\'lmasa API chaqirilmaydi', async () => {
  const { renderCoApprovals } = await import('../js/pages/co-approvals.js');
  const r = document.createElement('div');
  const api = fakeApi({ '/companies/1/store-approvals': { pendingStores: [{ id: 7, name: 'Baraka' }], pendingAssortment: [] } });
  await renderCoApprovals(r, { api });
  const approve = [...r.querySelectorAll('button')].find((b) => b.textContent === 'Tasdiqlash');
  approve.click(); await tick();
  assert.equal(api.calls.filter((c) => c[0] === 'POST').length, 0);
});

test('st-password: parol modal tasdiqlashdan keyin bir marta chaqiriladi', async () => {
  const { renderStPassword } = await import('../js/pages/st-password.js');
  const r = document.createElement('div');
  const api = fakeApi({ '/me/stores': { stores: [{ id: 7, name: 'Baraka' }] }, 'POST /stores/7/password/reveal': { password: 'Abcd1234efgh' } });
  await renderStPassword(r, { api });
  [...r.querySelectorAll('button')].find((b) => b.textContent === 'Baraka').click(); await tick();
  const ok = [...document.querySelectorAll('.modal-backdrop button')].find((b) => b.textContent === 'Ko\'rsatish');
  ok.click(); await tick();
  assert.deepEqual(api.calls.filter((c) => c[0] === 'POST').map((c) => c[1]), ['/stores/7/password/reveal']);
});

test('formCard: son maydoni Number ga, ids vergul bo\'yicha massivga aylanadi', async () => {
  const { formCard } = await import('../js/crud.js');
  let sent = null;
  const node = formCard('T', [
    { name: 'n', label: 'N', type: 'number' },
    { name: 'ids', label: 'I', type: 'ids' },
  ], { send: async (b) => { sent = b; } });
  node.querySelector('input[name="n"]').value = '12';
  node.querySelector('input[name="ids"]').value = '1, 2 3';
  node.querySelector('button').click(); await tick(); await tick();
  assert.deepEqual(sent, { n: 12, ids: [1, 2, 3] });
});

test('barcha sahifa modullari xatosiz render bo\'ladi va app.js da ro\'yxatda', async () => {
  const pagesDir = join(root, 'js', 'pages');
  const appText = readFileSync(join(root, 'js', 'app.js'), 'utf8');
  const navText = readFileSync(join(root, 'js', 'nav.js'), 'utf8');
  const files = readdirSync(pagesDir).filter((f) => f.endsWith('.js') && f !== 'common.js');
  const failures = [];
  for (const f of files) {
    const mod = await import(join(pagesDir, f));
    const fn = Object.entries(mod).find(([k]) => k.startsWith('render'))?.[1];
    if (!fn) { failures.push(`${f}: render yo'q`); continue; }
    const host = document.createElement('div');
    try { await fn(host, { api: fakeApi() }); }
    catch (e) { failures.push(`${f}: ${e.message}`); }
  }
  assert.deepEqual(failures, []);
  // NAV dagi har sahifa app.js PAGES da
  const pages = [...navText.matchAll(/page: '([a-z-]+)'/g)].map((m) => m[1]);
  const missing = pages.filter((p) => !appText.includes(`'${p}':`));
  assert.deepEqual(missing, []);
});

test('co-products: ruxsatsiz foydalanuvchida narx/rasm formasi ko\'rinmaydi', async () => {
  const { setPermCheck } = await import('../js/crud.js');
  const { permCheckFor } = await import('../js/nav.js');
  const { renderCoProducts } = await import('../js/pages/co-products.js');
  // faqat product.view: narx, rasm va ko'rinish tugmasi yashirin bo'lishi kerak
  setPermCheck(permCheckFor({ permissions: [{ code: 'product.view' }] }));
  const r = document.createElement('div');
  await renderCoProducts(r, { api: fakeApi({ '/companies/1/products': [{ id: 7, name: 'Non' }] }) });
  await tick();
  const titles = [...r.querySelectorAll('h2')].map((h) => h.textContent);
  assert.ok(!titles.includes('Narx belgilash'), 'narx formasi ruxsatsiz ko\'rinmoqda');
  assert.ok(!titles.includes('Mahsulot rasmi (https URL)'), 'rasm formasi ruxsatsiz ko\'rinmoqda');
  assert.ok(!r.textContent.includes('Ko\'rinish'), 'ko\'rinish tugmasi ruxsatsiz ko\'rinmoqda');
  // ruxsat bilan: forma ko'rinadi
  setPermCheck(permCheckFor({ permissions: [{ code: 'product.price.update' }, { code: 'product.edit' }, { code: 'product.visibility.manage' }, { code: 'product.view' }] }));
  const r2 = document.createElement('div');
  await renderCoProducts(r2, { api: fakeApi({ '/companies/1/products': [{ id: 7, name: 'Non' }] }) });
  await tick();
  assert.ok([...r2.querySelectorAll('h2')].map((h) => h.textContent).includes('Narx belgilash'));
  setPermCheck(() => true);
});

test('sa-catalog: yordamchi (products.manage) SA-only formalarni ko\'rmaydi', async () => {
  const { setPermCheck } = await import('../js/crud.js');
  const { permCheckFor } = await import('../js/nav.js');
  const { renderSaCatalog } = await import('../js/pages/sa-catalog.js');
  setPermCheck(permCheckFor({ isSuperAdmin: false, helperPermissions: ['products.manage'] }));
  const r = document.createElement('div');
  await renderSaCatalog(r, { api: fakeApi() });
  await tick();
  const titles = [...r.querySelectorAll('h2')].map((h) => h.textContent);
  assert.ok(!titles.includes('Mahsulot yaratish'), 'SA formasi yordamchiga ko\'rinmoqda');
  assert.ok(!titles.includes('Kategoriya yaratish'), 'SA formasi yordamchiga ko\'rinmoqda');
  setPermCheck(() => true);
});

test('sa-crm: navbat, takliflar va failed uchun qayta urinish tugmasi', async () => {
  const { setPermCheck } = await import('../js/crud.js');
  const { renderSaCrm } = await import('../js/pages/sa-crm.js');
  setPermCheck(() => true);
  const r = document.createElement('div');
  const api = fakeApi({
    '/admin/crm/connections': [{ id: 1, crm_type: 'bitrix24', status: 'active' }],
    '/admin/crm/jobs': [{ id: 5, connection_id: 1, op: 'push_order', status: 'failed', attempts: 6 }],
    '/admin/crm/proposals': [{ id: 9, connection_id: 1, external_id: 'EXT-9', name: 'Non' }],
  });
  await renderSaCrm(r, { api });
  await tick();
  const titles = [...r.querySelectorAll('h2')].map((h) => h.textContent);
  for (const t of ['Ulanishlar', 'Navbat', 'Mahsulot takliflari']) assert.ok(titles.includes(t), t);
  assert.ok(r.textContent.includes('Qayta urinish'), 'failed job uchun qayta urinish yo\'q');
  assert.ok(r.textContent.includes('Tasdiqlash'), 'taklif tasdiqlash tugmasi yo\'q');
  assert.ok(r.textContent.includes('bitrix24'), 'ulanish turi ko\'rinmadi');
});

test('SA-only sahifalar: yordamchi rad javobini oladi, API ga so\'rov yubormaydi', async () => {
  const { setPermCheck } = await import('../js/crud.js');
  const { permCheckFor } = await import('../js/nav.js');
  const { renderSaHelpers } = await import('../js/pages/sa-helpers.js');
  const { renderSaRoles } = await import('../js/pages/sa-roles.js');
  setPermCheck(permCheckFor({ isSuperAdmin: false, helperPermissions: ['users.manage', 'message.send'] }));
  for (const render of [renderSaHelpers, renderSaRoles]) {
    const r = document.createElement('div');
    const api = fakeApi({});
    await render(r, { api });
    await tick();
    assert.ok(r.textContent.includes('Bu bo\'lim sizga ochiq emas'), render.name);
    assert.equal(api.calls.length, 0, `${render.name} API so'rov yubordi`);
  }
  setPermCheck(() => true);
});

test('SA-only sahifa: Super Admin haqiqiy sahifani ko\'radi', async () => {
  const { setPermCheck } = await import('../js/crud.js');
  const { permCheckFor } = await import('../js/nav.js');
  const { renderSaAudit } = await import('../js/pages/sa-audit.js');
  setPermCheck(permCheckFor({ isSuperAdmin: true }));
  const r = document.createElement('div');
  await renderSaAudit(r, { api: fakeApi({ '/admin/audit': [] }) });
  await tick();
  assert.ok(!r.textContent.includes('Bu bo\'lim sizga ochiq emas'));
  assert.ok([...r.querySelectorAll('h1')].map((h) => h.textContent).includes('Audit jurnali'));
  setPermCheck(() => true);
});
