// Super Admin CRM paneli (audit §3.1): ulanishlar, navbat (failed -> qayta urinish), mahsulot takliflari, qo'lda poll.
// Kredensiallar javobda yo'q (backend). Hamma amal faqat Super Admin uchun.
import { el, toast } from '../dom.js';
import { header } from './common.js';
import { listCard } from '../crud.js';
import { SUPER_ADMIN_ONLY } from '../nav.js';

export async function renderSaCrm(root, ctx) {
  const status = el('select', {}, ['', 'queued', 'running', 'done', 'failed'].map((s) => el('option', { value: s }, s || 'Hammasi')));

  const conns = listCard('Ulanishlar', () => ctx.api.get('/admin/crm/connections'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'crm_type', label: 'CRM' }, { key: 'company_id', label: 'Firma' },
      { key: 'store_id', label: 'Do\'kon' }, { key: 'status', label: 'Holat' }, { key: 'last_sync_at', label: 'Oxirgi sinx.' },
      { key: 'last_error_code', label: 'Xato' }],
  });

  const jobs = listCard('Navbat', () => ctx.api.get(`/admin/crm/jobs${status.value ? `?status=${status.value}` : ''}`), {
    actionPerm: SUPER_ADMIN_ONLY,
    columns: [{ key: 'id', label: 'ID' }, { key: 'connection_id', label: 'Ulanish' }, { key: 'op', label: 'Amal' },
      { key: 'status', label: 'Holat' }, { key: 'attempts', label: 'Urinish' }, { key: 'last_error', label: 'Xato' }],
    actions: (r, reload) => (r.status === 'failed' ? [el('button', { class: 'btn small', onclick: async () => {
      try { await ctx.api.post(`/admin/crm/jobs/${r.id}/retry`); toast('Qayta navbatga qo\'yildi'); reload(); } catch (e) { toast(e.message); }
    } }, 'Qayta urinish')] : []),
  });

  async function decide(id, approve, reload) {
    try {
      await ctx.api.post(`/admin/crm/proposals/${id}/decide`, { approve });
      toast(approve ? 'Tasdiqlandi' : 'Rad etildi');
      reload();
    } catch (e) { toast(e.message); }
  }
  const props = listCard('Mahsulot takliflari', () => ctx.api.get('/admin/crm/proposals'), {
    actionPerm: SUPER_ADMIN_ONLY,
    columns: [{ key: 'id', label: 'ID' }, { key: 'connection_id', label: 'Ulanish' }, { key: 'external_id', label: 'Tashqi ID' },
      { key: 'name', label: 'Nomi' }, { key: 'created_at', label: 'Vaqt' }],
    actions: (r, reload) => [
      el('button', { class: 'btn small primary', onclick: () => decide(r.id, true, reload) }, 'Tasdiqlash'),
      el('button', { class: 'btn small danger', onclick: () => decide(r.id, false, reload) }, 'Rad'),
    ],
  });

  const poll = el('button', { class: 'btn', onclick: async () => {
    try { const r = await ctx.api.post('/admin/crm/poll'); toast(`Rejalashtirildi: ${r.created}`); jobs.reload(); } catch (e) { toast(e.message); }
  } }, 'Pollni boshlash');

  root.replaceChildren(header('CRM'), conns,
    el('div', { class: 'card' }, el('label', {}, 'Holat', status), el('button', { class: 'btn', onclick: () => jobs.reload() }, 'Yangilash'), poll),
    jobs, props);
}
