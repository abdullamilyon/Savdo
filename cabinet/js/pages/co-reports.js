import { el, table, toast } from '../dom.js';
import { card, header, stats } from './common.js';

// Firma hisoboti (§33): davr bo'yicha sotuv, mahsulotlar, CSV eksport.
function monthAgoIso() { const d = new Date(); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().slice(0, 10); }
function todayIso() { return new Date().toISOString().slice(0, 10); }

export async function renderCoReports(root, ctx) {
  const { companies } = await ctx.api.get('/me/companies');
  const pick = el('select', { onchange: () => load() }, companies.map((c) => el('option', { value: c.id }, c.name)));
  const from = el('input', { type: 'date', value: monthAgoIso() });
  const to = el('input', { type: 'date', value: todayIso() });
  const period = el('select', {}, ['day', 'week', 'month'].map((p) => el('option', { value: p }, p)));
  const body = el('div');

  async function load() {
    const id = Number(pick.value);
    if (!id) { body.replaceChildren(el('p', { class: 'muted' }, 'Firma yo\'q')); return; }
    const q = `from=${from.value}&to=${to.value}`;
    const d = await ctx.api.get(`/companies/${id}/reports/sales?${q}&period=${period.value}`);
    const totals = {};
    const series = d.series ?? [];
    const products = d.products ?? [];
    for (const s of series) totals[`${s.currency} — aylanma`] = s.turnover;
    body.replaceChildren(
      card('Jami', stats(totals)),
      card('Davr bo\'yicha', table([
        { key: 'periodStart', label: 'Davr boshi' }, { key: 'currency', label: 'Valyuta' },
        { key: 'orders', label: 'Buyurtma' }, { key: 'turnover', label: 'Aylanma' },
      ], series)),
      card('Mahsulotlar', table([
        { key: 'productName', label: 'Mahsulot' }, { key: 'currency', label: 'Valyuta' },
        { key: 'qty', label: 'Soni' }, { key: 'turnover', label: 'Aylanma' },
      ], products)),
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => exportCsv(id, 'series') }, 'CSV: sotuv'),
        el('button', { class: 'btn', onclick: () => exportCsv(id, 'products') }, 'CSV: mahsulot')));
  }

  async function exportCsv(id, kind) {
    try {
      await ctx.api.download(`/companies/${id}/reports/export?from=${from.value}&to=${to.value}&kind=${kind}`, `hisobot-${kind}.csv`);
    } catch (e) { toast(e.message); }
  }

  root.replaceChildren(header('Hisobot'),
    card(null, el('div', { class: 'row' },
      el('label', {}, 'Firma', pick), el('label', {}, 'Boshlanish', from),
      el('label', {}, 'Tugash', to), el('label', {}, 'Davr', period),
      el('button', { class: 'btn primary', onclick: () => load().catch((e) => toast(e.message)) }, 'Ko\'rsatish'))),
    body);
  await load();
}
