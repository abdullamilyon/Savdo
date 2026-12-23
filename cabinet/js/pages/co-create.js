// Yangi firma yaratish (company.create ruxsati bor foydalanuvchi). Firma pending bo'ladi; super admin tasdiqlaydi.
import { header } from './common.js';
import { formCard } from '../crud.js';

export async function renderCoCreate(root, ctx) {
  const create = formCard('Yangi firma', [
    { name: 'name', label: 'Firma nomi', required: true },
    { name: 'regionId', label: 'Hudud ID', type: 'number' },
    { name: 'phone', label: 'Telefon', placeholder: '+998901234567' },
    { name: 'address', label: 'Manzil' },
    { name: 'extraInfo', label: 'Qo\'shimcha ma\'lumot' },
  ], {
    perm: 'company.create', submitLabel: 'Yaratish',
    confirm: 'Firma yaratilsinmi? Super admin tasdiqlaguncha faol bo\'lmaydi.',
    build: (v) => ({ name: v.name, regionId: v.regionId || undefined, phone: v.phone || undefined, address: v.address || undefined, extraInfo: v.extraInfo || undefined }),
    send: (b) => ctx.api.post('/companies', b),
  });
  root.replaceChildren(header('Yangi firma'), create);
}
