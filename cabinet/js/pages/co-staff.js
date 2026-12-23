// Firma xodimlari: qo'shish (manager/assistant), olib tashlash, alohida huquqlar (grants)
import { el, toast, confirmDialog } from '../dom.js';
import { header, card } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';

export const STAFF_GRANTABLE = ['order.view', 'order.accept', 'order.reject', 'order.status.change',
  'product.view', 'product.edit', 'product.price.update', 'inventory.manage', 'report.view', 'staff.manage',
  'delivery.handle', 'delivery.manage'];

export async function renderCoStaff(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const cid = () => Number(picker.select.value);
  const list = listCard('Xodimlar', () => ctx.api.get(`/companies/${cid()}/staff`), {
    actionPerm: 'staff.manage',
    actions: (r, reload) => [el('button', { class: 'btn small danger', onclick: async () => {
      if (!(await confirmDialog('Xodim olib tashlansinmi?', 'Olib tashlash'))) return;
      try { await ctx.api.del(`/companies/${cid()}/staff/${r.user_role_id ?? r.urId ?? r.id}`); reload(); } catch (e) { toast(e.message); }
    } }, 'Olib tashlash')],
  });
  const grants = formCard('Huquq berish / olib tashlash', [
    { name: 'urId', label: 'Xodim user_roles ID', type: 'number', required: true },
    { name: 'scope', label: 'Doira', type: 'select', options: ['company', 'store'] },
    { name: 'scopeId', label: 'Do\'kon ID (store bo\'lsa)', type: 'number' },
    { name: 'permission', label: 'Huquq', type: 'select', options: STAFF_GRANTABLE },
  ], {
      perm: 'staff.manage',
    submitLabel: 'Berish',
    send: (b) => {
      const base = b.scope === 'store' && b.scopeId ? `/stores/${b.scopeId}/staff/${b.urId}/grants` : `/companies/${cid()}/staff/${b.urId}/grants`;
      return ctx.api.post(base, { permission: b.permission });
    },
  });
  root.replaceChildren(header('Xodimlar'), el('div', { class: 'card' }, picker.node), list,
    formCard('Xodim qo\'shish', [
      { name: 'telegramId', label: 'Telegram ID', type: 'number', required: true },
      { name: 'roleCode', label: 'Rol', type: 'select', options: ['manager', 'assistant'] },
      { name: 'storeId', label: 'Do\'kon ID (ixtiyoriy)', type: 'number' },
    ], { perm: 'staff.manage', send: (b) => ctx.api.post(`/companies/${cid()}/staff`, b.storeId ? b : { telegramId: b.telegramId, roleCode: b.roleCode }) }),
    grants);
  void card;
}
