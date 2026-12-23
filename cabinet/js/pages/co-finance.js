// Firma moliyasi: ledger (to'lovlar va qaytarishlar)
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, scopePicker } from '../crud.js';

export async function renderCoFinance(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const cid = () => Number(picker.select.value);
  const list = listCard('Buyurtma moliyasi (ledger)', () => ctx.api.get(`/companies/${cid()}/ledger`));
  root.replaceChildren(header('Moliya'), el('div', { class: 'card' }, picker.node), list);
}
