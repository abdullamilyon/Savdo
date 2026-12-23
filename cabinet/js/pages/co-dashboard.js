import { el, table } from '../dom.js';
import { card, header, stats } from './common.js';
const LABELS = { products_visible: 'Ko\'rinadigan mahsulot', orders_today: 'Bugungi buyurtma', orders_new: 'Yangi buyurtma', stores_active: 'Faol do\'kon', discounts_active: 'Faol chegirma' };
export async function renderCoDashboard(root, ctx) {
  const { companies } = await ctx.api.get('/me/companies');
  const sections = [];
  for (const c of companies) {
    const s = await ctx.api.get(`/companies/${c.id}/summary`);
    sections.push(card(c.name, stats(s, LABELS)));
  }
  root.replaceChildren(header('Firmam'),
    companies.length ? sections : card(null, table([], [], 'Firma biriktirilmagan')));
}
