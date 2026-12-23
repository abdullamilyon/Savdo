// Sof funksiyalar: DOM yo'q, testlanadi. Serverdan kelgan matn faqat textContent orqali chiqadi.

export function apiUrl(base, path) {
  return `${String(base).replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

export function authHeaders(token) {
  return token ? { authorization: `Bearer ${token}` } : {};
}

// Server xatosini foydalanuvchiga tushunarli matnga aylantiradi.
export function userMessage(status, body) {
  const serverText = body && typeof body.error === 'string' ? body.error : '';
  if (status === 401) return 'Sessiya tugadi yoki noto\'g\'ri ma\'lumot';
  if (status === 403) return serverText || 'Ruxsat yo\'q';
  if (status === 429) return serverText || 'Juda ko\'p urinish. Keyinroq urinib ko\'ring';
  if (status === 503) return 'Tizim vaqtincha to\'xtatilgan';
  if (status >= 500) return 'Server xatosi. Keyinroq urinib ko\'ring';
  return serverText || 'Xatolik yuz berdi';
}

export function isTotpCode(s) {
  return /^\d{6}$/.test(String(s).trim());
}

export function isPositiveInt(s) {
  return /^\d+$/.test(String(s).trim()) && Number(s) > 0;
}

// Sessiya tokenini faqat xotirada ushlaymiz: localStorage yo'q (Mini App ichida qayta ochilsa qayta kiriladi).
export function createSessionStore() {
  let state = { telegram: null, admin: null, companies: [] };
  return {
    setCompanies(c) { state.companies = c; },
    companies() { return state.companies; },
    setTelegram(t) { state.telegram = t; },
    setAdmin(t) { state.admin = t; },
    telegram() { return state.telegram; },
    admin() { return state.admin; },
    clear() { state = { telegram: null, admin: null }; },
  };
}

// Limit qiymatlari (backend bilan bir xil diapazon: max_companies 1..1e6, max_stores 1..1e4)
export function parseLimits(maxCompanies, maxStores) {
  const c = String(maxCompanies).trim();
  const s = String(maxStores).trim();
  if (!/^\d+$/.test(c) || Number(c) < 1 || Number(c) > 1000000) return { error: 'Firmalar limiti 1 dan 1000000 gacha' };
  if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 10000) return { error: 'Do\'konlar limiti 1 dan 10000 gacha' };
  return { value: { max_companies: Number(c), max_stores_per_company: Number(s) } };
}

// Yordamchi ruxsatlari: backend HELPER_PERMS bilan bir xil ro'yxat
export const HELPER_PERMS = [
  'companies.view', 'companies.edit', 'stores.view', 'stores.add', 'users.manage',
  'orders.view', 'products.manage', 'stats.view', 'message.send', 'reports.export',
];

export function parsePermissions(list) {
  const chosen = list.filter((p) => HELPER_PERMS.includes(p));
  if (!chosen.length) return { error: 'Kamida bitta ruxsat tanlang' };
  return { value: chosen };
}

// Buyurtma keyingi holatlari — backend order-state.ts bilan bir xil. Faqat UI uchun maslahat; haqiqiy tekshiruv serverda.
const NEXT_STATUS = {
  new: ['accepted', 'rejected'],
  accepted: ['preparing'],
  preparing: ['shipped'],
  shipped: ['delivered'],
  rejected: [],
  delivered: [],
};
export function nextOrderStatuses(status) {
  return NEXT_STATUS[status] ? [...NEXT_STATUS[status]] : [];
}

// Narx: 0 dan 1e12 gacha. Bo'shliq — minglik ajratgich; vergul — o'nlik ajratgich (1 yoki 2 raqam).
// "16,000" kabi noaniq kiritish xato deb qaytariladi, taxmin qilinmaydi.
export function parsePrice(raw) {
  const cleaned = String(raw).replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return { error: 'Narx faqat raqam bo\'lishi kerak' };
  const n = Number(cleaned);
  if (n > 1e12) return { error: 'Narx juda katta' };
  return { value: n };
}

// Qoldiq: 0 dan 1000000 gacha butun son (backend bilan bir xil)
export function parseQty(raw) {
  const v = String(raw).trim();
  if (!/^\d+$/.test(v) || Number(v) > 1000000) return { error: 'Qoldiq 0 dan 1000000 gacha butun son' };
  return { value: Number(v) };
}

// Koordinatalar: lat [-90,90], lng [-180,180]; vergul yoki nuqta o'nlik ajratgich
export function parseCoords(latRaw, lngRaw) {
  const lat = Number(String(latRaw).trim().replace(',', '.'));
  const lng = Number(String(lngRaw).trim().replace(',', '.'));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { error: 'Kenglik -90 dan 90 gacha' };
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { error: 'Uzunlik -180 dan 180 gacha' };
  return { value: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } };
}

// Minimal buyurtma summasi: 0 dan 1e9 gacha, so'm
export function parseMinOrder(raw) {
  const v = String(raw).replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) > 1e9) return { error: 'Minimal summa noto\'g\'ri' };
  return { value: Number(v) };
}

// Egasi xodimga berishi mumkin bo'lgan huquqlar — backend STAFF_GRANTABLE bilan bir xil. Admin huquqlari yo'q.
export const STAFF_GRANTABLE = [
  'order.view', 'order.accept', 'order.reject', 'order.status.change',
  'product.view', 'product.edit', 'product.price.update',
  'inventory.manage', 'report.view', 'staff.manage', 'delivery.handle', 'delivery.manage',
];

// Ish joyidagi samarali huquqlar: rol huquqlari + faol individual huquqlar (takrorsiz, alifbo tartibida)
export function effectivePermissions(workplace) {
  const all = [...(workplace.role_permissions ?? []), ...(workplace.granted_permissions ?? [])];
  return [...new Set(all)].sort();
}

// ---- 8-bosqich: iste'molchi interfeysi (§14–§18)
export const I18N = {
  uz: {
    stores: "Do'konlar", pickStore: "Do'kon tanlang (3 tagacha)", password: "Do'kon paroli",
    unlock: 'Ochish', locked: "Narxni ko'rish uchun do'kon parolini kiriting, shunda chegirmali narxlarni ko'rasiz",
    all: 'Barchasi', search: 'Qidiruv', cart: 'Savat', me: 'Men', total: 'Umumiy summa',
    addToCart: 'Savatga', noPrice: 'Narx yo\'q', inStock: 'Mavjud', outOfStock: 'Tugagan',
    variants: 'Variantlar', pick: 'Tanlanganlar', cartSoon: 'Savat keyingi bosqichda ishga tushadi', close: 'Yopish',
    noProducts: 'Mahsulot topilmadi', selectedStore: 'Tanlangan do\'kon',
    wrongPw: 'Do\'kon paroli noto\'g\'ri', closed: 'Mahsulotlar hozir ochiq emas', rateLimited: 'Juda ko\'p urinish. Keyinroq urinib ko\'ring',
  },
  ru: {
    stores: 'Магазины', pickStore: 'Выберите магазин (до 3)', password: 'Пароль магазина',
    unlock: 'Открыть', locked: 'Чтобы увидеть цены, введите пароль магазина — тогда вы увидите скидки',
    all: 'Все', search: 'Поиск', cart: 'Корзина', me: 'Меню', total: 'Итого',
    addToCart: 'В корзину', noPrice: 'Нет цены', inStock: 'В наличии', outOfStock: 'Нет в наличии',
    variants: 'Варианты', pick: 'Выбрано', cartSoon: 'Корзина появится на следующем этапе', close: 'Закрыть',
    noProducts: 'Товары не найдены', selectedStore: 'Выбранный магазин',
    wrongPw: 'Неверный пароль магазина', closed: 'Товары сейчас недоступны', rateLimited: 'Слишком много попыток. Попробуйте позже',
  },
};

export function tr(lang, key) {
  return (I18N[lang] ?? I18N.uz)[key] ?? key;
}

// Do'kon katalogi so'rovidagi xato turi (mijoz oqimi):
// 401 — parol noto'g'ri (parol eslab qolinmaydi); 403 — katalog mijozlarga yopiq (parol so'ralmaydi); 429 — urinishlar limiti.
export function storeGateFailure(status, lang = 'uz') {
  if (status === 401) return { kind: 'wrong_password', message: tr(lang, 'wrongPw') };
  if (status === 403) return { kind: 'closed', message: tr(lang, 'closed') };
  if (status === 429) return { kind: 'rate_limited', message: tr(lang, 'rateLimited') };
  return { kind: 'other', message: userMessage(status, null) };
}

// Narx ko'rsatish: 4500 → "4 500 so'm" (uz) / "4 500 сум" (ru)
export function formatPrice(n, lang = 'uz') {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null;
  const whole = Math.round(Number(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${whole} ${lang === 'ru' ? 'сум' : "so'm"}`;
}

// Do'kon tanlash: 3 tagacha, takror yo'q
export function toggleStore(selected, id, max = 3) {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  if (selected.length >= max) return selected;
  return [...selected, id];
}

// Savat hisobi (variant tanlovi bo'yicha, faqat ko'rinish uchun). Savat logikasi 10-bosqichda.
export function selectionTotal(variants, selectedIds) {
  return variants
    .filter((v) => selectedIds.includes(v.id) && v.price !== null)
    .reduce((sum, v) => sum + v.price, 0);
}

// Ombor harakati: miqdor 1..1000000 butun, sabab kamida 2 belgi (backend bilan bir xil)
export function parseMovement(qtyRaw, reasonRaw) {
  const q = String(qtyRaw).trim();
  if (!/^\d+$/.test(q) || Number(q) < 1 || Number(q) > 1000000) return { error: 'Miqdor 1 dan 1000000 gacha butun son' };
  const reason = String(reasonRaw).trim();
  if (reason.length < 2) return { error: 'Sabab kamida 2 belgi' };
  return { value: { qty: Number(q), reason } };
}

// Minimal qoldiq: 0..1000000 butun
export function parseMinQty(raw) {
  const v = String(raw).trim();
  if (!/^\d+$/.test(v) || Number(v) > 1000000) return { error: 'Minimal qoldiq 0 dan 1000000 gacha' };
  return { value: Number(v) };
}

// Savat miqdori: 0 (o'chirish) .. 999 butun
export function parseCartQty(raw) {
  const v = String(raw).trim();
  if (!/^\d+$/.test(v) || Number(v) > 999) return { error: 'Miqdor 0 dan 999 gacha' };
  return { value: Number(v) };
}

// Buyurtma idempotentlik kaliti: qayta yuborishda bir xil bo'lishi uchun bir marta yaratiladi
export function newIdempotencyKey(rand = () => Math.random().toString(36).slice(2)) {
  return `ord-${Date.now().toString(36)}-${rand()}${rand()}`.slice(0, 100);
}

// Buyurtma holatini o'zbekcha/ruscha matn
export function orderStatusLabel(status, lang = 'uz') {
  const uz = { new: 'Yangi', accepted: 'Qabul qilindi', rejected: 'Rad etildi', preparing: 'Tayyorlanmoqda', shipped: 'Yo\'lda', delivered: 'Yetkazildi', cancelled: 'Bekor qilindi' };
  const ru = { new: 'Новый', accepted: 'Принят', rejected: 'Отклонён', preparing: 'Готовится', shipped: 'В пути', delivered: 'Доставлен', cancelled: 'Отменён' };
  return (lang === 'ru' ? ru : uz)[status] ?? status;
}

// Narx o'zgarishi xabari (savat va buyurtma uchun)
export function priceChangeNote(line, lang = 'uz') {
  if (!line.priceChanged) return null;
  return lang === 'ru'
    ? `Цена изменилась: было ${line.priceSeen}, стало ${line.unitPrice}`
    : `Narx o'zgargan: avval ${line.priceSeen}, endi ${line.unitPrice}`;
}

// To'lov summasi: 0 dan katta, 2 kasrgacha; vergul/bo'shliq ruxsat
export function parsePaymentAmount(raw) {
  const v = String(raw).replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) <= 0 || Number(v) > 1e9) return { error: 'Summa noto\'g\'ri' };
  return { value: Number(v) };
}

// Buyurtma to'lov holati matni
export function paymentStatusLabel(status, lang = 'uz') {
  const uz = { unpaid: "To'lanmagan", partial: 'Qisman to\'langan', paid: "To'liq to'langan", refunded: 'Qaytarilgan' };
  const ru = { unpaid: 'Не оплачен', partial: 'Оплачен частично', paid: 'Оплачен', refunded: 'Возвращён' };
  return (lang === 'ru' ? ru : uz)[status] ?? status;
}

// Qaytarish sababi: kamida 3 belgi (backend bilan bir xil)
export function parseRefund(amountRaw, reasonRaw) {
  const a = parsePaymentAmount(amountRaw);
  if (a.error) return a;
  const reason = String(reasonRaw).trim();
  if (reason.length < 3) return { error: 'Sabab kamida 3 belgi' };
  return { value: { amount: a.value, reason } };
}

// Yetkazish manzili: kamida 5 belgi
export function parseAddress(raw) {
  const v = String(raw).trim();
  if (v.length < 5 || v.length > 300) return { error: 'Manzil 5 dan 300 belgigacha' };
  return { value: v };
}

// Yetkazish narxi (xaridorga): bepul chegara hisobga olinadi
export function deliveryPreview(goodsTotal, info) {
  if (info.freeThreshold !== null && goodsTotal >= info.freeThreshold) return { fee: 0, total: goodsTotal, free: true };
  return { fee: info.fee, total: goodsTotal + info.fee, free: false };
}

// Yetkazish o'tishlari — backend DELIVERY_TRANSITIONS bilan bir xil (faqat maslahat)
const DELIVERY_NEXT = {
  pending: ['assigned', 'ready', 'cancelled'],
  assigned: ['picked_up', 'failed'],
  ready: ['delivered', 'failed'],
  picked_up: ['delivered', 'failed'],
  delivered: [], failed: [], cancelled: [],
};
export function nextDeliveryStatuses(status) {
  return DELIVERY_NEXT[status] ? [...DELIVERY_NEXT[status]] : [];
}

// Kuryer Telegram ID si: musbat butun
export function parseCourierId(raw) {
  const v = String(raw).trim();
  if (!/^\d+$/.test(v) || Number(v) <= 0) return { error: 'Kuryer Telegram ID raqam bo\'lishi kerak' };
  return { value: Number(v) };
}

// Telegram ID / firma ID ro'yxati: "1, 2 3" → [1,2,3]; noto'g'ri qiymat rad
export function parseIdList(raw, max = 500) {
  const parts = String(raw).split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { error: 'Kamida bitta ID kiriting' };
  const out = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p) || Number(p) <= 0) return { error: `Noto'g'ri ID: ${p}` };
    out.push(Number(p));
  }
  if (out.length > max) return { error: `ID lar ${max} tadan oshmasin` };
  return { value: [...new Set(out)] };
}

// Xarita filtrlari → so'rov satri (bo'sh qiymatlar tashlanadi)
export function mapQuery(filters) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') p.set(k, String(v).trim());
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

// Xabar audiyentsiyasi (backend audienceSchema bilan bir xil turlar)
export const AUDIENCE_TYPES = ['all_users', 'all_companies', 'all_stores', 'companies', 'stores', 'users', 'helpers'];
export const BROADCAST_KINDS = ['text', 'image', 'important', 'promo', 'technical'];

export function buildAudience(type, idsRaw) {
  if (!AUDIENCE_TYPES.includes(type)) return { error: 'Noto\'g\'ri qabul qiluvchi turi' };
  if (['companies', 'stores'].includes(type)) {
    const ids = parseIdList(idsRaw);
    if (ids.error) return ids;
    return { value: { type, ids: ids.value } };
  }
  if (type === 'users') {
    const ids = parseIdList(idsRaw);
    if (ids.error) return ids;
    return { value: { type, telegramIds: ids.value } };
  }
  return { value: { type } };
}

// Xabar matni va turi: rasmli xabar uchun https URL va 1024 belgigacha izoh
export function validateBroadcast({ kind, body, imageUrl, title }) {
  if (!BROADCAST_KINDS.includes(kind)) return { error: 'Noto\'g\'ri xabar turi' };
  const text = String(body ?? '').trim();
  if (!text || text.length > 3500) return { error: 'Matn 1 dan 3500 belgigacha' };
  if (title && String(title).trim().length > 120) return { error: 'Sarlavha 120 belgigacha' };
  if (kind === 'image') {
    if (!/^https:\/\/\S+$/.test(String(imageUrl ?? ''))) return { error: 'Rasm uchun https URL kerak' };
    if (text.length > 1024) return { error: 'Rasm izohi 1024 belgigacha' };
  }
  return { value: { kind, body: text, title: title ? String(title).trim() : undefined, imageUrl: kind === 'image' ? String(imageUrl).trim() : undefined } };
}
