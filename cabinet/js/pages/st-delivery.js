// Yetkazib berish: navbat, holat o'zgartirish, kuryer biriktirish
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

const DSTATUS = ['assigned', 'ready', 'picked_up', 'delivered', 'failed', 'cancelled'];

export async function renderStDelivery(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const list = listCard('Yetkazib berish navbati', () => ctx.api.get(`/stores/${sid()}/deliveries`));
  root.replaceChildren(header('Yetkazib berish'), el('div', { class: 'card' }, picker.node), list,
    formCard('Holat o\'zgartirish', [
      { name: 'deliveryId', label: 'Yetkazish ID', type: 'number', required: true },
      { name: 'status', label: 'Holat', type: 'select', options: DSTATUS },
      { name: 'courierTelegramId', label: 'Kuryer Telegram ID', type: 'number' },
      { name: 'reason', label: 'Sabab (bekor/xato bo\'lsa)' },
    ], { perm: ['delivery.manage', 'delivery.handle'], build: (v) => Object.fromEntries(Object.entries({ deliveryId: v.deliveryId, status: v.status, courierTelegramId: v.courierTelegramId, reason: v.reason }).filter(([, x]) => x !== undefined && x !== '')),
      send: (b) => ctx.api.post(`/stores/${sid()}/deliveries/${b.deliveryId}/status`, { status: b.status, ...(b.courierTelegramId ? { courierTelegramId: b.courierTelegramId } : {}), ...(b.reason ? { reason: b.reason } : {}) }),
      onDone: () => list.reload() }));
}
