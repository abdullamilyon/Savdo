// Firma buyurtmalari: filtr, holat o'zgartirish (ruxsatga qarab)
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

export const ORDER_STATUSES = ['new', 'accepted', 'rejected', 'preparing', 'shipped', 'delivered', 'cancelled'];

export async function renderCoOrders(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const cid = () => Number(picker.select.value);
  const status = el('select', {}, ['', ...ORDER_STATUSES].map((s) => el('option', { value: s }, s || 'Hammasi')));
  const list = listCard('Buyurtmalar', () => ctx.api.get(`/companies/${cid()}/orders${status.value ? `?status=${status.value}` : ''}`), {
  });
  root.replaceChildren(header('Buyurtmalar'), el('div', { class: 'card' }, picker.node, el('label', {}, 'Holat', status),
    el('button', { class: 'btn', onclick: () => list.reload() }, 'Yangilash')), list,
    formCard('Holat o\'zgartirish', [
      { name: 'orderId', label: 'Buyurtma ID', type: 'number', required: true },
      { name: 'status', label: 'Yangi holat', type: 'select', options: ORDER_STATUSES },
    ], { perm: ['order.accept', 'order.reject', 'order.status.change'], send: (b) => ctx.api.post(`/companies/${cid()}/orders/${b.orderId}/status`, { status: b.status }) }));
}
