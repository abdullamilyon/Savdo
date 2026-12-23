// Xavfsiz DOM yasovchi: matn hech qachon innerHTML orqali kirmaydi (XSS).
// Massivlarning ichidagi massivlarni ham ochadi (card(title, arr) kabi chaqiruvlar uchun)
function flatDeep(list, out = []) {
  for (const x of list) {
    if (Array.isArray(x)) flatDeep(x, out);
    else out.push(x);
  }
  return out;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'value') node.value = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of flatDeep(children)) {
    if (c === undefined || c === null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function table(columns, rows, empty = 'Ma\'lumot yo\'q') {
  if (!rows.length) return el('p', { class: 'muted' }, empty);
  return el('div', { class: 'table-wrap' },
    el('table', {},
      el('thead', {}, el('tr', {}, columns.map((c) => el('th', {}, c.label)))),
      el('tbody', {}, rows.map((r) => el('tr', {}, columns.map((c) => el('td', {}, c.render ? c.render(r) : r[c.key])))))));
}

export function statusBadge(status) {
  const cls = status === 'active' || status === 'accepted' ? 'ok'
    : status === 'pending' ? 'warn' : status === 'blocked' || status === 'rejected' ? 'bad' : '';
  return el('span', { class: `badge ${cls}` }, status);
}

export function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.remove('show'), 2600);
}

// Tasdiqlash oynasi: xavfli amallardan oldin (ROL_ARXITEKTURASI §6). Promise<boolean>.
export function confirmDialog(message, okText = 'Tasdiqlayman') {
  return new Promise((resolve) => {
    const done = (v) => { backdrop.remove(); resolve(v); };
    const backdrop = el('div', { class: 'modal-backdrop', role: 'dialog', 'aria-modal': 'true' },
      el('div', { class: 'modal' },
        el('p', {}, message),
        el('div', { class: 'row' },
          el('button', { class: 'btn', onclick: () => done(false) }, 'Bekor qilish'),
          el('button', { class: 'btn primary', onclick: () => done(true) }, okText))));
    document.body.append(backdrop);
  });
}
