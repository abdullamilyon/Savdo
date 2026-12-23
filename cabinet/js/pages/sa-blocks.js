// Super Admin taqiqlari (super_admin_blocks): bloklash va ochish
import { header } from './common.js';
import { formCard, listCard, denyUnlessSuperAdmin } from '../crud.js';
import { el, toast, confirmDialog } from '../dom.js';

export async function renderSaBlocks(root, ctx) {
  if (denyUnlessSuperAdmin(root)) return;
  const list = listCard('Faol taqiqlar', () => ctx.api.get('/admin/super-admin-blocks'), {
    actions: (r, reload) => [el('button', { class: 'btn small', onclick: async () => {
      if (!(await confirmDialog('Taqiq ochilsinmi?', 'Ochish'))) return;
      try { await ctx.api.del(`/admin/super-admin-blocks/${r.id}`); reload(); } catch (e) { toast(e.message); }
    } }, 'Ochish')],
  });
  root.replaceChildren(header('Taqiqlar'), list,
    formCard('Taqiq qo\'yish', [
      { name: 'targetType', label: 'Obyekt turi', type: 'select', options: ['company', 'product', 'category', 'store', 'region', 'district', 'service', 'store_product'] },
      { name: 'targetId', label: 'Obyekt ID', type: 'number', required: true },
      { name: 'companyId', label: 'Firma ID (ixtiyoriy)', type: 'number' },
      { name: 'storeId', label: 'Do\'kon ID (ixtiyoriy)', type: 'number' },
      { name: 'reason', label: 'Sabab' },
    ], { confirm: 'Taqiq qo\'yilsinmi?', send: (b) => ctx.api.post('/admin/super-admin-blocks', Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined))) }));
}
