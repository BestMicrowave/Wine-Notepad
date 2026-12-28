// The "Find in files" panel.
import { $, ask, el, say } from './ui.js';
import { hidePanel } from './panel.js';
import { baseName, docs, env, findPath, relative, replaceContent, title, within } from './docs.js';
import { buildRegex, globFilter, replaceText, searchText } from '../shared/text-search.js';

const api = window.api;
let actions;
let turn = 0;
let results = []; // { path, doc, matches }
const running = new Map(); // search id -> called when that search ends
let folder = null; // chosen from the sidebar, otherwise the open folder
let tabsOnly = false;
let noteTitles = new Map(); // by path. Notes are known by their first line, not their file name.

const options = () => ({
  query: $('s-query').value,
  caseSensitive: $('s-case').classList.contains('on'),
  wholeWord: $('s-word').classList.contains('on'),
  regex: $('s-regex').classList.contains('on'),
});

export function initFind(a) {
  actions = a;
  for (const id of ['s-case', 's-word', 's-regex']) {
    $(id).setAttribute('aria-pressed', 'false');
    $(id).onclick = () => $(id).setAttribute('aria-pressed', $(id).classList.toggle('on'));
  }
  $('s-scope').onclick = () => { tabsOnly = !tabsOnly; drawScope(); };
  $('s-go').onclick = run;
  $('s-replace-go').onclick = replaceAll;
  $('s-close').onclick = () => closeFind();
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeFind();
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT') run();
  });
  api.onSearch((id, m) => {
    if (m.type !== 'file') { running.get(id)?.(m); running.delete(id); }
    else if (id === turn) { results.push(m); drawFile(m); }
  });
}

const searchRoot = () => (tabsOnly ? null : folder || env.folder);

function drawScope() {
  const root = searchRoot();
  $('s-scope').textContent = !root ? 'In open tabs' : root === env.notesDir ? 'In your notes' : `In ${baseName(root) || root}`;
  $('s-scope').title = root || '';
  $('s-scope').disabled = !folder && !env.folder;
}

export function openFind(text, inFolder = null) {
  folder = inFolder;
  if (inFolder) tabsOnly = false;
  hidePanel({ focus: false });
  $('search').hidden = false;
  if (text) $('s-query').value = text;
  $('s-query').focus();
  $('s-query').select();
  drawScope();
}
export async function openFindInNotes(text) {
  openFind(text, env.notesDir);
  const notes = await api.notes();
  if (!notes.error) noteTitles = new Map(notes.map((n) => [n.path, n.title]));
}
export function closeFind({ focus = true } = {}) {
  if ($('search').hidden) return;
  turn++;
  api.cancelSearch();
  $('search').hidden = true;
  if (focus) actions.focusEditor();
}

function drawFile({ path, doc, matches }) {
  if ($('s-results').childElementCount > 3000) return;
  const root = searchRoot();
  const where = path ? (within(path, root) ? relative(root, path) : path) : '';
  const name = doc ? title(doc) : noteTitles.get(path) ?? baseName(path);
  $('s-results').append(
    el('div', { class: 'hit-file' }, name, el('span', {}, where)),
    ...matches.map((m) => el('button', { class: 'hit', onclick: () => actions.goTo(path, doc, m) },
      el('i', {}, String(m.line)), m.preview.slice(0, m.at), el('mark', {}, m.preview.slice(m.at, m.at + m.length)), m.preview.slice(m.at + m.length))),
  );
}

async function run() {
  const opts = options();
  if (!opts.query) return false;
  const id = ++turn;
  results = [];
  $('s-results').replaceChildren();
  let re;
  try { re = buildRegex(opts); } catch (e) {
    $('s-status').textContent = `That regular expression isn't valid. ${e.message}`;
    return false;
  }
  $('s-status').textContent = 'Searching…';
  const root = searchRoot();
  const include = $('s-include').value;
  const wanted = globFilter(include);
  // Open tabs are searched here so unsaved edits count. The worker skips them.
  for (const doc of docs) {
    if (doc.hex || (root && !within(doc.path, root))) continue;
    if (!wanted(root ? relative(root, doc.path) : doc.path ? baseName(doc.path) : title(doc))) continue;
    const matches = searchText(doc.model.getValue(), re, 2000);
    if (matches.length) { const file = { path: doc.path, doc, matches }; results.push(file); drawFile(file); }
  }
  let done = {};
  if (root) {
    done = await new Promise((resolve) => {
      running.set(id, resolve);
      api.search(id, { root, options: opts, include, skip: docs.filter((d) => d.path && !d.hex).map((d) => d.path) });
    });
  }
  if (id !== turn) return false;
  if (done.error) { $('s-status').textContent = `Search stopped. ${done.error}`; return false; }
  const count = results.reduce((n, f) => n + f.matches.length, 0);
  const truncated = done.truncated || results.some((f) => f.doc && f.matches.length >= 2000);
  $('s-status').textContent = count
    ? `${count.toLocaleString()} ${count === 1 ? 'match' : 'matches'} in ${results.length} ${results.length === 1 ? 'file' : 'files'}${truncated ? ' (stopped there, there are more)' : ''}`
    : `No matches for "${opts.query}"`;
  return { opts, count, truncated };
}

async function replaceAll() {
  const found = await run();
  if (!found || !found.count) return;
  if (found.truncated) return say('Too many matches to replace at once. Narrow the search first.');
  const replacement = $('s-replace').value;
  const list = results;
  const pick = await ask({
    title: `Replace ${found.count.toLocaleString()} ${found.count === 1 ? 'match' : 'matches'} in ${list.length} ${list.length === 1 ? 'file' : 'files'}?`,
    text: `Files open in tabs change there and can be undone. Other files are saved straight away${env.settings.history ? ', and File history keeps the text they had.' : ' and can\'t be undone.'}`,
    buttons: ['Replace', 'Cancel'],
  });
  if (pick !== 0) return;
  let total = 0;
  const onDisk = [];
  for (const file of list) {
    const doc = file.doc && docs.includes(file.doc) ? file.doc : file.path && findPath(file.path);
    if (!doc) { if (file.path) onDisk.push(file.path); continue; }
    const { text, count } = replaceText(doc.model.getValue(), buildRegex(found.opts), replacement, found.opts.regex);
    if (count) { replaceContent(doc, text); total += count; }
  }
  let failed = [];
  if (onDisk.length) {
    const r = await api.replace({ files: onDisk, options: found.opts, replacement, keep: env.settings.history });
    if (r.error) failed = onDisk; else { total += r.count; failed = r.failed; }
  }
  results = [];
  $('s-results').replaceChildren(...failed.map((p) => el('div', { class: 'hit-file' }, baseName(p), el('span', {}, p))));
  $('s-status').textContent = `Replaced ${total.toLocaleString()} ${total === 1 ? 'match' : 'matches'}.${failed.length ? ` ${failed.length} ${failed.length === 1 ? 'file' : 'files'} couldn't be changed:` : ''}`;
}
