// Super Admin: firma va do'kon boshqaruvi, obuna, hudud, do'kon holati, limitlar
import { el, toast, confirmDialog } from '../dom.js';
import { header, card } from './common.js';
import { can, listCard, formCard, dataTable, listOf } from '../crud.js';

export async function renderSaOps(root, ctx) {
  const stores = listCard('Do\'konlar (xarita ro\'yxati)', () => ctx.api.get('/admin/map?kind=store'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'name', label: 'Nomi' }, { key: 'status', label: 'Holat' }, { key: 'company_id', label: 'Firma' }],
    actions: (r, reload) => [
      can('companies.edit') ? el('button', { class: 'btn small', onclick: async () => {
        const next = r.status === 'blocked' ? 'active' : 'blocked';
        if (!(await confirmDialog(`«${r.name}» do'konini ${next === 'blocked' ? 'bloklash' : 'faollashtirish'}?`, 'Tasdiqlash'))) return;
        try { await ctx.api.post(`/admin/stores/${r.id}/status`, { status: next }); toast('Saqlandi'); reload(); } catch (e) { toast(e.message); }
      } }, r.status === 'blocked' ? 'Faollashtirish' : 'Bloklash') : null,
      (r.status === 'pending' && can('super_admin')) ? el('button', { class: 'btn small primary', onclick: async () => {
        try { await ctx.api.post(`/admin/stores/${r.id}/approve`); toast('Tasdiqlandi'); reload(); } catch (e) { toast(e.message); }
      } }, 'Tasdiqlash') : null,
    ],
  });
  const subscription = formCard('Obuna berish', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'planCode', label: 'Tarif kodi', required: true },
    { name: 'days', label: 'Kunlar', type: 'number', required: true },
    { name: 'amount', label: 'Summa', type: 'number', required: true },
    { name: 'paymentRef', label: 'To\'lov havolasi', required: true },
  ], { perm: 'super_admin', submitLabel: 'Obuna berish', confirm: 'Obuna faollashtirilsinmi?', send: (b) => ctx.api.post(`/admin/companies/${b.companyId}/subscription`, { planCode: b.planCode, days: b.days, amount: b.amount, paymentRef: b.paymentRef }) });
  const regions = formCard('Firma hududi', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'regionId', label: 'Hudud ID', type: 'number', required: true },
    { name: 'allowed', label: 'Ruxsat', type: 'bool', value: true },
  ], { perm: 'super_admin', send: (b) => ctx.api.post(`/admin/companies/${b.companyId}/regions`, { regionId: b.regionId, allowed: b.allowed }) });
  const companyStatus = formCard('Firma holati', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'status', label: 'Holat', type: 'select', options: ['active', 'blocked'] },
  ], { perm: 'companies.edit', confirm: 'Firma holati o\'zgartirilsinmi?', send: (b) => ctx.api.post(`/admin/companies/${b.companyId}/status`, { status: b.status }) });
  const ACTIVE = [{ value: '', label: '— o\'zgartirilmaydi' }, { value: 'active', label: 'Faol' }, { value: 'blocked', label: 'Nofaol' }];
  const activeOf = (v) => (v === 'active' ? true : v === 'blocked' ? false : undefined);
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));
  const companies = listCard('Firmalar', () => ctx.api.get('/admin/companies'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'name', label: 'Nomi' }, { key: 'status', label: 'Holat' }, { key: 'phone', label: 'Telefon' }, { key: 'address', label: 'Manzil' }, { key: 'markup_percent', label: 'Ustama %' }],
  });
  const companyCreate = formCard('Yangi firma (Super Admin)', [
    { name: 'name', label: 'Firma nomi', required: true },
    { name: 'ownerTelegramId', label: 'Mas\'ul shaxs Telegram ID', type: 'number', required: true },
    { name: 'regionId', label: 'Hudud ID', type: 'number' },
    { name: 'phone', label: 'Telefon', placeholder: '+998901234567' },
    { name: 'address', label: 'Manzil' },
    { name: 'extraInfo', label: 'Qo\'shimcha ma\'lumot' },
    { name: 'active', label: 'Holat', type: 'select', options: ACTIVE },
  ], { perm: 'companies.edit', build: (v) => clean({ ...v, active: activeOf(v.active) }),
    send: (b) => ctx.api.post('/companies', b), onDone: () => companies.reload() });
  const companyEdit = formCard('Firmani tahrirlash', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'name', label: 'Nomi' },
    { name: 'ownerTelegramId', label: 'Yangi mas\'ul Telegram ID', type: 'number' },
    { name: 'regionId', label: 'Hudud ID', type: 'number' },
    { name: 'phone', label: 'Telefon' },
    { name: 'address', label: 'Manzil' },
    { name: 'extraInfo', label: 'Qo\'shimcha ma\'lumot' },
    { name: 'active', label: 'Holat', type: 'select', options: ACTIVE },
  ], { perm: 'companies.edit', confirm: 'Firma ma\'lumotlari saqlansinmi?',
    build: (v) => clean({ name: v.name, ownerTelegramId: v.ownerTelegramId, regionId: v.regionId, phone: v.phone, address: v.address, extraInfo: v.extraInfo, active: activeOf(v.active), id: v.companyId }),
    send: (b) => { const { id, ...body } = b; return ctx.api.put(`/admin/companies/${id}`, body); }, onDone: () => companies.reload() });
  const companyDelete = formCard('Firmani o\'chirish (yumshoq)', [{ name: 'companyId', label: 'Firma ID', type: 'number', required: true }],
    { perm: 'super_admin', submitLabel: 'O\'chirish', confirm: 'Firma o\'chiriladi (ma\'lumotlar tarixda saqlanadi). Davom etilsinmi?',
      build: (v) => ({ id: v.companyId }), send: (b) => ctx.api.del(`/admin/companies/${b.id}`), onDone: () => companies.reload() });
  const storeCreate = formCard('Yangi do\'kon (Super Admin)', [
    { name: 'companyId', label: 'Firma ID', type: 'number', required: true },
    { name: 'name', label: 'Do\'kon nomi', required: true },
    { name: 'regionId', label: 'Hudud ID', type: 'number', required: true },
    { name: 'phone', label: 'Telefon', placeholder: '+998901234567' },
    { name: 'address', label: 'Manzil' },
    { name: 'extraInfo', label: 'Qo\'shimcha ma\'lumot' },
    { name: 'active', label: 'Holat', type: 'select', options: ACTIVE },
  ], { perm: 'companies.edit', build: (v) => clean({ name: v.name, regionId: v.regionId, phone: v.phone, address: v.address, extraInfo: v.extraInfo, active: activeOf(v.active), companyId: v.companyId }),
    send: (b) => { const { companyId, ...body } = b; return ctx.api.post(`/companies/${companyId}/stores`, body); }, onDone: () => stores.reload() });
  const storeEdit = formCard('Do\'konni tahrirlash', [
    { name: 'storeId', label: 'Do\'kon ID', type: 'number', required: true },
    { name: 'name', label: 'Nomi' },
    { name: 'regionId', label: 'Hudud ID', type: 'number' },
    { name: 'phone', label: 'Telefon' },
    { name: 'address', label: 'Manzil' },
    { name: 'extraInfo', label: 'Qo\'shimcha ma\'lumot' },
    { name: 'active', label: 'Holat', type: 'select', options: ACTIVE },
  ], { perm: 'companies.edit', confirm: 'Do\'kon ma\'lumotlari saqlansinmi?',
    build: (v) => clean({ id: v.storeId, name: v.name, regionId: v.regionId, phone: v.phone, address: v.address, extraInfo: v.extraInfo, active: activeOf(v.active) }),
    send: (b) => { const { id, ...body } = b; return ctx.api.put(`/admin/stores/${id}`, body); }, onDone: () => stores.reload() });
  const storeDelete = formCard('Do\'konni o\'chirish (yumshoq)', [{ name: 'storeId', label: 'Do\'kon ID', type: 'number', required: true }],
    { perm: 'super_admin', submitLabel: 'O\'chirish', confirm: 'Do\'kon o\'chiriladi (tarix saqlanadi). Davom etilsinmi?',
      build: (v) => ({ id: v.storeId }), send: (b) => ctx.api.del(`/admin/stores/${b.id}`), onDone: () => stores.reload() });
  const imageRequests = listCard('Rasm ruxsati so\'rovlari', () => ctx.api.get('/admin/image-permission-requests'), {
    columns: [{ key: 'id', label: 'ID' }, { key: 'company_name', label: 'Firma' }, { key: 'product_name', label: 'Mahsulot' }, { key: 'reason', label: 'Izoh' }, { key: 'status', label: 'Holat' }],
    actions: (r, reload) => (r.status !== 'pending' ? [] : [
      el('button', { class: 'btn small primary', onclick: async () => {
        try { await ctx.api.post(`/admin/image-permission-requests/${r.id}/decision`, { approve: true }); toast('Tasdiqlandi'); reload(); } catch (e) { toast(e.message); }
      } }, 'Tasdiqlash'),
      el('button', { class: 'btn small danger', onclick: async () => {
        if (!(await confirmDialog('So\'rov rad etilsinmi?', 'Rad etish'))) return;
        try { await ctx.api.post(`/admin/image-permission-requests/${r.id}/decision`, { approve: false }); toast('Rad etildi'); reload(); } catch (e) { toast(e.message); }
      } }, 'Rad etish'),
    ]),
  });
  const notifyFlush = el('button', { class: 'btn', onclick: async () => {
    try { const r = await ctx.api.post('/admin/notifications/flush'); toast(`Yuborildi: ${r.sent}, xato: ${r.failed}`); } catch (e) { toast(e.message); }
  } }, 'Telegram xabarlarini yuborish');
  const issueOut = el('div');
  const issuePasswords = formCard('Do\'konga ikki parol berish', [
    { name: 'storeId', label: 'Do\'kon ID', type: 'number', required: true },
  ], { perm: 'super_admin', submitLabel: 'Parollarni yaratish', confirm: 'Yangi ikki parol yaratilsinmi? Eski parollar ishlamaydi.',
    build: (v) => ({ id: v.storeId }),
    send: async (b) => {
      const r = await ctx.api.post(`/admin/stores/${b.id}/passwords/issue`);
      issueOut.replaceChildren(card('Parollar (faqat bir marta ko\'rsatiladi)',
        el('p', { class: 'muted' }, 'Iste\'molchi parolini va kabinet parolini do\'kon egasiga bering. Telegram\'ga yuborilmaydi.'),
        el('div', { class: 'secret' }, `Iste'molchi paroli: ${r.publicCustomer}`),
        el('div', { class: 'secret' }, `Kabinet paroli: ${r.privateCabinet}`)));
    } });
  root.replaceChildren(header('Firma va do\'kon boshqaruvi'), el('div', { class: 'row' }, notifyFlush), issuePasswords, issueOut, imageRequests, companies, companyCreate, companyEdit, companyDelete,
    stores, storeCreate, storeEdit, storeDelete, companyStatus, subscription, regions);
}

export async function renderSaLimits(root, ctx) {
  const data = await ctx.api.get('/admin/limits');
  const cur = data ?? {};
  root.replaceChildren(header('Limitlar'), formCard('Platforma limitlari', [
    { name: 'max_companies', label: 'Firmalar soni (max)', type: 'number', required: true, value: cur.max_companies },
    { name: 'max_stores_per_company', label: 'Firma uchun do\'konlar (max)', type: 'number', required: true, value: cur.max_stores_per_company },
  ], { perm: 'super_admin', confirm: 'Limitlar o\'zgartirilsinmi?', send: (b) => ctx.api.put('/admin/limits', b) }));
  root.append(card('Joriy qiymat', dataTable([cur])));
}
