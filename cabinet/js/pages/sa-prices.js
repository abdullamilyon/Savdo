// Super Admin: ustama foizi (20% standart), firma narxlari va narx o'zgarishi tarixi (spec §3, §5, §8).
import { el, toast } from '../dom.js';
import { header, card } from './common.js';
import { listCard, formCard, dataTable, listOf } from '../crud.js';

const KIND = { base: 'Baza narx', markup: 'Ustama %', consumer_override: 'Do\'kon narxi', consumer_override_clear: 'Do\'kon narxi bekor' };

export async function renderSaPrices(root, ctx) {
  const companies = listCard('Firmalar ustama foizi', () => ctx.api.get('/admin/companies'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'name', label: 'Firma' }, { key: 'markup_percent', label: 'Ustama %' }],
  });

  const markup = formCard('Ustama foizini o\'zgartirish', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'markupPercent', label: 'Ustama foizi (0–500)', type: 'number', required: true, value: 20, step: '0.01' },
  ], {
    perm: 'companies.edit',
    confirm: (v) => `Firma #${v.companyId} uchun ustama ${v.markupPercent}% qilinsinmi? Iste'molchi narxlari darhol qayta hisoblanadi. Do'konlar qo'lda kiritgan narxlar o'zgarmaydi.`,
    build: (v) => ({ id: v.companyId, body: { markupPercent: v.markupPercent } }),
    send: (b) => ctx.api.put(`/admin/companies/${b.id}/markup`, b.body),
    onDone: () => companies.reload(),
  });

  const historyBody = el('div');
  const historyInput = el('input', { type: 'number', placeholder: 'Firma ID' });
  const showHistory = async () => {
    const id = Number(historyInput.value);
    if (!id) { toast('Firma ID kiriting'); return; }
    try {
      const rows = listOf(await ctx.api.get(`/admin/price-history?companyId=${id}`));
      const view = rows.map((r) => ({
        vaqt: new Date(r.created_at).toLocaleString('uz-UZ'),
        tur: KIND[r.kind] ?? r.kind,
        'eski qiymat': r.old_value ?? '—',
        'yangi qiymat': r.new_value ?? '—',
        'kim (user ID)': r.actor_id ?? '—',
        'variant / do\'kon': [r.variant_id && `variant ${r.variant_id}`, r.store_id && `do'kon ${r.store_id}`].filter(Boolean).join(', ') || '—',
      }));
      historyBody.replaceChildren(dataTable(view, null, 'Tarix bo\'sh'));
    } catch (e) { toast(e.message); }
  };
  const history = card('Narx o\'zgarishi tarixi', el('div', { class: 'row' },
    historyInput, el('button', { class: 'btn primary', onclick: showHistory }, 'Ko\'rsatish')), historyBody);

  const note = el('p', { class: 'muted' },
    'Iste\'molchi narxi = baza narx + baza × ustama / 100. Chegirma undan keyin qo\'llanadi. Do\'kon qo\'lda belgilagan narx ustamadan ustun turadi.');

  root.replaceChildren(header('Narxlar boshqaruvi'), note, companies, markup, history);
}
