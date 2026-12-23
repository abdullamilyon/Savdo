// Super Admin yordamchilari: ruxsatlar to'plami (HELPER_PERMS)
import { el, toast } from '../dom.js';
import { header, card } from './common.js';
import { listCard, formCard, denyUnlessSuperAdmin } from '../crud.js';

export const HELPER_PERMS = ['companies.view', 'companies.edit', 'stores.view', 'stores.add', 'users.manage',
  'orders.view', 'products.manage', 'stats.view', 'message.send', 'reports.export'];

export async function renderSaHelpers(root, ctx) {
  if (denyUnlessSuperAdmin(root)) return;
  const list = listCard('Yordamchilar', () => ctx.api.get('/admin/helpers'), {
  });
  const perms = el('div', { class: 'checks' }, HELPER_PERMS.map((p) => el('label', {}, el('input', { type: 'checkbox', value: p }), p)));
  const add = card('Yangi yordamchi', el('div', { class: 'row' },
    el('label', {}, 'Telegram ID', el('input', { type: 'number', id: 'h-tg' }))), perms,
    el('button', { class: 'btn primary', onclick: async () => {
      const tg = Number(document.getElementById('h-tg').value);
      const chosen = [...perms.querySelectorAll('input:checked')].map((i) => i.value);
      try { await ctx.api.post('/admin/helpers', { telegramId: tg, permissions: chosen }); toast('Qo\'shildi'); list.reload(); } catch (e) { toast(e.message); }
    } }, 'Qo\'shish'));
  const edit = formCard('Yordamchini faollashtirish / o\'chirish', [
    { name: 'userId', label: 'Foydalanuvchi ID', type: 'number', required: true },
    { name: 'isActive', label: 'Faol', type: 'bool', value: true },
  ], { send: (b) => ctx.api.put(`/admin/helpers/${b.userId}`, { isActive: b.isActive }), onDone: () => list.reload() });
  root.replaceChildren(header('Super Admin yordamchilari'), list, add, edit);
}
