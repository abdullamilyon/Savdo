// Super Admin katalog: kategoriya, mahsulot, variant, rasm; firmaga biriktirish; ombor/rasm ruxsatlari
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard } from '../crud.js';

export async function renderSaCatalog(root, ctx) {
  const cats = listCard('Kategoriyalar', () => ctx.api.get('/categories'));
  root.replaceChildren(header('Katalog'), cats,
    formCard('Kategoriya yaratish', [
      { name: 'name', label: 'Nomi (2+ belgi)', required: true },
      { name: 'parentId', label: 'Ota kategoriya ID', type: 'number' },
      { name: 'color', label: 'Rang (#RRGGBB)', placeholder: '#FFB900' },
      { name: 'sortOrder', label: 'Tartib', type: 'number', value: 0 },
    ], { perm: 'super_admin', build: (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)),
      send: (b) => ctx.api.post('/admin/categories', b), onDone: () => cats.reload() }),
    formCard('Kategoriya tahrirlash', [
      { name: 'categoryId', label: 'Kategoriya ID', type: 'number', required: true },
      { name: 'name', label: 'Yangi nomi' },
      { name: 'color', label: 'Rang (#RRGGBB)' },
    ], { perm: 'super_admin', build: (v) => ({ id: v.categoryId, body: Object.fromEntries(Object.entries({ name: v.name, color: v.color }).filter(([, x]) => x)) }),
      send: (b) => ctx.api.put(`/admin/categories/${b.id}`, b.body), onDone: () => cats.reload() }),
    formCard('Mahsulot yaratish', [
      { name: 'name', label: 'Nomi', required: true },
      { name: 'description', label: 'Tavsif' },
      { name: 'categoryId', label: 'Kategoriya ID', type: 'number' },
    ], { perm: 'super_admin', build: (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)), send: (b) => ctx.api.post('/admin/products', b) }),
    formCard('Mahsulot tahrirlash', [
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'name', label: 'Yangi nomi' },
      { name: 'unit', label: 'O\'lchov', type: 'select', options: ['', 'dona', 'kg', 'g', 'litr', 'ml', 'metr', 'juft', 'qadoq'] },
      { name: 'description', label: 'Tavsif' },
    ], { perm: 'super_admin', build: (v) => ({ id: v.productId, body: Object.fromEntries(Object.entries({ name: v.name, unit: v.unit, description: v.description }).filter(([, x]) => x)) }),
      send: (b) => ctx.api.put(`/admin/products/${b.id}`, b.body) }),
    formCard('Mahsulotni faollashtirish', [{ name: 'productId', label: 'Mahsulot ID', type: 'number', required: true }],
      { perm: 'super_admin', submitLabel: 'Faollashtirish', send: (b) => ctx.api.post(`/admin/products/${b.productId}/activate`) }),
    formCard('Variant qo\'shish', [
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'sku', label: 'SKU' },
    ], { perm: 'super_admin', build: (v) => ({ id: v.productId, body: v.sku ? { sku: v.sku } : {} }), send: (b) => ctx.api.post(`/admin/products/${b.id}/variants`, b.body) }),
    formCard('Mahsulotni firmaga biriktirish (tasdiqlash)', [
      { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
    ], { perm: 'super_admin', send: (b) => ctx.api.post('/admin/company-products', b) }),
    formCard('Firma ombori ruxsati', [
      { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
      { name: 'inventory', label: 'Ombor yoqilsin', type: 'bool', value: true },
    ], { perm: 'super_admin', send: (b) => ctx.api.put(`/admin/companies/${b.companyId}/inventory`, { enabled: b.inventory }) }),
    formCard('Mahsulot rasmiga firma ruxsati', [
      { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'allowed', label: 'Ruxsat', type: 'bool', value: true },
    ], { perm: 'super_admin', build: (v) => ({ c: v.companyId, p: v.productId, body: { allowed: v.allowed } }),
      send: (b) => ctx.api.put(`/admin/companies/${b.c}/products/${b.p}/images-permission`, b.body) }),
    formCard('Super Admin mahsulot rasmi', [
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'variantId', label: 'Variant ID', type: 'number' },
      { name: 'sortOrder', label: 'Tartib', type: 'number', value: 0 },
    ], { perm: 'super_admin', build: (v) => ({ id: v.productId, body: { ...(v.variantId ? { variantId: v.variantId } : {}), sortOrder: v.sortOrder ?? 0 } }),
      send: (b) => ctx.api.post(`/admin/products/${b.id}/images`, b.body) }),
    formCard('Mahsulot rasmini o\'chirish', [{ name: 'imageId', label: 'Rasm ID', type: 'number', required: true }],
      { perm: 'super_admin', submitLabel: 'O\'chirish', confirm: 'Rasm o\'chirilsinmi?', send: (b) => ctx.api.del(`/admin/product-images/${b.imageId}`) }),
  );
  void el;
}
