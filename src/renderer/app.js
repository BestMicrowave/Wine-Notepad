import * as monaco from 'monaco-editor';
import './style.css';
import { applyTheme, THEMES } from './themes.js';
import { $, ask, el, openPalette, say, showMenu } from './ui.js';
import * as D from './docs.js';
import { drawTree, expandedFolders, initSidebar, markActive, renamePath, setExpanded } from './sidebar.js';
import { initFind, openFind, openFindInNotes } from './find.js';
import { toggleTask, toHtml } from './markdown.js';
import { printDocument } from './printing.js';
import { initSpelling, nextMistake, pickSpelling, recheck, spellingOn, watchEditor } from './spelling.js';
import { bindKeys, idOf, keysOf, useKeys } from './keys.js';
import { forMac } from './mac-keys.js';
import { initMenubar } from './menubar.js';
import { MAC, SHOW_FILE, SYSTEM, WINDOWS } from './system.js';
import { closeCompare, compare, compareEditor, comparing, goDifference, initCompare, updateCompare } from './compare.js';
import { fileHistory, initHistory, recoverDeleted } from './history.js';
import { initMacros, macroCommands, manageMacros, recording, runAction, runCommand, runLast, runTimes, runToEnd, saveMacro, steady, toggleRecording, watchForMacros } from './macros.js';
import { initShortcuts, openShortcuts } from './shortcuts.js';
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
useKeys(settings.keys);
env.notesDir = boot.notesDir;
env.folder = null;
const session = boot.session?.tabs ? boot.session : null;
let recent = [];
let menuChanged = () => {};

// ---- editors -----------------------------------------------------------

// Loose files rarely have their project around them, so only report syntax errors.
const ts = monaco.typescript || monaco.languages.typescript;
for (const lang of [ts?.javascriptDefaults, ts?.typescriptDefaults]) lang?.setDiagnosticsOptions({ noSemanticValidation: true, noSuggestionDiagnostics: true });

const darkSystem = matchMedia('(prefers-color-scheme: dark)');
function drawTheme() {
  if (settings.matchWindows) settings.theme = settings.themes[darkSystem.matches ? 'dark' : 'light'];
  applyTheme(monaco, settings.theme, settings.matchWindows);
}
darkSystem.onchange = () => { if (settings.matchWindows) { drawTheme(); api.saveSettings(settings); } };
drawTheme();
const editorOptions = () => ({
  fontSize: settings.fontSize,
  fontFamily: `${settings.fontFamily ? `"${settings.fontFamily.replace(/["\\]/g, '')}", ` : ''}"Cascadia Mono", Consolas, Menlo, "DejaVu Sans Mono", monospace`,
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
  watchForMacros(editor);
}
makeEditor(0);

const current = () => shown[pane];
const ed = () => compareEditor() || editors[pane];
const allEditors = () => [...editors, compareEditor()].filter(Boolean);
const editorFocused = () => allEditors().some((e) => e.hasTextFocus());
const focusEditor = () => ed().focus();

function show(doc, i = pane, { focus = true } = {}) {
  if (comparing() && comparing().doc !== doc) closeCompare({ focus: false });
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
  if (focus && doc) focusEditor();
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
  if (comparing()?.doc === doc || comparing()?.other === doc) closeCompare({ focus: false });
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
  const state = docs.map((d) => [d.id, D.title(d), d.path, D.isDirty(d) && !D.savesItself(d), d.missing, d === current(), split && d === shown[1 - pane], d.pinned]);
  const key = JSON.stringify(state);
  if (key === tabsKey) return;
  tabsKey = key;
  $('tabs').replaceChildren(...docs.map((doc, i) => {
    const [, name, , dirty, missing, active, other, pinned] = state[i];
    return el('div', {
      class: `tab${active ? ' active' : ''}${dirty ? ' dirty' : ''}${missing ? ' missing' : ''}${other ? ' other' : ''}${pinned ? ' pinned' : ''}`,
      role: 'tab', 'aria-selected': String(active), title: doc.path || name, draggable: true,
      onmousedown: (e) => { if (e.button === 0 && !e.target.closest('button')) show(doc, pane, { focus: false }); if (e.button === 1) e.preventDefault(); },
      onmouseup: (e) => { if (e.button === 0 && !e.target.closest('button')) focusEditor(); },
      onauxclick: (e) => { if (e.button === 1 && !doc.pinned) D.close(doc); },
      oncontextmenu: (e) => { e.preventDefault(); showMenu(tabMenu(doc), e.clientX, e.clientY); },
      ondragstart: (e) => { dragged = doc; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-tab', doc.id); },
      ondragover: (e) => { if (dragged) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
      ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); moveTab(dragged, doc); } },
      ondragend: () => { dragged = null; tabsKey = ''; drawTabs(); },
    }, el('span', { class: 'name' }, name),
    pinned ? el('button', { class: 'pin', 'aria-label': `Unpin ${name}`, title: 'Unpin', tabIndex: -1, onclick: () => pin(doc) }, pinIcon())
      : el('button', { class: 'close', 'aria-label': `Close ${name}`, tabIndex: -1, onclick: () => D.close(doc) }, '×'));
  }));
  $('tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function moveTab(doc, before) {
  if (doc === before) return;
  docs.splice(docs.indexOf(doc), 1);
  docs.splice(docs.indexOf(before), 0, doc);
  dragged = null;
  pinnedFirst();
}
function pinnedFirst() {
  docs.sort((a, b) => b.pinned - a.pinned);
  drawTabs();
  saveSoon();
}
function pin(doc) {
  if (!doc) return;
  doc.pinned = !doc.pinned;
  pinnedFirst();
}
function pinIcon() {
  const make = (name, attributes) => { const node = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v); return node; };
  const svg = make('svg', { viewBox: '0 0 16 16', width: 12, height: 12, 'aria-hidden': 'true' });
  svg.append(make('path', { d: 'M5 1h6v1.4l-1 .8v4l2.2 2v1.6H8.8V15h-1.6v-4.2H3.8V9.2l2.2-2v-4l-1-.8z', fill: 'currentColor' }));
  return svg;
}
$('tabs').addEventListener('wheel', (e) => { $('tabs').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
$('tabbar').ondblclick = (e) => { if (e.target === $('tabbar') || e.target === $('tabs')) newFile(); };
$('new-tab').onclick = newFile;

// Closes many tabs at once, but never pinned ones.
async function closeAll(list) {
  const loose = list.filter((d) => !d.pinned);
  if (!loose.length && list.length) say('Pinned tabs stay open.');
  for (const doc of loose) if (!(await D.close(doc))) return;
}
const tabMenu = (doc) => [
  { label: 'Close', keys: keysFor('File: Close tab'), run: () => D.close(doc) },
  { label: 'Close other tabs', run: () => closeAll(docs.filter((d) => d !== doc)) },
  { label: 'Close tabs to the right', run: () => closeAll(docs.slice(docs.indexOf(doc) + 1)) },
  { label: doc.pinned ? 'Unpin tab' : 'Pin tab', run: () => pin(doc) },
  null,
  ...(current() && doc !== current() ? [{ label: 'Compare with the current tab', run: () => compareTabs(doc) }] : []),
  { label: 'Save', run: () => D.save(doc) },
  { label: 'Save as…', run: () => D.save(doc, { as: true }) },
  ...(doc.path && doc.mtime ? [
    null,
    ...(D.isNote(doc) ? [] : [{ label: 'Rename…', run: () => renamePath(doc.path) }]),
    { label: 'Copy path', run: () => navigator.clipboard.writeText(doc.path) },
    { label: SHOW_FILE, run: () => api.reveal(doc.path) },
  ] : []),
];

async function reopenClosed() {
  const last = D.closed.pop();
  if (!last) return say('No closed tabs to reopen.');
  if (!last.path) show(D.addUntitled(last));
  else { const doc = await open(last.path); if (doc) doc.pinned = !!last.pinned; }
  pinnedFirst();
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
  box.hidden = !doc || !(doc.conflict || doc.missing || doc.damaged || doc.follow);
  if (box.hidden) return;
  if (doc.missing) box.replaceChildren(el('span', {}, 'This file was moved or deleted. Its text is still here.'), el('button', { class: 'btn', onclick: () => D.save(doc) }, 'Save it again'));
  else if (doc.conflict) {
    box.replaceChildren(
      el('span', {}, 'Another program changed this file while you had unsaved edits.'),
      el('button', { class: 'btn', onclick: () => D.reload(doc) }, 'Load that version'),
      el('button', { class: 'btn', onclick: () => D.keepMine(doc) }, 'Keep mine and save'),
    );
  } else if (doc.follow) {
    box.replaceChildren(el('span', {}, 'Following this file. New lines show up as they are added, and scrolling up pauses the view.'), el('button', { class: 'btn', onclick: () => follow(doc) }, 'Stop following'));
  } else {
    box.replaceChildren(
      el('span', {}, `Some characters here can't be read as ${ENCODING_NAMES[doc.encoding]}. Saving would change them.`),
      el('button', { class: 'btn', onclick: pickEncoding }, 'Try another encoding'),
    );
  }
}

$('notice').addEventListener('click', (e) => { if (e.target.closest('button')) focusEditor(); });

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
  const line = e.target.matches('input') && Number(e.target.dataset.line);
  if (line) {
    e.preventDefault();
    const doc = current();
    const text = line <= doc.model.getLineCount() ? toggleTask(doc.model.getLineContent(line)) : null;
    if (text !== null) {
      ed().pushUndoStop();
      ed().executeEdits('task', [{ range: new monaco.Range(line, 1, line, doc.model.getLineMaxColumn(line)), text }]);
      ed().pushUndoStop();
    }
    drawPreview();
    $('preview').querySelector(`[data-line="${line}"]`)?.focus();
    return;
  }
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
  closeCompare({ focus: false });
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
  if (!lines.length) return say(`No bookmarks in this file. ${keysFor('Find: Toggle bookmark')} adds one.`);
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
    return action ? action.run() : ed().trigger('menu', id, null);
  };
}

// ---- settings ----------------------------------------------------------

function set(key, value) {
  settings[key] = value;
  applySettings();
  api.saveSettings(settings);
  menuChanged();
}
function applySettings() {
  for (const e of editors) e?.updateOptions({ ...editorOptions(), ...steady() });
  updateCompare();
  $('sidebar').hidden = $('side-resize').hidden = !settings.sidebar;
  document.documentElement.style.setProperty('--side-width', `${settings.sideWidth}px`);
}
const toggle = (key) => () => set(key, !settings[key]);
const zoom = (by) => () => set('fontSize', by ? Math.min(48, Math.max(7, settings.fontSize + by)) : SETTINGS.fontSize);
// Ctrl or Command with the wheel, or two fingers on a touchpad, which arrive as many tiny turns of it.
let turned = 0;
addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !(MAC && e.metaKey)) return;
  e.preventDefault();
  e.stopPropagation();
  turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY;
  if (Math.abs(turned) < 30) return;
  zoom(turned < 0 ? 1 : -1)();
  turned = 0;
}, { passive: false, capture: true });

$('side-resize').onpointerdown = (e) => {
  e.target.setPointerCapture(e.pointerId);
  e.target.onpointermove = (m) => { settings.sideWidth = Math.min(520, Math.max(150, m.clientX)); applySettings(); };
  e.target.onpointerup = () => { e.target.onpointermove = null; api.saveSettings(settings); };
};

function pickTheme() {
  const use = (name) => {
    settings.matchWindows = !name;
    if (name) { settings.theme = name; settings.themes = { ...settings.themes, [THEMES[name].dark ? 'dark' : 'light']: name }; }
    drawTheme();
    api.saveSettings(settings);
    focusEditor();
  };
  const { dark, light } = settings.themes;
  const items = [
    ...Object.keys(THEMES).map((name) => ({ label: name, name, detail: THEMES[name].dark ? 'Dark' : 'Light', run: () => use(name) })),
    { label: `Match ${SYSTEM}`, detail: `${light} while ${SYSTEM} is light, ${dark} while it is dark`, run: () => use(null) },
  ];
  openPalette((query) => ({ query, items }), { placeholder: 'Choose a colour theme', onhover: (item) => applyTheme(monaco, item.name || settings.theme), oncancel: drawTheme });
}
async function pickFont() {
  const name = await ask({ title: 'Editor font', text: 'Type the name of a font installed on this computer.', input: settings.fontFamily || (MAC ? 'Menlo' : 'Cascadia Mono'), buttons: ['Use font', 'Cancel'] });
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
    run: () => { doc.encoding = id; if (doc.path) { doc.savedVersion = -1; D.backup(doc); D.saveLater(doc); } activated(); focusEditor(); },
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
  openPalette((query) => ({ query, items, empty: notes.length ? 'No note matches.' : `You have no notes yet. Press ${keysFor('File: New note')} to start one.` }), { placeholder: 'Open a note', oncancel: focusEditor });
}
function jump(line, column = 1) {
  const doc = current();
  if (!doc) return;
  ed().setPosition(doc.model.validatePosition({ lineNumber: line, column }));
  ed().revealLineInCenter(ed().getPosition().lineNumber);
  focusEditor();
}
function commandPalette() {
  const own = commands().filter((c) => !c.hidden).map((c) => ({ label: `${c.group}: ${(c.label?.() ?? c.title).replace('…', '')}`, keys: keysOf(c), run: () => runCommand(c) }));
  const extra = current() ? ed().getSupportedActions().filter((a) => a.label && !/^(editor\.action\.(quickCommand|gotoLine|setSelectionAnchor)|.*accessib)/i.test(a.id)).map((a) => ({ label: `Editor: ${a.label}`, run: () => runAction(a.id, act(a.id)) })) : [];
  openPalette((query) => ({ query, items: [...own, ...extra] }), { placeholder: 'Type a command', oncancel: focusEditor });
}

// ---- commands ----------------------------------------------------------

const c = (group, title, keys, run, more) => {
  const command = { group, title, keys, run, ...more };
  return MAC ? forMac(command) : command;
};
// macro: the command changes or moves through the text, so a macro can hold it.
// 'seen' means macros notice what it does by themselves.
const editorOnly = { inEditor: true, macro: true };
const inMacro = { macro: true };
const seen = { macro: 'seen' };
const ownCommands = [
  c('File', 'New file', 'Ctrl+N', newFile),
  c('File', 'New note', 'Ctrl+Alt+N', newNote),
  c('File', 'Open file…', 'Ctrl+O', openFiles),
  c('File', 'Open note…', 'Ctrl+Alt+O', openNote),
  c('File', 'Open recent…', null, openRecent, { items: () => recentMenu() }),
  c('File', 'Open folder…', 'Ctrl+Shift+O', () => openFolder()),
  c('File', 'Close folder', null, () => setFolder(null), { divider: true }),
  c('File', 'Save', 'Ctrl+S', () => current() && D.save(current())),
  c('File', 'Save as…', 'Ctrl+Shift+S', () => current() && D.save(current(), { as: true })),
  c('File', 'Save all', 'Ctrl+Alt+S', async () => { for (const d of [...docs]) if (D.isDirty(d) && !(await D.save(d))) return; }),
  c('File', 'Auto save', null, toggleAutoSave, { on: () => settings.autoSave, divider: true }),
  c('File', 'File history…', 'Ctrl+Alt+H', fileHistory),
  c('File', 'Recover a deleted file…', null, recoverDeleted),
  c('File', 'Keep file history', null, toggle('history'), { on: () => settings.history, divider: true }),
  c('File', 'Print…', 'Ctrl+Alt+P', print, { divider: true }),
  c('File', 'Close tab', ['Ctrl+W', 'Ctrl+F4'], () => current() && D.close(current())),
  c('File', 'Close all tabs', null, () => closeAll(docs)),
  c('File', 'Reopen closed tab', 'Ctrl+Shift+T', reopenClosed, { divider: true }),
  c('File', 'Exit', null, () => api.quit(), { hint: 'Alt+F4' }),

  c('Edit', 'Undo', null, act('undo'), { ...inMacro, hint: 'Ctrl+Z' }),
  c('Edit', 'Redo', null, act('redo'), { ...inMacro, hint: 'Ctrl+Y', divider: true }),
  c('Edit', 'Cut', null, act('editor.action.clipboardCutAction'), { hint: 'Ctrl+X' }),
  c('Edit', 'Copy', null, act('editor.action.clipboardCopyAction'), { hint: 'Ctrl+C' }),
  c('Edit', 'Paste', null, async () => { const text = await api.readClipboard(); if (typeof text === 'string' && current()) { focusEditor(); ed().trigger('keyboard', 'paste', { text }); } }, { hint: 'Ctrl+V', divider: true }),
  c('Edit', 'Duplicate line or selection', 'Ctrl+Shift+D', act('editor.action.duplicateSelection'), editorOnly),
  c('Edit', 'Delete line', 'Ctrl+Shift+K', act('editor.action.deleteLines'), editorOnly),
  c('Edit', 'Join lines', 'Ctrl+J', act('editor.action.joinLines'), editorOnly),
  c('Edit', 'Move line up', 'Ctrl+Shift+Up', act('editor.action.moveLinesUpAction'), editorOnly),
  c('Edit', 'Move line down', 'Ctrl+Shift+Down', act('editor.action.moveLinesDownAction'), editorOnly),
  c('Edit', 'Toggle comment', 'Ctrl+/', act('editor.action.commentLine'), editorOnly),
  c('Edit', 'Toggle block comment', 'Ctrl+Shift+/', act('editor.action.blockComment'), { ...editorOnly, divider: true }),
  c('Edit', 'Insert date and time', 'F5', () => insert(new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })), editorOnly),

  c('Selection', 'Select all', null, act('editor.action.selectAll'), { ...inMacro, hint: 'Ctrl+A' }),
  c('Selection', 'Select line', 'Ctrl+L', act('expandLineSelection'), editorOnly),
  c('Selection', 'Expand selection', 'Alt+Shift+Right', act('editor.action.smartSelect.expand'), editorOnly),
  c('Selection', 'Shrink selection', 'Alt+Shift+Left', act('editor.action.smartSelect.shrink'), { ...editorOnly, divider: true }),
  c('Selection', 'Add next match', 'Ctrl+D', act('editor.action.addSelectionToNextFindMatch'), editorOnly),
  c('Selection', 'Select all matches', 'Alt+F3', act('editor.action.selectHighlights'), editorOnly),
  c('Selection', 'Split into lines', 'Ctrl+Shift+L', act('editor.action.insertCursorAtEndOfEachLineSelected'), editorOnly),
  c('Selection', 'Add cursor above', 'Ctrl+Alt+Up', act('editor.action.insertCursorAbove'), editorOnly),
  c('Selection', 'Add cursor below', 'Ctrl+Alt+Down', act('editor.action.insertCursorBelow'), editorOnly),

  c('Find', 'Find…', 'Ctrl+F', act('actions.find'), seen),
  c('Find', 'Replace…', 'Ctrl+H', act('editor.action.startFindReplaceAction'), seen),
  c('Find', 'Find next', 'F3', act('editor.action.nextMatchFindAction'), seen),
  c('Find', 'Find previous', 'Shift+F3', act('editor.action.previousMatchFindAction'), { ...seen, divider: true }),
  c('Find', 'Find in files…', 'Ctrl+Shift+F', () => openFind(selectedText())),
  c('Find', 'Find in notes…', 'Ctrl+Alt+F', () => openFindInNotes(selectedText()), { divider: true }),
  c('Find', 'Toggle bookmark', 'Ctrl+F2', () => toggleBookmark(), inMacro),
  c('Find', 'Next bookmark', 'F2', () => goBookmark(1), inMacro),
  c('Find', 'Previous bookmark', 'Shift+F2', () => goBookmark(-1), inMacro),
  c('Find', 'Clear bookmarks', null, () => { if (current()) { D.setBookmarks(current(), []); saveSoon(); } }),

  c('View', 'Sidebar', 'Ctrl+K Ctrl+B', toggle('sidebar'), { on: () => settings.sidebar }),
  c('View', 'Minimap', null, toggle('minimap'), { on: () => settings.minimap }),
  c('View', 'Word wrap', 'Alt+Z', toggle('wrap'), { on: () => settings.wrap }),
  c('View', 'Line numbers', null, toggle('lineNumbers'), { on: () => settings.lineNumbers }),
  c('View', 'Spaces and tabs', null, toggle('whitespace'), { on: () => settings.whitespace, divider: true }),
  c('View', 'Split view', 'Alt+Shift+2', toggleSplit, { on: () => split }),
  c('View', 'Markdown preview', 'Ctrl+Shift+M', togglePreview, { on: () => previewOn }),
  c('View', 'Follow the end of the file', null, () => follow(current()), { on: () => !!current()?.follow, divider: true }),
  c('View', 'Pin tab', null, () => pin(current()), { on: () => !!current()?.pinned }),
  c('View', 'Always on top', null, async () => { onTop = await api.onTop(!onTop) === true; }, { on: () => onTop, divider: true }),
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

  c('Tools', 'Command palette…', ['Ctrl+Shift+P', 'F1'], () => commandPalette(), { ...seen, divider: true }),
  c('Tools', 'Compare with…', 'Ctrl+Alt+D', pickCompare),
  c('Tools', 'Next difference', 'F8', () => goDifference('next'), { when: comparing }),
  c('Tools', 'Previous difference', 'Shift+F8', () => goDifference('previous'), { when: comparing, divider: true }),
  c('Tools', 'Check spelling', null, () => { set('spelling', !spellingOn()); recheck(0); }, { on: spellingOn }),
  c('Tools', 'Next misspelled word', 'F7', nextMistake, { divider: true }),
  c('Tools', 'Sort lines A to Z', 'F9', lineTool(lineTools.sortUp), editorOnly),
  c('Tools', 'Sort lines Z to A', null, lineTool(lineTools.sortDown), inMacro),
  c('Tools', 'Reverse lines', null, lineTool(lineTools.reverse), inMacro),
  c('Tools', 'Remove duplicate lines', null, lineTool(lineTools.unique), inMacro),
  c('Tools', 'Remove empty lines', null, lineTool(lineTools.dropEmpty), inMacro),
  c('Tools', 'Trim trailing spaces', null, lineTool(lineTools.trimEnds), { ...inMacro, divider: true }),
  c('Tools', 'UPPERCASE', 'Ctrl+K Ctrl+U', act('editor.action.transformToUppercase'), editorOnly),
  c('Tools', 'lowercase', 'Ctrl+K Ctrl+L', act('editor.action.transformToLowercase'), editorOnly),
  c('Tools', 'Title Case', null, act('editor.action.transformToTitlecase'), { ...inMacro, divider: true }),
  c('Tools', 'Format document', 'Alt+Shift+F', () => { const a = current() && ed().getAction('editor.action.formatDocument'); if (a?.isSupported()) return a.run(); say('Formatting works for JSON, HTML, CSS, JavaScript and TypeScript.'); }, inMacro),
  c('Tools', 'Base64 encode', null, () => edit(toBase64), inMacro),
  c('Tools', 'Base64 decode', null, () => edit(fromBase64), inMacro),
  c('Tools', 'URL encode', null, () => edit(encodeURIComponent), inMacro),
  c('Tools', 'URL decode', null, () => edit(decodeURIComponent), inMacro),

  c('Macro', 'Start recording', 'Ctrl+Q', toggleRecording, { label: () => (recording() ? 'Stop recording' : 'Start recording') }),
  c('Macro', 'Run macro', 'Ctrl+Shift+Q', runLast),
  c('Macro', 'Run several times…', null, runTimes),
  c('Macro', 'Run to the end of the file', null, runToEnd, { divider: true }),
  c('Macro', 'Save macro…', null, saveMacro),
  c('Macro', 'Rename or delete macros…', null, manageMacros, { divider: true }),

  c('Preferences', 'Colour theme…', null, pickTheme),
  c('Preferences', 'Editor font…', null, pickFont),
  c('Preferences', 'Keyboard shortcuts…', 'Ctrl+K Ctrl+S', openShortcuts, { divider: true }),
  c('Preferences', 'Language…', null, pickLanguage),
  c('Preferences', 'Indentation…', null, pickIndent),
  c('Preferences', 'Encoding…', null, pickEncoding, { divider: true }),
  c('Preferences', 'Spelling…', null, pickSpelling),
  c('Preferences', 'Open .txt files by default…', null, makeDefault, { divider: true, hidden: !WINDOWS }),
  c('Preferences', 'Check for updates…', null, () => checkForUpdates(boot.version)),
  c('Preferences', `About ${APP_NAME}`, null, () => ask({ title: `${APP_NAME} ${boot.version}`, text: `Notes are kept in\n${env.notesDir}` })),
];
// Saved macros go at the end of the Macro menu.
const commands = () => [...ownCommands, ...macroCommands()];
const keysFor = (id) => { const found = commands().find((x) => idOf(x) === id); return (found && keysOf(found)) || 'The menu'; };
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

// ---- compare, recent files, auto save, following -----------------------

function compareTabs(other) {
  const doc = current();
  compare({ doc, other, name: other.path || D.title(other), title: doc.path || D.title(doc) });
}
async function compareFile(path) {
  const doc = current();
  if (!doc) return say('Open a file to compare with first.');
  const other = D.findPath(path);
  if (other && other !== doc) return compareTabs(other);
  const file = await api.read(path, { hint: doc.diskEncoding });
  if (file.error) return say(`Can't compare with ${D.baseName(path)}. ${file.error}`);
  if (doc === current()) compare({ doc, text: file.text, name: other ? `${D.baseName(path)}, as last saved` : path, title: doc.path || D.title(doc) });
}
function pickCompare() {
  const doc = current();
  if (!doc) return;
  const items = docs.filter((d) => d !== doc).map((d) => ({ label: D.title(d), detail: d.path ? D.dirName(d.path) : 'Not saved yet', run: () => compareTabs(d) }));
  if (doc.path && doc.mtime && !doc.missing) items.push({ label: 'The saved version of this file', detail: 'Shows what you have changed since you saved', run: () => compareFile(doc.path) });
  items.push({ label: 'Choose a file…', run: async () => {
    const [path] = await api.openDialog(settings.lastFolder) || [];
    if (path) { D.useFolder(D.dirName(path)); compareFile(path); }
  } });
  openPalette((query) => ({ query, items }), { placeholder: `Compare ${D.title(doc)} with`, oncancel: focusEditor });
}

const recentItems = () => recent.map((path) => ({ label: D.baseName(path), keys: D.dirName(path), run: () => open(path) }));
const forgetRecent = () => { recent = []; saveSoon(); focusEditor(); };
const recentMenu = () => (recent.length
  ? [...recentItems().slice(0, 15), null, { label: 'Clear this list', run: forgetRecent }]
  : [{ label: 'No recent files', run: focusEditor }]);
function openRecent() {
  const items = recentItems().map(({ keys: detail, ...item }) => ({ ...item, detail }));
  if (items.length) items.push({ label: 'Clear this list', run: forgetRecent });
  openPalette((query) => ({ query, items, empty: recent.length ? 'No file matches.' : 'No recent files yet.' }), { placeholder: 'Open a recent file', oncancel: focusEditor });
}

let onTop = false;
function toggleAutoSave() {
  set('autoSave', !settings.autoSave);
  if (settings.autoSave) for (const doc of docs) if (D.isDirty(doc)) D.saveLater(doc);
  drawTabs();
  say(settings.autoSave ? 'Files now save as you type. New tabs start once you save them for the first time.' : 'Auto save is off. Notes still save themselves.');
}

const atEnd = (e) => e.getScrollTop() + e.getLayoutInfo().height >= e.getTopForLineNumber(e.getModel().getLineCount()) + 4;
// Puts the last line at the bottom, also when the file has become much shorter.
const toEnd = (e) => e.setScrollTop(Math.max(0, e.getBottomForLineNumber(e.getModel().getLineCount()) + 8 - e.getLayoutInfo().height), monaco.editor.ScrollType.Immediate);
function follow(doc) {
  if (!doc) return;
  if (!doc.follow && (!doc.path || !doc.mtime || doc.missing)) return say('Only a file on this computer can be followed.');
  if (!doc.follow && D.isDirty(doc)) return say('Save or undo your changes first. Following shows the file as it is on disk.');
  doc.follow = !doc.follow;
  if (doc.follow) editors.forEach((e, i) => { if (shown[i] === doc) toEnd(e); });
  activated();
}
async function followLogs() {
  try {
    for (const doc of docs.filter((d) => d.follow)) {
      if (doc.missing) { await D.checkDisk(); continue; }
      const views = editors.filter((e, i) => shown[i] === doc && atEnd(e));
      if (await D.readNew(doc)) views.forEach((e) => { if (e.getModel() === doc.model) toEnd(e); });
    }
  } finally { setTimeout(followLogs, 500); }
}

// ---- commands and keys -------------------------------------------------

initHistory({ current, show, focusEditor, settings, find: D.findPath });
initCompare({ options: editorOptions, watch: (editor) => { watchForMacros(editor); editor.onDidChangeCursorSelection(drawPosition); }, closed: (at) => { ed().setPosition(at); ed().revealPositionInCenterIfOutsideViewport(at); focusEditor(); } });
// Before the shortcuts, so that a running macro can hold back every key.
initMacros({
  ed, editors: allEditors, current, commands, options: editorOptions, settings, set, focusEditor, keysFor,
  changed: () => refreshKeys(),
  // Takes the shortcut of a macro that is gone, or hands it to the macro's new name.
  dropKeys: (id, to) => { const { [id]: had, ...rest } = settings.keys; saveKeys(had && to ? { ...rest, [to]: had } : rest); },
});
menuChanged = initMenubar({ commands, run: runCommand, focusEditor, editorFocused });
const refreshKeys = bindKeys({ commands, run: runCommand, editorFocused, onChord: say });
function saveKeys(keys) {
  set('keys', keys);
  useKeys(keys);
  refreshKeys();
  menuChanged();
  drawEmpty();
}
initShortcuts({ commands, settings, save: saveKeys, ed, focusEditor });

function drawEmpty() {
  $('empty').replaceChildren(...['New file', 'New note', 'Open file…', 'Open note…', 'Open folder…', 'Command palette…'].map((name) => {
    const cmd = ownCommands.find((x) => x.title === name);
    return el('button', { onclick: cmd.run }, cmd.title.replace('…', ''), el('kbd', {}, keysOf(cmd)));
  }));
}
drawEmpty();
$('new-tab').title = `New file (${keysFor('File: New file')})`;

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
  compareFile,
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
  menuChanged();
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
  for (const doc of docs) if (D.savesItself(doc)) await D.save(doc, { quiet: true });
  await Promise.all(docs.map((doc) => D.backup(doc)));
  await saveSession();
  await api.saveSettings(settings);
  api.flushed();
});
// Files opened from another program wait until the last session is back, so none opens twice.
const waiting = [...boot.open];
api.onOpen((entries) => { if (restored) openMany(entries); else waiting.push(...entries); });

document.body.classList.toggle('mac', MAC);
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
for (const doc of docs) if (D.savesItself(doc)) D.save(doc, { quiet: true });
setInterval(() => { if (document.hasFocus()) D.checkDisk(); }, 2500);
addEventListener('focus', D.checkDisk);
followLogs();
initUpdates();
api.startUpdates();
document.body.dataset.ready = 'true';
openMany(waiting);
