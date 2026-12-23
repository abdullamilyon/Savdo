// Do'konchi: narxlar ro'yxati (baza, ustama, chegirma, qo'lda narx, iste'molchi ko'radigan narx),
// qidiruv va iste'molchi narxini qo'lda belgilash (spec §4, §5). Baza narx o'zgarmaydi.
import { el, table, toast } from '../dom.js';
import { header, card } from './common.js';
import { formCard, scopePicker, listOf } from '../crud.js';

const COLUMNS = [
  { key: 'productName', label: 'Mahsulot' },
  { key: 'sku', label: 'SKU' },
  { key: 'basePrice', label: 'Firma narxi' },
  { key: 'consumerPrice', label: 'Ustamali narx' },
  { key: 'discountPercent', label: 'Chegirma %' },
  { key: 'overridePrice', label: 'Qo\'lda narx' },
  { key: 'finalPrice', label: 'Iste\'molchi ko\'radi' },
];

export function filterPrices(rows, query, categoryId = '') {
  const needle = String(query ?? '').trim().toLowerCase();
  const cat = categoryId === '' || categoryId === undefined || categoryId === null ? null : Number(categoryId);
  return rows.filter((r) =>
    (cat === null || r.categoryId === cat) &&
    (!needle || `${r.productName ?? ''} ${r.sku ?? ''}`.toLowerCase().includes(needle)));
}

export async function renderStPrices(root, ctx) {
  let all = [];
  const search = el('input', { type: 'search', placeholder: 'Mahsulot nomi yoki SKU' });
  const body = el('div');
  const cats = await ctx.api.get('/categories').then((r) => r.categories ?? []).catch(() => []);
  const catSel = el('select', { onchange: () => render() },
    el('option', { value: '' }, 'Barcha kategoriyalar'),
    ...cats.map((c) => el('option', { value: String(c.id) }, c.name)));
  const render = () => body.replaceChildren(table(COLUMNS, filterPrices(all, search.value, catSel.value), 'Narx topilmadi'));
  search.addEventListener('input', render);

  async function load() {
    if (!sid()) return;
    try {
      all = listOf(await ctx.api.get(`/stores/${sid()}/prices`));
      render();
    } catch (e) { body.replaceChildren(el('p', { class: 'error' }, e.message)); }
  }

  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => load(), 'Do\'kon');
  const sid = () => Number(picker.select.value);

  const setPrice = formCard('Iste\'molchi narxini qo\'lda belgilash', [
    { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
    { name: 'amount', label: 'Yangi narx (so\'m) — yoki —', type: 'number', step: '0.01' },
    { name: 'percent', label: 'Baza narx ustiga foiz (masalan 25)', type: 'number', step: '0.01' },
  ], {
    perm: 'price.consumer.override',
    confirm: (v) => (v.percent !== undefined ? `Variant #${v.variantId} uchun baza narx ustiga ${v.percent}% qo'shilsinmi?` : `Variant #${v.variantId} uchun iste'molchi narxi ${v.amount} so'm qilinsinmi?`),
    build: (v) => {
      if ((v.amount === undefined) === (v.percent === undefined)) throw new Error('So\'m yoki foizdan bittasini kiriting');
      return { id: v.variantId, body: v.percent !== undefined ? { percent: v.percent } : { amount: v.amount } };
    },
    send: (b) => ctx.api.put(`/stores/${sid()}/variants/${b.id}/price-override`, b.body),
    onDone: load,
  });

  const clearPrice = formCard('Qo\'lda narxni bekor qilish (ustama qaytadi)', [
    { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
  ], {
    perm: 'pricing.manage', submitLabel: 'Bekor qilish',
    confirm: 'Qo\'lda narx bekor qilinsinmi? Iste\'molchi narxi ustama va chegirma bo\'yicha qayta hisoblanadi.',
    build: (v) => ({ id: v.variantId }),
    send: (b) => ctx.api.put(`/stores/${sid()}/variants/${b.id}/price-override`, { amount: null }),
    onDone: load,
  });

  const renameProduct = formCard('Mahsulot nomini o\'zgartirish (do\'kon uchun)', [
    { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
    { name: 'name', label: 'Yangi nom (bo\'sh qoldirsangiz asl nom tiklanadi)' },
  ], {
    perm: 'product.name.edit',
    confirm: (v) => (v.name ? `Mahsulot #${v.productId} nomi «${v.name}» qilinsinmi? Faqat bu do'kon ko'radi.` : `Mahsulot #${v.productId} asl nomiga qaytarilsinmi?`),
    build: (v) => ({ id: v.productId, body: { name: v.name ?? null } }),
    send: (b) => ctx.api.put(`/stores/${sid()}/products/${b.id}/name`, b.body),
    onDone: load,
  });

  const note = el('p', { class: 'muted' }, 'Iste\'molchi narxi = firma narxi + ustama, so\'ng chegirma. Qo\'lda narx ustama va chegirmadan ustun turadi.');
  root.replaceChildren(header('Do\'kon narxlari'), picker.node, note,
    card('Qidirish', el('div', {}, search, catSel)), card('Narxlar', body), setPrice, clearPrice, renameProduct);
  await load();
}
