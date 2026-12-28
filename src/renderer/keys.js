// Turns key presses into names like "Ctrl+Shift+D", or "Cmd+Shift+D" on a Mac, and runs matching commands.
import { inSymbols } from './mac-keys.js';
import { MAC } from './system.js';

// Punctuation goes by the character typed, since its position differs between keyboards.
const TYPED = { '/': '/', '?': '/', '=': '=', '+': '=', '-': '-', _: '-' };
// On a Mac, Option changes the character typed, so there only the position is left to go by.
const PLACED = { Slash: '/', Equal: '=', Minus: '-' };
const NAMED = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };

// Shortcuts the user chose, by command. They take the place of the ones the command comes with.
let custom = {};
export const useKeys = (chosen) => { custom = chosen; };
export const idOf = (command) => command.id ?? `${command.group}: ${command.title}`;
export const allKeys = (command) => custom[idOf(command)] ?? [command.keys || []].flat();
// How keys are shown to the user.
export const shown = (keys) => (MAC ? inSymbols(keys) : keys);
export const keysOf = (command) => shown(allKeys(command)[0] || command.hint || '');

export function keyName(e, mac = MAC) {
  if (e.getModifierState('AltGraph')) return null;
  let key;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (!e.altKey && TYPED[e.key]) key = TYPED[e.key];
  else if (mac && e.altKey && PLACED[e.code]) key = PLACED[e.code];
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(-1);
  // Alt with the number pad types a character by its code.
  else if (/^Numpad\d$/.test(e.code) && !e.altKey) key = e.code.slice(-1);
  else if (/^Key[A-Z]$/.test(e.code) && (e.ctrlKey || e.altKey || (mac && e.metaKey))) key = e.code.slice(3);
  else key = NAMED[e.key] || (e.key.length > 1 ? e.key : null);
  if (!key || ['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null;
  const main = mac ? `${e.ctrlKey ? 'Ctrl+' : ''}${e.metaKey ? 'Cmd+' : ''}` : e.ctrlKey || e.metaKey ? 'Ctrl+' : '';
  return `${main}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${key}`;
}

// commands(): [{ keys: 'Ctrl+S' | ['F3', …], hint, run, inEditor, when }]. Returns a function
// to call after the commands or their shortcuts have changed.
export function bindKeys({ commands, run, editorFocused, onChord }) {
  const map = new Map();
  const starts = new Set();
  const refresh = () => {
    map.clear();
    starts.clear();
    for (const c of commands()) {
      for (const keys of allKeys(c)) {
        map.set(keys, c);
        if (keys.includes(' ')) starts.add(keys.split(' ')[0]);
      }
    }
  };
  refresh();
  let chord = null;
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const name = keyName(e);
    if (!name) return;
    const full = chord ? `${chord} ${name}` : name;
    if (chord) { chord = null; onChord(''); } else if (starts.has(name) && editorFocused()) {
      chord = name;
      onChord(`${shown(name)} pressed, waiting for the next key`);
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    const command = map.get(full);
    if (!command) {
      if (full.includes(' ')) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if ((command.inEditor && !editorFocused()) || (command.when && !command.when())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    run(command);
  }, true);
  return refresh;
}
