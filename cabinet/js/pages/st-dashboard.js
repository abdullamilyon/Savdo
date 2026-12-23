// Do'kon: umumiy ko'rsatkichlar
import { el } from '../dom.js';
import { header, card, stats } from './common.js';
import { scopePicker } from '../crud.js';
const LABELS = { orders_today: 'Bugungi buyurtma', orders_new: 'Yangi buyurtma', paid_today: 'Bugun to\'langan', out_of_stock: 'Tugagan mahsulot', districts: 'Xizmat tumanlari' };
export async function renderStDashboard(root, ctx) {
  const picker = await scopePicker(() => ctx.api.get('/me/stores'), 'name', () => {}, 'Do\'kon');
  const out = el('div');
  const load = async () => {
    const s = await ctx.api.get(`/stores/${Number(picker.select.value)}/summary`);
    out.replaceChildren(card('Ko\'rsatkichlar', stats(s, LABELS)));
  };
  picker.select.onchange = () => load().catch((e) => { out.textContent = e.message; });
  root.replaceChildren(header('Do\'kon'), el('div', { class: 'card' }, picker.node), out);
  if (picker.rows.length) await load();
}
