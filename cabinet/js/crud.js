// Umumiy UI yordamchilari: ro'yxat jadvali, forma, tanlagich. Server javobi shakli noma'lum bo'lsa
// listOf() birinchi massivni oladi (masalan { staff: [...] }). Ustunlar kalitlardan avtomatik chiqadi.
import { el, table, toast, confirmDialog } from './dom.js';
import { card } from './pages/common.js';

export function listOf(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    const arr = Object.values(data).find(Array.isArray);
    if (arr) return arr;
    return [data];
  }
  return [];
}

// Ruxsat tekshiruvchi (app.js o'rnatadi). Standart: hammasiga ruxsat — faqat backend haqiqiy himoya.
let permCheck = () => true;
export function setPermCheck(fn) { permCheck = fn; }
export function can(perm) { return permCheck(perm); }
const hiddenNode = () => el('div', { style: 'display:none' });

// Faqat Super Admin sahifasi: ruxsat yo'q bo'lsa API so'rovisiz rad javobi chiqadi.
export function denyUnlessSuperAdmin(root) {
  if (permCheck('super_admin')) return false;
  root.replaceChildren(el('p', { class: 'muted' }, 'Bu bo\'lim sizga ochiq emas.'));
  return true;
}

const SCALAR = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

// Kalitlardan ustunlar: scalar qiymatli, birinchi 7 ta
export function autoColumns(rows, skip = []) {
  const first = rows[0] ?? {};
  return Object.keys(first).filter((k) => !skip.includes(k) && SCALAR(first[k])).slice(0, 7)
    .map((k) => ({ key: k, label: k }));
}

export function dataTable(rows, columns, empty) {
  return table(columns ?? autoColumns(rows), rows, empty ?? 'Ma\'lumot yo\'q');
}

// Ro'yxatni yuklaydi va jadvalga chiqaradi. loader: async () => data
export function listCard(title, loader, { columns, actions, actionPerm, empty, skip } = {}) {
  const showActions = actions && (!actionPerm || permCheck(actionPerm));
  const body = el('div');
  const reload = async () => {
    try {
      const rows = listOf(await loader());
      const cols = columns ? columns.slice() : autoColumns(rows, skip);
      if (showActions) cols.push({ label: '', render: (r) => el('div', { class: 'row' }, actions(r, reload)) });
      body.replaceChildren(table(cols, rows, empty ?? 'Ma\'lumot yo\'q'));
    } catch (e) { body.replaceChildren(el('p', { class: 'error' }, e.message)); }
  };
  reload();
  const node = card(title, body);
  node.reload = reload;
  return node;
}

// Forma: fields = [{ name, label, type: 'text'|'number'|'bool'|'select'|'ids'|'date'|'datetime', options?, required?, value? }]
// build(values) -> body; send(body) -> Promise. Muvaffaqiyatda onDone().
export function formCard(title, fields, { submitLabel = 'Saqlash', confirm, send, onDone, build, perm } = {}) {
  if (perm && !permCheck(perm)) return hiddenNode();
  const inputs = {};
  const row = el('div', { class: 'row' });
  for (const f of fields) {
    let input;
    if (f.type === 'select') {
      input = el('select', { name: f.name }, (f.options ?? []).map((o) => el('option', { value: o.value ?? o }, o.label ?? o)));
    } else if (f.type === 'bool') {
      input = el('input', { type: 'checkbox', name: f.name, checked: f.value ? true : null });
    } else {
      const t = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
      input = el('input', { type: t, name: f.name, placeholder: f.placeholder ?? '', value: f.value ?? null, step: f.step });
    }
    inputs[f.name] = { input, f };
    row.append(el('label', {}, f.label, input));
  }
  const submit = el('button', {
    class: 'btn primary',
    onclick: async () => {
      const values = {};
      for (const { input, f } of Object.values(inputs)) {
        const raw = input.type === 'checkbox' ? input.checked : input.value;
        if (f.type === 'bool') values[f.name] = raw;
        else if (f.type === 'ids') values[f.name] = String(raw).split(/[,\s]+/).filter(Boolean).map(Number);
        else if (f.type === 'number') values[f.name] = raw === '' ? undefined : Number(raw);
        else values[f.name] = raw === '' ? undefined : raw;
        if (f.required && (values[f.name] === undefined || values[f.name] === '')) {
          toast(`«${f.label}» majburiy`); return;
        }
      }
      let body;
      try { body = build ? build(values) : values; } catch (e) { toast(e.message); return; }
      if (confirm && !(await confirmDialog(typeof confirm === 'function' ? confirm(values) : confirm, submitLabel))) return;
      try {
        await send(body);
        toast('Saqlandi');
        for (const { input, f } of Object.values(inputs)) if (f.type !== 'bool') input.value = '';
        if (onDone) await onDone();
      } catch (e) { toast(e.message); }
    },
  }, submitLabel);
  return card(title, row, el('div', { class: 'row', style: 'margin-top:10px' }, submit));
}

// Tanlagich: firma yoki do'kon. loader() -> ro'yxat; onPick(id, row)
export async function scopePicker(loader, labelField, onPick, label) {
  const rows = listOf(await loader());
  const sel = el('select', { onchange: () => onPick(Number(sel.value), rows.find((r) => r.id === Number(sel.value))) },
    rows.map((r) => el('option', { value: r.id }, r[labelField] ?? `#${r.id}`)));
  const wrap = el('label', {}, label, sel);
  return { node: wrap, id: rows[0]?.id ?? null, rows, select: sel };
}

// Ikki sahifali ro'yxat (cursor): before = oxirgi id
export function pagedCard(title, fetchPage, columns) {
  const body = el('div');
  let before = null;
  let all = [];
  const more = el('button', { class: 'btn', onclick: () => load() }, 'Ko\'proq');
  async function load() {
    const rows = listOf(await fetchPage(before));
    all = all.concat(rows);
    before = rows.length ? rows[rows.length - 1].id : null;
    body.replaceChildren(table(columns ?? autoColumns(all), all, 'Yozuv yo\'q'));
    more.style.display = rows.length < 20 ? 'none' : '';
  }
  load().catch((e) => body.replaceChildren(el('p', { class: 'error' }, e.message)));
  return card(title, body, el('div', { class: 'row', style: 'margin-top:10px' }, more));
}
