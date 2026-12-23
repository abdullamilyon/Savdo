// Firma chegirmalari (pricing.manage)
import { el, toast } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

export async function renderCoDiscounts(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const cid = () => Number(picker.select.value);
  const list = listCard('Chegirmalar', () => ctx.api.get(`/companies/${cid()}/discounts`), {
    actionPerm: 'pricing.manage',
    actions: (r, reload) => [el('button', { class: 'btn small danger', onclick: async () => {
      try { await ctx.api.post(`/companies/${cid()}/discounts/${r.id}/end`); toast('Tugatildi'); reload(); } catch (e) { toast(e.message); }
    } }, 'Tugatish')],
  });
  root.replaceChildren(header('Chegirmalar'), el('div', { class: 'card' }, picker.node), list,
    formCard('Chegirma qo\'shish', [
      { name: 'productId', label: 'Mahsulot ID', type: 'number', required: true },
      { name: 'percent', label: 'Foiz (0–100)', type: 'number', required: true },
      { name: 'endsAt', label: 'Tugash (ISO, ixtiyoriy)', placeholder: '2026-12-31T23:59:00Z' },
    ], { perm: 'pricing.manage', send: (b) => ctx.api.post(`/companies/${cid()}/discounts`, b.endsAt ? b : { productId: b.productId, percent: b.percent }) }));
}
