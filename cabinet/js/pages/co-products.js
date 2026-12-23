// Firma mahsulotlari: ro'yxat, narx (valyuta bilan), ko'rinish, rasm qo'shish/o'chirish
import { el, toast } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

export async function renderCoProducts(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const cid = () => Number(picker.select.value);
  const list = listCard('Mahsulotlar', () => ctx.api.get(`/companies/${cid()}/products`), {
    actionPerm: 'product.visibility.manage',
    actions: (r) => [el('button', { class: 'btn small', onclick: async () => {
      try { await ctx.api.post(`/companies/${cid()}/products/${r.id ?? r.product_id}/visibility`, { visible: !(r.is_visible ?? r.isVisible) }); toast('Saqlandi'); list.reload(); } catch (e) { toast(e.message); }
    } }, 'Ko\'rinish')],
  });
  const cats = await ctx.api.get('/categories').then((r) => r.categories ?? []).catch(() => []);
  const catOptions = [{ value: '', label: '— tanlang' }, ...cats.map((c) => ({ value: String(c.id), label: c.name }))];
  const note = el('p', { class: 'muted' }, 'Asosiy katalogni Super Admin boshqaradi. Siz o\'z mahsulotingizni yaratishingiz mumkin (Super Admin tasdiqlaydi), o\'z narxingiz va rasmlaringizni belgilaysiz.');
  const myRequests = listCard('Rasm ruxsati so\'rovlarim', () => ctx.api.get(`/companies/${cid()}/image-permission-requests`), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'product_id', label: 'Mahsulot ID' }, { key: 'status', label: 'Holat' }, { key: 'reason', label: 'Izoh' }, { key: 'created_at', label: 'Yuborilgan' }],
  });
  const askImage = formCard('Rasm qo\'shish uchun ruxsat so\'rash', [
    { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
    { name: 'reason', label: 'Izoh (ixtiyoriy)' },
  ], { perm: 'product.edit', submitLabel: 'So\'rash', build: (v) => ({ id: v.productId, body: v.reason ? { reason: v.reason } : {} }),
    send: (b) => ctx.api.post(`/companies/${cid()}/products/${b.id}/image-permission-requests`, b.body), onDone: () => myRequests.reload() });
  const productCreate = formCard('Yangi mahsulot (Super Admin tasdiqlaydi)', [
    { name: 'name', label: 'Mahsulot nomi', required: true },
    { name: 'categoryId', label: 'Kategoriya', type: 'select', options: catOptions, required: true },
    { name: 'sku', label: 'SKU' },
    { name: 'description', label: 'Tavsif' },
  ], { perm: 'product.create', submitLabel: 'Yaratish',
    build: (v) => ({ name: v.name, categoryId: Number(v.categoryId), sku: v.sku || undefined, description: v.description || undefined }),
    send: (b) => ctx.api.post(`/companies/${cid()}/products`, b), onDone: () => list.reload() });
  const productDelete = formCard('Mahsulotni o\'chirish (faqat tasdiqlanmagan)', [
    { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
  ], { perm: 'product.delete', submitLabel: 'O\'chirish', confirm: 'Mahsulot o\'chiriladi. Davom etilsinmi?',
    build: (v) => ({ id: v.productId }), send: (b) => ctx.api.del(`/companies/${cid()}/products/${b.id}`), onDone: () => list.reload() });
  const storeCreate = formCard('Yangi do\'kon (Super Admin tasdiqlaydi)', [
    { name: 'name', label: 'Do\'kon nomi', required: true },
    { name: 'regionId', label: 'Hudud ID', type: 'number', required: true },
    { name: 'phone', label: 'Telefon', placeholder: '+998901234567' },
    { name: 'address', label: 'Manzil' },
  ], { perm: 'store.create', submitLabel: 'Yuborish',
    build: (v) => ({ name: v.name, regionId: v.regionId, phone: v.phone || undefined, address: v.address || undefined }),
    send: (b) => ctx.api.post(`/companies/${cid()}/stores`, b) });
  root.replaceChildren(header('Mahsulotlar va narxlar'), note, el('div', { class: 'card' }, picker.node), list, productCreate, productDelete, storeCreate, askImage, myRequests,
    formCard('Narx belgilash', [
      { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
      { name: 'amount', label: 'Narx', type: 'number', required: true },
      { name: 'currency', label: 'Valyuta', type: 'select', options: ['UZS', 'USD'] },
    ], { perm: 'product.price.update', send: (b) => ctx.api.post(`/companies/${cid()}/variants/${b.variantId}/price`, { amount: b.amount, currency: b.currency ?? 'UZS' }) }),
    formCard('Mahsulot rasmi (https URL)', [
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'url', label: 'URL', required: true },
      { name: 'variantId', label: 'Variant ID', type: 'number' },
    ], { perm: 'product.edit', send: (b) => ctx.api.post(`/companies/${cid()}/products/${b.productId}/images`, { url: b.url, ...(b.variantId ? { variantId: b.variantId } : {}) }) }),
    formCard('Rasmni o\'chirish', [{ name: 'imageId', label: 'Rasm ID', type: 'number', required: true }],
      { perm: 'product.edit', submitLabel: 'O\'chirish', confirm: 'Rasm o\'chirilsinmi?', send: (b) => ctx.api.del(`/companies/${cid()}/product-images/${b.imageId}`) }));
}
