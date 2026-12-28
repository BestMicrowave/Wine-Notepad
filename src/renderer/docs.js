// Open documents: loading, saving, backups, and changes made by other programs.
import * as monaco from 'monaco-editor';
import { BLOCK } from '../shared/bytes.js';
import { makePaths } from '../shared/paths.js';
import { inCommon } from '../shared/text-tools.js';
import { ask, say } from './ui.js';

const api = window.api;
export const docs = [];
export const closed = [];
export const hooks = { changed() {}, removed() {}, replaced() {}, savedAs() {} };
export const env = { notesDir: '', settings: null };

export const { pathKey, samePath, baseName, dirName, join, within, relative } = makePaths(api.platform === 'win32');
export const isNote = (doc) => within(doc.path, env.notesDir);
// Notes always save themselves, and other files do while Auto save is on.
export const savesItself = (doc) => !!doc.path && !doc.hex && (isNote(doc) || env.settings.autoSave) && !(doc.conflict || doc.missing || doc.damaged || doc.unsaved);

const EXTRA = {
  toml: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', reg: 'ini', editorconfig: 'ini', log: 'plaintext', txt: 'plaintext',
  psm1: 'powershell', jsonl: 'json', json5: 'json', webmanifest: 'json', vue: 'html', svelte: 'html', svg: 'xml', csproj: 'xml', vcxproj: 'xml', zsh: 'shell', cmake: 'plaintext',
};
export function languageFor(path) {
  if (!path) return 'plaintext';
  const name = baseName(path).toLowerCase();
  const ext = name.slice(name.lastIndexOf('.') + 1);
  const all = monaco.languages.getLanguages();
  const byName = all.find((l) => l.filenames?.some((f) => f.toLowerCase() === name));
  if (byName) return byName.id;
  if (EXTRA[ext] && name.includes('.')) return EXTRA[ext];
  return all.find((l) => l.extensions?.some((x) => name.endsWith(x.toLowerCase())))?.id || 'plaintext';
}

export function title(doc) {
  if (doc.hex || (doc.path && !isNote(doc))) return baseName(doc.path);
  const model = doc.model;
  for (let i = 1; i <= Math.min(model.getLineCount(), 20); i++) {
    const line = model.getLineContent(i).slice(0, 200).replace(/^#+\s*/, '').trim();
    if (line) return line.length > 40 ? `${line.slice(0, 40).trim()}…` : line;
  }
  return doc.path ? 'New note' : 'untitled';
}

const isEdited = (doc) => doc.model.getAlternativeVersionId() !== doc.savedVersion;
export const isDirty = (doc) => !doc.hex && (doc.path ? doc.missing || isEdited(doc) : doc.model.getValueLength() > 0);
// A note that was started and left empty never reaches the disk.
const isBlankNote = (doc) => isNote(doc) && doc.mtime === 0 && !doc.model.getValueLength();
export const findPath = (path) => docs.find((d) => !d.hex && samePath(d.path, path));
const findHex = (path) => docs.find((d) => d.hex && samePath(d.path, path));

function build({ id = crypto.randomUUID(), path = null, text = '', encoding = 'utf8', mtime = 0, language, eol, damaged = false, size, end, pinned = false }) {
  const model = monaco.editor.createModel(text, language || languageFor(path));
  if (eol) model.setEOL(eol === 'CRLF' ? 1 : 0);
  else if (!/[\r\n]/.test(text)) model.setEOL(api.platform === 'win32' ? 1 : 0);
  const { tabSize, insertSpaces } = env.settings;
  model.detectIndentation(insertSpaces, tabSize);
  const doc = {
    id, path, model, mtime, damaged, languageSet: !!language, views: [null, null], marks: [],
    encoding, // used for the next save
    diskEncoding: encoding, // what the file holds now
    readAs: null, // set when the user picked how to read it
    savedVersion: model.getAlternativeVersionId(), missing: false, conflict: false, busy: false, saves: 0, hasBackup: false,
    unsaved: false, // the last try to save it by itself failed
    pinned,
    follow: false, size, end, // for reading only what is added to a log
  };
  model.onDidChangeContent(() => { scheduleBackup(doc); saveLater(doc); hooks.changed(doc); });
  return doc;
}

// A tab that shows a file as bytes. Its text stays empty, and the same file can be open as text beside it.
function buildHex({ id, path, pinned, bytes, size, mtime }) {
  return Object.assign(build({ id, path, pinned, mtime, language: 'plaintext' }), { hex: { size, blocks: new Map([[0, bytes]]) } });
}

// Puts other text in a tab, as one step that can be undone. The cursor and the view stay
// where they are, and bookmarks stay with the lines that are still there.
export function replaceContent(doc, text) {
  const { model } = doc;
  const before = model.getLinesContent();
  const after = text.split(/\r\n|\r|\n/);
  const { start, end } = inCommon(before, after);
  if (start === before.length && start === after.length) return;
  const marks = bookmarkLines(doc).map((n) => (n > before.length - end ? n + after.length - before.length : Math.min(n, after.length)));
  // Replaces lines from (counted from 0) up to but not including to.
  const lines = (from, to, by) => ({ range: new monaco.Range(from + 1, 1, to, model.getLineMaxColumn(to)), text: by.join('\n') });
  let edits;
  if (before.length === after.length) edits = before.flatMap((line, i) => (line === after[i] ? [] : [lines(i, i + 1, [after[i]])]));
  else {
    // Both sides need at least one line, or there is no line to put the others next to.
    const spare = start + end === Math.min(before.length, after.length) ? 1 : 0;
    const from = end ? start : start - spare;
    const kept = end ? end - spare : end;
    edits = [lines(from, before.length - kept, after.slice(from, after.length - kept))];
  }
  hooks.replaced(doc, () => {
    model.pushStackElement();
    model.pushEditOperations([], edits, () => null);
    model.pushStackElement();
  });
  setBookmarks(doc, marks);
}

export function addUntitled(options = {}) {
  const doc = build(options);
  docs.push(doc);
  if (options.text) scheduleBackup(doc);
  return doc;
}

const opening = new Map();
// Runs one opening of a file at a time, so pressing twice can't open it twice.
function once(key, run) {
  if (!opening.has(key)) opening.set(key, run().finally(() => opening.delete(key)));
  return opening.get(key);
}
const cantOpen = async (path, text) => { await ask({ title: `Can't open ${baseName(path)}`, text }); return null; };

// asText: open it as text even if it isn't. Otherwise such a file opens as bytes.
export async function openPath(path, { asText = false } = {}) {
  return findPath(path) || once(pathKey(path), async () => {
    const file = await api.read(path, { asText });
    if (file.binary && !asText) return openHex(path);
    if (file.large) {
      const pick = await ask({ title: `${baseName(path)} is too large to open as text`, text: `${file.error}\nThe hex view can show and search a file of any size.`, buttons: ['Open in the hex view', 'Cancel'] });
      return pick === 0 ? openHex(path) : null;
    }
    if (file.error) return cantOpen(path, file.error);
    const doc = build({ path, ...file });
    if (file.binary) doc.readAs = file.encoding; // or it would come back as bytes
    docs.push(doc);
    return doc;
  });
}
export async function openHex(path) {
  return findHex(path) || once(`hex ${pathKey(path)}`, async () => {
    const start = await api.readBytes(path, 0, BLOCK);
    if (start.error) return cantOpen(path, start.error);
    const doc = buildHex({ path, ...start });
    docs.push(doc);
    return doc;
  });
}

// How the file is written from its next save on.
export function changeEncoding(doc, encoding) {
  doc.encoding = encoding;
  if (!doc.path) return;
  doc.savedVersion = -1;
  backup(doc);
  saveLater(doc);
}

export function setPath(doc, path) {
  doc.path = path;
  if (!doc.languageSet) monaco.editor.setModelLanguage(doc.model, languageFor(path));
}

// Text for a tab that is about to be discarded, so Reopen closed tab can bring it back.
function remember(doc, asText = false) {
  const { pinned } = doc;
  if (!asText && doc.path && doc.mtime) closed.push({ path: doc.path, pinned, hex: !!doc.hex });
  else if (doc.model.getValueLength()) closed.push({ pinned, text: doc.model.getValue(), language: doc.languageSet ? doc.model.getLanguageId() : undefined });
  if (closed.length > 30) closed.shift();
}

// A file that was deleted, with the last text it had. Saving puts it back.
export function addGone(path, { text, encoding }) {
  const doc = build({ path, text, encoding, mtime: 1 });
  Object.assign(doc, { savedVersion: -1, missing: true });
  docs.push(doc);
  backup(doc);
  return doc;
}

export async function newNote() {
  const path = await api.newNotePath();
  if (path.error) { say(`Couldn't create a note. ${path.error}`); return null; }
  const doc = build({ path });
  docs.push(doc);
  return doc;
}

// ---- backups of unsaved text -------------------------------------------

function scheduleBackup(doc) {
  clearTimeout(doc.backupTimer);
  doc.backupTimer = setTimeout(() => backup(doc), doc.model.getValueLength() > 4e6 ? 2500 : 400);
}
export async function backup(doc) {
  clearTimeout(doc.backupTimer);
  doc.backupTimer = null;
  if (doc.model.isDisposed()) return;
  if (isDirty(doc)) {
    doc.hasBackup = true;
    const r = await api.writeBackup(doc.id, doc.model.getValue());
    if (r?.error) say(`Couldn't back up unsaved text. ${r.error}`);
  } else if (doc.hasBackup) {
    doc.hasBackup = false;
    await api.deleteBackup(doc.id);
  }
}

// ---- saving ------------------------------------------------------------

export function saveLater(doc) {
  clearTimeout(doc.saveTimer);
  if (doc.path && (isNote(doc) || env.settings.autoSave)) doc.saveTimer = setTimeout(() => save(doc, { quiet: true }), 700);
}

// Saves of one document run one after another so an older one can't land last.
export function save(doc, options = {}) {
  const job = (doc.saveJob || Promise.resolve()).then(() => write(doc, options));
  doc.saveJob = job.catch(() => {});
  return job;
}

// Every save that is under way has ended.
export const savesDone = () => Promise.all(docs.map((d) => d.saveJob));

async function write(doc, { as = false, quiet = false }) {
  clearTimeout(doc.saveTimer);
  if (doc.model.isDisposed()) return false;
  if (quiet && (!doc.path || !isDirty(doc) || doc.conflict || doc.missing || doc.damaged)) return false;
  const path = doc.path && !as ? doc.path : await pickPath(doc);
  if (!path) return false;
  const other = docs.find((d) => d !== doc && !d.hex && samePath(d.path, path));
  if (!(await mayReplace(doc, path, other, quiet))) return false;

  doc.busy = true;
  try {
    const saved = await store(doc, path, quiet);
    if (doc.unsaved !== (quiet && !saved)) { doc.unsaved = quiet && !saved; hooks.changed(doc); }
    if (!saved) return false;
    if (doc.path !== path) { setPath(doc, path); hooks.savedAs(doc); }
    if (doc.readAs) doc.readAs = doc.encoding;
    Object.assign(doc, { ...saved, diskEncoding: doc.encoding, missing: false, conflict: false, damaged: false, end: null });
    doc.saves++;
    if (other && docs.includes(other)) {
      if (isEdited(other)) remember(other, true);
      remove(other);
    }
    await backup(doc);
    hooks.changed(doc, true);
    if (!quiet) say(`Saved ${baseName(path)}`);
    return true;
  } finally { doc.busy = false; }
}

// Remembers where the Open and Save windows should start next time.
export function useFolder(folder) {
  if (env.settings.lastFolder === folder) return;
  env.settings.lastFolder = folder;
  api.saveSettings(env.settings);
}

async function pickPath(doc) {
  const name = `${title(doc).replace(/[<>:"/\\|?*\x00-\x1f…]/g, '').trim() || 'untitled'}.txt`;
  const path = doc.path
    ? await api.saveDialog(dirName(doc.path), baseName(doc.path))
    : await api.saveDialog(env.folder || env.settings.lastFolder, name);
  if (!path || path.error) return null;
  useFolder(dirName(path));
  return path;
}

// Asks before a save would destroy text that isn't in this tab.
async function mayReplace(doc, path, other, quiet) {
  if (other && isDirty(other)) {
    const pick = await ask({
      title: `${baseName(path)} is open in another tab with unsaved changes`,
      text: 'Saving here replaces the file and closes that tab. Reopen closed tab brings its text back.',
      buttons: ['Replace it', 'Cancel'],
    });
    if (pick !== 0) return false;
  }
  if (!samePath(path, doc.path) || !doc.mtime || doc.missing) return true;
  const [now] = await api.stat([path]);
  if (now && now !== doc.mtime) {
    if (quiet) { doc.conflict = true; hooks.changed(doc, true); return false; }
    const pick = await ask({
      title: `${baseName(path)} was changed by another program`,
      text: 'Saving replaces that version with the text in this tab.',
      buttons: ['Replace it', 'Cancel'],
    });
    if (pick !== 0) return false;
  }
  if (doc.damaged) {
    const pick = await ask({
      title: `Some of ${baseName(path)} couldn't be read as text`,
      text: 'Those characters show as � or other symbols. Saving changes them in the file for good. If the whole file looks wrong, cancel and pick another encoding from the bar at the bottom.',
      buttons: ['Save anyway', 'Cancel'],
    });
    if (pick !== 0) return false;
  }
  return true;
}

// Writes the text, changing the encoding if the user agrees. Returns what was saved, or null.
async function store(doc, path, quiet) {
  for (;;) {
    const savedVersion = doc.model.getAlternativeVersionId();
    const text = doc.model.getValue();
    const result = await api.write(path, text, doc.encoding, { keep: env.settings.history, auto: quiet });
    if (result.error) {
      if (quiet) say(`Couldn't save ${title(doc)}. ${result.error}`);
      else await ask({ title: `Couldn't save ${baseName(path)}`, text: `${result.error}\nYour text is still in this tab.` });
      return null;
    }
    if (!result.lossy) return { savedVersion, mtime: result.mtime };
    if (quiet) { say(`${title(doc)} has characters that can't be saved as they are. Save it yourself to choose what to do.`); return null; }
    if (!text.isWellFormed()) {
      const pick = await ask({
        title: 'This text contains a broken character',
        text: 'Half of an emoji or symbol is missing its other half, so it can\'t be saved.',
        buttons: ['Replace it with �', 'Cancel'],
      });
      if (pick !== 0) return null;
      replaceContent(doc, doc.model.getValue().toWellFormed());
    } else {
      const pick = await ask({
        title: 'Some characters don\'t fit this file\'s encoding',
        text: 'Saving as UTF-8 keeps every character.',
        buttons: ['Save as UTF-8', 'Cancel'],
      });
      if (pick !== 0) return null;
      doc.encoding = 'utf8';
    }
  }
}

// ---- closing -----------------------------------------------------------

export function remove(doc) {
  const at = docs.indexOf(doc);
  if (at < 0) return;
  clearTimeout(doc.backupTimer);
  clearTimeout(doc.saveTimer);
  docs.splice(at, 1);
  hooks.removed(doc, at);
  api.deleteBackup(doc.id);
  doc.model.dispose();
}

const closing = new Map();
// Pressing Ctrl+W again while a tab is closing must not ask about it twice.
export function close(doc) {
  if (!closing.has(doc)) closing.set(doc, closeTab(doc).finally(() => closing.delete(doc)));
  return closing.get(doc);
}
async function closeTab(doc) {
  if (savesItself(doc) && !isBlankNote(doc)) await save(doc, { quiet: true });
  else await doc.saveJob;
  if (!docs.includes(doc)) return true;
  if (isDirty(doc) && !isBlankNote(doc)) {
    const pick = await ask({
      title: `Save changes to ${title(doc)}?`,
      text: 'Closing the tab without saving discards them.',
      buttons: ['Save', 'Don\'t save', 'Cancel'],
    });
    if (pick === 0) { if (!(await save(doc))) return false; }
    else if (pick !== 1) return false;
  }
  remember(doc);
  remove(doc);
  return true;
}

// ---- outside changes ---------------------------------------------------

// force: read with this encoding. auto: nobody asked for it, so never replace newer typing.
export async function reload(doc, { force = doc.readAs, auto = false } = {}) {
  const version = doc.model.getAlternativeVersionId();
  const { saves } = doc;
  const file = await api.read(doc.path, { force, hint: doc.diskEncoding });
  if (doc.model.isDisposed() || doc.saves !== saves) return;
  if (file.error) { if (!auto) say(`Couldn't reload ${baseName(doc.path)}. ${file.error}`); return; }
  if (auto && doc.model.getAlternativeVersionId() !== version) {
    doc.conflict = true;
    hooks.changed(doc, true);
    return;
  }
  replaceContent(doc, file.text);
  doc.model.setEOL(/\r\n/.test(file.text) ? 1 : 0);
  Object.assign(doc, {
    encoding: file.encoding, diskEncoding: file.encoding, readAs: force, damaged: file.damaged, mtime: file.mtime, size: file.size, end: file.end,
    conflict: false, missing: false, savedVersion: doc.model.getAlternativeVersionId(),
  });
  backup(doc);
  hooks.changed(doc, true);
}

// The user chose this tab's text over a version another program saved.
export async function keepMine(doc) {
  const [now] = await api.stat([doc.path]);
  doc.mtime = now ?? 0;
  doc.conflict = false;
  return save(doc);
}

// Adds what was written to a followed file since the last look. Returns true if there was anything.
export async function readNew(doc) {
  if (doc.busy || doc.missing || doc.conflict || isEdited(doc)) return false;
  const { saves } = doc;
  const added = doc.end ? await api.readAdded(doc.path, { size: doc.size, end: doc.end, encoding: doc.encoding }) : { again: true };
  if (doc.model.isDisposed() || doc.saves !== saves || isEdited(doc)) return false;
  if (added.code === 'ENOENT') { await compare(doc, null); return false; }
  if (added.error) {
    doc.follow = false;
    say(`Stopped following ${baseName(doc.path)}. ${added.error}`);
    hooks.changed(doc, true);
    return false;
  }
  if (added.again) {
    // Replaced rather than added to, as when a program starts a new log.
    await reload(doc, { auto: true });
    return true;
  }
  if (added.text) {
    const last = doc.model.getFullModelRange().getEndPosition();
    // Not through undo, or a log that is followed for days would keep every step of it.
    doc.model.applyEdits([{ range: monaco.Range.fromPositions(last), text: added.text }]);
  }
  Object.assign(doc, { mtime: added.mtime, size: added.size, end: added.end, savedVersion: doc.model.getAlternativeVersionId() });
  if (added.text) { backup(doc); hooks.changed(doc); }
  return !!added.text;
}

async function look(list) {
  const before = list.map((d) => d.saves);
  const times = await api.stat(list.map((d) => d.path));
  if (times.error) return;
  for (const [i, doc] of list.entries()) {
    if (!doc.busy && doc.saves === before[i] && docs.includes(doc)) await compare(doc, times[i]);
  }
}

// For a followed file that is gone. Returns true once it is back.
export async function lookAgain(doc) {
  if (!doc.busy) await look([doc]);
  return !doc.missing;
}

let checking = false;
export async function checkDisk() {
  if (checking) return;
  checking = true;
  try {
    const list = docs.filter((d) => d.path && d.mtime && !d.busy && !(d.follow && !isEdited(d)));
    if (list.length) await look(list);
  } finally { checking = false; }
}

// Bytes that were read before another program changed the file are read again.
async function compareBytes(doc, time) {
  const gone = time === null;
  if (gone === doc.missing && (gone || time === doc.mtime)) return;
  const start = gone ? null : await api.readBytes(doc.path, 0, BLOCK);
  if (start?.error) return;
  doc.missing = gone;
  if (start) { doc.mtime = start.mtime; doc.hex = { size: start.size, blocks: new Map([[0, start.bytes]]) }; }
  hooks.changed(doc, true);
}

async function compare(doc, time) {
  if (doc.hex) return compareBytes(doc, time);
  const gone = time === null;
  if (gone !== doc.missing) {
    doc.missing = gone;
    backup(doc);
    hooks.changed(doc, true);
  }
  if (gone || time === doc.mtime || doc.conflict) return;
  if (isEdited(doc)) { doc.conflict = true; hooks.changed(doc, true); }
  else await reload(doc, { auto: true });
}

// ---- session -----------------------------------------------------------

export const bookmarkLines = (doc) => doc.marks.map((id) => doc.model.getDecorationRange(id)?.startLineNumber).filter(Boolean).sort((a, b) => a - b);
// Leaves out lines the text doesn't have.
export function setBookmarks(doc, lines) {
  const last = doc.model.getLineCount();
  doc.marks = doc.model.deltaDecorations(doc.marks, [...new Set(lines)].filter((n) => n <= last).map((n) => ({
    range: new monaco.Range(n, 1, n, 1),
    options: { glyphMarginClassName: 'bookmark', stickiness: 1, overviewRuler: { color: '#f2a65a', position: 4 } },
  })));
}

export const describeDoc = (doc) => (doc.hex ? { id: doc.id, path: doc.path, hex: true, views: doc.views, pinned: doc.pinned } : {
  id: doc.id, path: doc.path, mtime: doc.mtime, conflict: doc.conflict,
  encoding: doc.encoding, diskEncoding: doc.diskEncoding, readAs: doc.readAs,
  language: doc.languageSet ? doc.model.getLanguageId() : undefined, eol: doc.model.getEOL() === '\r\n' ? 'CRLF' : 'LF',
  views: doc.views, marks: bookmarkLines(doc), pinned: doc.pinned, follow: doc.follow,
});

// Reads every tab's file at once, so one slow drive doesn't hold up the rest.
export async function restore(tabs, backups) {
  const files = await Promise.all(tabs.map((tab) => tab.path && (tab.hex ? api.readBytes(tab.path, 0, BLOCK) : api.read(tab.path, { force: tab.readAs, hint: tab.diskEncoding || tab.encoding }))));
  const lost = [];
  tabs.forEach((tab, i) => {
    const doc = restoreTab(tab, files[i], backups[tab.id]);
    if (doc) docs.push(doc); else lost.push(tab.path);
  });
  return lost;
}

function restoreTab(tab, file, backupText) {
  if (tab.hex) return file.error ? null : Object.assign(buildHex({ ...tab, ...file }), { views: tab.views || [null, null] });
  const unsaved = backupText !== undefined;
  let doc;
  if (!tab.path) doc = build({ ...tab, text: backupText ?? '' });
  else if (file.error) {
    if (!unsaved) return null;
    doc = build({ ...tab, text: backupText });
    doc.savedVersion = -1;
    doc.missing = tab.mtime > 0;
  } else {
    doc = build({ id: tab.id, path: tab.path, language: tab.language, pinned: tab.pinned, ...file });
    if (unsaved) {
      // On top of the saved text, so Undo leads back to it.
      replaceContent(doc, backupText);
      if (tab.eol) doc.model.setEOL(tab.eol === 'CRLF' ? 1 : 0);
      if (tab.encoding && tab.encoding !== file.encoding) Object.assign(doc, { encoding: tab.encoding, savedVersion: -1 });
      doc.conflict = isEdited(doc) && (!!tab.conflict || tab.mtime !== file.mtime);
    }
  }
  doc.hasBackup = unsaved;
  doc.readAs = tab.readAs || null;
  doc.views = tab.views || [null, null];
  doc.follow = !!tab.follow && !unsaved;
  setBookmarks(doc, tab.marks || []);
  return doc;
}
