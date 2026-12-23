// Buyurtma to'lovlari: ro'yxat, naqd/karta yozish, qaytarish
import { el } from '../dom.js';
import { header, card } from './common.js';
import { formCard, scopePicker } from '../crud.js';

export async function renderStPayments(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const out = el('div');
  root.replaceChildren(header('To\'lovlar'), el('div', { class: 'card' }, picker.node), out,
    formCard('Buyurtma to\'lovlari', [{ name: 'orderId', label: 'Buyurtma ID', type: 'number', required: true }],
      { perm: 'payment.manage', submitLabel: 'Ko\'rsatish', send: async (b) => {
        const r = await ctx.api.get(`/stores/${sid()}/orders/${b.orderId}/payments`);
        out.replaceChildren(card(`Buyurtma #${b.orderId}`, el('pre', { class: 'muted', style: 'white-space:pre-wrap' }, JSON.stringify(r, null, 2))));
      } }),
    formCard('To\'lov yozish (naqd/karta)', [
      { name: 'orderId', label: 'Buyurtma ID', type: 'number', required: true },
      { name: 'method', label: 'Usul', type: 'select', options: ['cash', 'card'] },
      { name: 'amount', label: 'Summa', type: 'number', required: true },
    ], { perm: 'payment.manage', send: (b) => ctx.api.post(`/stores/${sid()}/orders/${b.orderId}/payments`, { method: b.method, amount: b.amount }) }),
    formCard('Qaytarish', [
      { name: 'paymentId', label: 'To\'lov ID', type: 'number', required: true },
      { name: 'amount', label: 'Summa', type: 'number', required: true },
      { name: 'reason', label: 'Sabab (3+ belgi)', required: true },
    ], { perm: 'payment.manage', submitLabel: 'Qaytarish', confirm: 'Qaytarish amalga oshirilsinmi?', send: (b) => ctx.api.post(`/stores/${sid()}/payments/${b.paymentId}/refund`, { amount: b.amount, reason: b.reason }) }));
}
