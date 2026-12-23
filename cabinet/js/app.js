// Kirish nuqtasi: Telegram initData -> token -> ruxsatlar -> menyu -> sahifa.
import { createApi, ApiError } from './api.js';
import { el, toast } from './dom.js';
import { buildNav, firstPage, NAV, permCheckFor } from './nav.js';
import { setPermCheck } from './crud.js';
import { renderSaDashboard } from './pages/sa-dashboard.js';
import { renderSaCompanies } from './pages/sa-companies.js';
import { renderSaRoles } from './pages/sa-roles.js';
import { renderSaOps, renderSaLimits } from './pages/sa-ops.js';
import { renderSaSecurity } from './pages/sa-security.js';
import { renderSaAudit } from './pages/sa-audit.js';
import { renderSaCrm } from './pages/sa-crm.js';
import { renderSaUsers } from './pages/sa-users.js';
import { renderSaHelpers } from './pages/sa-helpers.js';
import { renderSaCatalog } from './pages/sa-catalog.js';
import { renderSaBlocks } from './pages/sa-blocks.js';
import { renderSaBroadcast } from './pages/sa-broadcast.js';
import { renderSaMap } from './pages/sa-map.js';
import { renderSaReports } from './pages/sa-reports.js';
import { renderSaPrices } from './pages/sa-prices.js';
import { renderCoDashboard } from './pages/co-dashboard.js';
import { renderCoApprovals } from './pages/co-approvals.js';
import { renderCoReports } from './pages/co-reports.js';
import { renderCoCompany } from './pages/co-company.js';
import { renderCoProducts } from './pages/co-products.js';
import { renderCoCreate } from './pages/co-create.js';
import { renderCoDiscounts } from './pages/co-discounts.js';
import { renderCoOrders } from './pages/co-orders.js';
import { renderCoStaff } from './pages/co-staff.js';
import { renderCoFinance } from './pages/co-finance.js';
import { renderStDashboard } from './pages/st-dashboard.js';
import { renderStOrders } from './pages/st-orders.js';
import { renderStSettings } from './pages/st-settings.js';
import { renderStInventory } from './pages/st-inventory.js';
import { renderStPrices } from './pages/st-prices.js';
import { renderStPayments } from './pages/st-payments.js';
import { renderStDelivery } from './pages/st-delivery.js';
import { renderStFinance } from './pages/st-finance.js';
import { renderStStaff } from './pages/st-staff.js';
import { renderStReports } from './pages/st-reports.js';
import { renderStPassword } from './pages/st-password.js';

const PAGES = {
  'sa-dashboard': renderSaDashboard, 'sa-companies': renderSaCompanies, 'sa-ops': renderSaOps, 'sa-prices': renderSaPrices,
  'sa-users': renderSaUsers, 'sa-catalog': renderSaCatalog, 'sa-map': renderSaMap,
  'sa-broadcast': renderSaBroadcast, 'sa-blocks': renderSaBlocks, 'sa-helpers': renderSaHelpers,
  'sa-roles': renderSaRoles, 'sa-limits': renderSaLimits, 'sa-reports': renderSaReports,
  'sa-security': renderSaSecurity, 'sa-audit': renderSaAudit, 'sa-crm': renderSaCrm,
  'co-dashboard': renderCoDashboard, 'co-company': renderCoCompany, 'co-approvals': renderCoApprovals,
  'co-products': renderCoProducts, 'co-create': renderCoCreate, 'co-discounts': renderCoDiscounts, 'co-orders': renderCoOrders,
  'co-staff': renderCoStaff, 'co-finance': renderCoFinance, 'co-reports': renderCoReports,
  'st-dashboard': renderStDashboard, 'st-orders': renderStOrders, 'st-settings': renderStSettings,
  'st-inventory': renderStInventory, 'st-prices': renderStPrices, 'st-payments': renderStPayments, 'st-delivery': renderStDelivery,
  'st-finance': renderStFinance, 'st-staff': renderStStaff, 'st-reports': renderStReports,
  'st-password': renderStPassword,
};
const TITLES = Object.fromEntries(NAV.map((i) => [i.page, i.label.uz]));

const API_BASE = document.querySelector('meta[name="api-base"]')?.content ?? '/api';
const api = createApi(API_BASE);
const ctx = { api, perms: null, reload: null };

function showError(err) {
  const msg = err instanceof ApiError ? err.message : 'Kutilmagan xatolik.';
  toast(msg);
}

function drawNav(items, current) {
  const make = (container) => {
    container.replaceChildren(...items.map((it) => el('button', {
      class: 'nav-item', 'aria-current': it.page === current ? 'page' : null,
      onclick: () => { location.hash = it.page; },
    }, it.label.uz)));
  };
  make(document.getElementById('nav'));
  make(document.getElementById('bottomnav'));
}

async function route() {
  setPermCheck(permCheckFor(ctx.perms));
  const items = buildNav(ctx.perms);
  const page = (location.hash || '').replace(/^#/, '') || firstPage(items);
  const render = PAGES[page];
  const allowed = items.some((i) => i.page === page);
  drawNav(items, page);
  document.getElementById('page-title').textContent = TITLES[page] ?? '';
  const content = document.getElementById('content');
  if (!render || !allowed) {
    content.replaceChildren(el('p', { class: 'muted' }, 'Bu bo\'lim sizga ochiq emas.'));
    return;
  }
  content.replaceChildren(el('p', { class: 'muted' }, 'Yuklanmoqda…'));
  try {
    await render(content, ctx);
  } catch (err) {
    content.replaceChildren(el('p', { class: 'error' }, err instanceof ApiError ? err.message : 'Xatolik.'));
  }
}

// Super Admin kirishi: Telegram ID + parol, keyin TOTP kodi (requireSaMfa talab qiladi)
function showSaLogin(boot) {
  const tg = el('input', { type: 'number', placeholder: 'Telegram ID' });
  const pw = el('input', { type: 'password', placeholder: 'Parol' });
  const code = el('input', { placeholder: '6 xonali kod', inputmode: 'numeric', maxlength: '6' });
  const step2 = el('div', { style: 'display:none' }, el('label', {}, 'TOTP kodi', code));
  let challenge = null;
  const go = el('button', { class: 'btn primary', onclick: async () => {
    try {
      if (!challenge) {
        const res = await api.loginPassword(Number(tg.value), pw.value);
        challenge = res.challenge;
        step2.style.display = '';
        go.textContent = 'Kirish';
        return;
      }
      const { token } = await api.loginTotp(challenge, code.value);
      api.setToken(token);
      ctx.perms = await api.permissions();
      boot.replaceChildren();
      document.getElementById('who').textContent = 'Super Admin';
      window.addEventListener('hashchange', route);
      await route();
    } catch (e) { toast(e.message); }
  } }, 'Davom etish');
  boot.replaceChildren(el('div', { class: 'card' }, el('h2', {}, 'Super Admin kirishi'),
    el('div', { class: 'row' }, el('label', {}, 'Telegram ID', tg), el('label', {}, 'Parol', pw)), step2,
    el('div', { class: 'row', style: 'margin-top:10px' }, go)));
}

async function boot() {
  const bootEl = document.getElementById('boot');
  const tg = globalThis.Telegram?.WebApp;
  tg?.ready?.();
  const initData = tg?.initData ?? '';
  if (!initData) {
    bootEl.replaceChildren(el('p', { class: 'muted' }, 'Ilovani Telegram ichidan oching.'),
      el('button', { class: 'btn', onclick: () => showSaLogin(bootEl) }, 'Super Admin kirishi'));
    return;
  }
  try {
    const { token } = await api.loginTelegram(initData);
    api.setToken(token);
    ctx.perms = await api.permissions();
  } catch (err) {
    bootEl.textContent = err instanceof ApiError ? err.message : 'Kirishda xatolik.';
    return;
  }
  document.getElementById('who').textContent = ctx.perms.isSuperAdmin ? 'Super Admin' : (ctx.perms.roles[0]?.code ?? '');
  bootEl.replaceChildren();
  window.addEventListener('hashchange', route);
  await route();
}

boot();
