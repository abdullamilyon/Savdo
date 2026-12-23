import { el } from '../dom.js';
import { card, header, stats } from './common.js';
const LABELS = {
  companies_active: 'Faol firmalar', companies_pending: 'Kutilayotgan firmalar',
  stores_active: 'Faol do\'konlar', users_active: 'Faol foydalanuvchilar',
};
export async function renderSaDashboard(root, ctx) {
  const s = await ctx.api.get('/admin/stats');
  const numbers = Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === 'number'));
  root.replaceChildren(header('Bosh sahifa'),
    card('Umumiy ko\'rsatkichlar', stats(numbers, LABELS)));
}
