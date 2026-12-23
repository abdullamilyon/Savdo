import { el, table, statusBadge, confirmDialog, toast } from '../dom.js';
import { can } from '../crud.js';
import { card, header } from './common.js';
export async function renderSaCompanies(root, ctx) {
  const filter = el('select', { onchange: () => load(filter.value) },
    ['', 'pending', 'active', 'blocked'].map((v) => el('option', { value: v }, v || 'Barchasi')));
  const body = el('div');
  async function load(status = '') {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    const companies = (await ctx.api.get(`/admin/companies${q}`))?.companies ?? [];
    body.replaceChildren(table([
      { key: 'id', label: 'ID' },
      { key: 'name', label: 'Nomi' },
      { label: 'Holat', render: (r) => statusBadge(r.status) },
      { label: 'Amal', render: (r) => actions(r) },
    ], companies, 'Firma yo\'q'));
  }
  function actions(r) {
    const next = r.status === 'blocked' ? 'active' : 'blocked';
    const label = next === 'blocked' ? 'Bloklash' : 'Faollashtirish';
    if (!can('companies.edit')) return null;
    return el('button', {
      class: `btn small ${next === 'blocked' ? 'danger' : ''}`,
      onclick: async () => {
        if (!(await confirmDialog(`«${r.name}» firmasi: ${label.toLowerCase()}?`, label))) return;
        try {
          await ctx.api.post(`/admin/companies/${r.id}/status`, { status: next });
          toast('Saqlandi');
          load(filter.value);
        } catch (e) { toast(e.message); }
      },
    }, label);
  }
  root.replaceChildren(header('Firmalar'), card(null, el('label', {}, 'Holat', filter)), body);
  await load('');
}
