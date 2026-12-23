// Super Admin xabar yuborish (§28): qabul qiluvchilar sonini oldindan ko'rish, tasdiqlab yuborish, tarix
import { el, toast, confirmDialog } from '../dom.js';
import { header, card } from './common.js';
import { listCard } from '../crud.js';

const AUDIENCES = ['all_users', 'all_companies', 'all_stores', 'companies', 'stores', 'users', 'helpers'];

export async function renderSaBroadcast(root, ctx) {
  const type = el('select', {}, AUDIENCES.map((a) => el('option', { value: a }, a)));
  const ids = el('input', { placeholder: 'ID lar (vergul bilan), faqat companies/stores/users uchun' });
  const kind = el('select', {}, ['text', 'image', 'important', 'promo', 'technical'].map((k) => el('option', { value: k }, k)));
  const title = el('input', { placeholder: 'Sarlavha (ixtiyoriy)' });
  const body = el('textarea', { rows: '4', placeholder: 'Matn' });
  const image = el('input', { placeholder: 'Rasm URL (https, faqat image turi)' });
  const out = el('div', { class: 'muted' });
  let pending = null;

  function audience() {
    const t = type.value;
    const list = ids.value.split(/[,\s]+/).filter(Boolean).map(Number);
    if (t === 'companies') return { type: t, ids: list };
    if (t === 'stores') return { type: t, ids: list };
    if (t === 'users') return { type: t, telegramIds: list };
    return { type: t };
  }

  const preview = async () => {
    const r = await ctx.api.post('/admin/broadcasts/preview', { audience: audience() });
    pending = audience();
    out.textContent = `Qabul qiluvchilar: ${r.count}`;
    return r.count;
  };

  const send = el('button', { class: 'btn primary', onclick: async () => {
    try {
      if (!pending) await preview();
      const count = (await ctx.api.post('/admin/broadcasts/preview', { audience: audience() })).count;
      if (!(await confirmDialog(`${count} ta qabul qiluvchiga xabar yuborilsinmi?`, 'Yuborish'))) return;
      const created = await ctx.api.post('/admin/broadcasts', { kind: kind.value, title: title.value || undefined, body: body.value, imageUrl: image.value || undefined, audience: audience() });
      await ctx.api.post(`/admin/broadcasts/${created.id}/send`);
      toast('Navbatga qo\'yildi');
      history.reload();
    } catch (e) { toast(e.message); }
  } }, 'Yuborish');

  const history = listCard('Yuborilgan xabarlar', () => ctx.api.get('/admin/broadcasts'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'kind', label: 'Tur' }, { key: 'title', label: 'Sarlavha' },
      { key: 'recipient_count', label: 'Soni' }, { key: 'sent', label: 'Yuborildi' }, { key: 'failed', label: 'Xato' }, { key: 'read', label: 'O\'qildi' }, { key: 'status', label: 'Holat' }],
  });

  root.replaceChildren(header('Xabar yuborish'),
    card('Yangi xabar', el('div', { class: 'row' },
      el('label', {}, 'Qabul qiluvchilar', type), el('label', {}, 'ID lar', ids)),
      el('div', { class: 'row', style: 'margin-top:8px' }, el('label', {}, 'Tur', kind), el('label', {}, 'Sarlavha', title)),
      el('label', { style: 'margin-top:8px' }, 'Matn', body), el('label', { style: 'margin-top:8px' }, 'Rasm', image),
      el('div', { class: 'row', style: 'margin-top:10px' }, el('button', { class: 'btn', onclick: () => preview().catch((e) => toast(e.message)) }, 'Hisoblash'), send, out)),
    history);
}
