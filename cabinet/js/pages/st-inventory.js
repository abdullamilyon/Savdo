// Ombor: qoldiq, qoldiqni belgilash, kirim/chiqim, harakatlar tarixi, mavjudlik, minimal qoldiq
import { el } from '../dom.js';
import { header, card } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

export async function renderStInventory(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const list = listCard('Qoldiq', () => ctx.api.get(`/stores/${sid()}/inventory`));
  const moves = el('div');
  root.replaceChildren(header('Ombor'), el('div', { class: 'card' }, picker.node), list,
    formCard('Qoldiqni belgilash', [
      { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
      { name: 'qty', label: 'Yangi qoldiq', type: 'number', required: true },
      { name: 'reason', label: 'Sabab' },
    ], { perm: 'inventory.manage', build: (v) => ({ id: v.variantId, body: { qty: v.qty, ...(v.reason ? { reason: v.reason } : {}) } }),
      send: (b) => ctx.api.put(`/stores/${sid()}/inventory/${b.id}`, b.body), onDone: () => list.reload() }),
    formCard('Kirim / chiqim', [
      { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
      { name: 'kind', label: 'Tur', type: 'select', options: ['in', 'out'] },
      { name: 'qty', label: 'Miqdor', type: 'number', required: true },
      { name: 'reason', label: 'Sabab (2+ belgi)', required: true },
    ], { perm: 'inventory.manage', build: (v) => ({ id: v.variantId, body: { kind: v.kind, qty: v.qty, reason: v.reason } }),
      send: (b) => ctx.api.post(`/stores/${sid()}/inventory/${b.id}/movements`, b.body), onDone: () => list.reload() }),
    formCard('Harakatlar tarixi', [{ name: 'variantId', label: 'Variant ID', type: 'number', required: true }],
      { perm: 'inventory.manage', submitLabel: 'Ko\'rsatish', send: async (b) => { const r = await ctx.api.get(`/stores/${sid()}/inventory/${b.variantId}/movements?limit=50`); moves.replaceChildren(card('Harakatlar', el('pre', { class: 'muted', style: 'white-space:pre-wrap' }, JSON.stringify(r, null, 2)))); } }),
    moves,
    formCard('Mavjudlik', [
      { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
      { name: 'available', label: 'Sotuvda', type: 'bool', value: true },
    ], { perm: 'inventory.manage', build: (v) => ({ id: v.variantId, body: { available: v.available } }), send: (b) => ctx.api.put(`/stores/${sid()}/inventory/${b.id}/availability`, b.body) }),
    formCard('Minimal qoldiq', [
      { name: 'variantId', label: 'Variant ID', type: 'number', required: true },
      { name: 'minQty', label: 'Minimal qoldiq', type: 'number', required: true },
    ], { perm: 'inventory.manage', build: (v) => ({ id: v.variantId, body: { minQty: v.minQty } }), send: (b) => ctx.api.put(`/stores/${sid()}/inventory/${b.id}/min`, b.body) }));
  void card;
}
