// Do'kon sozlamalari: nom, minimal summa, lokatsiya, aloqa, yetkazib berish, xizmat tumanlari
import { el } from '../dom.js';
import { header } from './common.js';
import { formCard, scopePicker } from '../crud.js';

export async function renderStSettings(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const sid = () => Number(picker.select.value);
  root.replaceChildren(header('Do\'kon sozlamalari'), el('div', { class: 'card' }, picker.node),
    formCard('Nom va minimal buyurtma', [
      { name: 'name', label: 'Nomi (2+ belgi)' },
      { name: 'minOrderAmount', label: 'Minimal buyurtma summasi', type: 'number' },
    ], { perm: 'store.manage', build: (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== '')),
      send: (b) => ctx.api.put(`/stores/${sid()}/settings`, b) }),
    formCard('Lokatsiya', [
      { name: 'lat', label: 'Kenglik', type: 'number', required: true, step: 'any' },
      { name: 'lng', label: 'Uzunlik', type: 'number', required: true, step: 'any' },
    ], { perm: 'store.manage', send: (b) => ctx.api.put(`/stores/${sid()}/location`, b) }),
    formCard('Aloqa va turi', [
      { name: 'phone', label: 'Telefon' },
      { name: 'address', label: 'Manzil' },
      { name: 'storeType', label: 'Turi', type: 'select', options: ['', 'oziq_ovqat', 'kiyim', 'qurilish', 'boshqa'] },
    ], { perm: 'store.manage', build: (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x)), send: (b) => ctx.api.put(`/stores/${sid()}/contact`, b) }),
    formCard('Yetkazib berish', [
      { name: 'deliveryEnabled', label: 'Yetkazib berish', type: 'bool', value: true },
      { name: 'pickupEnabled', label: 'Olib ketish', type: 'bool', value: true },
      { name: 'fee', label: 'Narx', type: 'number' },
      { name: 'etaMinutes', label: 'Muddat (daqiqa, 5–1440)', type: 'number' },
      { name: 'freeThreshold', label: 'Bepul yetkazish chegarasi', type: 'number' },
    ], { perm: 'store.manage', build: (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== '')),
      send: (b) => ctx.api.put(`/stores/${sid()}/delivery`, b) }),
    formCard('Xizmat tumanlari (to\'liq ro\'yxat almashadi)', [
      { name: 'districtIds', label: 'Tuman ID lari (vergul bilan)', type: 'ids', required: true },
    ], { perm: 'store.manage', send: (b) => ctx.api.put(`/stores/${sid()}/districts`, { districtIds: b.districtIds }) }));
}
