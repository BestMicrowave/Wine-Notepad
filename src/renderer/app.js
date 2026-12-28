import * as monaco from 'monaco-editor';
import './style.css';
import { applyTheme, THEMES } from './themes.js';
import { $, ask, el, openPalette, say, showMenu } from './ui.js';
import * as D from './docs.js';
import { drawTree, expandedFolders, initSidebar, markActive, renamePath, setExpanded } from './sidebar.js';
import { initFind, openFind } from './find.js';
import { toHtml } from './markdown.js';
import { printDocument } from './printing.js';
import { initSpelling, nextMistake, pickSpelling, recheck, spellingOn, watchEditor } from './spelling.js';
import { bindKeys, keysOf } from './keys.js';
import { initMenubar } from './menubar.js';
import { checkForUpdates, initUpdates } from './updates.js';
import { APP_NAME, ENCODING_NAMES, SETTINGS } from './defaults.js';
import { fromBase64, lineTools, mapLines, toBase64 } from '../shared/text-tools.js';

const api = window.api;
const { docs, env } = D;

self.MonacoEnvironment = {
  getWorker(_id, label) {
    const name = { json: 'json', css: 'css', scss: 'css', less: 'css', html: 'html', handlebars: 'html', razor: 'html', typescript: 'ts', javascript: 'ts' }[label] || 'editor';
    return new Worker(`workers/${name}.js`);
  },
};

const boot = await api.boot();
const settings = env.settings = { ...SETTINGS, ...(boot.settings.error ? {} : boot.settings) };
if (!THEMES[settings.theme]) settings.theme = SETTINGS.theme;
env.notesDir = boot.notesDir;
env.folder = null;
const session = boot.session?.tabs ? boot.session : null;
let recent = [];

// ---- editors -----------------------------------------------------------

// Loose files rarely have their project around them, so only report syntax errors.
const ts = monaco.typescript || monaco.languages.typescript;
for (const lang of [ts?.javascriptDefaults, ts?.typescriptDefaults]) lang?.setDiagnosticsOptions({ noSemanticValidation: true, noSuggestionDiagnostics: true });

applyTheme(monaco, settings.theme);
const editorOptions = () => ({
  fontSize: settings.fontSize,
  fontFamily: `${settings.fontFamily ? `"${settings.fontFamily.replace(/["\\]/g, '')}", ` : ''}"Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace`,
  wordWrap: settings.wrap ? 'on' : 'off',
  minimap: { enabled: settings.minimap, renderCharacters: false },
  renderWhitespace: settings.whitespace ? 'all' : 'selection',
  lineNumbers: settings.lineNumbers ? 'on' : 'off',
});
const editors = [];
initSpelling({
  editors, settings, set, focusEditor: () => focusEditor(), ed: () => ed(),
  systemLanguage: boot.language, pathOf: (model) => docs.find((d) => d.model === model)?.path,
}, $('panes'));
const shown = [null, null]; // document in each pane
let pane = 0;
let split = false;

function makeEditor(i) {
  const editor = monaco.editor.create($(`pane${i}`), {
    ...editorOptions(), model: null, theme: 'current', automaticLayout: true, glyphMargin: true, folding: true,
    multiCursorModifier: 'ctrlCmd', scrollBeyondLastLine: true, smoothScrolling: true, mouseWheelZoom: false, fixedOverflowWidgets: true,
    bracketPairColorization: { enabled: false }, guides: { indentation: true }, padding: { top: 8 }, dropIntoEditor: { enabled: false },
    unicodeHighlight: { ambiguousCharacters: false }, lineNumbersMinChars: 4, largeFileOptimizations: true, stickyScroll: { enabled: false },
  });
  editor.onDidFocusEditorText(() => { if (pane !== i) { pane = i; activated(); } });
  editor.onDidChangeCursorSelection(() => { if (pane === i) drawPosition(); saveSoon(); });
  editor.onDidScrollChange(() => saveSoon());
  editor.onMouseDown((e) => {
    if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) toggleBookmark(shown[i], e.target.position.lineNumber);
  });
  editors[i] = editor;
  watchEditor(editor);
}
makeEditor(0);

const current = () => shown[pane];
const ed = () => editors[pane];
const editorFocused = () => !!editors.find((e) => e?.hasTextFocus());
const focusEditor = () => ed().focus();

function show(doc, i = pane, { focus = true } = {}) {
  const old = shown[i];
  if (old !== doc) {
    if (old && !old.model.isDisposed()) old.views[i] = editors[i].saveViewState();
    shown[i] = doc;
    editors[i].setModel(doc?.model ?? null);
    if (doc?.views[i]) editors[i].restoreViewState(doc.views[i]);
  }
  if (doc) { mru = [doc, ...mru.filter((d) => d !== doc)]; pane = i; }
  $('empty').hidden = !!doc || i !== 0 || split;
  activated();
  if (focus && doc) editors[i].focus();
}

function activated() {
  drawTabs();
  drawStatus();
  drawNotice();
  drawPreview();
  markActive(current()?.path);
  drawTitle();
  saveSoon();
}
function drawTitle() {
  const doc = current();
  $('wintitle').textContent = doc ? (doc.path && !D.isNote(doc) ? doc.path : D.title(doc)) : APP_NAME;
  document.title = doc ? `${D.title(doc)} - ${APP_NAME}` : APP_NAME;
}

// ---- document events ---------------------------------------------------

let mru = [];
let statusTimer;
D.hooks.changed = (doc, stateChanged) => {
  drawTabs();
  if (stateChanged) {
    drawNotice();
    if (doc === current()) activated();
  }
  if (doc === current()) { clearTimeout(statusTimer); statusTimer = setTimeout(() => { drawStatus(); drawTitle(); drawPreview(); }, 200); }
  saveSoon();
};
D.hooks.removed = (doc, at) => {
  mru = mru.filter((d) => d !== doc);
  const next = mru.find((d) => docs.includes(d)) || docs[Math.min(at, docs.length - 1)] || null;
  const active = pane;
  for (const i of [1, 0]) if (shown[i] === doc) show(next, i, { focus: false });
  pane = split ? active : 0;
  if (!docs.length && split) toggleSplit();
  activated();
  if (next) focusEditor();
};
D.hooks.replaced = (doc, change) => {
  const views = editors.map((e, i) => shown[i] === doc && e.saveViewState());
  change();
  views.forEach((v, i) => v && editors[i].restoreViewState(v));
};

async function open(path, i = pane) {
  const doc = await D.openPath(path);
  if (!doc) { recent = recent.filter((p) => !D.samePath(p, path)); return null; }
  if (!D.isNote(doc)) recent = [path, ...recent.filter((p) => !D.samePath(p, path))].slice(0, 20);
  show(doc, i);
  return doc;
}
async function openMany(entries) {
  for (const { path, isDir } of entries) if (isDir) await showFolder(path); else await open(path);
}
const newFile = () => show(D.addUntitled());
const newNote = async () => { const doc = await D.newNote(); if (doc) show(doc); };

async function setFolder(path) {
  env.folder = path || null;
  api.watch(env.folder);
  await drawTree();
  saveSoon();
}
async function showFolder(path) {
  if (!settings.sidebar) set('sidebar', true);
  await setFolder(path);
}
let index = { folder: null, files: [] };
async function folderFiles() {
  if (!env.folder) return [];
  if (index.folder !== env.folder) {
    const folder = env.folder;
    const files = await api.index(folder);
    index = { folder, files: files.error ? [] : files };
  }
  return index.files;
}
api.onDirChanged(() => { index.folder = null; drawTree(); D.checkDisk(); });

// ---- tabs --------------------------------------------------------------

let tabsKey = '';
let dragged = null;
function drawTabs() {
  const state = docs.map((d) => [d.id, D.title(d), d.path, D.isDirty(d) && !(D.isNote(d) && !d.conflict), d.missing, d === current(), split && d === shown[1 - pane]]);
  const key = JSON.stringify(state);
  if (key === tabsKey) return;
  tabsKey = key;
  $('tabs').replaceChildren(...docs.map((doc, i) => {
    const [, name, , dirty, missing, active, other] = state[i];
    return el('div', {
      class: `tab${active ? ' active' : ''}${dirty ? ' dirty' : ''}${missing ? ' missing' : ''}${other ? ' other' : ''}`,
      role: 'tab', 'aria-selected': String(active), title: doc.path || name, draggable: true,
      onmousedown: (e) => { if (e.button === 0 && !e.target.closest('.close')) show(doc, pane, { focus: false }); if (e.button === 1) e.preventDefault(); },
      onmouseup: (e) => { if (e.button === 0 && !e.target.closest('.close')) focusEditor(); },
      onauxclick: (e) => { if (e.button === 1) D.close(doc); },
      oncontextmenu: (e) => { e.preventDefault(); showMenu(tabMenu(doc), e.clientX, e.clientY); },
      ondragstart: (e) => { dragged = doc; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-tab', doc.id); },
      ondragover: (e) => { if (dragged) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
      ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); moveTab(dragged, doc); } },
      ondragend: () => { dragged = null; tabsKey = ''; drawTabs(); },
    }, el('span', { class: 'name' }, name),
    el('button', { class: 'close', 'aria-label': `Close ${name}`, tabIndex: -1, onclick: () => D.close(doc) }, '×'));
  }));
  $('tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function moveTab(doc, before) {
  if (doc === before) return;
  docs.splice(docs.indexOf(doc), 1);
  docs.splice(docs.indexOf(before), 0, doc);
  dragged = null;
  drawTabs();
  saveSoon();
}
$('tabs').addEventListener('wheel', (e) => { $('tabs').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
$('tabbar').ondblclick = (e) => { if (e.target === $('tabbar') || e.target === $('tabs')) newFile(); };
$('new-tab').onclick = newFile;

async function closeAll(list) { for (const doc of [...list]) if (!(await D.close(doc))) return; }
const tabMenu = (doc) => [
  { label: 'Close', keys: 'Ctrl+W', run: () => D.close(doc) },
  { label: 'Close other tabs', run: () => closeAll(docs.filter((d) => d !== doc)) },
  { label: 'Close tabs to the right', run: () => closeAll(docs.slice(docs.indexOf(doc) + 1)) },
  null,
  { label: 'Save', run: () => D.save(doc) },
  { label: 'Save as…', run: () => D.save(doc, { as: true }) },
  ...(doc.path && doc.mtime ? [
    null,
    ...(D.isNote(doc) ? [] : [{ label: 'Rename…', run: () => renamePath(doc.path) }]),
    { label: 'Copy path', run: () => navigator.clipboard.writeText(doc.path) },
    { label: 'Show in File Explorer', run: () => api.reveal(doc.path) },
  ] : []),
];

function reopenClosed() {
  const last = D.closed.pop();
  if (!last) return say('No closed tabs to reopen.');
  if (last.path) open(last.path); else show(D.addUntitled(last));
}
function step(by) {
  if (docs.length) show(docs[(docs.indexOf(current()) + by + docs.length) % docs.length]);
}

// Ctrl+Tab walks tabs in most recently used order until Ctrl is released.
let cycle = null;
function cycleTabs(by) {
  if (docs.length < 2) return;
  if (!cycle) cycle = { list: [...mru, ...docs.filter((d) => !mru.includes(d))], at: 0 };
  const list = cycle.list = cycle.list.filter((d) => docs.includes(d));
  cycle.at = (cycle.at + by + list.length) % list.length;
  show(list[cycle.at]);
  mru = list;
}
addEventListener('keyup', (e) => {
  if (e.key !== 'Control' || !cycle) return;
  cycle = null;
  const doc = current();
  if (doc) mru = [doc, ...mru.filter((d) => d !== doc)];
});

// ---- notice, status, preview -------------------------------------------

function drawNotice() {
  const doc = current();
  const box = $('notice');
  box.hidden = !doc || !(doc.conflict || doc.missing || doc.damaged);
  if (box.hidden) return;
  if (doc.missing) box.replaceChildren(el('span', {}, 'This file was moved or deleted. Its text is still here.'), el('button', { class: 'btn', onclick: () => D.save(doc) }, 'Save it again'));
  else if (doc.conflict) {
    box.replaceChildren(
      el('span', {}, 'Another program changed this file while you had unsaved edits.'),
      el('button', { class: 'btn', onclick: () => D.reload(doc) }, 'Load that version'),
      el('button', { class: 'btn', onclick: () => D.keepMine(doc) }, 'Keep mine and save'),
    );
  } else {
    box.replaceChildren(
      el('span', {}, `Some characters here can't be read as ${ENCODING_NAMES[doc.encoding]}. Saving would change them.`),
      el('button', { class: 'btn', onclick: pickEncoding }, 'Try another encoding'),
    );
  }
}

function drawPosition() {
  const doc = current();
  if (!doc) { $('st-pos').textContent = ''; return; }
  const all = ed().getSelections() || [];
  const picked = all.reduce((n, s) => n + doc.model.getValueLengthInRange(s), 0);
  const at = ed().getPosition();
  $('st-pos').textContent = all.length > 1
    ? `${all.length} cursors${picked ? `, ${picked.toLocaleString()} selected` : ''}`
    : `Line ${at.lineNumber}, column ${at.column}${picked ? `, ${picked.toLocaleString()} selected` : ''}`;
}
const languageName = (id) => monaco.languages.getLanguages().find((l) => l.id === id)?.aliases?.[0] || id;
function drawStatus() {
  const doc = current();
  drawPosition();
  for (const id of ['st-indent', 'st-eol', 'st-enc', 'st-lang', 'st-count']) $(id).hidden = !doc;
  if (!doc) return;
  const { tabSize, insertSpaces } = doc.model.getOptions();
  $('st-indent').textContent = `${insertSpaces ? 'Spaces' : 'Tabs'}: ${tabSize}`;
  $('st-eol').textContent = doc.model.getEOL() === '\r\n' ? 'CRLF' : 'LF';
  $('st-enc').textContent = ENCODING_NAMES[doc.encoding];
  $('st-lang').textContent = languageName(doc.model.getLanguageId());
  const chars = doc.model.getValueLength();
  const words = chars < 2e6 ? (doc.model.getValue().match(/\S+/g) || []).length : null;
  $('st-count').textContent = words === null ? `${chars.toLocaleString()} characters` : `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;
}

let previewOn = false;
function drawPreview() {
  const doc = current();
  const visible = previewOn && doc?.model.getLanguageId() === 'markdown';
  $('preview').hidden = !visible;
  if (visible) $('preview').innerHTML = toHtml(doc.model.getValue(), doc.path ? D.dirName(doc.path) : env.folder || '', D.within(doc.path, env.folder) ? env.folder : '');
}
$('preview').addEventListener('click', (e) => {
  const link = e.target.closest('a');
  if (!link) return;
  e.preventDefault();
  if (/^(https?|mailto):/i.test(link.getAttribute('href') || '')) window.open(link.href);
});
function togglePreview() {
  const doc = current();
  if (!previewOn && doc && doc.model.getLanguageId() !== 'markdown') return say('Preview works on Markdown files and notes. Set the language to Markdown to use it here.');
  previewOn = !previewOn;
  drawPreview();
}

function print() {
  const doc = current();
  if (!doc) return;
  printDocument({
    title: D.title(doc), text: doc.model.getValue(), tabSize: doc.model.getOptions().tabSize,
    numbered: settings.lineNumbers && !['plaintext', 'markdown'].includes(doc.model.getLanguageId()),
    preview: !$('preview').hidden && $('preview'),
  });
}

function toggleSplit() {
  if (!split) {
    if (!current()) return;
    split = true;
    $('pane1').hidden = false;
    if (!editors[1]) makeEditor(1);
    const doc = current();
    show(mru.find((d) => d !== doc) || doc, 1);
  } else {
    const keep = current();
    split = false;
    if (shown[1] && !shown[1].model.isDisposed()) shown[1].views[1] = editors[1].saveViewState();
    editors[1].setModel(null);
    shown[1] = null;
    $('pane1').hidden = true;
    pane = 0;
    show(keep, 0);
  }
}

// ---- bookmarks ---------------------------------------------------------

function toggleBookmark(doc = current(), line = ed().getPosition()?.lineNumber) {
  if (!doc) return;
  const lines = D.bookmarkLines(doc);
  D.setBookmarks(doc, lines.includes(line) ? lines.filter((n) => n !== line) : [...lines, line]);
  saveSoon();
}
function goBookmark(by) {
  const doc = current();
  const lines = doc ? D.bookmarkLines(doc) : [];
  if (!lines.length) return say('No bookmarks in this file. Press Ctrl+F2 to add one.');
  const here = ed().getPosition().lineNumber;
  const line = by > 0 ? lines.find((n) => n > here) ?? lines[0] : lines.findLast((n) => n < here) ?? lines.at(-1);
  ed().setPosition({ lineNumber: line, column: 1 });
  ed().revealLineInCenterIfOutsideViewport(line);
}

// ---- text tools --------------------------------------------------------

// Runs fn on each selection, or on the whole file when nothing is selected.
function edit(fn, { wholeLines = false } = {}) {
  const doc = current();
  if (!doc) return;
  const { model } = doc;
  let ranges = ed().getSelections().filter((s) => !s.isEmpty());
  if (!ranges.length) ranges = [model.getFullModelRange()];
  else if (wholeLines) {
    ranges = ranges.map((s) => {
      const end = s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber;
      return new monaco.Range(s.startLineNumber, 1, end, model.getLineMaxColumn(end));
    });
  }
  let edits;
  try { edits = ranges.map((range) => ({ range, text: fn(model.getValueInRange(range)) })); } catch { return say('That text can\'t be converted.'); }
  ed().pushUndoStop();
  ed().executeEdits('tools', edits);
  ed().pushUndoStop();
  focusEditor();
}
const lineTool = (fn) => () => edit((text) => mapLines(text, fn), { wholeLines: true });
const insert = (text) => { if (current()) { ed().executeEdits('insert', ed().getSelections().map((range) => ({ range, text, forceMoveMarkers: true }))); focusEditor(); } };

function act(id) {
  return () => {
    if (!current()) return;
    ed().focus();
    const action = ed().getAction(id);
    if (action) action.run(); else ed().trigger('menu', id, null);
  };
}

// ---- settings ----------------------------------------------------------

function set(key, value) {
  settings[key] = value;
  applySettings();
  api.saveSettings(settings);
}
function applySettings() {
  for (const e of editors) e?.updateOptions(editorOptions());
  $('sidebar').hidden = $('side-resize').hidden = !settings.sidebar;
  document.documentElement.style.setProperty('--side-width', `${settings.sideWidth}px`);
}
const toggle = (key) => () => set(key, !settings[key]);
const zoom = (by) => () => set('fontSize', by ? Math.min(48, Math.max(7, settings.fontSize + by)) : SETTINGS.fontSize);
addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); e.stopPropagation(); zoom(e.deltaY < 0 ? 1 : -1)(); } }, { passive: false, capture: true });

$('side-resize').onpointerdown = (e) => {
  e.target.setPointerCapture(e.pointerId);
  e.target.onpointermove = (m) => { settings.sideWidth = Math.min(520, Math.max(150, m.clientX)); applySettings(); };
  e.target.onpointerup = () => { e.target.onpointermove = null; api.saveSettings(settings); };
};

function pickTheme() {
  const before = settings.theme;
  openPalette((query) => ({ query, items: Object.keys(THEMES).map((name) => ({ label: name, detail: THEMES[name].dark ? 'Dark' : 'Light', run: () => { applyTheme(monaco, name); set('theme', name); focusEditor(); } })) }),
    { placeholder: 'Choose a colour theme', onhover: (item) => applyTheme(monaco, item.label), oncancel: () => applyTheme(monaco, before) });
}
async function pickFont() {
  const name = await ask({ title: 'Editor font', text: 'Type the name of a font installed on this computer.', input: settings.fontFamily || 'Cascadia Mono', buttons: ['Use font', 'Cancel'] });
  if (name) set('fontFamily', name);
}
function pickLanguage() {
  const doc = current();
  if (!doc) return;
  openPalette((query) => ({ query, items: monaco.languages.getLanguages().filter((l) => !l.id.includes('.')).map((l) => ({
    label: l.aliases?.[0] || l.id,
    run: () => { monaco.editor.setModelLanguage(doc.model, l.id); doc.languageSet = true; activated(); focusEditor(); },
  })).sort((a, b) => a.label.localeCompare(b.label)) }), { placeholder: 'Highlight this file as' });
}
function pickIndent() {
  const doc = current();
  if (!doc) return;
  const choice = (insertSpaces, tabSize) => ({
    label: insertSpaces ? `Indent with ${tabSize} spaces` : `Indent with tabs, ${tabSize} wide`,
    run: () => { doc.model.updateOptions({ insertSpaces, tabSize, indentSize: tabSize }); settings.insertSpaces = insertSpaces; settings.tabSize = tabSize; api.saveSettings(settings); drawStatus(); focusEditor(); },
  });
  openPalette((query) => ({ query, items: [
    ...[2, 4, 8].map((n) => choice(true, n)), ...[2, 4, 8].map((n) => choice(false, n)),
    { label: 'Convert indentation to spaces', run: act('editor.action.indentationToSpaces') },
    { label: 'Convert indentation to tabs', run: act('editor.action.indentationToTabs') },
  ] }), { placeholder: 'Indentation' });
}
function pickEncoding() {
  const doc = current();
  if (!doc) return;
  const items = Object.entries(ENCODING_NAMES).map(([id, name]) => ({
    label: `Save as ${name}`, detail: id === doc.encoding ? 'Current' : '',
    run: () => { doc.encoding = id; if (doc.path) { doc.savedVersion = -1; D.backup(doc); } activated(); focusEditor(); },
  }));
  if (doc.path && doc.mtime && !D.isDirty(doc)) {
    items.push(...Object.entries(ENCODING_NAMES).map(([id, name]) => ({ label: `Reopen as ${name}`, run: async () => { await D.reload(doc, { force: id }); focusEditor(); } })));
  }
  openPalette((query) => ({ query, items }), { placeholder: 'Encoding' });
}
const setEol = (eol) => () => { const doc = current(); if (doc) { doc.model.pushEOL(eol); D.hooks.changed(doc); drawStatus(); } };
$('st-eol').onclick = (e) => showMenu([
  { label: 'CRLF (Windows)', checked: current().model.getEOL() === '\r\n', run: setEol(1) },
  { label: 'LF (Linux, macOS)', checked: current().model.getEOL() === '\n', run: setEol(0) },
], e.clientX - 40, innerHeight - 90);
$('st-indent').onclick = pickIndent;
$('st-enc').onclick = pickEncoding;
$('st-lang').onclick = pickLanguage;

// ---- palettes ----------------------------------------------------------

function gotoAnything(value = '') {
  let files = [];
  let notes = [];
  const source = (text) => {
    const line = text.match(/^(.*?):(\d*)$/);
    if (line && !line[1]) {
      const n = Number(line[2]);
      const max = current()?.model.getLineCount() || 1;
      return { query: '', items: current() && n ? [{ label: `Go to line ${Math.min(n, max)}`, run: () => jump(Math.min(n, max)) }] : [], empty: `Type a line number from 1 to ${max}.` };
    }
    const query = line ? line[1] : text;
    const seen = new Set();
    const items = [];
    const add = (path, label, detail) => {
      const key = path.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ label, detail, run: async () => { if (await open(path) && line?.[2]) jump(Number(line[2])); } });
    };
    for (const d of mru) {
      if (d.path) seen.add(d.path.toLowerCase());
      items.push({ label: D.title(d), detail: d.path ? D.dirName(d.path) : 'Not saved yet', run: () => { show(d); if (line?.[2]) jump(Number(line[2])); } });
    }
    notes.forEach((n) => add(n.path, n.title, 'Note'));
    recent.forEach((p) => add(p, D.baseName(p), D.dirName(p)));
    files.forEach((p) => add(p, D.relative(env.folder, p), ''));
    return { query, items, empty: env.folder ? 'No file matches.' : 'No file matches. Open a folder to search all of its files.' };
  };
  const palette = openPalette(source, { value, placeholder: 'Go to a file, or type : and a line number', oncancel: focusEditor });
  folderFiles().then((list) => { files = list; if (list.length) palette.refresh(); });
  api.notes().then((list) => { if (list.length) { notes = list; palette.refresh(); } });
}
async function openNote() {
  const notes = await api.notes();
  if (notes.error) return say(`Couldn't list your notes. ${notes.error}`);
  const day = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });
  const items = notes.map((n) => ({ label: n.title, detail: n.mtime ? day.format(n.mtime) : '', run: () => open(n.path) }));
  openPalette((query) => ({ query, items, empty: notes.length ? 'No note matches.' : 'You have no notes yet. Press Ctrl+Alt+N to start one.' }), { placeholder: 'Open a note', oncancel: focusEditor });
}
function jump(line, column = 1) {
  const doc = current();
  if (!doc) return;
  ed().setPosition(doc.model.validatePosition({ lineNumber: line, column }));
  ed().revealLineInCenter(ed().getPosition().lineNumber);
  focusEditor();
}
function commandPalette() {
  const own = commands.filter((c) => !c.hidden).map((c) => ({ label: `${c.group}: ${c.title.replace('…', '')}`, keys: keysOf(c), run: c.run }));
  const extra = current() ? ed().getSupportedActions().filter((a) => a.label && !/^(editor\.action\.(quickCommand|gotoLine|setSelectionAnchor)|.*accessib)/i.test(a.id)).map((a) => ({ label: `Editor: ${a.label}`, run: act(a.id) })) : [];
  openPalette((query) => ({ query, items: [...own, ...extra] }), { placeholder: 'Type a command', oncancel: focusEditor });
}

// ---- commands ----------------------------------------------------------

const c = (group, title, keys, run, more) => ({ group, title, keys, run, ...more });
const editorOnly = { inEditor: true };
const commands = [
  c('File', 'New file', 'Ctrl+N', newFile),
  c('File', 'New note', 'Ctrl+Alt+N', newNote),
  c('File', 'Open file…', 'Ctrl+O', openFiles),
  c('File', 'Open note…', 'Ctrl+Alt+O', openNote),
  c('File', 'Open folder…', 'Ctrl+Shift+O', () => openFolder()),
  c('File', 'Close folder', null, () => setFolder(null), { divider: true }),
  c('File', 'Save', 'Ctrl+S', () => current() && D.save(current())),
  c('File', 'Save as…', 'Ctrl+Shift+S', () => current() && D.save(current(), { as: true })),
  c('File', 'Save all', 'Ctrl+Alt+S', async () => { for (const d of [...docs]) if (D.isDirty(d) && !(await D.save(d))) return; }, { divider: true }),
  c('File', 'Print…', 'Ctrl+Alt+P', print, { divider: true }),
  c('File', 'Close tab', ['Ctrl+W', 'Ctrl+F4'], () => current() && D.close(current())),
  c('File', 'Close all tabs', null, () => closeAll(docs)),
  c('File', 'Reopen closed tab', 'Ctrl+Shift+T', reopenClosed, { divider: true }),
  c('File', 'Exit', null, () => api.quit(), { hint: 'Alt+F4' }),

  c('Edit', 'Undo', null, act('undo'), { hint: 'Ctrl+Z' }),
  c('Edit', 'Redo', null, act('redo'), { hint: 'Ctrl+Y', divider: true }),
  c('Edit', 'Cut', null, act('editor.action.clipboardCutAction'), { hint: 'Ctrl+X' }),
  c('Edit', 'Copy', null, act('editor.action.clipboardCopyAction'), { hint: 'Ctrl+C' }),
  c('Edit', 'Paste', null, async () => { const text = await api.readClipboard(); if (typeof text === 'string' && current()) { focusEditor(); ed().trigger('menu', 'paste', { text }); } }, { hint: 'Ctrl+V', divider: true }),
  c('Edit', 'Duplicate line or selection', 'Ctrl+Shift+D', act('editor.action.duplicateSelection'), editorOnly),
  c('Edit', 'Delete line', 'Ctrl+Shift+K', act('editor.action.deleteLines'), editorOnly),
  c('Edit', 'Join lines', 'Ctrl+J', act('editor.action.joinLines'), editorOnly),
  c('Edit', 'Move line up', 'Ctrl+Shift+Up', act('editor.action.moveLinesUpAction'), editorOnly),
  c('Edit', 'Move line down', 'Ctrl+Shift+Down', act('editor.action.moveLinesDownAction'), editorOnly),
  c('Edit', 'Toggle comment', 'Ctrl+/', act('editor.action.commentLine'), editorOnly),
  c('Edit', 'Toggle block comment', 'Ctrl+Shift+/', act('editor.action.blockComment'), { ...editorOnly, divider: true }),
  c('Edit', 'Insert date and time', 'F5', () => insert(new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })), editorOnly),

  c('Selection', 'Select all', null, act('editor.action.selectAll'), { hint: 'Ctrl+A' }),
  c('Selection', 'Select line', 'Ctrl+L', act('expandLineSelection'), editorOnly),
  c('Selection', 'Expand selection', 'Alt+Shift+Right', act('editor.action.smartSelect.expand'), editorOnly),
  c('Selection', 'Shrink selection', 'Alt+Shift+Left', act('editor.action.smartSelect.shrink'), { ...editorOnly, divider: true }),
  c('Selection', 'Add next match', 'Ctrl+D', act('editor.action.addSelectionToNextFindMatch'), editorOnly),
  c('Selection', 'Select all matches', 'Alt+F3', act('editor.action.selectHighlights'), editorOnly),
  c('Selection', 'Split into lines', 'Ctrl+Shift+L', act('editor.action.insertCursorAtEndOfEachLineSelected'), editorOnly),
  c('Selection', 'Add cursor above', 'Ctrl+Alt+Up', act('editor.action.insertCursorAbove'), editorOnly),
  c('Selection', 'Add cursor below', 'Ctrl+Alt+Down', act('editor.action.insertCursorBelow'), editorOnly),

  c('Find', 'Find…', 'Ctrl+F', act('actions.find')),
  c('Find', 'Replace…', 'Ctrl+H', act('editor.action.startFindReplaceAction')),
  c('Find', 'Find next', 'F3', act('editor.action.nextMatchFindAction')),
  c('Find', 'Find previous', 'Shift+F3', act('editor.action.previousMatchFindAction'), { divider: true }),
  c('Find', 'Find in files…', 'Ctrl+Shift+F', () => openFind(selectedText()), { divider: true }),
  c('Find', 'Toggle bookmark', 'Ctrl+F2', () => toggleBookmark()),
  c('Find', 'Next bookmark', 'F2', () => goBookmark(1)),
  c('Find', 'Previous bookmark', 'Shift+F2', () => goBookmark(-1)),
  c('Find', 'Clear bookmarks', null, () => { if (current()) { D.setBookmarks(current(), []); saveSoon(); } }),

  c('View', 'Sidebar', 'Ctrl+K Ctrl+B', toggle('sidebar'), { on: () => settings.sidebar }),
  c('View', 'Minimap', null, toggle('minimap'), { on: () => settings.minimap }),
  c('View', 'Word wrap', 'Alt+Z', toggle('wrap'), { on: () => settings.wrap }),
  c('View', 'Line numbers', null, toggle('lineNumbers'), { on: () => settings.lineNumbers }),
  c('View', 'Spaces and tabs', null, toggle('whitespace'), { on: () => settings.whitespace, divider: true }),
  c('View', 'Split view', 'Alt+Shift+2', toggleSplit, { on: () => split }),
  c('View', 'Markdown preview', 'Ctrl+Shift+M', togglePreview, { on: () => previewOn, divider: true }),
  c('View', 'Fold all', 'Ctrl+K Ctrl+1', act('editor.foldAll'), editorOnly),
  c('View', 'Unfold all', 'Ctrl+K Ctrl+J', act('editor.unfoldAll'), { ...editorOnly, divider: true }),
  c('View', 'Larger text', ['Ctrl+=', 'Ctrl+Shift+='], zoom(1)),
  c('View', 'Smaller text', 'Ctrl+-', zoom(-1)),
  c('View', 'Reset text size', 'Ctrl+0', zoom(0)),
  c('View', 'Full screen', 'F11', () => api.fullscreen()),

  c('Go', 'Go to file…', 'Ctrl+P', () => gotoAnything()),
  c('Go', 'Go to line…', 'Ctrl+G', () => gotoAnything(':')),
  c('Go', 'Go to symbol…', 'Ctrl+R', act('editor.action.quickOutline')),
  c('Go', 'Matching bracket', 'Ctrl+M', act('editor.action.jumpToBracket'), { ...editorOnly, divider: true }),
  c('Go', 'Next tab', 'Ctrl+PageDown', () => step(1)),
  c('Go', 'Previous tab', 'Ctrl+PageUp', () => step(-1)),
  c('Go', 'Last used tab', 'Ctrl+Tab', () => cycleTabs(1)),
  c('Go', 'Last used tab, backwards', 'Ctrl+Shift+Tab', () => cycleTabs(-1), { hidden: true }),
  ...Array.from({ length: 9 }, (_, i) => c('Go', `Tab ${i + 1}`, `Alt+${i + 1}`, () => docs[i] && show(docs[i]), { hidden: true })),

  c('Tools', 'Command palette…', ['Ctrl+Shift+P', 'F1'], () => commandPalette(), { divider: true }),
  c('Tools', 'Check spelling', null, () => { set('spelling', !spellingOn()); recheck(0); }, { on: spellingOn }),
  c('Tools', 'Next misspelled word', 'F7', nextMistake, { divider: true }),
  c('Tools', 'Sort lines A to Z', 'F9', lineTool(lineTools.sortUp), editorOnly),
  c('Tools', 'Sort lines Z to A', null, lineTool(lineTools.sortDown)),
  c('Tools', 'Reverse lines', null, lineTool(lineTools.reverse)),
  c('Tools', 'Remove duplicate lines', null, lineTool(lineTools.unique)),
  c('Tools', 'Remove empty lines', null, lineTool(lineTools.dropEmpty)),
  c('Tools', 'Trim trailing spaces', null, lineTool(lineTools.trimEnds), { divider: true }),
  c('Tools', 'UPPERCASE', 'Ctrl+K Ctrl+U', act('editor.action.transformToUppercase'), editorOnly),
  c('Tools', 'lowercase', 'Ctrl+K Ctrl+L', act('editor.action.transformToLowercase'), editorOnly),
  c('Tools', 'Title Case', null, act('editor.action.transformToTitlecase'), { divider: true }),
  c('Tools', 'Format document', 'Alt+Shift+F', () => { const a = current() && ed().getAction('editor.action.formatDocument'); if (a?.isSupported()) a.run(); else say('Formatting works for JSON, HTML, CSS, JavaScript and TypeScript.'); }),
  c('Tools', 'Base64 encode', null, () => edit(toBase64)),
  c('Tools', 'Base64 decode', null, () => edit(fromBase64)),
  c('Tools', 'URL encode', null, () => edit(encodeURIComponent)),
  c('Tools', 'URL decode', null, () => edit(decodeURIComponent)),

  c('Preferences', 'Colour theme…', null, pickTheme),
  c('Preferences', 'Editor font…', null, pickFont, { divider: true }),
  c('Preferences', 'Language…', null, pickLanguage),
  c('Preferences', 'Indentation…', null, pickIndent),
  c('Preferences', 'Encoding…', null, pickEncoding, { divider: true }),
  c('Preferences', 'Spelling…', null, pickSpelling),
  c('Preferences', 'Open .txt files by default…', null, makeDefault, { divider: true, hidden: api.platform !== 'win32' }),
  c('Preferences', 'Check for updates…', null, () => checkForUpdates(boot.version)),
  c('Preferences', `About ${APP_NAME}`, null, () => ask({ title: `${APP_NAME} ${boot.version}`, text: `Notes are kept in\n${env.notesDir}` })),
];
const selectedText = () => { const s = current() && ed().getSelection(); return s && s.startLineNumber === s.endLineNumber ? current().model.getValueInRange(s) : ''; };
async function makeDefault() {
  const go = await ask({
    title: `Open .txt files with ${APP_NAME}`,
    text: `Windows asks you to choose this yourself. In the settings that open, find ${APP_NAME}, click .txt, choose ${APP_NAME} and click Set default.`,
    buttons: ['Open settings', 'Cancel'],
  });
  if (go === 0) api.defaultApps();
}
async function openFiles() {
  const list = await api.openDialog(settings.lastFolder);
  if (list.error || !list.length) return;
  D.useFolder(D.dirName(list[0]));
  openMany(list.map((path) => ({ path })));
}
async function openFolder() { const path = await api.folderDialog(settings.lastFolder); if (path && !path.error) showFolder(path); }

initMenubar(commands, focusEditor);
bindKeys(commands, editorFocused, say);

$('empty').append(...['New file', 'New note', 'Open file…', 'Open note…', 'Open folder…', 'Command palette…'].map((name) => {
  const cmd = commands.find((x) => x.title === name);
  return el('button', { onclick: cmd.run }, cmd.title.replace('…', ''), el('kbd', {}, keysOf(cmd)));
}));

// ---- drag and drop -----------------------------------------------------

addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }, true);
addEventListener('drop', async (e) => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.stopPropagation();
  const entries = [...e.dataTransfer.items].filter((i) => i.kind === 'file')
    .map((i) => ({ isDir: !!i.webkitGetAsEntry()?.isDirectory, path: api.pathOf(i.getAsFile()) })).filter((x) => x.path);
  openMany(entries);
}, true);

// ---- wiring and start --------------------------------------------------

initSidebar({
  open, openFolder, changed: saveSoon,
  openSplit: async (path) => { if (!split) toggleSplit(); open(path, split ? 1 : 0); },
  findIn: (path) => openFind('', path),
  closeFolder: () => setFolder(null),
  moved: (doc, path) => {
    doc.path = path;
    if (!doc.languageSet) monaco.editor.setModelLanguage(doc.model, D.languageFor(path));
    activated();
  },
  trashed: (path) => { for (const d of docs.filter((x) => D.within(x.path, path) && !D.isDirty(x))) D.remove(d); D.checkDisk(); },
});
initFind({
  focusEditor,
  goTo: async (path, doc, m) => {
    if (doc && docs.includes(doc)) show(doc);
    else if (!path || !(await open(path))) return;
    ed().setSelection(new monaco.Range(m.line, m.column, m.line, m.column + m.length));
    ed().revealLineInCenter(m.line);
  },
});

let saveTimer = null;
let restored = false;
function saveSoon() {
  if (restored) saveTimer ??= setTimeout(saveSession, 600);
}
function saveSession() {
  clearTimeout(saveTimer);
  saveTimer = null;
  // Closed before the last session finished loading: keep the tabs still to come.
  if (!restored) return api.saveSession({ ...session, tabs: [...docs.map(D.describeDoc), ...(session?.tabs || [])] });
  shown.forEach((doc, i) => { if (doc) doc.views[i] = editors[i].saveViewState(); });
  return api.saveSession({
    tabs: docs.map(D.describeDoc), shown: shown.map((d) => d?.id ?? null), pane, split, folder: env.folder, expanded: expandedFolders(), recent, previewOn,
  });
}

api.onFlush(async () => {
  for (const doc of docs) if (D.isNote(doc)) await D.save(doc, { quiet: true });
  await Promise.all(docs.map((doc) => D.backup(doc)));
  await saveSession();
  await api.saveSettings(settings);
  api.flushed();
});
// Files opened from Explorer wait until the last session is back, so none opens twice.
const waiting = [...boot.open];
api.onOpen((entries) => { if (restored) openMany(entries); else waiting.push(...entries); });

applySettings();
if (session) {
  recent = session.recent || [];
  previewOn = !!session.previewOn;
  setExpanded(session.expanded || []);
  const lost = await D.restore(session.tabs || [], boot.backups);
  if (lost.length) say(`Couldn't reopen ${lost.map(D.baseName).join(', ')}`);
}
restored = true;
const byId = (id) => docs.find((d) => d.id === id);
show(byId(session?.shown?.[0]) || docs[0] || null, 0);
if (session?.split && byId(session.shown[1])) {
  toggleSplit();
  show(byId(session.shown[1]), 1);
  pane = session.pane === 1 ? 1 : 0;
  show(shown[pane], pane);
}
if (!docs.length && !waiting.length) newFile();
await setFolder(session?.folder || null);
if (boot.migrationError) say(`Couldn't bring everything over from the previous version. ${boot.migrationError}`);
for (const doc of docs) if (D.isNote(doc)) D.save(doc, { quiet: true });
setInterval(() => { if (document.hasFocus()) D.checkDisk(); }, 2500);
addEventListener('focus', D.checkDisk);
initUpdates();
api.startUpdates();
document.body.dataset.ready = 'true';
openMany(waiting);
