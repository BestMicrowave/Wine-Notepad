// The menu bar at the top of a Mac's screen. The window sends what goes in it.
import { Menu } from 'electron';

// macOS copies and pastes through these, in every box you can type in.
const ROLES = { 'Edit: Cut': 'cut', 'Edit: Copy': 'copy', 'Edit: Paste': 'paste' };
const line = { type: 'separator' };

// groups: [{ label, items }], where an item is { id, label, keys, note, checked, items } or null for
// a line. choose(id, byKeys) is called when one is picked.
export function drawMacMenu({ name, groups, choose, quit }) {
  const item = (it) => {
    if (!it) return line;
    if (ROLES[it.id]) return { role: ROLES[it.id], label: it.label };
    if (it.items) return { label: it.label, submenu: it.items.map(item) };
    return {
      id: it.id, label: it.label, sublabel: it.note, accelerator: it.keys,
      type: it.checked ? 'checkbox' : 'normal', checked: !!it.checked,
      click: (_item, _window, event) => choose(it.id, !!event?.triggeredByAccelerator),
    };
  };
  const [own, ...rest] = groups;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: name,
      submenu: [
        ...own.items.map(item), line, { role: 'services' }, line,
        { role: 'hide', label: `Hide ${name}` }, { role: 'hideOthers' }, { role: 'unhide' }, line,
        { label: `Quit ${name}`, accelerator: 'Cmd+Q', click: quit },
      ],
    },
    ...rest.map(({ label, items }) => ({ label, submenu: items.map(item) })),
    { label: 'Window', role: 'window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, line, { role: 'front' }] },
  ]));
}
