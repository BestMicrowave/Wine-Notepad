// The folder tree.
import { $, ask, el, say, showMenu } from './ui.js';
import { baseName, dirName, env, join, samePath, savesDone, within } from './docs.js';
import { badName, SHOW_FILE, SYSTEM, TRASH } from './system.js';

const api = window.api;
const expanded = new Set();
let actions;
let turn = 0;
let newest = 0; // the turn of the tree on screen
let drawn = ''; // what it shows

export function initSidebar(a) {
  actions = a;
  $('folder-new').onclick = () => createIn(env.folder, false);
  $('tree').oncontextmenu = (e) => { if (e.target === $('tree') && env.folder) { e.preventDefault(); showMenu(folderMenu(env.folder, true), e.clientX, e.clientY); } };
}

export const expandedFolders = () => [...expanded];
export function setExpanded(list) { expanded.clear(); list.forEach((p) => expanded.add(p)); }

export async function drawTree() {
  const mine = ++turn;
  const { folder } = env;
  const tree = $('tree');
  $('folder-new').hidden = !folder;
  $('folder-name').textContent = folder ? baseName(folder) || folder : 'Folder';
  $('folder-name').title = folder || '';
  if (!folder) {
    drawn = '';
    tree.replaceChildren(el('div', { class: 'side-empty' }, el('button', { onclick: actions.openFolder }, 'Open a folder'), ' to browse its files here.'));
    return;
  }
  const rows = [];
  let message = 'This folder is empty.';
  const visit = async (dir, depth) => {
    const list = await api.list(dir);
    if (list.error) {
      if (depth === 0) message = `Can't read this folder. ${list.error}`;
      return;
    }
    for (const entry of list) {
      const isOpen = entry.isDir && expanded.has(entry.path);
      rows.push({ ...entry, depth, isOpen });
      if (isOpen) await visit(entry.path, depth + 1);
    }
  };
  await visit(folder, 0);
  if (folder !== env.folder || mine < newest) return;
  newest = mine;
  // Other programs can change files all the time. A tree that still looks the same is left
  // alone, so that a click in it always lands.
  const looks = JSON.stringify([message, rows]);
  if (looks === drawn) return;
  drawn = looks;
  const scroll = tree.scrollTop;
  const focused = tree.contains(document.activeElement) && document.activeElement.dataset.path;
  tree.replaceChildren(...(rows.length ? rows.map(rowOf) : [el('div', { class: 'side-empty' }, message)]));
  tree.scrollTop = scroll;
  if (focused) [...tree.children].find((row) => row.dataset.path === focused)?.focus({ preventScroll: true });
  markActive(lastActive);
}

function rowOf({ name, path, isDir, isOpen, depth }) {
  const click = () => {
    if (!isDir) return actions.open(path);
    if (isOpen) expanded.delete(path); else expanded.add(path);
    drawTree();
    actions.changed();
  };
  return el('button', {
    class: 'row', role: 'treeitem', title: path, 'data-path': path, style: `padding-left:${14 + depth * 13}px`, onclick: click,
    oncontextmenu: (e) => { e.preventDefault(); showMenu(isDir ? folderMenu(path) : fileMenu(path), e.clientX, e.clientY); },
  }, el('span', { class: `twist${isOpen ? ' open' : ''}` }, isDir ? '▶' : ''), el('span', { class: 'name' }, name));
}

let lastActive = null;
export function markActive(path) {
  lastActive = path;
  for (const row of document.querySelectorAll('#sidebar .row')) row.classList.toggle('active', samePath(row.dataset.path, path));
}

const fileMenu = (path) => [
  { label: 'Open', run: () => actions.open(path) },
  { label: 'Open in split view', run: () => actions.openSplit(path) },
  { label: 'Open in the hex view', run: () => actions.openHex(path) },
  { label: 'Compare with the current tab', run: () => actions.compareFile(path) },
  null,
  { label: 'Rename…', run: () => renamePath(path) },
  { label: 'Copy path', run: () => navigator.clipboard.writeText(path) },
  { label: SHOW_FILE, run: () => api.reveal(path) },
  null,
  { label: `Move to ${TRASH}`, run: () => trashPath(path) },
];
const folderMenu = (path, root = false) => [
  { label: 'New file…', run: () => createIn(path, false) },
  { label: 'New folder…', run: () => createIn(path, true) },
  { label: 'Find in this folder…', run: () => actions.findIn(path) },
  null,
  { label: 'Copy path', run: () => navigator.clipboard.writeText(path) },
  { label: SHOW_FILE, run: () => api.reveal(path) },
  null,
  ...(root ? [{ label: 'Close folder', run: actions.closeFolder }] : [
    { label: 'Rename…', run: () => renamePath(path) },
    { label: `Move to ${TRASH}`, run: () => trashPath(path) },
  ]),
];

async function createIn(dir, isDir) {
  const name = await ask({ title: isDir ? 'New folder' : 'New file', input: '', buttons: ['Create', 'Cancel'] });
  if (!name) return;
  if (badName(name)) return say(`${SYSTEM} doesn't allow the name "${name}".`);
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
  if (badName(name)) return say(`${SYSTEM} doesn't allow the name "${name}".`);
  const to = join(dirName(path), name);
  await savesDone(); // they still go to the old name
  const r = await api.rename(path, to);
  if (r?.error) return say(`Couldn't rename ${old}. ${r.error}`);
  actions.renamed(path, to);
  for (const p of [...expanded]) if (within(p, path)) { expanded.delete(p); expanded.add(to + p.slice(path.length)); }
  drawTree();
}

async function trashPath(path) {
  const name = baseName(path);
  await savesDone();
  const r = await api.trash(path);
  if (r?.error) return say(`Couldn't delete ${name}. ${r.error}`);
  say(`Moved ${name} to the ${TRASH}`);
  actions.trashed(path);
  drawTree();
}
