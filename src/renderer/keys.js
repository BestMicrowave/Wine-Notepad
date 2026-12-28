// Turns key presses into names like "Ctrl+Shift+D" and runs matching commands.
// Punctuation goes by the character typed, since its position differs between keyboards.
const TYPED = { '/': '/', '?': '/', '=': '=', '+': '=', '-': '-', _: '-' };
const NAMED = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };

export const keysOf = (command) => [command.keys || []].flat()[0] || command.hint || '';

export function keyName(e) {
  if (e.getModifierState('AltGraph')) return null;
  let key;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (!e.altKey && TYPED[e.key]) key = TYPED[e.key];
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(-1);
  // Alt with the number pad types a character by its code.
  else if (/^Numpad\d$/.test(e.code) && !e.altKey) key = e.code.slice(-1);
  else if (/^Key[A-Z]$/.test(e.code) && (e.ctrlKey || e.altKey)) key = e.code.slice(3);
  else key = NAMED[e.key] || (e.key.length > 1 ? e.key : null);
  if (!key || ['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${key}`;
}

// commands: [{ keys: 'Ctrl+S' | ['F3', …], hint, run, inEditor }]
export function bindKeys(commands, editorFocused, onChord) {
  const map = new Map();
  const starts = new Set();
  for (const c of commands) {
    for (const keys of [c.keys || []].flat()) {
      map.set(keys, c);
      if (keys.includes(' ')) starts.add(keys.split(' ')[0]);
    }
  }
  let chord = null;
  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const name = keyName(e);
    if (!name) return;
    const full = chord ? `${chord} ${name}` : name;
    if (chord) { chord = null; onChord(''); } else if (starts.has(name) && editorFocused()) {
      chord = name;
      onChord(`${name} pressed, waiting for the next key`);
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    const command = map.get(full);
    if (!command) {
      if (full.includes(' ')) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (command.inEditor && !editorFocused()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    command.run();
  }, true);
}
