// The folder tree.
import { $, ask, el, say, showMenu } from './ui.js';
import { baseName, dirName, docs, env, join, samePath, within } from './docs.js';

const api = window.api;
const expanded = new Set();
let actions;
let drawing = 0;

export function initSidebar(a) {
  actions = a;
  $('folder-new').onclick = () => createIn(env.folder, false);
  $('tree').oncontextmenu = (e) => { if (e.target === $('tree') && env.folder) { e.preventDefault(); showMenu(folderMenu(env.folder, true), e.clientX, e.clientY); } };
}

export const expandedFolders = () => [...expanded];
export function setExpanded(list) { expanded.clear(); list.forEach((p) => expanded.add(p)); }

export async function drawTree() {
  const turn = ++drawing;
  const tree = $('tree');
  $('folder-new').hidden = !env.folder;
  $('folder-name').textContent = env.folder ? baseName(env.folder) || env.folder : 'Folder';
  $('folder-name').title = env.folder || '';
  if (!env.folder) {
    tree.replaceChildren(el('div', { class: 'side-empty' }, el('button', { onclick: actions.openFolder }, 'Open a folder'), ' to browse its files here.'));
    return;
  }
  const rows = [];
  const visit = async (dir, depth) => {
    const list = await api.list(dir);
    if (list.error) {
      if (depth === 0) rows.push(el('div', { class: 'side-empty' }, `Can't read this folder. ${list.error}`));
      return;
    }
    for (const entry of list) {
      const isOpen = entry.isDir && expanded.has(entry.path);
      rows.push(el('button', {
        class: 'row', role: 'treeitem', title: entry.path, 'data-path': entry.path,
        style: `padding-left:${14 + depth * 13}px`,
        onclick: () => {
          if (!entry.isDir) return actions.open(entry.path);
          if (isOpen) expanded.delete(entry.path); else expanded.add(entry.path);
          drawTree();
          actions.changed();
        },
        oncontextmenu: (e) => { e.preventDefault(); showMenu(entry.isDir ? folderMenu(entry.path) : fileMenu(entry.path), e.clientX, e.clientY); },
      }, el('span', { class: `twist${isOpen ? ' open' : ''}` }, entry.isDir ? '▶' : ''), el('span', { class: 'name' }, entry.name)));
      if (isOpen) await visit(entry.path, depth + 1);
    }
  };
  await visit(env.folder, 0);
  if (turn !== drawing) return;
  const scroll = tree.scrollTop;
  tree.replaceChildren(...(rows.length ? rows : [el('div', { class: 'side-empty' }, 'This folder is empty.')]));
  tree.scrollTop = scroll;
  markActive(lastActive);
}

let lastActive = null;
export function markActive(path) {
  lastActive = path;
  for (const row of document.querySelectorAll('#sidebar .row')) row.classList.toggle('active', samePath(row.dataset.path, path));
}

const fileMenu = (path) => [
  { label: 'Open', run: () => actions.open(path) },
  { label: 'Open in split view', run: () => actions.openSplit(path) },
  { label: 'Compare with the current tab', run: () => actions.compareFile(path) },
  null,
  { label: 'Rename…', run: () => renamePath(path) },
  { label: 'Copy path', run: () => navigator.clipboard.writeText(path) },
  { label: 'Show in File Explorer', run: () => api.reveal(path) },
  null,
  { label: 'Move to Recycle Bin', run: () => trashPath(path) },
];
const folderMenu = (path, root = false) => [
  { label: 'New file…', run: () => createIn(path, false) },
  { label: 'New folder…', run: () => createIn(path, true) },
  { label: 'Find in this folder…', run: () => actions.findIn(path) },
  null,
  { label: 'Copy path', run: () => navigator.clipboard.writeText(path) },
  { label: 'Show in File Explorer', run: () => api.reveal(path) },
  null,
  ...(root ? [{ label: 'Close folder', run: actions.closeFolder }] : [
    { label: 'Rename…', run: () => renamePath(path) },
    { label: 'Move to Recycle Bin', run: () => trashPath(path) },
  ]),
];

const badName = (name) => /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name);

async function createIn(dir, isDir) {
  const name = await ask({ title: isDir ? 'New folder' : 'New file', input: '', buttons: ['Create', 'Cancel'] });
  if (!name) return;
  if (badName(name)) return say(`Windows doesn't allow the name "${name}".`);
  const path = join(dir, name);
  const r = await api.create(path, isDir);
  if (r?.error) return say(`Couldn't create ${name}. ${r.error}`);
  if (!samePath(dir, env.folder)) expanded.add(dir);
  await drawTree();
  if (!isDir) actions.open(path);
}

export async function renamePath(path) {
  const old = baseName(path);
  const name = await ask({ title: `Rename ${old}`, input: old, buttons: ['Rename', 'Cancel'] });
  if (!name || name === old) return;
  if (badName(name)) return say(`Windows doesn't allow the name "${name}".`);
  const to = join(dirName(path), name);
  const r = await api.rename(path, to);
  if (r?.error) return say(`Couldn't rename ${old}. ${r.error}`);
  for (const doc of docs) if (within(doc.path, path)) actions.moved(doc, to + doc.path.slice(path.length));
  for (const p of [...expanded]) if (within(p, path)) { expanded.delete(p); expanded.add(to + p.slice(path.length)); }
  drawTree();
}

async function trashPath(path) {
  const name = baseName(path);
  const r = await api.trash(path);
  if (r?.error) return say(`Couldn't delete ${name}. ${r.error}`);
  say(`Moved ${name} to the Recycle Bin`);
  actions.trashed(path);
  drawTree();
}
