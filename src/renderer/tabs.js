// The tab bar: drawing, moving, pinning and closing tabs, and going from one to another.
import { $, el, say, showMenu } from './ui.js';
import * as D from './docs.js';
import { renamePath } from './sidebar.js';
import { SHOW_FILE } from './system.js';

const api = window.api;
const { docs } = D;
let app; // { current, other, show, open, openHex, newFile, focusEditor, changed, compareTabs, keysFor }

export function initTabs(options) {
  app = options;
  $('tabs').addEventListener('wheel', (e) => { $('tabs').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
  $('tabbar').ondblclick = (e) => { if (e.target === $('tabbar') || e.target === $('tabs')) app.newFile(); };
  $('new-tab').onclick = () => app.newFile();
  addEventListener('keyup', (e) => { if (e.key === 'Control') endCycle(); });
  addEventListener('blur', endCycle); // Ctrl may be let go in another window
}

let tabsKey = '';
let dragged = null;
export function drawTabs() {
  const { current, other, show, focusEditor } = app;
  const [here, beside] = [current(), other()];
  const state = docs.map((d) => [d.id, D.title(d), d.path, D.isDirty(d) && !D.savesItself(d), d.missing, d === here, d === beside, d.pinned]);
  const key = JSON.stringify(state);
  if (key === tabsKey) return;
  tabsKey = key;
  $('tabs').replaceChildren(...docs.map((doc, i) => {
    const [, name, , dirty, missing, active, inOtherPane, pinned] = state[i];
    return el('div', {
      class: `tab${active ? ' active' : ''}${dirty ? ' dirty' : ''}${missing ? ' missing' : ''}${inOtherPane ? ' other' : ''}${pinned ? ' pinned' : ''}`,
      role: 'tab', 'aria-selected': String(active), title: doc.path || name, draggable: true,
      onmousedown: (e) => { if (e.button === 0 && !e.target.closest('button')) show(doc, undefined, { focus: false }); if (e.button === 1) e.preventDefault(); },
      onmouseup: (e) => { if (e.button === 0 && !e.target.closest('button')) focusEditor(); },
      onauxclick: (e) => { if (e.button === 1 && !doc.pinned) D.close(doc); },
      oncontextmenu: (e) => { e.preventDefault(); showMenu(tabMenu(doc), e.clientX, e.clientY, { onclose: focusEditor }); },
      ondragstart: (e) => { dragged = doc; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-tab', doc.id); },
      ondragover: (e) => { if (dragged) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
      ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); moveTab(dragged, doc); } },
      ondragend: () => { dragged = null; tabsKey = ''; drawTabs(); },
    }, el('span', { class: 'name' }, name), doc.hex && el('span', { class: 'kind' }, 'hex'),
    pinned ? el('button', { class: 'pin', 'aria-label': `Unpin ${name}`, title: 'Unpin', tabIndex: -1, onclick: () => pin(doc) }, pinIcon())
      : el('button', { class: 'close', 'aria-label': `Close ${name}`, tabIndex: -1, onclick: () => D.close(doc) }, '×'));
  }));
  $('tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function moveTab(doc, before) {
  if (doc === before) return;
  docs.splice(docs.indexOf(doc), 1);
  docs.splice(docs.indexOf(before), 0, doc);
  dragged = null;
  pinnedFirst();
}
function pinnedFirst() {
  docs.sort((a, b) => b.pinned - a.pinned);
  drawTabs();
  app.changed();
}
export function pin(doc) {
  if (!doc) return;
  doc.pinned = !doc.pinned;
  pinnedFirst();
}
function pinIcon() {
  const make = (name, attributes) => { const node = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v); return node; };
  const svg = make('svg', { viewBox: '0 0 16 16', width: 12, height: 12, 'aria-hidden': 'true' });
  svg.append(make('path', { d: 'M5 1h6v1.4l-1 .8v4l2.2 2v1.6H8.8V15h-1.6v-4.2H3.8V9.2l2.2-2v-4l-1-.8z', fill: 'currentColor' }));
  return svg;
}

// Closes many tabs at once, but never pinned ones.
export async function closeAll(list) {
  const loose = list.filter((d) => !d.pinned);
  if (!loose.length && list.length) say('Pinned tabs stay open.');
  for (const doc of loose) if (!(await D.close(doc))) return;
}
const tabMenu = (doc) => [
  { label: 'Close', keys: app.keysFor('File: Close tab'), run: () => D.close(doc) },
  { label: 'Close other tabs', run: () => closeAll(docs.filter((d) => d !== doc)) },
  { label: 'Close tabs to the right', run: () => closeAll(docs.slice(docs.indexOf(doc) + 1)) },
  { label: doc.pinned ? 'Unpin tab' : 'Pin tab', run: () => pin(doc) },
  ...(doc.hex ? [] : [
    null,
    ...(app.current() && !app.current().hex && doc !== app.current() ? [{ label: 'Compare with the current tab', run: () => app.compareTabs(doc) }] : []),
    { label: 'Save', run: () => D.save(doc) },
    { label: 'Save as…', run: () => D.save(doc, { as: true }) },
  ]),
  ...(doc.path && doc.mtime ? [
    null,
    ...(D.isNote(doc) ? [] : [{ label: 'Rename…', run: () => renamePath(doc.path) }]),
    { label: 'Copy path', run: () => navigator.clipboard.writeText(doc.path) },
    { label: SHOW_FILE, run: () => api.reveal(doc.path) },
  ] : []),
];

export async function reopenClosed() {
  const last = D.closed.pop();
  if (!last) return say('No closed tabs to reopen.');
  if (!last.path) app.show(D.addUntitled(last));
  else { const doc = await (last.hex ? app.openHex : app.open)(last.path); if (doc) doc.pinned = !!last.pinned; }
  pinnedFirst();
}
export function step(by) {
  if (docs.length) app.show(docs[(docs.indexOf(app.current()) + by + docs.length) % docs.length]);
}

// Every tab, the one used last first.
export let lastUsed = [];
export const use = (doc) => { lastUsed = [doc, ...lastUsed.filter((d) => d !== doc)]; };
export const forget = (doc) => { lastUsed = lastUsed.filter((d) => d !== doc); };

// Ctrl+Tab walks tabs in that order until Ctrl is released.
let cycle = null;
export function cycleTabs(by) {
  if (docs.length < 2) return;
  if (!cycle) cycle = { list: [...lastUsed, ...docs.filter((d) => !lastUsed.includes(d))], at: 0 };
  const list = cycle.list = cycle.list.filter((d) => docs.includes(d));
  cycle.at = (cycle.at + by + list.length) % list.length;
  app.show(list[cycle.at]);
  lastUsed = list;
}
function endCycle() {
  if (!cycle) return;
  cycle = null;
  if (app.current()) use(app.current());
}
