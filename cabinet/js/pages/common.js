import { el } from '../dom.js';
export function header(title, actions = []) {
  return el('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
    el('h1', { style: 'font-size:20px;margin:0' }, title), el('div', { class: 'row' }, actions));
}
export function card(title, ...children) {
  return el('section', { class: 'card' }, title ? el('h2', {}, title) : null, children);
}
export function stats(obj, labels = {}) {
  return el('div', { class: 'stats' }, Object.entries(obj).map(([k, v]) =>
    el('div', { class: 'card stat', style: 'margin:0' },
      el('div', { class: 'value' }, typeof v === 'number' ? v.toLocaleString('uz-UZ') : String(v)),
      el('div', { class: 'label' }, labels[k] ?? k))));
}
