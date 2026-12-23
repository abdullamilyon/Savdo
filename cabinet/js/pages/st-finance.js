// Do'kon moliyasi: moliyaviy xulosa va ledger
import { el } from '../dom.js';
import { header } from './common.js';
import { listCard, scopePicker } from '../crud.js';

export async function renderStFinance(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const fin = listCard('Moliyaviy xulosa', () => ctx.api.get(`/stores/${sid()}/finance`));
  const ledger = listCard('Ledger', () => ctx.api.get(`/stores/${sid()}/ledger`));
  root.replaceChildren(header('Moliya'), el('div', { class: 'card' }, picker.node), fin, ledger);
}
