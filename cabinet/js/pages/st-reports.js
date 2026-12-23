// Do'kon hisoboti (§33): davr bo'yicha sotuv, mahsulotlar, qoldiq, CSV
import { el, table, toast } from '../dom.js';
import { header, card, stats } from './common.js';
import { scopePicker } from '../crud.js';

const ago = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

export async function renderStReports(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const from = el('input', { type: 'date', value: ago(30) });
  const to = el('input', { type: 'date', value: today() });
  const period = el('select', {}, ['day', 'week', 'month'].map((p) => el('option', { value: p }, p)));
  const body = el('div');
  const load = async () => {
    const d = await ctx.api.get(`/stores/${sid()}/reports/sales?from=${from.value}&to=${to.value}&period=${period.value}`);
    const totals = {};
    const series = d.series ?? [];
    const products = d.products ?? [];
    for (const s of series) totals[`${s.currency} — aylanma`] = s.turnover;
    body.replaceChildren(card('Jami', stats(totals)),
      card('Davr bo\'yicha', table([{ key: 'periodStart', label: 'Davr boshi' }, { key: 'currency', label: 'Valyuta' }, { key: 'orders', label: 'Buyurtma' }, { key: 'turnover', label: 'Aylanma' }], series)),
      card('Mahsulotlar', table([{ key: 'productName', label: 'Mahsulot' }, { key: 'currency', label: 'Valyuta' }, { key: 'qty', label: 'Soni' }, { key: 'turnover', label: 'Aylanma' }], products)),
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => csv('series') }, 'CSV: sotuv'),
        el('button', { class: 'btn', onclick: () => csv('products') }, 'CSV: mahsulot'),
        el('button', { class: 'btn', onclick: () => csv('inventory') }, 'CSV: qoldiq')));
  };
  const csv = async (kind) => {
    try { await ctx.api.download(`/stores/${sid()}/reports/export?from=${from.value}&to=${to.value}&kind=${kind}`, `do-kon-${kind}.csv`); }
    catch (e) { toast(e.message); }
  };
  picker.select.onchange = () => load().catch((e) => toast(e.message));
  root.replaceChildren(header('Do\'kon hisoboti'), el('div', { class: 'card' }, picker.node,
    el('div', { class: 'row', style: 'margin-top:8px' }, el('label', {}, 'Boshlanish', from), el('label', {}, 'Tugash', to), el('label', {}, 'Davr', period),
      el('button', { class: 'btn primary', onclick: () => load().catch((e) => toast(e.message)) }, 'Ko\'rsatish'))), body);
  if (picker.rows.length) await load();
}
