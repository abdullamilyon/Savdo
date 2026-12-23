// Super Admin: foydalanuvchilar, holat, rol berish/olib tashlash, sessiyalarni yopish
import { el, toast, confirmDialog } from '../dom.js';
import { header, card } from './common.js';
import { can, listCard, formCard } from '../crud.js';

export async function renderSaUsers(root, ctx) {
  const q = el('input', { placeholder: 'Qidirish (ism yoki Telegram ID)' });
  const list = listCard('Foydalanuvchilar', () => ctx.api.get(`/admin/users${q.value ? `?q=${encodeURIComponent(q.value)}` : ''}`), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'full_name', label: 'Ism' }, { key: 'telegram_id', label: 'Telegram' }, { key: 'status', label: 'Holat' }],
    actionPerm: 'users.manage',
    actions: (r, reload) => [
      el('button', { class: 'btn small', onclick: async () => {
        const next = r.status === 'blocked' ? 'active' : 'blocked';
        if (!(await confirmDialog(`Foydalanuvchi holati: ${next}?`, 'Tasdiqlash'))) return;
        try { await ctx.api.post(`/admin/users/${r.id}/status`, { status: next }); reload(); } catch (e) { toast(e.message); }
      } }, r.status === 'blocked' ? 'Faollashtirish' : 'Bloklash'),
      can('super_admin') ? el('button', { class: 'btn small', onclick: async () => {
        try { await ctx.api.post(`/admin/users/${r.id}/sessions/revoke-all`); toast('Sessiyalar yopildi'); } catch (e) { toast(e.message); }
      } }, 'Sessiyalar') : null,
    ],
  });
  root.replaceChildren(header('Foydalanuvchilar'),
    card(null, el('div', { class: 'row' }, q, el('button', { class: 'btn', onclick: () => list.reload() }, 'Qidirish'))),
    list,
    formCard('Rol berish', [
      { name: 'userId', label: 'Foydalanuvchi ID', type: 'number', required: true },
      { name: 'roleCode', label: 'Rol', type: 'select', options: ['company_owner', 'store_owner', 'manager', 'assistant', 'customer'] },
      { name: 'scopeType', label: 'Doira', type: 'select', options: ['global', 'company', 'store', 'region'] },
      { name: 'scopeId', label: 'Doira ID (global bo\'lmasa)', type: 'number' },
    ], { perm: 'users.manage', send: (b) => ctx.api.post(`/admin/users/${b.userId}/roles`, { roleCode: b.roleCode, scopeType: b.scopeType, ...(b.scopeId ? { scopeId: b.scopeId } : {}) }) }),
    formCard('Rolni olib tashlash', [
      { name: 'userRoleId', label: 'user_roles ID', type: 'number', required: true },
    ], { perm: 'users.manage', submitLabel: 'Olib tashlash', confirm: 'Rol olib tashlansinmi?', send: (b) => ctx.api.del(`/admin/user-roles/${b.userRoleId}`) }),
  );
}
