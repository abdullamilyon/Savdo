// Super Admin audit jurnali (faqat o'qish, sahifalash)
import { el } from '../dom.js';
import { header } from './common.js';
import { pagedCard, denyUnlessSuperAdmin } from '../crud.js';

export async function renderSaAudit(root, ctx) {
  if (denyUnlessSuperAdmin(root)) return;
  root.replaceChildren(header('Audit jurnali'),
    pagedCard('Yozuvlar', (before) => ctx.api.get(`/admin/audit?limit=20${before ? `&before=${before}` : ''}`),
      [{ key: 'id', label: 'ID' }, { key: 'created_at', label: 'Vaqt' }, { key: 'action', label: 'Amal' },
        { key: 'object_type', label: 'Obyekt' }, { key: 'object_id', label: 'ID' }, { key: 'success', label: 'Natija' }]));
  void el;
}
