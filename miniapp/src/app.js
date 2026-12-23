// Mini App kontrolleri. Server ma'lumoti faqat textContent orqali chiqadi (XSS yo'q).
import { createApi, ApiError } from './api.js';
import { createSessionStore, isPositiveInt, isTotpCode, parseLimits, parsePermissions, nextOrderStatuses, parsePrice, parseQty, parseCoords, parseMinOrder, STAFF_GRANTABLE, effectivePermissions, tr, storeGateFailure, formatPrice, toggleStore, selectionTotal, parseMovement, parseMinQty, parseCartQty, newIdempotencyKey, orderStatusLabel, priceChangeNote, parsePaymentAmount, paymentStatusLabel, parseRefund, parseAddress, deliveryPreview, nextDeliveryStatuses, parseCourierId, parseIdList, mapQuery, buildAudience, validateBroadcast } from './lib.js';

const $ = (id) => document.getElementById(id);
const api = createApi(window.SAVDO_API);
const store = createSessionStore();
const show = (id, on) => $(id).classList.toggle('hidden', !on);
const setErr = (id, msg) => { $(id).textContent = msg || ''; };
const li = (...parts) => {
  const node = document.createElement('li');
  for (const p of parts) node.append(p);
  return node;
};
const span = (text, cls) => { const s = document.createElement('span'); s.textContent = text; if (cls) s.className = cls; return s; };
const btn = (label, onClick, cls = 'secondary') => {
  const b = document.createElement('button');
  b.textContent = label; b.className = cls; b.addEventListener('click', onClick); return b;
};

function showScreen(name) {
  for (const s of ['customer', 'adminLogin', 'adminPanel', 'company', 'store', 'workplace']) show(s, s === name);
}

function fail(err, errId) {
  if (err instanceof ApiError && err.status === 401 && errId !== 'saLoginErr') {
    // Admin sessiyasi tugagan bo'lsa — qayta kirish
    store.setAdmin(null);
    showScreen('adminLogin');
    setErr('saLoginErr', err.message);
    return;
  }
  setErr(errId, err.message || 'Xatolik');
}

// ---- Boshlash: Telegram initData orqali
async function boot() {
  const tg = window.Telegram?.WebApp;
  tg?.ready?.();
  const initData = tg?.initData ?? '';
  if (!initData) {
    $('boot').textContent = 'Ilovani Telegram ichidan oching.';
    return;
  }
  try {
    const { token } = await api.loginTelegram(initData);
    store.setTelegram(token);
    const me = await api.me(token);
    $('boot').textContent = '';
    show('boot', false);
    show('btnAdmin', Boolean(me.isSuperAdmin));
    const { companies } = await api.myCompanies(token);
    show('btnCompany', companies.length > 0);
    store.setCompanies(companies);
    const { stores } = await api.myStores(token);
    show('btnStore', stores.length > 0);
    const { workplaces } = await api.myWorkplaces(token);
    show('btnWorkplace', workplaces.length > 0);
    await enterCustomer();
    showScreen('customer');
  } catch (err) {
    $('boot').textContent = err.message || 'Kirishda xatolik';
  }
}

// ---- Mijoz: do'kon, kategoriya, katalog (8-bosqich, §14–§18)

const shop = {
  lang: 'uz',
  region: null,
  stores: [],            // tanlangan do'kon ID lari (max 3)
  active: null,          // hozir ko'rsatilayotgan do'kon
  passwords: {},         // do'kon ID → parol (faqat xotirada)
  closed: {},            // do'kon ID → katalog mijozlarga yopiq (403): parol so'ralmaydi
  catalogs: {},          // do'kon ID → mahsulotlar
  cats: [],
  catPath: [],           // [root, child, grandchild] tanlovi
  q: '',
  selectedVariants: {},  // mahsulot ID → variant ID lar (ko'rinish uchun)
  cart: null,            // so'nggi savat ko'rinishi (faqat faol do'kon)
};
let qTimer = null;

function applyLang() {
  $('navSearch').textContent = tr(shop.lang, 'search');
  $('navCart').textContent = tr(shop.lang, 'cart');
  $('navMe').textContent = tr(shop.lang, 'me');
  $('searchBox').placeholder = tr(shop.lang, 'search');
  $('storeGate').querySelector('input').placeholder = tr(shop.lang, 'password');
  $('btnUnlock').textContent = tr(shop.lang, 'unlock');
  $('gateErr').textContent = '';
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}

function openModal(node) {
  const sheet = $('sheet'); sheet.replaceChildren(node);
  show('modal', true);
}
function closeModal() { show('modal', false); }
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

async function loadRegions() {
  const { regions } = await api.regions(store.telegram());
  const sel = $('regionSel'); sel.replaceChildren();
  for (const r of regions) { const o = document.createElement('option'); o.value = r.id; o.textContent = r.name; sel.append(o); }
  show('regionSel', regions.length > 0);
  return regions;
}

async function setRegion(id) {
  shop.region = Number(id);
  await api.setMyRegion(store.telegram(), shop.region);
  shop.stores = []; shop.active = null; shop.catalogs = {};
  await loadStores();
}

async function loadStores() {
  const { stores } = await api.regionStores(store.telegram(), shop.region);
  shop.allStores = stores;
  renderChips();
  renderGrid();
}

function renderChips() {
  const box = $('storeChips'); box.replaceChildren();
  for (const s of shop.allStores ?? []) {
    const on = shop.stores.includes(s.id);
    const b = document.createElement('button');
    b.className = `chip${on ? ' on' : ''}`;
    b.textContent = s.name;
    b.addEventListener('click', () => onStoreChip(s.id));
    box.append(b);
  }
  $('shopTitle').textContent = shop.active
    ? (shop.allStores ?? []).find((x) => x.id === shop.active)?.name ?? 'Savdo'
    : tr(shop.lang, 'pickStore');
}

function onStoreChip(id) {
  const had = shop.stores.includes(id);
  const next = toggleStore(shop.stores, id);
  if (!had && next.length === shop.stores.length) return toast(tr(shop.lang, 'pickStore'));
  shop.stores = next;
  shop.active = had ? (next[0] ?? null) : id;
  renderChips();
  refreshGate();
  loadCatalog();
}

function refreshGate() {
  const need = shop.active !== null && !shop.passwords[shop.active] && !shop.closed[shop.active];
  show('storeGate', need);
  $('gateErr').textContent = need ? tr(shop.lang, 'locked') : '';
}

$('btnUnlock').addEventListener('click', async () => {
  const pw = $('storePw').value;
  if (!pw) return setErr('gateErr', tr(shop.lang, 'password'));
  shop.passwords[shop.active] = pw;
  $('storePw').value = '';
  try {
    await loadCatalog();
    refreshGate();
  } catch (err) {
    delete shop.passwords[shop.active];
    setErr('gateErr', err.message);
  }
});

async function loadCatalog() {
  if (shop.active === null) return renderGrid();
  const pw = shop.passwords[shop.active];
  if (!pw) { shop.catalogs[shop.active] = null; return renderGrid(); }
  const categoryId = shop.catPath.length ? shop.catPath[shop.catPath.length - 1] : undefined;
  try {
    const { products } = await api.catalog(store.telegram(), shop.active, pw, { q: shop.q || undefined, categoryId });
    shop.catalogs[shop.active] = products;
    delete shop.closed[shop.active];
    setErr('gateErr', '');
  } catch (err) {
    const f = storeGateFailure(err.status, shop.lang);
    shop.catalogs[shop.active] = null;
    if (f.kind === 'wrong_password') delete shop.passwords[shop.active];   // noto'g'ri parolni eslab qolmaymiz
    if (f.kind === 'closed') { delete shop.passwords[shop.active]; shop.closed[shop.active] = true; }
    setErr('gateErr', f.kind === 'closed' ? '' : f.message);
    refreshGate();
  }
  renderGrid();
  renderChips();
}

function buildCategoryBar() {
  const bar = $('catBar'); bar.replaceChildren();
  const level = shop.catPath.length;
  const parentId = level ? shop.catPath[level - 1] : null;
  const siblings = shop.cats.filter((c) => (c.parent_id ?? null) === parentId);
  const all = document.createElement('button');
  all.className = `cat${level === 0 ? ' on' : ''}`;
  all.textContent = tr(shop.lang, 'all');
  all.addEventListener('click', () => { shop.catPath = []; buildCategoryBar(); loadCatalog(); });
  bar.append(all);
  for (const c of siblings) {
    const b = document.createElement('button');
    const on = shop.catPath[level] === c.id;
    b.className = `cat${on ? ' on' : ''}`;
    b.textContent = c.name;
    b.style.borderBottom = c.color ? `3px solid ${c.color}` : '';
    b.addEventListener('click', () => {
      shop.catPath = [...shop.catPath.slice(0, level), c.id];
      buildCategoryBar(); loadCatalog();
    });
    bar.append(b);
  }
}

$('searchBox').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { shop.q = e.target.value.trim(); loadCatalog(); }, 350);
});
$('navSearch').addEventListener('click', () => $('searchBox').focus());
$('navCart').addEventListener('click', () => openCart());
$('navMe').addEventListener('click', () => {
  const wrap = document.createElement('div');
  const ordersBtn = document.createElement('button');
  ordersBtn.className = 'secondary'; ordersBtn.style.display = 'block'; ordersBtn.style.width = '100%';
  ordersBtn.textContent = shop.lang === 'ru' ? 'Мои заказы' : 'Buyurtmalarim';
  ordersBtn.addEventListener('click', () => openOrders());
  wrap.append(ordersBtn);
  for (const id of ['btnCompany', 'btnWorkplace', 'btnStore', 'btnAdmin']) {
    const orig = $(id);
    if (orig.classList.contains('hidden')) continue;
    const b = document.createElement('button');
    b.className = 'secondary';
    b.style.display = 'block'; b.style.width = '100%';
    b.textContent = orig.textContent;
    b.addEventListener('click', () => { closeModal(); orig.click(); });
    wrap.append(b);
  }
  openModal(wrap);
});
$('lang').addEventListener('change', (e) => { shop.lang = e.target.value; applyLang(); renderChips(); renderGrid(); });
$('regionSel').addEventListener('change', (e) => setRegion(e.target.value));

function renderGrid() {
  const grid = $('grid'); grid.replaceChildren();
  const products = shop.active !== null ? shop.catalogs[shop.active] : null;
  if (shop.active === null) { grid.append(emptyNote(tr(shop.lang, 'pickStore'))); return; }
  if (shop.closed[shop.active]) { grid.append(emptyNote(tr(shop.lang, 'closed'))); return; }
  if (products === null || products === undefined) { grid.append(emptyNote(tr(shop.lang, 'locked'))); return; }
  if (!products.length) { grid.append(emptyNote(tr(shop.lang, 'noProducts'))); return; }
  for (const p of products) grid.append(productCard(p));
}

function emptyNote(text) {
  const d = document.createElement('div'); d.className = 'nope'; d.style.gridColumn = '1 / -1'; d.style.padding = '16px'; d.textContent = text; return d;
}

function productCard(p) {
  const card = document.createElement('article');
  card.className = 'pcard';
  // Rasm qismi: surish galereyasi; bosilsa modal (§18.2)
  const gallery = document.createElement('div');
  gallery.className = 'gallery';
  const urls = p.images.length ? p.images : [];
  for (const u of urls) {
    const img = document.createElement('img');
    img.loading = 'lazy'; img.alt = p.name; img.src = u;
    img.addEventListener('click', (e) => { e.stopPropagation(); openImage(urls, p.name); });
    gallery.append(img);
  }
  if (!urls.length) { const ph = document.createElement('div'); ph.className = 'nope'; ph.style.padding = '40% 8px'; ph.style.textAlign = 'center'; ph.textContent = p.name; gallery.append(ph); }
  card.append(gallery);

  // Matn qismi: bosilsa variantlar oynasi (§17)
  const body = document.createElement('div');
  body.className = 'pbody';
  body.addEventListener('click', () => openVariants(p));
  const name = document.createElement('div'); name.className = 'pname'; name.textContent = p.name;
  const unit = document.createElement('div'); unit.className = 'unit'; unit.textContent = p.unit;
  body.append(name, unit);
  if (p.hasPrice) {
    const pr = document.createElement('div');
    if (p.oldFromPrice !== null && p.oldFromPrice !== p.fromPrice) {
      const old = document.createElement('span'); old.className = 'oldp'; old.textContent = formatPrice(p.oldFromPrice, shop.lang);
      pr.append(old);
    }
    const now = document.createElement('span'); now.className = 'price';
    now.textContent = formatPrice(p.fromPrice, shop.lang);
    if (p.discountPercent > 0) now.style.color = '#FFD54A';
    pr.append(now);
    body.append(pr);
  } else {
    const np = document.createElement('div'); np.className = 'nope'; np.textContent = tr(shop.lang, 'noPrice');
    body.append(np);
  }
  card.append(body);

  const add = document.createElement('button');
  add.className = 'addbtn';
  add.textContent = tr(shop.lang, 'addToCart');
  add.addEventListener('click', () => addFromCard(p));
  card.append(add);
  return card;
}

function openImage(urls, name) {
  const wrap = document.createElement('div');
  const h = document.createElement('div'); h.textContent = name; h.style.marginBottom = '8px';
  wrap.append(h);
  for (const u of urls) {
    const img = document.createElement('img'); img.src = u; img.alt = name; img.style.marginBottom = '8px';
    wrap.append(img);
  }
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = tr(shop.lang, 'close');
  close.addEventListener('click', closeModal);
  wrap.append(close);
  openModal(wrap);
}

function attrText(attrs) {
  return Object.entries(attrs ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || (shop.lang === 'ru' ? 'Вариант' : 'Variant');
}

function openVariants(p) {
  const wrap = document.createElement('div');
  const h = document.createElement('h2'); h.textContent = `${p.name} — ${tr(shop.lang, 'variants')}`;
  wrap.append(h);
  const chosen = new Set(shop.selectedVariants[p.id] ?? []);
  const totalLbl = document.createElement('div'); totalLbl.className = 'muted';
  const recalc = () => {
    shop.selectedVariants[p.id] = [...chosen];
    const sum = selectionTotal(p.variants, [...chosen]);
    totalLbl.textContent = `${tr(shop.lang, 'pick')}: ${chosen.size} · ${formatPrice(sum, shop.lang) ?? '—'}`;
    $('navTotal').textContent = formatPrice(sum, shop.lang) ?? '0';
  };
  for (const v of p.variants) {
    const row = document.createElement('label'); row.className = 'vrow';
    const left = document.createElement('div');
    left.textContent = attrText(v.attributes);
    const note = document.createElement('div'); note.className = 'muted';
    note.textContent = v.inStock ? tr(shop.lang, 'inStock') : tr(shop.lang, 'outOfStock');
    left.append(note);
    const right = document.createElement('div'); right.style.textAlign = 'right';
    if (v.oldPrice !== null && v.oldPrice !== v.price) { const o = document.createElement('div'); o.className = 'oldp'; o.textContent = formatPrice(v.oldPrice, shop.lang); right.append(o); }
    const pr = document.createElement('div'); pr.className = 'price'; pr.textContent = formatPrice(v.price, shop.lang) ?? tr(shop.lang, 'noPrice');
    right.append(pr);
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.width = 'auto'; cb.checked = chosen.has(v.id);
    cb.disabled = !v.inStock || v.price === null;
    cb.addEventListener('change', () => { cb.checked ? chosen.add(v.id) : chosen.delete(v.id); recalc(); });
    row.append(left, right, cb);
    wrap.append(row);
  }
  wrap.append(totalLbl);
  recalc();
  const add = document.createElement('button'); add.className = 'addbtn'; add.textContent = tr(shop.lang, 'addToCart');
  add.addEventListener('click', async () => { const ids = [...chosen]; closeModal(); for (const id of ids) await addVariant(id, 1); });
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = tr(shop.lang, 'close');
  close.addEventListener('click', closeModal);
  wrap.append(add, close);
  openModal(wrap);
}

// ---- To'lov va moliya (11-bosqich): do'kon xodimi to'lovni qayd etadi, qaytaradi
async function openPayments(storeId, orderId) {
  const wrap = document.createElement('div');
  const h = document.createElement('h2'); h.textContent = `#${orderId} — To'lov`; wrap.append(h);
  const t = store.telegram();
  let st;
  try { st = await api.storePayments(t, storeId, orderId); }
  catch (err) { wrap.append(Object.assign(document.createElement('div'), { className: 'err', textContent: err.message })); st = null; }
  if (st) {
    const sum = document.createElement('div');
    sum.textContent = `${paymentStatusLabel(st.status, shop.lang)} · jami ${formatPrice(st.total, shop.lang)} · to'langan ${formatPrice(st.paid, shop.lang)} · qolgan ${formatPrice(st.due, shop.lang)}`;
    wrap.append(sum);
    for (const p of st.payments) {
      const row = document.createElement('div'); row.className = 'vrow';
      row.textContent = `${p.method ?? p.provider} · ${formatPrice(p.amount, shop.lang)} · ${p.status}`;
      if (p.status === 'paid') {
        // Telegram WebView da prompt() ishlamaydi — qaytarish maydonlari sahifada
        const ramt = document.createElement('input'); ramt.inputMode = 'decimal'; ramt.placeholder = shop.lang === 'ru' ? 'Сумма' : 'Summa'; ramt.style.width = '30%';
        const rrs = document.createElement('input'); rrs.placeholder = shop.lang === 'ru' ? 'Причина' : 'Sabab'; rrs.style.width = '40%';
        row.append(document.createElement('br'), ramt, rrs, btn(shop.lang === 'ru' ? 'Вернуть' : 'Qaytarish', async () => {
          const p2 = parseRefund(ramt.value, rrs.value);
          if (p2.error) return toast(p2.error);
          try { await api.refundPayment(t, storeId, p.id, p2.value.amount, p2.value.reason); toast('OK'); openPayments(storeId, orderId); }
          catch (err) { toast(err.message); }
        }, 'danger'));
      }
      wrap.append(row);
    }
    if (st.due > 0) {
      const amt = document.createElement('input'); amt.inputMode = 'decimal'; amt.placeholder = String(st.due); amt.value = String(st.due);
      const method = document.createElement('select');
      for (const [v, l] of [['cash', shop.lang === 'ru' ? 'Наличные' : 'Naqd'], ['card', shop.lang === 'ru' ? 'Карта' : 'Karta']]) {
        const o = document.createElement('option'); o.value = v; o.textContent = l; method.append(o);
      }
      const rec = btn(shop.lang === 'ru' ? 'Принять' : 'Qabul qilish', async () => {
        const p = parsePaymentAmount(amt.value); if (p.error) return toast(p.error);
        try { await api.recordPayment(t, storeId, orderId, method.value, p.value); toast('OK'); openPayments(storeId, orderId); }
        catch (err) { toast(err.message); }
      }, 'cta');
      wrap.append(document.createElement('br'), method, amt, rec);
    }
  }
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = tr(shop.lang, 'close');
  close.addEventListener('click', closeModal);
  wrap.append(close);
  openModal(wrap);
}

// ---- Savat va buyurtma (10-bosqich)
function pwFor(storeId) { return shop.passwords[storeId]; }

async function addVariant(variantId, qty) {
  const pw = pwFor(shop.active);
  if (!pw) return toast(tr(shop.lang, 'locked'));
  try {
    shop.cart = await api.addCart(store.telegram(), shop.active, pw, variantId, qty);
    updateCartTotal();
    toast(shop.lang === 'ru' ? 'Добавлено в корзину' : "Savatga qo'shildi");
  } catch (err) { toast(err.message); }
}

function addFromCard(p) {
  const priced = p.variants.filter((v) => v.inStock && v.price !== null);
  if (!priced.length) return toast(tr(shop.lang, 'outOfStock'));
  if (priced.length === 1 && p.variants.length === 1) return addVariant(priced[0].id, 1);
  openVariants(p);
}

function updateCartTotal() {
  const total = shop.cart ? shop.cart.total : 0;
  $('navTotal').textContent = formatPrice(total, shop.lang) ?? '0';
}

async function refreshCart() {
  const pw = pwFor(shop.active);
  if (!pw || shop.active === null) { shop.cart = null; return; }
  try { shop.cart = await api.cart(store.telegram(), shop.active, pw); updateCartTotal(); }
  catch (err) { shop.cart = null; toast(err.message); }
}

async function openCart() {
  if (shop.active === null || !pwFor(shop.active)) return toast(tr(shop.lang, 'locked'));
  await refreshCart();
  renderCart();
}

function renderCart(priceAccepted = false) {
  const c = shop.cart;
  const wrap = document.createElement('div');
  const h = document.createElement('h2'); h.textContent = tr(shop.lang, 'cart'); wrap.append(h);
  if (!c || !c.lines.length) { wrap.append(Object.assign(document.createElement('div'), { className: 'nope', textContent: shop.lang === 'ru' ? 'Корзина пуста' : "Savat bo'sh" })); }
  for (const l of (c?.lines ?? [])) {
    const row = document.createElement('div'); row.className = 'vrow';
    const left = document.createElement('div');
    left.textContent = `${l.productName ?? ''} · ${Object.values(l.attributes ?? {}).join(' / ')}`;
    const note = priceChangeNote(l, shop.lang);
    if (note) { const n = document.createElement('div'); n.className = 'err'; n.textContent = note; left.append(n); }
    if (!l.inStock) { const n = document.createElement('div'); n.className = 'err'; n.textContent = tr(shop.lang, 'outOfStock'); left.append(n); }
    const qty = document.createElement('input'); qty.inputMode = 'numeric'; qty.value = l.qty; qty.style.width = '60px';
    const save = document.createElement('button'); save.className = 'secondary'; save.textContent = '✓';
    save.addEventListener('click', async () => {
      const p = parseCartQty(qty.value); if (p.error) return toast(p.error);
      try { shop.cart = await api.setCartQty(store.telegram(), shop.active, pwFor(shop.active), l.variantId, p.value); updateCartTotal(); renderCart(); }
      catch (err) { toast(err.message); }
    });
    const right = document.createElement('div'); right.style.textAlign = 'right';
    const lt = document.createElement('div'); lt.className = 'price'; lt.textContent = formatPrice(l.lineTotal, shop.lang) ?? tr(shop.lang, 'noPrice');
    right.append(lt);
    row.append(left, right);
    wrap.append(row, qty, save);
  }
  const sum = document.createElement('div'); sum.className = 'price'; sum.style.margin = '10px 0';
  sum.textContent = `${tr(shop.lang, 'total')}: ${formatPrice(c?.total ?? 0, shop.lang)}`;
  wrap.append(sum);
  if (c && c.lines.length && !c.minOk) {
    const m = document.createElement('div'); m.className = 'err';
    m.textContent = `${shop.lang === 'ru' ? 'Минимальный заказ' : 'Minimal buyurtma'}: ${formatPrice(c.minOrder, shop.lang)}`;
    wrap.append(m);
  }
  const co = document.createElement('button'); co.className = 'addbtn';
  co.textContent = shop.lang === 'ru' ? 'Оформить заказ' : 'Buyurtma berish';
  co.disabled = !(c && c.canCheckout);
  co.addEventListener('click', () => checkoutNow(false));
  wrap.append(co);
  // Yetkazish boshqaruvi: olib ketish yoki yetkazish (hudud va manzil)
  deliveryControls(shop.active).then((dc) => {
    shop.delivery = dc;
    wrap.insertBefore(dc.wrap, co);
  }).catch(() => {});
  const err = document.createElement('div'); err.className = 'err'; err.id = 'cartErr'; wrap.append(err);
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = tr(shop.lang, 'close');
  close.addEventListener('click', closeModal);
  wrap.append(close);
  openModal(wrap);
}

// Buyurtma: idempotency kaliti bir marta yaratiladi; narx o'zgarsa xaridor tasdig'i bilan qayta yuboriladi
let pendingKey = null;
async function checkoutNow(accept) {
  if (!pendingKey) pendingKey = newIdempotencyKey();
  try {
    const dlv = {};
    if (shop.delivery) {
      dlv.deliveryMethod = shop.delivery.method.value;
      if (dlv.deliveryMethod === 'delivery') {
        const a = parseAddress(shop.delivery.addr.value);
        if (a.error) throw new Error(a.error);
        dlv.address = a.value;
        dlv.districtId = Number(shop.delivery.dist.value);
      }
    }
    const r = await api.checkout(store.telegram(), shop.active, pwFor(shop.active), pendingKey, accept, dlv);
    pendingKey = null;
    shop.cart = null; updateCartTotal();
    closeModal();
    toast(shop.lang === 'ru' ? `Заказ #${r.orderId} создан` : `Buyurtma #${r.orderId} yaratildi`);
  } catch (err) {
    if (err.status === 409 && /narxlar o'zgargan/.test(err.message)) {
      await refreshCart();
      renderCart();
      const cerr = document.getElementById('cartErr');
      if (cerr) {
        cerr.textContent = shop.lang === 'ru' ? 'Цены изменились. Подтвердите новые цены.' : "Narxlar o'zgargan. Yangi narxlarni tasdiqlang.";
        const ok = document.createElement('button'); ok.className = 'addbtn';
        ok.textContent = shop.lang === 'ru' ? 'Подтвердить' : 'Tasdiqlash';
        ok.addEventListener('click', () => checkoutNow(true));
        cerr.after(ok);
      }
      return;
    }
    pendingKey = null;
    toast(err.message);
  }
}

async function openOrders() {
  const wrap = document.createElement('div');
  const h = document.createElement('h2'); h.textContent = shop.lang === 'ru' ? 'Мои заказы' : 'Buyurtmalarim'; wrap.append(h);
  try {
    const { orders } = await api.myOrders(store.telegram());
    if (!orders.length) wrap.append(Object.assign(document.createElement('div'), { className: 'nope', textContent: shop.lang === 'ru' ? 'Заказов нет' : 'Buyurtma yo\'q' }));
    for (const o of orders) {
      const row = document.createElement('div'); row.className = 'vrow';
      const left = document.createElement('div');
      left.textContent = `#${o.id} · ${o.store_name} · ${orderStatusLabel(o.status, shop.lang)}`;
      const right = document.createElement('div'); right.style.textAlign = 'right';
      const amt = document.createElement('div'); amt.className = 'price'; amt.textContent = formatPrice(o.total_amount, shop.lang);
      right.append(amt);
      if (!['cancelled', 'rejected'].includes(o.status)) {
        right.append(btn(shop.lang === 'ru' ? 'Оплатить онлайн' : "Onlayn to'lash", async () => {
          try { await api.initOnlinePayment(store.telegram(), o.id); toast(shop.lang === 'ru' ? 'Платёж создан' : "To'lov yaratildi"); }
          catch (err) { toast(err.message); }
        }, 'secondary'));
      }
      if (o.status === 'new') {
        right.append(btn(shop.lang === 'ru' ? 'Отменить' : 'Bekor qilish', async () => {
          try { await api.cancelOrder(store.telegram(), o.id); toast('OK'); openOrders(); } catch (err) { toast(err.message); }
        }, 'danger'));
      }
      row.append(left, right);
      wrap.append(row);
    }
  } catch (err) { wrap.append(Object.assign(document.createElement('div'), { className: 'err', textContent: err.message })); }
  const close = document.createElement('button'); close.className = 'secondary'; close.textContent = tr(shop.lang, 'close');
  close.addEventListener('click', closeModal);
  wrap.append(close);
  openModal(wrap);
}

async function enterCustomer() {
  applyLang();
  const regions = await loadRegions();
  const sel = $('regionSel');
  if (regions.length) {
    shop.region = regions[0].id;
    sel.value = String(shop.region);
    await setRegion(shop.region);
  }
  try {
    const { categories } = await api.categories(store.telegram());
    shop.cats = categories;
  } catch {
    shop.cats = [];   // mijoz uchun kategoriyalar yopiq bo'lishi mumkin: filtr yo'q, katalog ishlayveradi
  }
  buildCategoryBar();
}

// ---- Super Admin: mustaqil kirish (parol → TOTP)
let challenge = null;
let saTelegramId = null;

$('btnAdmin').addEventListener('click', () => { setErr('saLoginErr', ''); show('stepPw', true); show('stepTotp', false); showScreen('adminLogin'); });
$('btnSaBack').addEventListener('click', () => { challenge = null; showScreen('customer'); });

$('btnSaPw').addEventListener('click', async () => {
  setErr('saLoginErr', '');
  const tg = $('saTg').value.trim();
  if (!isPositiveInt(tg)) return setErr('saLoginErr', 'Telegram ID raqam bo\'lishi kerak');
  if (!$('saPw').value) return setErr('saLoginErr', 'Parolni kiriting');
  try {
    const r = await api.adminPassword(Number(tg), $('saPw').value);
    challenge = r.challenge;
    saTelegramId = Number(tg);
    $('saPw').value = '';
    show('stepPw', false); show('stepTotp', true);
  } catch (err) {
    setErr('saLoginErr', err.message);
  }
});

$('btnSaTotp').addEventListener('click', async () => {
  setErr('saLoginErr', '');
  const code = $('saCode').value.trim();
  if (!isTotpCode(code)) return setErr('saLoginErr', 'Kod 6 raqam bo\'lishi kerak');
  try {
    const { token } = await api.adminTotp(challenge, code);
    store.setAdmin(token);
    challenge = null; $('saCode').value = '';
    showScreen('adminPanel');
    await refreshAdmin();
  } catch (err) {
    setErr('saLoginErr', err.message);
  }
});

async function refreshAdmin() {
  const t = store.admin();
  if (!t) return showScreen('adminLogin');
  setErr('adminErr', '');
  try {
    const s = await api.securityStatus(t);
    $('status').textContent = `Favqulodda bloklash: ${s.emergencyLock ? 'YOQILGAN' : 'o\'chiq'}. ` +
      `Faol admin sessiyalar: ${s.activeAdminSessions}. Ochiq ogohlantirishlar: ${s.openAlerts}. ` +
      `Tasdiqlanmagan qurilmalar: ${s.pendingAdminDevices}. Audit buzilishi: ${s.brokenAuditRows}.`;
    await Promise.all([renderAlerts(t), renderSessions(t), renderHelpers(t), renderDevices(t), renderCompanies(t), loadLimits(t), renderBroadcastHistory(t)]);
  } catch (err) {
    fail(err, 'adminErr');
  }
}

async function renderAlerts(t) {
  const { alerts } = await api.alerts(t);
  const ul = $('alerts'); ul.replaceChildren();
  if (!alerts.length) ul.append(li(span('Ochiq ogohlantirish yo\'q', 'muted')));
  for (const a of alerts) {
    ul.append(li(span(`${a.kind} `), span(a.severity, a.severity === 'critical' ? 'err' : 'muted'), document.createTextNode(' '),
      btn('Ko\'rdim', async () => { await api.ackAlert(t, a.id); refreshAdmin(); })));
  }
}

async function renderSessions(t) {
  const { sessions } = await api.sessions(t);
  const ul = $('sessions'); ul.replaceChildren();
  for (const s of sessions) {
    ul.append(li(span(`${s.auth_method} · ${s.ip ?? '—'} · ${new Date(s.expires_at).toLocaleString()}`),
      btn('Bekor', async () => { await api.revokeSession(t, s.id); refreshAdmin(); }, 'danger')));
  }
}

async function renderHelpers(t) {
  const { helpers } = await api.helpers(t);
  const ul = $('helpers'); ul.replaceChildren();
  if (!helpers.length) ul.append(li(span('Yordamchi yo\'q', 'muted')));
  for (const h of helpers) {
    ul.append(li(span(`${h.telegram_id} · ${h.is_active ? 'faol' : 'o\'chirilgan'} · ${h.permissions.join(', ')}`)));
  }
}

$('btnRevokeAdmins').addEventListener('click', async () => {
  try { await api.revokeAdmins(store.admin()); refreshAdmin(); } catch (err) { fail(err, 'adminErr'); }
});

async function setLock(enabled) {
  const reason = $('lockReason').value.trim();
  if (reason.length < 5) return setErr('adminErr', 'Sabab kamida 5 belgi bo\'lishi kerak');
  try {
    await api.emergencyLock(store.admin(), enabled, reason);
    $('lockReason').value = '';
    refreshAdmin();
  } catch (err) { fail(err, 'adminErr'); }
}
$('btnLockOn').addEventListener('click', () => setLock(true));
$('btnLockOff').addEventListener('click', () => setLock(false));

$('btnSaOut').addEventListener('click', async () => {
  try { await api.adminLogout(store.admin()); } catch { /* sessiya allaqachon tugagan bo'lishi mumkin */ }
  store.setAdmin(null);
  showScreen('customer');
});

// ---- SA: yordamchi, limit, qurilma, foydalanuvchi, firma (qo'shimcha ekranlar)
function ok(msg) { $('adminOk').textContent = msg; setErr('adminErr', ''); }

$('btnAddHelper').addEventListener('click', async () => {
  const tg = $('hTg').value.trim();
  if (!isPositiveInt(tg)) return setErr('adminErr', 'Telegram ID raqam bo\'lishi kerak');
  const checked = [...document.querySelectorAll('.perm:checked')].map((c) => c.value);
  const p = parsePermissions(checked);
  if (p.error) return setErr('adminErr', p.error);
  try {
    await api.addHelper(store.admin(), Number(tg), p.value);
    $('hTg').value = '';
    ok('Yordamchi qo\'shildi');
    refreshAdmin();
  } catch (err) { fail(err, 'adminErr'); }
});

async function renderDevices(t) {
  const { devices } = await api.devices(t);
  const ul = $('devices'); ul.replaceChildren();
  if (!devices.length) ul.append(li(span('Qurilma yo\'q', 'muted')));
  for (const d of devices) {
    const pending = d.approved_at === null && d.revoked_at === null;
    ul.append(li(span(`${d.telegram_id} · ${d.label ?? ''} · ${pending ? 'tasdiq kutmoqda' : 'tasdiqlangan'}`),
      pending ? btn('Tasdiqlash', async () => { await api.approveDevice(t, d.id); refreshAdmin(); }, 'cta') : span('')));
  }
}

async function loadLimits(t) {
  const l = await api.getLimits(t);
  $('limCo').value = l.max_companies;
  $('limSt').value = l.max_stores_per_company;
}

$('btnLimits').addEventListener('click', async () => {
  const p = parseLimits($('limCo').value, $('limSt').value);
  if (p.error) return setErr('adminErr', p.error);
  try { await api.setLimits(store.admin(), p.value); ok('Limitlar saqlandi'); } catch (err) { fail(err, 'adminErr'); }
});

$('btnUserSearch').addEventListener('click', async () => {
  const q = $('uq').value.trim();
  if (q.length < 2) return setErr('adminErr', 'Kamida 2 belgi kiriting');
  try {
    const { users } = await api.searchUsers(store.admin(), q);
    const ul = $('users'); ul.replaceChildren();
    if (!users.length) ul.append(li(span('Topilmadi', 'muted')));
    for (const u of users) {
      const flip = u.status === 'active' ? 'blocked' : 'active';
      ul.append(li(span(`${u.full_name ?? '—'} · ${u.telegram_id} · ${u.status}${u.is_super_admin ? ' · SA' : ''}`),
        u.is_super_admin ? span('') : btn(flip === 'blocked' ? 'Bloklash' : 'Faollashtirish',
          async () => { await api.setUserStatus(store.admin(), u.id, flip); ok('Holat o\'zgartirildi'); }, flip === 'blocked' ? 'danger' : 'secondary')));
    }
  } catch (err) { fail(err, 'adminErr'); }
});

async function renderCompanies(t) {
  const { companies } = await api.companies(t);
  const ul = $('companies'); ul.replaceChildren();
  if (!companies.length) ul.append(li(span('Firma yo\'q', 'muted')));
  for (const c of companies) {
    const toggle = c.status === 'blocked' ? 'active' : 'blocked';
    ul.append(li(span(`#${c.id} ${c.name} · ${c.status}`),
      c.status === 'pending' ? span('tasdiq: approve', 'muted') : btn(toggle === 'blocked' ? 'Bloklash' : 'Faollashtirish',
        async () => { await api.setCompanyStatus(t, c.id, toggle); refreshAdmin(); }, toggle === 'blocked' ? 'danger' : 'secondary')));
  }
}

// ---- Firma egasi kabineti (5-bosqich). Barcha so'rovlar firma doirasida serverda tekshiriladi.
let currentCompany = null;
const cerr = (m) => setErr('companyErr', m);
const cok = (m) => { $('companyOk').textContent = m; setErr('companyErr', ''); };

$('btnCompany').addEventListener('click', async () => {
  setErr('companyErr', '');
  try {
    const { companies } = await api.myCompanies(store.telegram());
    const ul = $('myCompanies'); ul.replaceChildren();
    for (const c of companies) {
      ul.append(li(span(`#${c.id} ${c.name}`), btn('Ochish', () => openCompany(c), 'cta')));
    }
    show('companyDetail', false);
    showScreen('company');
  } catch (err) { setErr('catErr', err.message); }
});
$('btnCompanyBack').addEventListener('click', () => { currentCompany = null; showScreen('customer'); });

async function openCompany(c) {
  currentCompany = c;
  $('companyTitle').textContent = `#${c.id} ${c.name}`;
  show('companyDetail', true);
  cok(''); cerr('');
  await refreshCompany();
}

async function refreshCompany() {
  const t = store.telegram();
  const id = currentCompany.id;
  try {
    const s = await api.companySummary(t, id);
    $('companySummary').textContent = `Ko'rinadigan mahsulotlar: ${s.products_visible} · Bugungi buyurtmalar: ${s.orders_today} · Yangi: ${s.orders_new} · Faol do'konlar: ${s.stores_active}`;
    await Promise.all([renderOrders(t, id), renderProducts(t, id), renderStaff(t, id)]);
  } catch (err) { cerr(err.message); }
}

async function renderOrders(t, id) {
  const { orders } = await api.companyOrders(t, id);
  const ul = $('orders'); ul.replaceChildren();
  if (!orders.length) ul.append(li(span('Buyurtma yo\'q', 'muted')));
  for (const o of orders) {
    const row = li(span(`#${o.id} · ${o.store_name} · ${o.status} · ${Number(o.total_amount).toLocaleString()} so'm`));
    for (const next of nextOrderStatuses(o.status)) {
      row.append(btn(next, async () => {
        try { await api.setOrderStatus(t, id, o.id, next); cok(`#${o.id}: ${next}`); refreshCompany(); }
        catch (err) { cerr(err.message); }
      }, next === 'rejected' ? 'danger' : 'cta'));
    }
    ul.append(row);
  }
}

async function renderProducts(t, id) {
  const { products } = await api.companyProducts(t, id);
  const ul = $('products'); ul.replaceChildren();
  if (!products.length) ul.append(li(span('Mahsulot yo\'q', 'muted')));
  for (const p of products) {
    const row = li(span(`${p.name} · ${p.is_visible ? 'ko\'rinadi' : 'yashirin'}`));
    row.append(btn(p.is_visible ? 'Yashirish' : 'Ko\'rsatish', async () => {
      try { await api.setVisibility(t, id, p.id, !p.is_visible); refreshCompany(); } catch (err) { cerr(err.message); }
    }));
    for (const v of p.variants) {
      const input = document.createElement('input');
      input.inputMode = 'decimal';
      input.placeholder = `Narx${v.sku ? ` (${v.sku})` : ''}`;
      input.value = v.price ?? '';
      input.style.width = '45%';
      const save = btn('Saqlash', async () => {
        const parsed = parsePrice(input.value);
        if (parsed.error) return cerr(parsed.error);
        try { await api.setPrice(t, id, v.variantId, parsed.value); cok('Narx saqlandi'); refreshCompany(); }
        catch (err) { cerr(err.message); }
      });
      row.append(document.createElement('br'), input, save);
    }
    ul.append(row);
  }
}

async function renderStaff(t, id) {
  const { staff } = await api.companyStaff(t, id);
  const ul = $('staff'); ul.replaceChildren();
  for (const s of staff) {
    const row = li(span(`${s.telegram_id} · ${s.role}`));
    if (s.role !== 'company_owner') {
      const sel = document.createElement('select');
      for (const perm of STAFF_GRANTABLE) {
        const o = document.createElement('option');
        o.value = perm; o.textContent = perm; sel.append(o);
      }
      row.append(document.createElement('br'), sel,
        btn('Berish', async () => {
          try { await api.grantCompany(t, id, s.id, sel.value); cok(`${sel.value} berildi`); refreshCompany(); }
          catch (err) { cerr(err.message); }
        }),
        btn('Bekor', async () => {
          try { await api.revokeCompanyGrant(t, id, s.id, sel.value); cok(`${sel.value} bekor qilindi`); refreshCompany(); }
          catch (err) { cerr(err.message); }
        }, 'danger'),
        btn('Olib tashlash', async () => {
          try { await api.removeStaff(t, id, s.id); cok('Xodim olib tashlandi'); refreshCompany(); } catch (err) { cerr(err.message); }
        }, 'danger'));
    }
    ul.append(row);
  }
}

$('btnAddManager').addEventListener('click', async () => {
  const tg = $('staffTg').value.trim();
  if (!isPositiveInt(tg)) return cerr('Telegram ID raqam bo\'lishi kerak');
  try {
    await api.addStaff(store.telegram(), currentCompany.id, Number(tg), 'manager');
    $('staffTg').value = '';
    cok('Menejer qo\'shildi');
    refreshCompany();
  } catch (err) { cerr(err.message); }
});

// ---- Do'kon egasi kabineti (6-bosqich). Barcha so'rovlar do'kon doirasida serverda tekshiriladi.
let currentStore = null;
const serr = (m) => setErr('storeErr', m);
const sok = (m) => { $('storeOk').textContent = m; setErr('storeErr', ''); };

$('btnStore').addEventListener('click', async () => {
  setErr('storeErr', '');
  try {
    const { stores } = await api.myStores(store.telegram());
    const ul = $('myStores'); ul.replaceChildren();
    for (const s of stores) ul.append(li(span(`#${s.id} ${s.name}`), btn('Ochish', () => openStore(s), 'cta')));
    show('storeDetail', false);
    showScreen('store');
  } catch (err) { setErr('catErr', err.message); }
});
$('btnStoreBack').addEventListener('click', () => { currentStore = null; showScreen('customer'); });

async function openStore(s) {
  currentStore = s;
  $('storeTitle').textContent = `#${s.id} ${s.name}`;
  $('setName').value = s.name;
  $('setMin').value = s.min_order_amount ?? '';
  $('setLat').value = s.lat ?? '';
  $('setLng').value = s.lng ?? '';
  show('storeDetail', true);
  sok(''); serr('');
  await refreshStore();
}

async function refreshStore() {
  const t = store.telegram();
  const id = currentStore.id;
  try {
    const sum = await api.storeSummary(t, id);
    $('storeSummary').textContent = `Bugungi buyurtmalar: ${sum.orders_today} · Yangi: ${sum.orders_new} · Bugun to'langan: ${Number(sum.paid_today).toLocaleString()} so'm · Qoldig'i 0: ${sum.out_of_stock}`;
    await Promise.all([renderStoreOrders(t, id), renderInventory(t, id), renderDistricts(t, id), renderFinance(t, id), renderDeliveries(t, id)]);
  } catch (err) { serr(err.message); }
}

async function renderStoreOrders(t, id) {
  const { orders } = await api.storeOrders(t, id);
  const ul = $('storeOrders'); ul.replaceChildren();
  if (!orders.length) ul.append(li(span('Buyurtma yo\'q', 'muted')));
  for (const o of orders) {
    const row = li(span(`#${o.id} · ${o.status} · ${Number(o.total_amount).toLocaleString()} so'm`));
    row.append(btn("To'lov", () => openPayments(id, o.id), 'secondary'));
    for (const next of nextOrderStatuses(o.status)) {
      row.append(btn(next, async () => {
        try { await api.setStoreOrderStatus(t, id, o.id, next); sok(`#${o.id}: ${next}`); refreshStore(); }
        catch (err) { serr(err.message); }
      }, next === 'rejected' ? 'danger' : 'cta'));
    }
    ul.append(row);
  }
}

async function renderInventory(t, id) {
  const { items, inventoryMode } = await api.storeInventory(t, id);
  const ul = $('inventory'); ul.replaceChildren();
  const mode = document.createElement('div');
  mode.className = 'muted';
  mode.textContent = inventoryMode === 'stock' ? 'Ombor: qoldiq rejimi' : 'Ombor: mavjudlik rejimi';
  ul.append(li(mode));
  if (!items.length) ul.append(li(span('Firmaga biriktirilgan mahsulot yo\'q', 'muted')));
  for (const it of items) {
    const row = li(span(`${it.product_name}${it.sku ? ` (${it.sku})` : ''}`));
    if (it.low) row.append(document.createTextNode(' '), span('⚠ kam qoldiq', 'err'));
    if (inventoryMode === 'stock') {
      row.append(document.createTextNode(` · qoldiq ${it.qty} ${it.unit ?? ''}`));
      const qty = document.createElement('input'); qty.inputMode = 'numeric'; qty.placeholder = 'Miqdor'; qty.style.width = '30%';
      const reason = document.createElement('input'); reason.placeholder = 'Sabab'; reason.style.width = '40%';
      const min = document.createElement('input'); min.inputMode = 'numeric'; min.placeholder = `Min ${it.min_qty}`; min.style.width = '20%';
      const doMove = (kind) => async () => {
        const p = parseMovement(qty.value, reason.value);
        if (p.error) return serr(p.error);
        try { await api.moveStock(t, id, it.variant_id, kind, p.value.qty, p.value.reason); sok(kind === 'in' ? 'Kirim yozildi' : 'Chiqim yozildi'); refreshStore(); }
        catch (err) { serr(err.message); }
      };
      row.append(document.createElement('br'), qty, reason,
        btn('Kirim', doMove('in'), 'cta'), btn('Chiqim', doMove('out'), 'danger'),
        btn('Inventarizatsiya', async () => {
          const p = parseMovement(qty.value, reason.value);
          if (p.error) return serr(p.error);
          try { await api.setStock(t, id, it.variant_id, Number(qty.value), p.value.reason); sok('Qoldiq belgilandi'); refreshStore(); }
          catch (err) { serr(err.message); }
        }),
        document.createElement('br'), min,
        btn('Min saqlash', async () => {
          const p = parseMinQty(min.value);
          if (p.error) return serr(p.error);
          try { await api.setMinQty(t, id, it.variant_id, p.value); sok('Minimal qoldiq saqlandi'); refreshStore(); }
          catch (err) { serr(err.message); }
        }));
    } else {
      const avail = document.createElement('button');
      avail.className = it.available ? 'cta' : 'danger';
      avail.textContent = it.available ? 'Mavjud' : 'Tugagan';
      avail.addEventListener('click', async () => {
        try { await api.setAvailability(t, id, it.variant_id, !it.available); refreshStore(); }
        catch (err) { serr(err.message); }
      });
      row.append(document.createTextNode(' '), avail);
    }
    ul.append(row);
  }
}

async function renderDistricts(t, id) {
  const { districts } = await api.storeDistricts(t, id);
  const ul = $('districts'); ul.replaceChildren();
  if (!districts.length) ul.append(li(span('Faol tuman yo\'q', 'muted')));
  for (const d of districts) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = d.assigned;
    cb.dataset.id = String(d.id);
    ul.append(li(cb, document.createTextNode(` ${d.name}`)));
  }
}

async function renderFinance(t, id) {
  const { days } = await api.storeFinance(t, id);
  const ul = $('finance'); ul.replaceChildren();
  if (!days.length) ul.append(li(span('So\'nggi 30 kunda to\'lov yo\'q', 'muted')));
  for (const d of days) {
    ul.append(li(span(`${new Date(d.day).toLocaleDateString()} · to'langan ${Number(d.paid ?? 0).toLocaleString()} · xato ${Number(d.failed ?? 0).toLocaleString()}`)));
  }
}

$('btnSaveSettings').addEventListener('click', async () => {
  const name = $('setName').value.trim();
  const min = parseMinOrder($('setMin').value);
  if (min.error) return serr(min.error);
  if (name.length < 2) return serr('Nom kamida 2 belgi');
  try { await api.storeSettings(store.telegram(), currentStore.id, { name, minOrderAmount: min.value }); sok('Sozlamalar saqlandi'); }
  catch (err) { serr(err.message); }
});

$('btnSaveLocation').addEventListener('click', async () => {
  const p = parseCoords($('setLat').value, $('setLng').value);
  if (p.error) return serr(p.error);
  try { await api.setLocation(store.telegram(), currentStore.id, p.value.lat, p.value.lng); sok('Lokatsiya saqlandi'); }
  catch (err) { serr(err.message); }
});

$('btnSaveDistricts').addEventListener('click', async () => {
  const ids = [...document.querySelectorAll('#districts input[type=checkbox]:checked')].map((c) => Number(c.dataset.id));
  try { await api.setDistricts(store.telegram(), currentStore.id, ids); sok('Hudud saqlandi'); refreshStore(); }
  catch (err) { serr(err.message); }
});

// ---- Menejer va yordamchi: ish joylari (7-bosqich)
$('btnWorkplace').addEventListener('click', async () => {
  try {
    const { workplaces } = await api.myWorkplaces(store.telegram());
    const ul = $('workplaces'); ul.replaceChildren();
    for (const w of workplaces) {
      const kind = w.scope_type === 'company' ? 'firma' : 'do\'kon';
      const perms = effectivePermissions(w);
      ul.append(li(span(`${w.name} · ${kind} · ${w.role}`), document.createElement('br'),
        span(perms.length ? perms.join(', ') : 'Huquq yo\'q', 'muted')));
    }
    showScreen('workplace');
  } catch (err) { setErr('catErr', err.message); }
});
$('btnWorkplaceBack').addEventListener('click', () => showScreen('customer'));

// ---- Yetkazish (12-bosqich)
async function renderDeliveries(t, id) {
  const { deliveries } = await api.deliveries(t, id);
  const ul = $('deliveries'); ul.replaceChildren();
  if (!deliveries.length) ul.append(li(span('Yetkazish yo\'q', 'muted')));
  for (const d of deliveries) {
    const row = li(span(`#${d.order_id} · ${d.method === 'delivery' ? 'yetkazish' : 'olib ketish'} · ${d.status} · ${Number(d.fee).toLocaleString()} so'm`));
    if (d.address) row.append(document.createElement('br'), span(d.address, 'muted'));
    for (const next of nextDeliveryStatuses(d.status)) {
      row.append(btn(next, async () => {
        const body = { status: next };
        if (next === 'assigned') {
          const c = parseCourierId($('dCourier').value);
          if (c.error) return serr(c.error);
          body.courierTelegramId = c.value;
        }
        if (next === 'failed') {
          const reason = $('dReason').value.trim();
          if (reason.length < 3) return serr('Muvaffaqiyatsizlik sababi kamida 3 belgi');
          body.reason = reason;
        }
        try { await api.moveDelivery(t, id, d.id, body); sok(`#${d.order_id}: ${next}`); refreshStore(); }
        catch (err) { serr(err.message); }
      }, next === 'failed' ? 'danger' : 'cta'));
    }
    ul.append(row);
  }
}

$('btnSaveDelivery').addEventListener('click', async () => {
  const body = {};
  const fee = $('dFee').value.trim();
  if (fee !== '') { const p = parsePaymentAmount(fee); if (p.error) return serr('Narx noto\'g\'ri'); body.fee = p.value; }
  const eta = $('dEta').value.trim();
  if (eta !== '') { if (!/^\d+$/.test(eta) || Number(eta) < 5 || Number(eta) > 1440) return serr('Muddat 5 dan 1440 daqiqagacha'); body.etaMinutes = Number(eta); }
  const free = $('dFree').value.trim();
  if (free !== '') { const p = parsePaymentAmount(free); if (p.error) return serr('Bepul chegara noto\'g\'ri'); body.freeThreshold = p.value; }
  if (!Object.keys(body).length) return serr('Kamida bitta qiymat kiriting');
  try { await api.setDeliverySettings(store.telegram(), currentStore.id, body); sok('Shartlar saqlandi'); }
  catch (err) { serr(err.message); }
});

// Xaridor: savatda yetkazish yoki olib ketish tanlanadi (manzil va hudud bilan)
async function deliveryControls(storeId) {
  const info = await api.deliveryInfo(store.telegram(), storeId);
  const wrap = document.createElement('div');
  const method = document.createElement('select');
  if (info.pickupEnabled) method.append(new Option(shop.lang === 'ru' ? 'Самовывоз' : 'Olib ketish', 'pickup'));
  if (info.deliveryEnabled) method.append(new Option(shop.lang === 'ru' ? 'Доставка' : 'Yetkazib berish', 'delivery'));
  const addr = document.createElement('input'); addr.placeholder = shop.lang === 'ru' ? 'Адрес' : 'Manzil'; addr.style.display = 'none';
  const dist = document.createElement('select'); dist.style.display = 'none';
  for (const d of info.districts) dist.append(new Option(d.name, String(d.id)));
  const note = document.createElement('div'); note.className = 'muted';
  const sync = () => {
    const delivery = method.value === 'delivery';
    addr.style.display = delivery ? '' : 'none';
    dist.style.display = delivery ? '' : 'none';
    note.textContent = delivery
      ? `${shop.lang === 'ru' ? 'Доставка' : 'Yetkazish'}: ${info.fee ? formatPrice(info.fee, shop.lang) : (shop.lang === 'ru' ? 'бесплатно' : 'bepul')} · ${info.etaMinutes} ${shop.lang === 'ru' ? 'мин' : 'daqiqa'}`
      : '';
  };
  method.addEventListener('change', sync);
  sync();
  wrap.append(method, addr, dist, note);
  return { wrap, method, addr, dist, info };
}

// ---- Super Admin: xarita ro'yxati va xabar yuborish (13-bosqich)
$('btnMap').addEventListener('click', async () => {
  const qs = mapQuery({
    kind: $('mKind').value, status: $('mStatus').value, storeType: $('mType').value,
    district: $('mDistrict').value.trim(), q: $('mQ').value.trim(),
  });
  try {
    const { items } = await api.adminMap(store.admin(), qs);
    const ul = $('mapList'); ul.replaceChildren();
    if (!items.length) ul.append(li(span('Topilmadi', 'muted')));
    for (const it of items) {
      const label = `${it.kind === 'company' ? 'Firma' : 'Do\'kon'} · ${it.name} · ${it.status}`;
      const row = li(span(label));
      if (it.phone) row.append(document.createElement('br'), span(`Tel: ${it.phone}`, 'muted'));
      if (it.address) row.append(document.createElement('br'), span(it.address, 'muted'));
      if (it.hasLocation) {
        const a = document.createElement('a');
        a.href = `https://www.openstreetmap.org/?mlat=${it.lat}&mlon=${it.lng}#map=16/${it.lat}/${it.lng}`;
        a.target = '_blank'; a.rel = 'noopener'; a.textContent = `Xaritada: ${it.lat}, ${it.lng}`;
        row.append(document.createElement('br'), a);
      } else {
        row.append(document.createElement('br'), span('Lokatsiya belgilanmagan', 'muted'));
      }
      ul.append(row);
    }
  } catch (err) { setErr('adminErr', err.message); }
});

let bPreviewCount = null;
function currentAudience() {
  const a = buildAudience($('bAud').value, $('bIds').value);
  return a;
}
$('bAud').addEventListener('change', () => { bPreviewCount = null; $('btnBSend').disabled = true; $('bCount').textContent = ''; });
$('btnBPreview').addEventListener('click', async () => {
  const a = currentAudience();
  if (a.error) return setErr('adminErr', a.error);
  try {
    const { count } = await api.previewBroadcast(store.admin(), a.value);
    bPreviewCount = count;
    $('bCount').textContent = `Qabul qiluvchilar: ${count}`;
    $('btnBSend').disabled = count === 0;
  } catch (err) { setErr('adminErr', err.message); }
});
$('btnBSend').addEventListener('click', async () => {
  const v = validateBroadcast({ kind: $('bKind').value, body: $('bBody').value, imageUrl: $('bImage').value, title: $('bTitle').value });
  if (v.error) return setErr('adminErr', v.error);
  const a = currentAudience();
  if (a.error) return setErr('adminErr', a.error);
  if (bPreviewCount === null) return setErr('adminErr', 'Avval qabul qiluvchilar sonini ko\'ring');
  try {
    const created = await api.createBroadcast(store.admin(), { ...v.value, audience: a.value });
    if (created.recipientCount !== bPreviewCount) {
      bPreviewCount = created.recipientCount;
      $('bCount').textContent = `Qabul qiluvchilar o'zgardi: ${created.recipientCount}. Qayta tasdiqlang.`;
      $('btnBSend').disabled = false;
      return setErr('adminErr', 'Qabul qiluvchilar soni o\'zgardi, tasdiqlab qayta yuboring');
    }
    await api.sendBroadcast(store.admin(), created.id, created.recipientCount);
    $('bCount').textContent = '';
    bPreviewCount = null;
    $('btnBSend').disabled = true;
    $('adminOk').textContent = `Xabar navbatga qo'yildi: ${created.recipientCount} kishi`;
    renderBroadcastHistory(store.admin());
  } catch (err) { setErr('adminErr', err.message); }
});

async function renderBroadcastHistory(t) {
  const { broadcasts } = await api.broadcastHistory(t);
  const ul = $('bHistory'); ul.replaceChildren();
  for (const b of broadcasts) {
    ul.append(li(span(`#${b.id} · ${b.kind} · ${b.audience_type} · ${b.recipient_count} kishi · ${b.status} · yetkazildi ${b.sent ?? 0} · xato ${b.failed ?? 0} · tasdiqlagan ${b.read ?? 0}`)));
  }
}

boot();
