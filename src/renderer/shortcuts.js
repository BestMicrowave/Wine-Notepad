// The window where every command's shortcut can be changed.
import { StandardKeyboardEvent } from 'monaco-editor/base/browser/keyboardEvent.js';
import { $, ask, el } from './ui.js';
import { allKeys, idOf, keyName, keysOf, shown } from './keys.js';
import { MAC } from './system.js';

// These also work in every box you can type in, so nothing else can have them.
const FIXED = MAC ? {
  'Cmd+C': 'copies', 'Cmd+X': 'cuts', 'Cmd+V': 'pastes', 'Cmd+Z': 'undoes', 'Cmd+Shift+Z': 'redoes', 'Cmd+A': 'selects everything',
  'Cmd+Q': 'closes the app', 'Cmd+H': 'hides the app', 'Cmd+Alt+H': 'hides the other apps', 'Cmd+M': 'puts the window in the Dock',
} : { 'Ctrl+C': 'copies', 'Ctrl+X': 'cuts', 'Ctrl+V': 'pastes', 'Ctrl+Z': 'undoes', 'Ctrl+Y': 'redoes', 'Ctrl+A': 'selects everything', 'Alt+F4': 'closes the app' };

let app; // { commands, settings, save, ed, focusEditor }
let editing = null; // { command, keys }

export function initShortcuts(options) {
  app = options;
  $('keys-filter').oninput = draw;
  $('keys-close').onclick = () => $('keys').close();
  $('keys-reset').onclick = async () => {
    if (await ask({ title: 'Put every shortcut back?', text: 'Shortcuts you chose are replaced by the ones the app came with.', buttons: ['Put them back', 'Cancel'] }) === 0) { app.save({}); draw(); }
  };
  $('keys').onclose = () => { editing = null; app.focusEditor(); };
  // Esc leaves the shortcut being changed first, then the window.
  $('keys').oncancel = (e) => { if (editing) { e.preventDefault(); stop(); } };
}

export function openShortcuts() {
  editing = null;
  $('keys-filter').value = '';
  draw();
  $('keys').showModal();
  $('keys-filter').focus();
}

const nameOf = (c) => `${c.group}: ${c.title.replace('…', '')}`;
const chosen = (c) => app.settings.keys[idOf(c)];

function stop() { editing = null; draw(); $('keys-filter').focus(); }

// Gives a command these keys, and takes them away from whatever had them.
function give(command, keys) {
  const next = { ...app.settings.keys };
  for (const c of app.commands()) {
    const had = allKeys(c);
    if (idOf(c) !== idOf(command) && had.some((k) => keys.includes(k))) next[idOf(c)] = had.filter((k) => !keys.includes(k));
  }
  next[idOf(command)] = keys;
  app.save(next);
  stop();
}
function reset(command) {
  const usual = [command.keys || []].flat();
  give(command, usual);
  const next = { ...app.settings.keys };
  delete next[idOf(command)];
  app.save(next);
  draw();
}

// What already uses these keys: one of the app's commands, or one built into the editor.
function takenBy(keys, event) {
  const other = app.commands().find((c) => idOf(c) !== idOf(editing.command) && (allKeys(c).includes(keys) || allKeys(c).some((k) => k.startsWith(`${keys} `) || keys.startsWith(`${k} `))));
  if (other) return nameOf(other);
  const service = app.ed()._standaloneKeybindingService;
  const chord = !keys.includes(' ') && service?.resolveKeyboardEvent(new StandardKeyboardEvent(event)).getDispatchChords()[0];
  const item = chord && service._getResolver()._map.get(chord)?.findLast((i) => app.ed().getAction(i.command)?.label);
  return item ? `Editor: ${app.ed().getAction(item.command).label}` : null;
}

function pressed(e) {
  if (e.key === 'Escape' || (e.key === 'Tab' && !e.ctrlKey && !e.altKey)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { if (editing.keys && !editing.partial) give(editing.command, [editing.keys]); return; }
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
  const name = keyName(e);
  editing.partial = false;
  const starts = editing.keys && !editing.keys.includes(' ') && app.commands().some((c) => allKeys(c).some((k) => k.startsWith(`${editing.keys} `)));
  if (!name) Object.assign(editing, { keys: null, note: 'Those keys type a character on your keyboard. Try others.' });
  else if (!/^(Ctrl|Cmd|Alt)\+|^(Shift\+)?F\d+$/.test(name)) Object.assign(editing, { keys: null, note: `Start with ${MAC ? 'Command, Option or Control' : 'Ctrl or Alt'}, or use a function key such as F6.` });
  else if (!starts && FIXED[name]) Object.assign(editing, { keys: null, note: `${shown(name)} always ${FIXED[name]}, so it can't be changed.` });
  else {
    const keys = starts ? `${editing.keys} ${name}` : name;
    const taken = takenBy(keys, e);
    const first = !starts && app.commands().some((c) => allKeys(c).some((k) => k.startsWith(`${keys} `)));
    Object.assign(editing, { keys, note: first ? `${shown(keys)} starts other shortcuts, so press a second one too, such as ${shown(MAC ? 'Cmd+J' : 'Ctrl+Q')}.` : taken ? `${shown(keys)} is already used by "${taken}", which will lose it.` : '', partial: first });
  }
  draw();
}

function draw() {
  const words = $('keys-filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  const list = app.commands().filter((c) => !(c.hidden && !c.keys) && words.every((w) => `${nameOf(c)} ${keysOf(c)} ${allKeys(c)}`.toLowerCase().includes(w)));
  const scroll = $('keys-list').scrollTop;
  $('keys-list').replaceChildren(...list.map((c) => (editing && idOf(c) === idOf(editing.command) ? editRow(c) : el('div', { class: 'k-row' },
    el('span', { class: 'k-name' }, nameOf(c)),
    el('span', { class: 'k-keys' }, allKeys(c).map(shown).join(' or ') || keysOf(c)),
    chosen(c) && el('button', { class: 'btn', onclick: () => reset(c) }, 'Put back'),
    el('button', { class: 'btn', 'aria-label': `Change the shortcut of ${nameOf(c)}`, onclick: () => { editing = { command: c, keys: null, note: '' }; draw(); } }, 'Change')))));
  if (!list.length) $('keys-list').append(el('div', { class: 'p-none' }, 'No command matches.'));
  $('keys-list').scrollTop = scroll;
  $('keys-reset').disabled = !Object.keys(app.settings.keys).length;
  $('keys-list').querySelector('.k-press')?.focus();
}
const editRow = (c) => el('div', { class: 'k-row editing' },
  el('span', { class: 'k-name' }, nameOf(c)),
  el('div', { class: 'k-press', tabIndex: 0, onkeydown: pressed }, (editing.keys && shown(editing.keys)) || 'Press the keys you want'),
  el('button', { class: 'btn primary', disabled: !editing.keys || !!editing.partial, onclick: () => give(c, [editing.keys]) }, 'Use'),
  allKeys(c).length > 0 && el('button', { class: 'btn', onclick: () => give(c, []) }, 'Remove'),
  el('button', { class: 'btn', onclick: stop }, 'Cancel'),
  el('div', { class: 'k-note', role: 'status' }, editing.note));
