// Firma: nom, lokatsiya va aloqa (company.manage)
import { header } from './common.js';
import { formCard } from '../crud.js';
import { scopePicker } from '../crud.js';
import { el } from '../dom.js';

export async function renderCoCompany(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/companies'), 'name', () => {}, 'Firma');
  const companyId = () => Number(picker.select.value);
  root.replaceChildren(header('Firma sozlamalari'), el('div', { class: 'card' }, picker.node),
    formCard('Nomini o\'zgartirish', [{ name: 'name', label: 'Yangi nom (2+ belgi)', required: true }],
      { perm: 'company.manage', send: (b) => ctx.api.put(`/companies/${companyId()}`, b) }),
    formCard('Lokatsiya va aloqa', [
      { name: 'lat', label: 'Kenglik (lat)', type: 'number', required: true, step: 'any' },
      { name: 'lng', label: 'Uzunlik (lng)', type: 'number', required: true, step: 'any' },
      { name: 'phone', label: 'Telefon' },
      { name: 'address', label: 'Manzil' },
    ], { perm: 'company.manage', send: (b) => ctx.api.put(`/companies/${companyId()}/location`, b) }));
}
