// 8-bosqich testlari: iste'molchi interfeysi. Do'kon tanlash, kategoriyalar, boyitilgan katalog, parol izolyatsiyasi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { subtreeIds } from '../src/catalog.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-customer';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9000;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '';
let ownerTok = '';
let customerTok = '';
let r1 = 0;
let r2 = 0;
let companyId = 0;
let s1 = 0;
let s2 = 0;
let s3 = 0;
let catFood = 0;
let catDrinks = 0;
let catSoda = 0;
let catClothes = 0;
let productCola = 0;
let productShirt = 0;
let variantHalf = 0;
let variantOne = 0;
let variantOut = 0;

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}
async function tgLogin(telegramId: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(telegramId) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'Super Admin', 'active', true, true)`, [SA_TG]);
    await c.query('SET session_replication_role = DEFAULT');
  } finally { c.release(); }
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  r1 = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Toshkent') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  r2 = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Samarqand') RETURNING id`, [reg.rows[0].id])).rows[0].id);

  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(8701);
  customerTok = await tgLogin(8790);

  // Kategoriyalar (SA yaratadi): Oziq-ovqat > Ichimliklar > Gazli; Kiyim-kechak
  catFood = (await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Oziq-ovqat', sortOrder: 1, color: '#FFB900' } })).json().id;
  catDrinks = (await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Ichimliklar', parentId: catFood, sortOrder: 1 } })).json().id;
  catSoda = (await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Gazli', parentId: catDrinks, sortOrder: 1 } })).json().id;
  catClothes = (await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Kiyim-kechak', sortOrder: 2 } })).json().id;

  // Firma va uch do'kon: s1 (r1, ochiq), s2 (r1, bloklangan), s3 (r2)
  companyId = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { ownerTelegramId: 8701, name: 'Firma', regionId: r1 } })).json().id;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saToken), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'C-1' } });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId: r1, allowed: true } });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId: r2, allowed: true } });
  const mkStore = async (name: string, region: number) => Number((await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name, regionId: region } })).json().id);
  s1 = await mkStore('Baraka', r1);
  s2 = await mkStore('Olimjon', r1);
  s3 = await mkStore('Samarqand do\'koni', r2);
  for (const s of [s1, s2, s3]) await app.inject({ method: 'POST', url: `/admin/stores/${s}/approve`, headers: bearer(saToken) });
  await app.inject({ method: 'POST', url: `/admin/stores/${s2}/status`, headers: bearer(saToken), payload: { status: 'blocked' } });
  for (const [s, pw] of [[s1, 'baraka-parol-1'], [s2, 'olimjon-parol-2']] as const) {
    await app.inject({ method: 'PUT', url: `/stores/${s}/passwords/public_customer`, headers: bearer(saToken), payload: { password: pw } });
  }

  // Mahsulotlar: Coca-Cola (ichimlik, 3 variant, chegirma), Ko'ylak (kiyim, narxsiz)
  productCola = Number((await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Coca-Cola' } })).json().id);
  productShirt = Number((await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(saToken), payload: { name: 'Ko\'ylak' } })).json().id);
  for (const p of [productCola, productShirt]) await app.inject({ method: 'POST', url: `/admin/products/${p}/activate`, headers: bearer(saToken) });
  await app.inject({ method: 'PUT', url: `/admin/products/${productCola}`, headers: bearer(saToken), payload: { unit: 'litr', categoryId: catSoda } });
  await app.inject({ method: 'PUT', url: `/admin/products/${productShirt}`, headers: bearer(saToken), payload: { unit: 'dona', categoryId: catClothes } });
  // Firma kategoriyalarni yoqadi (standart yashirin, §41.4)
  for (const cat of [catSoda, catClothes, catDrinks, catFood]) {
    await app.inject({ method: 'PUT', url: `/companies/${companyId}/categories/${cat}`, headers: bearer(ownerTok), payload: { visible: true } });
  }
  for (const p of [productCola, productShirt]) {
    await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: p } });
    await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${p}/visibility`, headers: bearer(ownerTok), payload: { visible: true } });
    await pool.query(`INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin)
                      VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = 9000), true)`, [companyId, p, r1]);
  }
  const half = await app.inject({ method: 'POST', url: `/admin/products/${productCola}/variants`, headers: bearer(saToken), payload: { sku: 'C-05', attributes: { hajm: '0.5 l' } } });
  variantHalf = half.json().id;
  variantOne = (await app.inject({ method: 'POST', url: `/admin/products/${productCola}/variants`, headers: bearer(saToken), payload: { sku: 'C-1', attributes: { hajm: '1 l' } } })).json().id;
  variantOut = (await app.inject({ method: 'POST', url: `/admin/products/${productCola}/variants`, headers: bearer(saToken), payload: { sku: 'C-2', attributes: { hajm: '2 l' } } })).json().id;
  for (const [v, price] of [[variantHalf, 5000], [variantOne, 8000], [variantOut, 12000]] as const) {
    await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${v}/price`, headers: bearer(ownerTok), payload: { amount: price } });
  }
  // Ombor: qoldiq rejimi yoqiladi, birinchi ikki variant bor, uchinchisi 0
  await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/inventory`, headers: bearer(saToken), payload: { enabled: true } });
  await pool.query(`INSERT INTO inventory (store_id, variant_id, qty) VALUES ($1, $2, 5), ($1, $3, 3), ($1, $4, 0)`, [s1, variantHalf, variantOne, variantOut]);
  // Chegirma 10% — faqat Coca-Cola, barcha do'konlar uchun
  await app.inject({ method: 'POST', url: `/companies/${companyId}/discounts`, headers: bearer(ownerTok), payload: { productId: productCola, percent: 10 } });
  const shirtVar = (await app.inject({ method: 'POST', url: `/admin/products/${productShirt}/variants`, headers: bearer(saToken), payload: { attributes: { rang: 'qizil', razmer: 'M' } } })).json().id;
  void shirtVar;
  // Rasmlar: Coca-Cola 2 ta, Ko'ylak 1 ta
  await app.inject({ method: 'POST', url: `/admin/products/${productCola}/images`, headers: bearer(saToken), payload: { url: 'https://cdn.example.uz/cola-1.jpg', sortOrder: 1 } });
  await app.inject({ method: 'POST', url: `/admin/products/${productCola}/images`, headers: bearer(saToken), payload: { url: 'https://cdn.example.uz/cola-2.jpg', sortOrder: 2 } });
  await app.inject({ method: 'POST', url: `/admin/products/${productShirt}/images`, headers: bearer(saToken), payload: { url: 'https://cdn.example.uz/shirt.jpg' } });
});

after(async () => { await app.close(); await pool.end(); });

describe('do\'kon tanlash (§14)', () => {
  test('viloyatdagi faqat faol do\'konlar; bloklangan va boshqa viloyat chiqmaydi', async () => {
    const r = (await app.inject({ method: 'GET', url: `/regions/${r1}/stores`, headers: bearer(customerTok) })).json();
    assert.deepEqual(r.stores.map((s: { id: number }) => s.id), [s1]);
  });

  test('ro\'yxat parolsiz, narx yo\'q', async () => {
    const r = (await app.inject({ method: 'GET', url: `/regions/${r1}/stores`, headers: bearer(customerTok) })).json();
    assert.equal(Object.keys(r.stores[0]).includes('password_hash'), false);
  });
});

describe('viloyat tanlash', () => {
  test('viloyatlar ro\'yxati va mijoz viloyatini saqlash', async () => {
    const list = (await app.inject({ method: 'GET', url: '/regions', headers: bearer(customerTok) })).json();
    assert.ok(list.regions.some((r: { id: number }) => r.id === r1));
    const set = await app.inject({ method: 'PUT', url: '/me/region', headers: bearer(customerTok), payload: { regionId: r1 } });
    assert.equal(set.statusCode, 200);
    const bad = await app.inject({ method: 'PUT', url: '/me/region', headers: bearer(customerTok), payload: { regionId: 999999 } });
    assert.equal(bad.statusCode, 404);
  });
});

describe('kategoriyalar (§16)', () => {
  test('faqat faol kategoriyalar, tartib bo\'yicha', async () => {
    const r = (await app.inject({ method: 'GET', url: '/categories', headers: bearer(customerTok) })).json();
    assert.equal(r.categories.length, 4);
    assert.equal(r.categories[0].parent_id, null);
  });

  test('kategoriya chuqurligi 3 dan oshmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Chuqur', parentId: catSoda } });
    assert.equal(r.statusCode, 409);
  });

  test('tsikl rad: ota avlodning bolasi bo\'lib qololmaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/categories/${catFood}`, headers: bearer(saToken), payload: { parentId: catSoda } });
    assert.equal(r.statusCode, 409);
  });

  test('kategoriya o\'chirilsa (faolsiz) ro\'yxatdan chiqadi', async () => {
    const tmp = (await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(saToken), payload: { name: 'Vaqtinchalik' } })).json().id;
    await app.inject({ method: 'PUT', url: `/admin/categories/${tmp}`, headers: bearer(saToken), payload: { isActive: false } });
    const r = (await app.inject({ method: 'GET', url: '/categories', headers: bearer(customerTok) })).json();
    assert.ok(!r.categories.some((c: { id: number }) => c.id === tmp));
  });

  test('firma kategoriyani yashirsa, uning mahsulotlari katalogdan chiqadi', async () => {
    await app.inject({ method: 'PUT', url: `/companies/${companyId}/categories/${catClothes}`, headers: bearer(ownerTok), payload: { visible: false } });
    const r = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1' } })).json();
    assert.ok(!r.products.some((p: { id: number }) => p.id === productShirt));
    await app.inject({ method: 'PUT', url: `/companies/${companyId}/categories/${catClothes}`, headers: bearer(ownerTok), payload: { visible: true } });
  });

  test('daraxt yordamchi: ota tanlansa avlodlar ham kiradi', () => {
    const cats = [
      { id: 1, parent_id: null }, { id: 2, parent_id: 1 }, { id: 3, parent_id: 2 }, { id: 4, parent_id: null },
    ];
    assert.deepEqual([...subtreeIds(cats, 1)].sort(), [1, 2, 3]);
    assert.deepEqual([...subtreeIds(cats, 4)], [4]);
  });
});

describe('boyitilgan katalog (§15, §17, §18)', () => {
  test('to\'g\'ri parol bilan Coca-Cola: birlik, chegirma, variantlar, rasmlar', async () => {
    const r = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1' } })).json();
    const cola = r.products.find((p: { id: number }) => p.id === productCola);
    assert.ok(cola);
    assert.equal(cola.unit, 'litr');
    assert.equal(cola.discountPercent, 10);
    assert.deepEqual(cola.images, ['https://cdn.example.uz/cola-1.jpg', 'https://cdn.example.uz/cola-2.jpg']);
    assert.equal(cola.fromPrice, 5400, 'eng arzon variant 5000 +20% ustama − 10% chegirma');
    assert.equal(cola.oldFromPrice, 6000, 'chegirmadan oldin: 5000 + 20%');
    const half = cola.variants.find((v: { id: number }) => v.id === variantHalf);
    assert.equal(half.price, 5400);
    assert.equal(half.oldPrice, 6000);
    assert.equal(half.inStock, true);
  });

  test('qoldiq 0 bo\'lgan variant inStock=false', async () => {
    const r = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1' } })).json();
    const cola = r.products.find((p: { id: number }) => p.id === productCola);
    assert.equal(cola.variants.find((v: { id: number }) => v.id === variantOut).inStock, false);
  });

  test('narxsiz mahsulot hasPrice=false (narx yo\'q, lekin kartochka ko\'rinadi)', async () => {
    const r = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1' } })).json();
    const shirt = r.products.find((p: { id: number }) => p.id === productShirt);
    assert.equal(shirt.hasPrice, false);
    assert.equal(shirt.fromPrice, null);
  });

  test('kategoriya filtri: Ichimliklar avlodlari bilan, Kiyim-kechak alohida', async () => {
    const drinks = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1', categoryId: catDrinks } })).json();
    assert.deepEqual(drinks.products.map((p: { id: number }) => p.id), [productCola]);
    const clothes = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1', categoryId: catClothes } })).json();
    assert.deepEqual(clothes.products.map((p: { id: number }) => p.id), [productShirt]);
  });

  test('qidiruv registrga bog\'liq emas', async () => {
    const r = (await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'baraka-parol-1', q: 'COLA' } })).json();
    assert.deepEqual(r.products.map((p: { id: number }) => p.id), [productCola]);
  });
});

describe('parol izolyatsiyasi (§13, §14)', () => {
  test('noto\'g\'ri parol katalogni ochmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'xato-parol' } });
    assert.equal(r.statusCode, 401);
  });

  test('bir do\'kon paroli boshqa do\'konni ochmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${s1}/catalog`, headers: bearer(customerTok), payload: { password: 'olimjon-parol-2' } });
    assert.equal(r.statusCode, 401);
  });
});

describe('admin validatsiya (§17, §18)', () => {
  test('variant xususiyatlari faqat kalit-qiymat, 10 tadan oshmaydi', async () => {
    const bad = await app.inject({ method: 'POST', url: `/admin/products/${productCola}/variants`, headers: bearer(saToken), payload: { attributes: { hajm: 5 } } });
    assert.equal(bad.statusCode, 400);
    const many: Record<string, string> = {};
    for (let i = 0; i < 11; i++) many[`k${i}`] = 'v';
    const tooMany = await app.inject({ method: 'POST', url: `/admin/products/${productCola}/variants`, headers: bearer(saToken), payload: { attributes: many } });
    assert.equal(tooMany.statusCode, 400);
  });

  test('rasm faqat https', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/products/${productCola}/images`, headers: bearer(saToken), payload: { url: 'http://insecure.example/x.jpg' } });
    assert.equal(r.statusCode, 400);
  });

  test('variant boshqa mahsulotniki bo\'lsa rasm qo\'shilmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/products/${productShirt}/images`, headers: bearer(saToken), payload: { url: 'https://cdn.example.uz/x.jpg', variantId: variantHalf } });
    assert.equal(r.statusCode, 409);
  });

  test('mijoz kategoriya va mahsulotni o\'zgartira olmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/categories', headers: bearer(customerTok), payload: { name: 'Hack' } });
    assert.equal(r.statusCode, 403);
  });

  test('noto\'g\'ri birlik rad', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/products/${productCola}`, headers: bearer(saToken), payload: { unit: 'bochka' } });
    assert.equal(r.statusCode, 400);
  });
});
