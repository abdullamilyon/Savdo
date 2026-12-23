// Do'kon xodimlari: ro'yxat, olib tashlash, alohida huquqlar
import { el, toast, confirmDialog } from '../dom.js';
import { header } from './common.js';
import { listCard, formCard, scopePicker } from '../crud.js';
import { STAFF_GRANTABLE } from './co-staff.js';

export async function renderStStaff(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  const list = listCard('Xodimlar', () => ctx.api.get(`/stores/${sid()}/staff`), {
    actionPerm: 'staff.manage',
    actions: (r, reload) => [el('button', { class: 'btn small danger', onclick: async () => {
      if (!(await confirmDialog('Xodim olib tashlansinmi?', 'Olib tashlash'))) return;
      try { await ctx.api.del(`/stores/${sid()}/staff/${r.id}`); reload(); } catch (e) { toast(e.message); }
    } }, 'Olib tashlash')],
  });
  root.replaceChildren(header('Xodimlar'), el('div', { class: 'card' }, picker.node), list,
    formCard('Huquq berish', [
      { name: 'urId', label: 'Xodim ID (user_roles)', type: 'number', required: true },
      { name: 'permission', label: 'Huquq', type: 'select', options: STAFF_GRANTABLE },
    ], { perm: 'staff.manage', send: (b) => ctx.api.post(`/stores/${sid()}/staff/${b.urId}/grants`, { permission: b.permission }) }),
    formCard('Huquqni olib tashlash', [
      { name: 'urId', label: 'Xodim ID (user_roles)', type: 'number', required: true },
      { name: 'permission', label: 'Huquq', type: 'select', options: STAFF_GRANTABLE },
    ], { perm: 'staff.manage', submitLabel: 'Olib tashlash', send: (b) => ctx.api.del(`/stores/${sid()}/staff/${b.urId}/grants/${b.permission}`) }));
}
