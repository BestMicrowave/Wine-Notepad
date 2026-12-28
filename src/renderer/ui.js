// Small interface pieces: elements, dialogs, menus, and the quick-pick palette.
export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'role') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

let messageTimer;
export function say(text) {
  $('st-msg').textContent = text;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { $('st-msg').textContent = ''; }, 6000);
}

// ---- dialogs -----------------------------------------------------------

let askChain = Promise.resolve();
// Resolves to the index of the chosen button, or -1 when dismissed.
// With `input`, resolves to the text, or null when dismissed.
export function ask(options) {
  const result = askChain.then(() => showAsk(options));
  askChain = result.catch(() => {});
  return result;
}
function showAsk({ title, text = '', buttons = ['OK'], input }) {
  return new Promise((resolve) => {
    const dialog = $('ask');
    let answer = -1;
    const withInput = input !== undefined;
    $('ask-title').textContent = title;
    $('ask-text').textContent = text;
    $('ask-text').hidden = !text;
    $('ask-input').hidden = !withInput;
    $('ask-input').value = input ?? '';
    const pick = (i) => { answer = i; dialog.close(); };
    $('ask-buttons').replaceChildren(...buttons.map((label, i) =>
      el('button', { class: i === 0 ? 'btn primary' : 'btn', onclick: () => pick(i) }, label)));
    $('ask-input').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); pick(0); } };
    dialog.onclose = () => {
      const value = $('ask-input').value.trim();
      resolve(withInput ? (answer === 0 && value ? value : null) : answer);
    };
    dialog.showModal();
    if (withInput) {
      $('ask-input').focus();
      const dot = (input ?? '').lastIndexOf('.');
      $('ask-input').setSelectionRange(0, dot > 0 ? dot : input.length);
    } else $('ask-buttons').firstElementChild.focus();
  });
}

// ---- menus -------------------------------------------------------------

let menuClosed = null;
export function closeMenu() {
  if ($('menu').hidden) return;
  $('menu').hidden = $('submenu').hidden = true;
  const done = menuClosed;
  menuClosed = null;
  done?.();
}

function fill(menu, items, { onhover, onright, onleft }) {
  menu.replaceChildren(...items.map((item) => item
    ? el('button', {
      class: item.checked ? 'checked' : '', role: 'menuitem',
      onclick: (e) => { if (item.items) onright(e.currentTarget, item); else { closeMenu(); item.run(); } },
      onmousemove: (e) => { e.currentTarget.focus(); onhover?.(e.currentTarget, item); },
    }, el('span', { class: 'label' }, item.label), (item.keys || item.items) && el('span', { class: 'keys' }, item.items ? '▸' : item.keys))
    : el('hr')));
  const buttons = [...menu.querySelectorAll('button')];
  menu.onkeydown = (e) => {
    const at = buttons.indexOf(document.activeElement);
    const item = items.filter(Boolean)[at];
    if (e.key === 'ArrowDown') buttons[(at + 1) % buttons.length].focus();
    else if (e.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length].focus();
    else if (e.key === 'ArrowRight') onright?.(buttons[at], item);
    else if (e.key === 'ArrowLeft') onleft?.();
    else if (e.key === 'Escape') closeMenu();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  menu.hidden = false;
  return buttons;
}
function place(menu, x, y) {
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
}

// items: { label, keys, checked, run }, { label, items } for a submenu, or null for a divider.
export function showMenu(items, x, y, { onclose, onside } = {}) {
  closeMenu();
  const sub = $('submenu');
  const openSub = (button, item, focus) => {
    const buttons = fill(sub, item.items, { onright: () => onside?.(1), onleft: () => { sub.hidden = true; button.focus(); } });
    const box = button.getBoundingClientRect();
    place(sub, box.right + sub.offsetWidth > innerWidth ? box.left - sub.offsetWidth : box.right, box.top - 6);
    if (focus) buttons[0]?.focus();
  };
  const buttons = fill($('menu'), items, {
    onhover: (button, item) => { if (!item.items) sub.hidden = true; else if (sub.hidden) openSub(button, item, false); },
    onright: (button, item) => { if (item?.items) openSub(button, item, true); else onside?.(1); },
    onleft: () => onside?.(-1),
  });
  menuClosed = onclose;
  place($('menu'), x, y);
  buttons[0]?.focus();
}
addEventListener('mousedown', (e) => { if (!e.target.closest('#menu, #submenu, #menubar')) closeMenu(); }, true);
addEventListener('blur', closeMenu);

// ---- palette -----------------------------------------------------------

// Returns null for no match, otherwise a score and the matched positions.
export function fuzzy(query, text) {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const t = text.toLowerCase();
  if (!q) return { score: 0, at: [] };
  const whole = t.lastIndexOf(q);
  if (whole >= 0) {
    const boundary = whole === 0 || /[\s\\/._-]/.test(t[whole - 1]);
    return { score: 1000 + (boundary ? 200 : 0) + whole / t.length - t.length / 10, at: [...q].map((_, i) => whole + i) };
  }
  // Match from the end so file names win over folder names.
  const at = [];
  let score = 0;
  for (let qi = q.length - 1, ti = t.length - 1; qi >= 0; qi--, ti--) {
    while (ti >= 0 && t[ti] !== q[qi]) ti--;
    if (ti < 0) return null;
    if (at[0] === ti + 1) score += 12;
    if (ti === 0 || /[\s\\/._-]/.test(t[ti - 1])) score += 8;
    at.unshift(ti);
  }
  return { score: score - t.length / 10, at };
}

function highlighted(text, at) {
  const set = new Set(at);
  const out = [];
  let run = '';
  let on = false;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || set.has(i) !== on) {
      if (run) out.push(on ? el('b', {}, run) : run);
      run = '';
      on = set.has(i);
    }
    run += text[i] ?? '';
  }
  return out;
}

let activePalette = null;
// source(text) returns { items: [{ label, detail, keys, run }], query }.
export function openPalette(source, { value = '', placeholder = '', onhover, oncancel } = {}) {
  const dialog = $('palette');
  const input = $('p-input');
  const list = $('p-list');
  let shown = [];
  let selected = 0;
  let chosen = null;

  const self = activePalette = {};

  const mark = () => {
    [...list.children].forEach((n, i) => n.classList.toggle('sel', i === selected));
    list.children[selected]?.scrollIntoView({ block: 'nearest' });
    if (shown[selected]) onhover?.(shown[selected].item);
  };
  const choose = (i) => {
    const hit = shown[i];
    if (!hit) return;
    chosen = hit.item;
    dialog.close();
  };
  const render = (keep) => {
    const { items, query, empty = 'Nothing matches.' } = source(input.value);
    shown = [];
    for (const item of items) {
      const m = fuzzy(query, item.label);
      if (m) shown.push({ item, ...m });
    }
    if (query) shown.sort((a, b) => b.score - a.score);
    shown = shown.slice(0, 100);
    selected = Math.max(0, shown.findIndex(({ item }) => keep && item.label === keep.label && item.detail === keep.detail));
    list.replaceChildren(...shown.map(({ item, at }, i) => el('div', { class: 'p-item', role: 'option', onclick: () => choose(i) },
      el('span', { class: 'label' }, ...highlighted(item.label, at)),
      el('span', { class: 'detail' }, item.detail || ''),
      item.keys && el('span', { class: 'keys' }, item.keys))));
    if (!shown.length && empty) list.append(el('div', { class: 'p-none' }, empty));
    mark();
  };

  input.placeholder = placeholder;
  input.value = value;
  input.oninput = () => render();
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (shown.length) selected = (selected + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      mark();
    } else if (e.key === 'Enter') choose(selected);
    else return;
    e.preventDefault();
  };
  dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };
  dialog.onclose = () => { if (chosen) chosen.run(); else oncancel?.(); };
  if (!dialog.open) dialog.showModal();
  render();
  input.focus();
  // For results that arrive late. Ignored once another palette has taken over.
  return { refresh: () => { if (activePalette === self && dialog.open) render(shown[selected]?.item); } };
}
