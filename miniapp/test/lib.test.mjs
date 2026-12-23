import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import { apiUrl, authHeaders, userMessage, isTotpCode, isPositiveInt, createSessionStore, parseLimits, parsePermissions, HELPER_PERMS, nextOrderStatuses, parsePrice, parseQty, parseCoords, parseMinOrder, STAFF_GRANTABLE, effectivePermissions, tr, formatPrice, toggleStore, selectionTotal, I18N, parseMovement, parseMinQty, parseCartQty, newIdempotencyKey, orderStatusLabel, priceChangeNote, parsePaymentAmount, paymentStatusLabel, parseRefund, parseAddress, deliveryPreview, nextDeliveryStatuses, parseCourierId, parseIdList, mapQuery, buildAudience, validateBroadcast } from '../src/lib.js';
import { createApi, ApiError } from '../src/api.js';

describe('lib', () => {
  test('apiUrl bir xil slash va yo\'lni to\'g\'rilaydi', () => {
    assert.equal(apiUrl('https://a.uz/', '/me'), 'https://a.uz/me');
    assert.equal(apiUrl('https://a.uz', 'me'), 'https://a.uz/me');
  });
  test('authHeaders tokensiz bo\'sh', () => {
    assert.deepEqual(authHeaders(null), {});
    assert.deepEqual(authHeaders('t'), { authorization: 'Bearer t' });
  });
  test('401 uchun umumiy matn; serverning ichki xatosi ko\'rsatilmaydi', () => {
    assert.equal(userMessage(401, { error: 'sessiya yaroqsiz' }), 'Sessiya tugadi yoki noto\'g\'ri ma\'lumot');
    assert.equal(userMessage(500, { error: 'SELECT * FROM users' }), 'Server xatosi. Keyinroq urinib ko\'ring');
  });
  test('403 va 429 serverdan kelgan matnni oladi', () => {
    assert.equal(userMessage(403, { error: 'faqat Super Admin' }), 'faqat Super Admin');
    assert.equal(userMessage(429, { error: 'juda ko\'p' }), 'juda ko\'p');
  });
  test('TOTP va ID validatsiyasi', () => {
    assert.equal(isTotpCode('123456'), true);
    assert.equal(isTotpCode('12345'), false);
    assert.equal(isTotpCode('12a456'), false);
    assert.equal(isPositiveInt('42'), true);
    assert.equal(isPositiveInt('0'), false);
    assert.equal(isPositiveInt('4x'), false);
  });
  test('sessiya faqat xotirada, clear bo\'shatadi', () => {
    const s = createSessionStore();
    s.setTelegram('a'); s.setAdmin('b');
    s.clear();
    assert.equal(s.telegram(), null);
    assert.equal(s.admin(), null);
  });
});

describe('api client', () => {
  function fakeFetch(status, body) {
    const calls = [];
    const f = async (url, init) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
    return { f, calls };
  }
  test('admin so\'rovlari Bearer bilan ketadi, URL to\'g\'ri', async () => {
    const { f, calls } = fakeFetch(200, { alerts: [] });
    const api = createApi('https://api.uz/', f);
    await api.alerts('TOK');
    assert.equal(calls[0].url, 'https://api.uz/admin/alerts?open=1');
    assert.equal(calls[0].init.headers.authorization, 'Bearer TOK');
  });
  test('xato ApiError bo\'lib, status va foydalanuvchi matni bilan keladi', async () => {
    const { f } = fakeFetch(403, { error: 'mustaqil 2FA sessiyasi kerak' });
    const api = createApi('https://api.uz', f);
    await assert.rejects(api.securityStatus('x'), (e) => e instanceof ApiError && e.status === 403 && /2FA/.test(e.message));
  });
  test('emergencyLock sabab bilan yuboriladi', async () => {
    const { f, calls } = fakeFetch(200, { ok: true });
    await createApi('https://api.uz', f).emergencyLock('T', true, 'shubhali faollik');
    assert.equal(JSON.parse(calls[0].init.body).reason, 'shubhali faollik');
    assert.equal(calls[0].init.method, 'POST');
  });
});

describe('admin forms validation', () => {
  test('limit diapazoni backend bilan mos', () => {
    assert.deepEqual(parseLimits('100', '20').value, { max_companies: 100, max_stores_per_company: 20 });
    assert.ok(parseLimits('0', '20').error);
    assert.ok(parseLimits('10', '20000').error);
    assert.ok(parseLimits('x', '1').error);
  });
  test('ruxsat ro\'yxati faqat ma\'lum ruxsatlardan', () => {
    assert.deepEqual(parsePermissions(['stats.view', 'hack.all']).value, ['stats.view']);
    assert.ok(parsePermissions([]).error);
    assert.equal(HELPER_PERMS.length, 10);
  });
});

describe('company cabinet helpers', () => {
  test('buyurtma keyingi holatlari backend bilan mos', () => {
    assert.deepEqual(nextOrderStatuses('new'), ['accepted', 'rejected']);
    assert.deepEqual(nextOrderStatuses('accepted'), ['preparing']);
    assert.deepEqual(nextOrderStatuses('delivered'), []);
    assert.deepEqual(nextOrderStatuses('rejected'), []);
    assert.deepEqual(nextOrderStatuses('unknown'), []);
  });
  test('narx: vergul va bo\'shliq tozalanadi, manfiy va matn rad', () => {
    assert.equal(parsePrice('15 000,50').value, 15000.5);
    assert.equal(parsePrice('16000').value, 16000);
    assert.ok(parsePrice('-5').error);
    assert.ok(parsePrice('abc').error);
    assert.ok(parsePrice('1.234').error);
  });
  test('store sessiyasi firmalarni eslab qoladi', () => {
    const s = createSessionStore();
    s.setCompanies([{ id: 1 }]);
    assert.equal(s.companies().length, 1);
  });
});

describe('store cabinet helpers', () => {
  test('qoldiq butun son 0..1000000', () => {
    assert.equal(parseQty('0').value, 0);
    assert.equal(parseQty('12').value, 12);
    assert.ok(parseQty('-1').error);
    assert.ok(parseQty('1.5').error);
    assert.ok(parseQty('1000001').error);
  });
  test('koordinatalar diapazonda, vergul ruxsat', () => {
    assert.deepEqual(parseCoords('41,311081', '69.240562').value, { lat: 41.311081, lng: 69.240562 });
    assert.ok(parseCoords('100', '0').error);
    assert.ok(parseCoords('0', '181').error);
    assert.ok(parseCoords('abc', '0').error);
  });
  test('minimal summa manfiy emas, ikki kasrgacha', () => {
    assert.equal(parseMinOrder('25 000').value, 25000);
    assert.ok(parseMinOrder('-1').error);
    assert.ok(parseMinOrder('1.234').error);
  });
});

describe('staff cabinet helpers', () => {
  test('egasi beradigan huquqlar ro\'yxati admin huquqlarisiz', () => {
    assert.equal(STAFF_GRANTABLE.length, 12);
    for (const bad of ['admin.manage_roles', 'backup.manage', 'region.manage', 'subscription.manage', 'store.manage']) {
      assert.ok(!STAFF_GRANTABLE.includes(bad), bad);
    }
  });
  test('samarali huquq: rol + individual, takrorsiz, saralangan', () => {
    const eff = effectivePermissions({ role_permissions: ['order.view', 'order.view'], granted_permissions: ['order.accept', 'order.view'] });
    assert.deepEqual(eff, ['order.accept', 'order.view']);
    assert.deepEqual(effectivePermissions({}), []);
  });
});

describe('customer interface helpers', () => {
  test('narx formati: minglik bo\'shliq, valyuta tili bo\'yicha', () => {
    assert.equal(formatPrice(4500, 'uz'), "4 500 so'm");
    assert.equal(formatPrice(1234567, 'ru'), '1 234 567 сум');
    assert.equal(formatPrice(null), null);
    assert.equal(formatPrice(NaN), null);
  });
  test('do\'kon tanlash 3 tagacha, takror yo\'q, o\'chirish mumkin', () => {
    let sel = [];
    sel = toggleStore(sel, 1); sel = toggleStore(sel, 2); sel = toggleStore(sel, 3); sel = toggleStore(sel, 4);
    assert.deepEqual(sel, [1, 2, 3]);
    assert.deepEqual(toggleStore(sel, 2), [1, 3]);
    assert.deepEqual(toggleStore([1], 1), []);
  });
  test('tarjima: uz va ru kalitlari bir xil, noma\'lum kalit o\'zi qaytadi', () => {
    assert.deepEqual(Object.keys(I18N.uz).sort(), Object.keys(I18N.ru).sort());
    assert.equal(tr('ru', 'addToCart'), 'В корзину');
    assert.equal(tr('uz', 'nope'), 'nope');
  });
  test('tanlangan variantlar summasi narxsizlarni hisoblamaydi', () => {
    const vs = [{ id: 1, price: 4500 }, { id: 2, price: null }, { id: 3, price: 8000 }];
    assert.equal(selectionTotal(vs, [1, 2, 3]), 12500);
    assert.equal(selectionTotal(vs, []), 0);
  });
});

describe('shop chip selection', () => {
  test('do\'kon tanlashda eng oxirgi tanlangan faol bo\'ladi, uchtadan ortiq qo\'shilmaydi', () => {
    let sel = [];
    sel = toggleStore(sel, 10);
    sel = toggleStore(sel, 11);
    sel = toggleStore(sel, 12);
    assert.equal(toggleStore(sel, 13).length, 3);
  });
});

describe('inventory helpers', () => {
  test('harakat: miqdor butun musbat, sabab kamida 2 belgi', () => {
    assert.deepEqual(parseMovement('10', 'yetkazib berish').value, { qty: 10, reason: 'yetkazib berish' });
    assert.ok(parseMovement('0', 'abc').error);
    assert.ok(parseMovement('1.5', 'abc').error);
    assert.ok(parseMovement('5', 'x').error);
    assert.ok(parseMovement('1000001', 'abc').error);
  });
  test('minimal qoldiq 0..1000000 butun', () => {
    assert.equal(parseMinQty('0').value, 0);
    assert.ok(parseMinQty('-1').error);
    assert.ok(parseMinQty('2.5').error);
  });
});

describe('cart and checkout helpers', () => {
  test('savat miqdori 0..999 butun', () => {
    assert.equal(parseCartQty('0').value, 0);
    assert.equal(parseCartQty('999').value, 999);
    assert.ok(parseCartQty('1000').error);
    assert.ok(parseCartQty('-1').error);
  });
  test('idempotentlik kaliti: 8..100 belgi, har chaqiruvda yangi', () => {
    let n = 0;
    const rand = () => `r${n++}`;
    const a = newIdempotencyKey(rand);
    const b = newIdempotencyKey(rand);
    assert.ok(a.length >= 8 && a.length <= 100);
    assert.notEqual(a, b);
  });
  test('buyurtma holati matni ikki tilda, noma\'lum holat o\'zi qaytadi', () => {
    assert.equal(orderStatusLabel('new', 'uz'), 'Yangi');
    assert.equal(orderStatusLabel('new', 'ru'), 'Новый');
    assert.equal(orderStatusLabel('zzz'), 'zzz');
  });
  test('narx o\'zgarishi xabari faqat o\'zgargan qator uchun', () => {
    assert.equal(priceChangeNote({ priceChanged: false }), null);
    assert.match(priceChangeNote({ priceChanged: true, priceSeen: 8000, unitPrice: 9000 }, 'uz'), /8000.*9000/);
  });
});

describe('payment helpers', () => {
  test('to\'lov summasi musbat, 2 kasrgacha', () => {
    assert.equal(parsePaymentAmount('5 000').value, 5000);
    assert.equal(parsePaymentAmount('1234,50').value, 1234.5);
    assert.ok(parsePaymentAmount('0').error);
    assert.ok(parsePaymentAmount('-5').error);
    assert.ok(parsePaymentAmount('1.234').error);
  });
  test('to\'lov holati matni ikki tilda', () => {
    assert.equal(paymentStatusLabel('partial', 'uz'), 'Qisman to\'langan');
    assert.equal(paymentStatusLabel('paid', 'ru'), 'Оплачен');
  });
  test('qaytarish: summa va sabab (kamida 3 belgi)', () => {
    assert.deepEqual(parseRefund('1000', 'nuqson').value, { amount: 1000, reason: 'nuqson' });
    assert.ok(parseRefund('1000', 'ab').error);
    assert.ok(parseRefund('0', 'nuqson').error);
  });
});

describe('delivery helpers', () => {
  test('manzil kamida 5 belgi', () => {
    assert.equal(parseAddress('  Chilonzor 5  ').value, 'Chilonzor 5');
    assert.ok(parseAddress('abc').error);
  });
  test('yetkazish narxi: bepul chegara, aks holda do\'kon narxi', () => {
    const info = { fee: 5000, freeThreshold: 10000 };
    assert.deepEqual(deliveryPreview(10000, info), { fee: 0, total: 10000, free: true });
    assert.deepEqual(deliveryPreview(9000, info), { fee: 5000, total: 14000, free: false });
    assert.equal(deliveryPreview(9000, { fee: 5000, freeThreshold: null }).total, 14000);
  });
  test('yetkazish o\'tishlari backend bilan mos', () => {
    assert.deepEqual(nextDeliveryStatuses('pending'), ['assigned', 'ready', 'cancelled']);
    assert.deepEqual(nextDeliveryStatuses('delivered'), []);
    assert.deepEqual(nextDeliveryStatuses('zzz'), []);
  });
  test('kuryer Telegram ID musbat butun', () => {
    assert.equal(parseCourierId('9305').value, 9305);
    assert.ok(parseCourierId('0').error);
    assert.ok(parseCourierId('ali').error);
  });
});

describe('map and broadcast helpers', () => {
  test('ID ro\'yxati: vergul yoki bo\'shliq, takror olib tashlanadi, noto\'g\'ri rad', () => {
    assert.deepEqual(parseIdList('1, 2 3,2').value, [1, 2, 3]);
    assert.ok(parseIdList('1, abc').error);
    assert.ok(parseIdList('').error);
  });
  test('xarita so\'rovi: bo\'sh filtrlar tashlanadi', () => {
    assert.equal(mapQuery({ kind: 'store', status: '', district: '  ' }), '?kind=store');
    assert.equal(mapQuery({}), '');
  });
  test('qabul qiluvchi: firma va foydalanuvchi uchun ID, boshqalar uchun faqat tur', () => {
    assert.deepEqual(buildAudience('companies', '4, 5').value, { type: 'companies', ids: [4, 5] });
    assert.deepEqual(buildAudience('users', '9401').value, { type: 'users', telegramIds: [9401] });
    assert.deepEqual(buildAudience('all_users', '').value, { type: 'all_users' });
    assert.ok(buildAudience('bogus', '').error);
  });
  test('xabar: rasm uchun https URL va 1024 belgi; boshqa turlar uchun URL shart emas', () => {
    assert.ok(validateBroadcast({ kind: 'image', body: 'x', imageUrl: 'http://a' }).error);
    assert.ok(validateBroadcast({ kind: 'image', body: 'x'.repeat(1025), imageUrl: 'https://a.uz/x.jpg' }).error);
    assert.equal(validateBroadcast({ kind: 'text', body: 'Salom' }).value.kind, 'text');
    assert.ok(validateBroadcast({ kind: 'nope', body: 'x' }).error);
    assert.ok(validateBroadcast({ kind: 'text', body: '   ' }).error);
  });
});

import { storeGateFailure as gateFail } from '../src/lib.js';
test('do\'kon paroli: 401 — noto\'g\'ri parol (uz/ru)', () => {
  assert.deepEqual(gateFail(401, 'uz'), { kind: 'wrong_password', message: 'Do\'kon paroli noto\'g\'ri' });
  assert.equal(gateFail(401, 'ru').kind, 'wrong_password');
});
test('do\'kon paroli: 403 — katalog mijozlarga yopiq, parol so\'ralmaydi', () => {
  assert.equal(gateFail(403, 'uz').kind, 'closed');
});
test('do\'kon paroli: 429 — urinishlar limiti', () => {
  assert.equal(gateFail(429, 'uz').kind, 'rate_limited');
});
test('do\'kon paroli: boshqa xato umumiy matn', () => {
  assert.equal(gateFail(500, 'uz').kind, 'other');
});
