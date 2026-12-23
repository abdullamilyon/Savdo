import { denyUnlessSuperAdmin } from '../crud.js';
import { el, table, toast, confirmDialog } from '../dom.js';
import { card, header } from './common.js';
import { permLabel } from '../perm-labels.js';

// Rol katalogi (ROL_ARXITEKTURASI §8). Tizim rollari tahrirlanadi, lekin o'chirilmaydi.
// super_admin ruxsatlari bu yerda o'zgartirilmaydi (server ham taqiqlaydi).
export async function renderSaRoles(root, ctx) {
  if (denyUnlessSuperAdmin(root)) return;
  const { roles } = { roles: await ctx.api.get('/admin/roles') };
  // Barcha ruxsatlar katalogi (hatto hech bir rolga berilmagan yangi ruxsatlar ham chiqishi uchun)
  const catalog = (await ctx.api.get('/admin/permissions'))?.permissions ?? [];
  const allPerms = [...new Set([...catalog, ...roles.flatMap((r) => r.permissions)])].sort();
  const detail = el('div');

  function openRole(role) {
    const selected = new Set(role.permissions);
    const reason = el('input', { placeholder: 'O\'zgarish sababi (kamida 5 belgi)', style: 'flex:1' });
    const extra = el('input', { placeholder: 'Yangi ruxsat kodi (masalan order.view)', style: 'flex:1' });
    const boxes = el('div', { class: 'checks' });
    const renderBoxes = () => boxes.replaceChildren(...[...new Set([...allPerms, ...selected])].sort().map((p) =>
      el('label', {}, el('input', {
        type: 'checkbox', checked: selected.has(p) || null,
        onchange: (e) => { e.target.checked ? selected.add(p) : selected.delete(p); },
      }), permLabel(p))));
    renderBoxes();
    const save = el('button', {
      class: 'btn primary', disabled: role.code === 'super_admin' || null,
      onclick: async () => {
        if (!(await confirmDialog(`«${role.code}» ruxsatlari o'zgartirilsinmi?`, 'Saqlash'))) return;
        try {
          await ctx.api.put(`/admin/roles/${encodeURIComponent(role.code)}/permissions`, {
            permissions: [...selected], reason: reason.value,
          });
          toast('Saqlandi');
          await renderSaRoles(root, ctx);
        } catch (e) { toast(e.message); }
      },
    }, 'Saqlash');
    const addBtn = el('button', { class: 'btn', onclick: () => {
      const v = extra.value.trim();
      if (v) { selected.add(v); allPerms.push(v); allPerms.sort(); extra.value = ''; renderBoxes(); }
    } }, 'Qo\'shish');
    const del = role.isSystem ? null : el('button', {
      class: 'btn danger',
      onclick: async () => {
        if (!(await confirmDialog(`«${role.code}» rolini o'chirish?`, 'O\'chirish'))) return;
        try { await ctx.api.del(`/admin/roles/${encodeURIComponent(role.code)}`); toast('O\'chirildi'); await renderSaRoles(root, ctx); }
        catch (e) { toast(e.message); }
      },
    }, 'O\'chirish');
    detail.replaceChildren(card(`${role.nameUz} (${role.code})`,
      role.code === 'super_admin' ? el('p', { class: 'muted' }, 'Super Admin ruxsatlari bu yerda o\'zgartirilmaydi.') : null,
      boxes,
      el('div', { class: 'row', style: 'margin-top:12px' }, extra, addBtn),
      el('div', { class: 'row', style: 'margin-top:12px' }, reason, save, del)));
  }

  const createForm = (() => {
    const code = el('input', { placeholder: 'kod (kassir)' });
    const uz = el('input', { placeholder: 'Nomi (uz)' });
    const ru = el('input', { placeholder: 'Название (ru)' });
    const btn = el('button', { class: 'btn', onclick: async () => {
      try {
        await ctx.api.post('/admin/roles', { code: code.value, nameUz: uz.value, nameRu: ru.value, permissions: [] });
        toast('Rol yaratildi');
        await renderSaRoles(root, ctx);
      } catch (e) { toast(e.message); }
    } }, 'Yaratish');
    return card('Yangi rol', el('div', { class: 'row' }, code, uz, ru, btn));
  })();

  root.replaceChildren(
    header('Rollar'),
    createForm,
    card('Rollar ro\'yxati', table([
      { key: 'code', label: 'Kod' },
      { key: 'nameUz', label: 'Nomi' },
      { label: 'Turi', render: (r) => (r.isSystem ? 'tizim' : 'custom') },
      { label: 'Ruxsatlar', render: (r) => String(r.permissions.length) },
      { label: '', render: (r) => el('button', { class: 'btn small', onclick: () => openRole(r) }, 'Ochish') },
    ], roles)),
    detail);
}
