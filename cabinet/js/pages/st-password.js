import { el, toast, confirmDialog } from '../dom.js';
import { card, header } from './common.js';

// Do'kon egasi: tasdiqlangan do'kon parolini BIR MARTA ko'rsatadi. Qayta ko'rsatilmaydi.
export async function renderStPassword(root, ctx) {
  const { stores } = await ctx.api.get('/me/stores');
  const out = el('div');
  root.replaceChildren(header('Do\'kon paroli'),
    card(null, el('p', { class: 'muted' },
      'Parol faqat bir marta ko\'rsatiladi. Yozib oling yoki xavfsiz joyga saqlang. ' +
      'Yo\'qolsa, firma egasidan yangi parol so\'rang.'),
    stores.map((s) => el('button', { class: 'btn', onclick: async () => {
      if (!(await confirmDialog(`«${s.name}» paroli ko'rsatilsinmi? Bu faqat bir marta.`, 'Ko\'rsatish'))) return;
      try {
        const { password } = await ctx.api.post(`/stores/${s.id}/password/reveal`);
        out.replaceChildren(card(`«${s.name}» paroli`, el('div', { class: 'secret' }, password)));
      } catch (e) { toast(e.message); }
    } }, s.name))),
    out);
}
