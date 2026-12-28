// Shortcuts on a Mac. Command takes the place of Ctrl, except where macOS or Mac habit
// has other keys. Most of those are the ones Sublime Text uses on a Mac.
const OWN = {
  'File: File history…': ['Ctrl+Cmd+H'],
  'File: Close tab': ['Cmd+W'],
  'File: Exit': 'Cmd+Q',
  'Edit: Redo': 'Cmd+Shift+Z',
  'Edit: Move line up': ['Ctrl+Cmd+Up'],
  'Edit: Move line down': ['Ctrl+Cmd+Down'],
  'Edit: Toggle block comment': ['Cmd+Alt+/'],
  'Selection: Expand selection': ['Ctrl+Cmd+Shift+Right'],
  'Selection: Shrink selection': ['Ctrl+Cmd+Shift+Left'],
  'Selection: Select all matches': ['Ctrl+Cmd+G'],
  'Find: Replace…': ['Cmd+Alt+F'],
  'Find: Find next': ['Cmd+G', 'F3'],
  'Find: Find previous': ['Cmd+Shift+G', 'Shift+F3'],
  'Find: Find in notes…': ['Ctrl+Cmd+Shift+F'],
  'View: Split view': ['Cmd+Alt+2'],
  'View: Full screen': ['Ctrl+Cmd+F'],
  'Go: Go to line…': ['Ctrl+G'],
  'Go: Matching bracket': ['Ctrl+M'],
  'Go: Next tab': ['Cmd+Alt+Right'],
  'Go: Previous tab': ['Cmd+Alt+Left'],
  'Go: Last used tab': ['Ctrl+Tab'],
  'Go: Last used tab, backwards': ['Ctrl+Shift+Tab'],
  'Tools: Compare with…': ['Cmd+Alt+C'],
  'Macro: Start recording': ['Ctrl+Q'],
  'Macro: Run macro': ['Ctrl+Shift+Q'],
};
for (let n = 1; n <= 9; n++) OWN[`Go: Tab ${n}`] = [`Cmd+${n}`];

const swap = (keys) => keys?.replaceAll('Ctrl+', 'Cmd+');

// command: { group, title, keys, hint }. A hint only shows keys that something else handles.
export function forMac(command) {
  const own = OWN[`${command.group}: ${command.title}`];
  if (command.hint) return { ...command, hint: own ?? swap(command.hint) };
  return command.keys ? { ...command, keys: own ?? [command.keys].flat().map(swap) } : command;
}

const MODIFIERS = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘' }; // in the order Apple uses
const SYMBOLS = { Up: '↑', Down: '↓', Left: '←', Right: '→', Enter: '↩', Tab: '⇥', Backspace: '⌫', Delete: '⌦', PageUp: '⇞', PageDown: '⇟', Home: '↖', End: '↘' };
// "Cmd+Shift+P" as Mac menus write it: ⇧⌘P
export const inSymbols = (keys) => keys.split(' ').map((press) => {
  const held = press.split('+');
  const key = held.pop();
  return Object.keys(MODIFIERS).filter((name) => held.includes(name)).map((name) => MODIFIERS[name]).join('') + (SYMBOLS[key] || key);
}).join(' ');
