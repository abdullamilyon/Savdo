import { el, table } from '../dom.js';
import { card, header, stats } from './common.js';

// Super Admin hisoboti (§33). Pul summalari valyuta bo'yicha alohida ko'rsatiladi.
function todayIso() { return new Date().toISOString().slice(0, 10); }
function monthAgoIso() { const d = new Date(); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().slice(0, 10); }

export async function renderSaReports(root, ctx) {
  const from = el('input', { type: 'date', value: monthAgoIso() });
  const to = el('input', { type: 'date', value: todayIso() });
  const body = el('div');

  async function load() {
    const d = { totals: [], topStores: [], topCompanies: [], topProducts: [], ...(await ctx.api.get(`/admin/reports/overview?from=${from.value}&to=${to.value}`)) };
    const totals = Object.fromEntries(d.totals.map((t) => [`${t.currency} — aylanma`, t.turnover]));
    const orders = Object.fromEntries(d.totals.map((t) => [`${t.currency} — buyurtmalar`, t.orders]));
    body.replaceChildren(
      card('Jami (valyuta bo\'yicha)', stats({ ...totals, ...orders })),
      card('Eng faol do\'konlar', table([
        { key: 'name', label: 'Do\'kon' }, { key: 'currency', label: 'Valyuta' },
        { key: 'orders', label: 'Buyurtma' }, { key: 'turnover', label: 'Aylanma' },
      ], d.topStores)),
      card('Eng faol firmalar', table([
        { key: 'name', label: 'Firma' }, { key: 'currency', label: 'Valyuta' },
        { key: 'orders', label: 'Buyurtma' }, { key: 'turnover', label: 'Aylanma' },
      ], d.topCompanies)),
      card('Eng ko\'p sotilgan mahsulotlar', table([
        { key: 'name', label: 'Mahsulot' }, { key: 'currency', label: 'Valyuta' },
        { key: 'qty', label: 'Soni' }, { key: 'turnover', label: 'Aylanma' },
      ], d.topProducts)));
  }

  root.replaceChildren(header('Hisobotlar'),
    card(null, el('div', { class: 'row' },
      el('label', {}, 'Boshlanish', from), el('label', {}, 'Tugash', to),
      el('button', { class: 'btn primary', onclick: () => load().catch((e) => { body.textContent = e.message; }) }, 'Ko\'rsatish'))),
    body);
  await load();
}
