// Super Admin xaritasi (§27): filtrlangan ro'yxat (xarita chizmasi keyingi bosqich)
import { el } from '../dom.js';
import { header, card } from './common.js';
import { listCard } from '../crud.js';

export async function renderSaMap(root, ctx) {
  const kind = el('select', {}, [['', 'Hammasi'], ['company', 'Firmalar'], ['store', 'Do\'konlar']].map(([v, l]) => el('option', { value: v }, l)));
  const status = el('select', {}, ['', 'active', 'pending', 'blocked', 'rejected'].map((v) => el('option', { value: v }, v || 'Holat: hammasi')));
  const region = el('input', { type: 'number', placeholder: 'Hudud ID' });
  const district = el('input', { type: 'number', placeholder: 'Tuman ID' });
  const q = el('input', { placeholder: 'Qidirish' });
  const qs = () => {
    const p = new URLSearchParams();
    if (kind.value) p.set('kind', kind.value);
    if (status.value) p.set('status', status.value);
    if (region.value) p.set('region', region.value);
    if (district.value) p.set('district', district.value);
    if (q.value) p.set('q', q.value);
    return p.toString() ? `?${p}` : '';
  };
  const list = listCard('Natijalar', () => ctx.api.get(`/admin/map${qs()}`), {
    columns: [{ key: 'kind', label: 'Tur' }, { key: 'id', label: 'ID' }, { key: 'name', label: 'Nomi' }, { key: 'status', label: 'Holat' },
      { key: 'phone', label: 'Telefon' }, { key: 'address', label: 'Manzil' }, { key: 'hasLocation', label: 'Lokatsiya' }],
  });
  root.replaceChildren(header('Xarita'),
    card(null, el('div', { class: 'row' }, el('label', {}, 'Tur', kind), el('label', {}, 'Holat', status),
      el('label', {}, 'Hudud', region), el('label', {}, 'Tuman', district), el('label', {}, 'Qidiruv', q),
      el('button', { class: 'btn primary', onclick: () => list.reload() }, 'Qo\'llash'))),
    list);
}
