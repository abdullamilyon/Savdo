// Do'kon buyurtmalari: filtr, holat o'zgartirish
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';
import { ORDER_STATUSES } from './co-orders.js';

export async function renderStOrders(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const status = el('select', {}, ['', ...ORDER_STATUSES].map((s) => el('option', { value: s }, s || 'Hammasi')));
  const list = listCard('Buyurtmalar', () => ctx.api.get(`/stores/${sid()}/orders${status.value ? `?status=${status.value}` : ''}`));
  root.replaceChildren(header('Buyurtmalar'), el('div', { class: 'card' }, picker.node, el('label', {}, 'Holat', status),
    el('button', { class: 'btn', onclick: () => list.reload() }, 'Yangilash')), list,
    formCard('Holat o\'zgartirish', [
      { name: 'orderId', label: 'Buyurtma ID', type: 'number', required: true },
      { name: 'status', label: 'Yangi holat', type: 'select', options: ORDER_STATUSES },
    ], { perm: ['order.accept', 'order.reject', 'order.status.change'], send: (b) => ctx.api.post(`/stores/${sid()}/orders/${b.orderId}/status`, { status: b.status }), onDone: () => list.reload() }));
}
