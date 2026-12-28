// On the first start, brings in tabs, unsaved text, settings and notes from another folder.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OLD_NAMES = ['Wine', 'Sublime Notepad']; // the first one found is used

export function migrate({ appData, documents, newData, newNotes }) {
  if (existsSync(path.join(newData, 'session.json'))) return;
  const name = OLD_NAMES.find((n) => existsSync(path.join(appData, n, 'session.json')));
  if (!name) return;
  const oldData = path.join(appData, name);
  const oldNotes = path.join(documents, name);
  mkdirSync(newData, { recursive: true });
  for (const item of ['settings.json', 'window.json', 'backups']) {
    const from = path.join(oldData, item);
    if (existsSync(from)) cpSync(from, path.join(newData, item), { recursive: true });
  }
  let session = JSON.parse(readFileSync(path.join(oldData, 'session.json'), 'utf8'));
  if (existsSync(oldNotes) && !existsSync(newNotes)) {
    // Another program can hold the folder open, which blocks a rename but not a copy.
    try { renameSync(oldNotes, newNotes); } catch { cpSync(oldNotes, newNotes, { recursive: true }); }
    session = movePaths(session, oldNotes, newNotes);
  }
  // Written last: its presence is what marks the move as done.
  writeFileSync(path.join(newData, 'session.json'), JSON.stringify(session));
}

function movePaths(value, from, to) {
  if (typeof value === 'string') return value === from || value.startsWith(from + path.sep) ? to + value.slice(from.length) : value;
  if (Array.isArray(value)) return value.map((v) => movePaths(v, from, to));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, movePaths(v, from, to)]));
  return value;
}
