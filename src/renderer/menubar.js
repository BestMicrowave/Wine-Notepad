// The menu bar, built from the command list. On a Mac it is the one at the top of the screen.
import { $, closeMenu, el, showMenu } from './ui.js';
import { allKeys, idOf, keysOf, shown } from './keys.js';
import { APP_NAME } from './defaults.js';
import { MAC } from './system.js';

// commands(): the list as it is now. Returns a function to call after something in the menus has changed.
export function initMenubar({ commands, run, focusEditor, editorFocused }) {
  if (MAC) return initMacMenu({ commands, run, editorFocused });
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
  return () => {}; // each menu is made when it opens
}

// ---- the menu bar of a Mac ---------------------------------------------

// These sit under the app's name on a Mac.
const APP_MENU = [`Preferences: About ${APP_NAME}`, 'Preferences: Check for updates…'];
// macOS has its own item for this one.
const LEFT_OUT = new Set([...APP_MENU, 'File: Exit']);
// These also work in the boxes you can type in.
const IN_BOXES = { 'Edit: Undo': 'undo', 'Edit: Redo': 'redo', 'Selection: Select all': 'selectAll' };
const PLAIN_KEY = /^((Ctrl|Cmd|Alt|Shift)\+)*([A-Z\d=/-]|F\d+|Up|Down|Left|Right|Home|End|PageUp|PageDown|Tab|Enter|Backspace|Delete)$/;

function initMacMenu({ commands, run, editorFocused }) {
  const nameOf = (c) => c.label?.() ?? c.title;
  const itemOf = (c) => {
    const id = idOf(c);
    if (c.items) return { label: nameOf(c), items: c.items().map((it, i) => it && { id: `${id}\n${i}`, label: it.label, note: it.keys }) };
    const keys = allKeys(c)[0] || c.hint;
    const single = !keys || PLAIN_KEY.test(keys);
    // macOS can't show shortcuts of two key presses beside an item.
    return { id, label: single ? nameOf(c) : `${nameOf(c)}  [${shown(keys)}]`, keys: single ? keys : undefined, checked: !!c.on?.() };
  };
  const build = () => {
    const list = commands().filter((c) => !c.hidden);
    const groups = [...new Set(list.map((c) => c.group))];
    return [
      { label: APP_NAME, items: APP_MENU.map((id) => itemOf(list.find((c) => idOf(c) === id))) },
      ...groups.map((label) => ({ label, items: list.filter((c) => c.group === label && !LEFT_OUT.has(idOf(c))).flatMap((c) => [itemOf(c), ...(c.divider ? [null] : [])]) })),
    ];
  };

  let last = '';
  let timer;
  const draw = () => {
    const groups = build();
    const key = JSON.stringify(groups);
    if (key !== last) { last = key; window.api.setMenu(groups); }
  };
  const drawSoon = () => { clearTimeout(timer); timer = setTimeout(draw, 80); };
  // Whatever changes the menu starts with one of these, or with the app calling drawSoon.
  for (const type of ['click', 'keyup']) addEventListener(type, drawSoon, true);

  window.api.onMenu((id, byKeys) => {
    const box = !editorFocused() && document.activeElement?.matches('input, textarea');
    if (IN_BOXES[id] && box) { document.execCommand(IN_BOXES[id]); return; }
    if (document.querySelector('dialog[open]')) return;
    const [name, at] = id.split('\n');
    const command = commands().find((c) => idOf(c) === name);
    // Keys get here only when the window had no use for them, such as while you type in a box.
    if (!command || (byKeys && command.inEditor && !editorFocused()) || (command.when && !command.when())) return;
    if (at) command.items()[at]?.run(); else run(command);
    drawSoon();
  });
  draw();
  return drawSoon;
}
