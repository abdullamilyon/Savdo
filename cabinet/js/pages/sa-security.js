// Super Admin xavfsizlik: favqulodda bloklash, ogohlantirishlar, sessiyalar, qurilmalar (MFA talab qiladi)
import { el, toast, confirmDialog } from '../dom.js';
import { header, card } from './common.js';
import { listCard, formCard, listOf, denyUnlessSuperAdmin } from '../crud.js';

export async function renderSaSecurity(root, ctx) {
  if (denyUnlessSuperAdmin(root)) return;
  const status = await ctx.api.get('/admin/security/status');
  root.replaceChildren(header('Xavfsizlik'),
    card('Holat', el('pre', { class: 'muted', style: 'white-space:pre-wrap' }, JSON.stringify(status, null, 2))),
    formCard('Favqulodda bloklash', [
      { name: 'enabled', label: 'Yoqish', type: 'bool', value: false },
      { name: 'reason', label: 'Sabab (kamida 5 belgi)', required: true },
    ], { submitLabel: 'Qo\'llash', confirm: 'Favqulodda rejim o\'zgartirilsinmi? Oddiy foydalanuvchilar cheklanishi mumkin.',
      send: (b) => ctx.api.post('/admin/emergency-lock', b) }),
    listCard('Ogohlantirishlar', () => ctx.api.get('/admin/alerts?open=1'), {
      actions: (r, reload) => [el('button', { class: 'btn small', onclick: async () => {
        try { await ctx.api.post(`/admin/alerts/${r.id}/ack`); toast('Tasdiqlandi'); reload(); } catch (e) { toast(e.message); }
      } }, 'Ko\'rildi')],
    }),
    listCard('Faol sessiyalar', () => ctx.api.get('/admin/sessions'), {
      actions: (r, reload) => [el('button', { class: 'btn small danger', onclick: async () => {
        if (!(await confirmDialog('Sessiya yopilsinmi?', 'Yopish'))) return;
        try { await ctx.api.post(`/admin/sessions/${r.id}/revoke`); reload(); } catch (e) { toast(e.message); }
      } }, 'Yopish')],
    }),
    listCard('Qurilmalar', () => ctx.api.get('/admin/devices'), {
      actions: (r, reload) => [
        el('button', { class: 'btn small', onclick: async () => { try { await ctx.api.post(`/admin/devices/${r.id}/approve`); reload(); } catch (e) { toast(e.message); } } }, 'Tasdiqlash'),
        el('button', { class: 'btn small danger', onclick: async () => { try { await ctx.api.post(`/admin/devices/${r.id}/revoke`); reload(); } catch (e) { toast(e.message); } } }, 'Bekor'),
      ],
    }),
  );
  void listOf;
}
