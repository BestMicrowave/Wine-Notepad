// The menu bar, built from the command list.
import { $, closeMenu, el, showMenu } from './ui.js';
import { keysOf } from './keys.js';

// commands(): the list as it is now.
export function initMenubar({ commands, run, focusEditor }) {
  const groups = [...new Set(commands().map((c) => c.group))];
  const bar = $('menubar');
  let openAt = -1;

  const open = (i) => {
    const at = (i + groups.length) % groups.length;
    const button = bar.children[at];
    const items = [];
    for (const c of commands()) {
      if (c.group !== groups[at] || c.hidden) continue;
      items.push({ label: c.label?.() ?? c.title, keys: keysOf(c), checked: c.on?.(), run: () => run(c), items: c.items?.() });
      if (c.divider) items.push(null);
    }
    const box = button.getBoundingClientRect();
    showMenu(items, box.left, box.bottom + 2, {
      onclose: () => { button.classList.remove('open'); openAt = -1; focusEditor(); },
      onside: (by) => open(at + by),
    });
    openAt = at;
    button.classList.add('open');
  };

  bar.append(...groups.map((name, i) => el('button', {
    role: 'menuitem', tabIndex: -1,
    onmousedown: (e) => { e.preventDefault(); if (openAt === i) closeMenu(); else open(i); },
    onmouseenter: () => { if (openAt >= 0 && openAt !== i) open(i); },
  }, name)));

  // Tapping Alt by itself opens the menu bar, as in other Windows programs.
  let altAlone = false;
  addEventListener('keydown', (e) => { altAlone = e.key === 'Alt' && !e.repeat && !e.ctrlKey; }, true);
  addEventListener('mousedown', () => { altAlone = false; }, true);
  addEventListener('blur', () => { altAlone = false; });
  addEventListener('keyup', (e) => {
    if (e.key !== 'Alt' || !altAlone || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (openAt >= 0) closeMenu(); else open(0);
  }, true);
}
