import { el, table, toast, confirmDialog } from '../dom.js';
import { card, header } from './common.js';
import { can } from '../crud.js';
const NO_ACTION = () => el('span', { class: 'muted' }, '—');

// Firma egasi: do'kon tasdiqlash (parol bir martalik) va mahsulot so'rovlari.
export async function renderCoApprovals(root, ctx) {
  const { companies } = await ctx.api.get('/me/companies');
  const pick = el('select', { onchange: () => load(Number(pick.value)) },
    companies.map((c) => el('option', { value: c.id }, c.name)));
  const body = el('div');

  async function load(companyId) {
    if (!companyId) { body.replaceChildren(el('p', { class: 'muted' }, 'Firma yo\'q')); return; }
    const data = { pendingStores: [], pendingAssortment: [], ...(await ctx.api.get(`/companies/${companyId}/store-approvals`)) };
    const tgId = el('input', { type: 'number', placeholder: 'Do\'kon egasi Telegram ID' });

    const storesTable = table([
      { key: 'name', label: 'Do\'kon' },
      { label: 'Amal', render: (s) => !can('store.approve') ? NO_ACTION() : el('button', { class: 'btn small primary', onclick: async () => {
        const id = Number(tgId.value);
        if (!id) { toast('Do\'kon egasi Telegram ID sini kiriting'); return; }
        if (!(await confirmDialog(`«${s.name}» do'konini tasdiqlash? Do'kon egasiga bir martalik parol ochiladi.`, 'Tasdiqlash'))) return;
        try {
          await ctx.api.post(`/companies/${companyId}/stores/${s.id}/approve`, { storeOwnerTelegramId: id });
          toast('Tasdiqlandi. Do\'kon egasi parolni o\'z ilovasida ko\'radi.');
          await load(companyId);
        } catch (e) { toast(e.message); }
      } }, 'Tasdiqlash') },
    ], data.pendingStores, 'Kutilayotgan do\'kon yo\'q');

    const asrTable = table([
      { key: 'storeName', label: 'Do\'kon' },
      { key: 'productName', label: 'Mahsulot' },
      { label: 'Amal', render: (r) => !can('store.assortment.decide') ? NO_ACTION() : el('div', { class: 'row' },
        el('button', { class: 'btn small primary', onclick: () => decide(companyId, r.id, true) }, 'Qabul'),
        el('button', { class: 'btn small danger', onclick: () => decide(companyId, r.id, false) }, 'Rad')) },
    ], data.pendingAssortment, 'Kutilayotgan so\'rov yo\'q');

    body.replaceChildren(
      card('Do\'kon tasdiqlash', el('label', {}, 'Do\'kon egasi Telegram ID', tgId), storesTable),
      card('Mahsulot so\'rovlari', asrTable));
  }

  async function decide(companyId, requestId, accept) {
    try {
      await ctx.api.post(`/companies/${companyId}/assortment-requests/${requestId}/decision`, { accept });
      toast(accept ? 'Qabul qilindi' : 'Rad etildi');
      await load(companyId);
    } catch (e) { toast(e.message); }
  }

  root.replaceChildren(header('Do\'konlar'), card(null, el('label', {}, 'Firma', pick)), body);
  await load(companies[0]?.id);
}
