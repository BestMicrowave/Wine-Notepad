// Earlier versions of files: looking at them, bringing one back, and recovering deleted files.
import { ask, openPalette, say } from './ui.js';
import { addGone, baseName, dirName, replaceContent, title } from './docs.js';
import { closeCompare, compare } from './compare.js';

const api = window.api;
let app; // { current, show, focusEditor, settings }
export const initHistory = (options) => { app = options; };

const clock = new Intl.DateTimeFormat([], { timeStyle: 'short' });
const day = new Intl.DateTimeFormat([], { dateStyle: 'medium' });
function when(time) {
  const date = day.format(time);
  const today = day.format(Date.now());
  const yesterday = day.format(Date.now() - 864e5);
  return `${date === today ? 'Today' : date === yesterday ? 'Yesterday' : date}, ${clock.format(time)}`;
}

export async function fileHistory() {
  const doc = app.current();
  if (!doc) return;
  if (!doc.path) return say('Save this tab as a file first. Its history starts then.');
  await doc.saveJob; // a save that is under way belongs in the list
  const list = await api.versions(doc.path);
  if (list.error) return say(`Couldn't read the history. ${list.error}`);
  if (!list.length) return say(app.settings.history ? 'No earlier versions yet. One is kept each time you save.' : 'File history is off. Turn it on with File > Keep file history.');
  const items = list.map((v) => ({
    label: when(v.time), detail: `${v.chars.toLocaleString()} ${v.chars === 1 ? 'character' : 'characters'}${v.auto ? ', saved by itself' : ''}`, run: () => look(doc, v.time),
  }));
  items.push({ label: 'Delete this file\'s history…', run: () => forget(doc) });
  openPalette((query) => ({ query, items }), { placeholder: `Versions of ${baseName(doc.path)}, newest first`, oncancel: app.focusEditor });
}

async function look(doc, time) {
  const version = await api.readVersion(doc.path, time);
  if (version.error) return say(`Couldn't read that version. ${version.error}`);
  if (doc.model.isDisposed()) return;
  app.show(doc);
  compare({
    doc, text: version.text, name: when(time), title: `${title(doc)}, as it is now`,
    action: ['Bring this version back', () => {
      replaceContent(doc, version.text);
      closeCompare();
      say(`Brought back the version from ${when(time)}. Undo goes back.`);
    }],
  });
}

async function forget(doc) {
  const pick = await ask({ title: `Delete the history of ${baseName(doc.path)}?`, text: 'Its earlier versions can\'t be brought back after this. The file itself stays as it is.', buttons: ['Delete history', 'Cancel'] });
  if (pick === 0) { await api.forgetVersions(doc.path); say('History deleted.'); }
  app.focusEditor();
}

export async function recoverDeleted() {
  const files = await api.goneFiles();
  if (files.error) return say(`Couldn't read the history. ${files.error}`);
  const items = files.map((f) => ({ label: baseName(f.path), detail: `${dirName(f.path)}, last saved ${when(f.time)}`, run: () => bringBack(f) }));
  openPalette((query) => ({ query, items, empty: files.length ? 'No file matches.' : 'No deleted files. Files you have saved in Wine Notepad show up here once they are gone.' }), { placeholder: 'Recover a deleted or moved file', oncancel: app.focusEditor });
}
async function bringBack({ path, time }) {
  const version = await api.readVersion(path, time);
  if (version.error) return say(`Couldn't read that file's history. ${version.error}`);
  app.show(app.find(path) || addGone(path, version));
}
