// Runs the current file and shows what it writes in the panel at the bottom.
import { $, el, openPalette, say } from './ui.js';
import { baseName, dirName, isDirty, join, save } from './docs.js';
import { hidePanel, panelShows, showPanel } from './panel.js';
import { trustFile } from './problems.js';
import { WINDOWS } from './system.js';
import { runKey, usualFor } from '../shared/run-commands.js';
import { makeConsole, placesIn } from '../shared/output.js';

const api = window.api;
const MOST = 5000; // lines kept
const OFTEN = 40; // milliseconds between two looks at the output

let app; // { current, settings, set, languageName, openAt }
let running = null; // { id, name, since, done }
let starting = false;
let lastRun = null; // the file of the last run
let folder = ''; // where the program runs
let left = 0; // lines that made place for later ones
let screen; // turns output into lines
const known = new Map(); // a path the program named, to whether it is there

const languageOf = (doc) => doc.model.getLanguageId();
const keyOf = (doc) => runKey(languageOf(doc), doc.path && baseName(doc.path));
const kindOf = (doc) => (languageOf(doc) === 'plaintext' ? keyOf(doc) || 'plain text' : app.languageName(languageOf(doc)));

// ---- running -----------------------------------------------------------

async function saved(doc) {
  return doc.path && !isDirty(doc) ? true : save(doc);
}

export async function runFile(doc = app.current()) {
  if (!doc) { say('Open a file to run first.'); return; }
  // Keys held down a little too long would start it over and over.
  if (starting || (running && Date.now() - running.since < 400)) return;
  starting = true;
  try { await run(doc); } finally { starting = false; }
}
async function run(doc) {
  const chosen = app.settings.run[keyOf(doc)];
  const usual = usualFor(languageOf(doc), WINDOWS);
  if (!chosen && languageOf(doc) === 'html') {
    if (await saved(doc)) { const r = await api.openInBrowser(doc.path); say(r?.error ? `Couldn't open it. ${r.error}` : 'Opened in your browser.'); }
    return;
  }
  if (!chosen && !usual) { say(`There's no usual way to run ${kindOf(doc)} files. Choose Run > Run with… to type a command.`); return; }
  if (!(await saved(doc))) return;
  await start(doc, chosen ? [chosen] : usual.commands, chosen ? null : usual);
}

async function start(doc, commands, usual) {
  if (running) { api.stopRun(running.id); await running.done; }
  lastRun = doc;
  folder = dirName(doc.path);
  clear();
  showPanel('output');
  const name = baseName(doc.path);
  const started = await api.startRun(doc.path, commands, { typed: !usual });
  if (started.error || started.missing) {
    state(started.error ? `Couldn't start it. ${started.error}` : `${usual.name} isn't on this computer`);
    if (started.missing) line(`Install ${usual.name}${usual.site ? ` from ${usual.site}` : ''} and start the app again, or choose Run > Run with… to type another command.`, 'command');
    return;
  }
  line(`> ${started.command}`, 'command');
  trustFile(doc.model); // it has run, so it may be checked too
  running = { id: started.id, name, since: Date.now() };
  running.done = follow(running);
  state('Running…');
}

async function follow({ id }) {
  let ended = null;
  while (!ended) {
    const next = await api.readRun(id);
    ended = next.error ? { error: next.error } : next.ended;
    await lookUp(next.parts ?? []);
    for (const { kind, text } of next.parts ?? []) screen.write(text, kind);
    draw();
    if (!ended) await new Promise((r) => setTimeout(r, OFTEN));
  }
  running = null;
  const { code, signal, ms = 0, stopped, error } = ended;
  const time = ms < 60000 ? `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
  state(error ? `Couldn't run it. ${error}` : stopped ? `Stopped after ${time}` : code === 0 ? `Finished in ${time}` : `Ended with ${signal ? signal : `code ${code}`} after ${time}`);
}

export function stopRun() {
  if (!running) { say('Nothing is running.'); return; }
  api.stopRun(running.id);
  state('Stopping…');
}

export function runWith() {
  const doc = app.current();
  if (!doc) { say('Open a file to run first.'); return; }
  const usual = usualFor(languageOf(doc), WINDOWS)?.commands[0];
  const chosen = app.settings.run[keyOf(doc)];
  const use = (command) => async () => {
    app.focusEditor();
    if (!(await saved(doc))) return;
    const key = keyOf(doc);
    const commands = { ...app.settings.run, [key]: command };
    if (command === usual) delete commands[key];
    app.set('run', commands);
    runFile(doc);
  };
  openPalette((text) => {
    const typed = text.trim();
    const items = typed ? [{ label: typed, detail: `Run this now, and for ${kindOf(doc)} files from now on`, run: use(typed) }] : [];
    if (usual && usual !== typed) items.push({ label: usual, detail: 'The usual command', run: use(usual) });
    return { query: '', items, empty: 'Type the command that runs this file.' };
  }, { value: chosen || usual || '', placeholder: 'A command, with {file} where the file goes', oncancel: app.focusEditor });
}

// ---- output ------------------------------------------------------------

function state(text) {
  $('run-state').textContent = text;
  drawRunState();
}
export function drawRunState() {
  const shown = panelShows('output');
  $('run-state').hidden = !shown;
  $('run-stop').hidden = !shown || !running;
  $('run-again').hidden = !shown || !!running || !lastRun;
  $('run-input').hidden = !running;
  $('st-run').hidden = !running || shown;
  $('st-run').textContent = running ? `Running ${running.name}` : '';
}

function clear() {
  screen = makeConsole();
  left = 0;
  known.clear();
  $('output').replaceChildren();
  state('');
}
const line = (text, kind) => $('output').append(el('div', { class: kind }, text));

function fullPath(path) {
  const own = WINDOWS ? path.replaceAll('/', '\\') : path;
  return /^([A-Za-z]:)?[\\/]/.test(own) ? own : join(folder, own.replace(/^\.[\\/]/, ''));
}
// Only files that are there become links.
async function lookUp(parts) {
  const paths = new Set();
  // Only the lines that will be shown.
  for (const row of parts.map((p) => p.text).join('').split('\n').slice(-MOST)) for (const { path } of placesIn(row)) if (path && !known.has(path) && paths.size < 100) paths.add(path);
  if (!paths.size) return;
  // Looking for a file on another computer would hand that one this user's Windows sign-in.
  const near = (path) => !WINDOWS || folder.startsWith('\\\\') || !fullPath(path).startsWith('\\\\');
  const list = [...paths].filter(near);
  const found = await api.stat(list.map(fullPath));
  list.forEach((path, i) => known.set(path, !!found[i]));
}

function rowOf(pieces) {
  const text = pieces.map((p) => p.text).join('');
  const places = placesIn(text).filter((p) => p.url || known.get(p.path));
  const node = el('div');
  let at = 0;
  for (const { text: part, kind } of pieces) {
    const box = kind === 'stdout' ? node : node.appendChild(el('span', { class: kind }));
    const end = at + part.length;
    while (at < end) {
      const place = places.find((p) => p.at + p.length > at && p.at < end);
      const plainTo = place ? Math.max(at, place.at) : end;
      if (plainTo > at) box.append(text.slice(at, plainTo));
      at = plainTo;
      if (place) { const to = Math.min(end, place.at + place.length); box.append(link(place, text.slice(at, to))); at = to; }
    }
  }
  return node;
}
function link(place, text) {
  // A server that listens everywhere names an address browsers can't open.
  if (place.url) return el('a', { href: place.url.replace(/\/\/(0\.0\.0\.0|\[::\])/, '//localhost'), target: '_blank' }, text);
  return el('button', { title: `Go to line ${place.line}`, onclick: () => app.openAt(fullPath(place.path), place.line, place.column) }, text);
}

function draw() {
  const box = $('output');
  const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  const { done, line: last } = screen.take();
  box.querySelector(':scope > .last')?.remove();
  const late = done.slice(-MOST);
  left += done.length - late.length;
  box.append(...late.map(rowOf));
  if (last.length) { const node = rowOf(last); node.classList.add('last'); box.append(node); }
  const notes = box.querySelectorAll(':scope > .left-out');
  for (const note of notes) note.remove();
  while (box.childElementCount > MOST + 1) { box.children[1].remove(); left++; }
  if (left) box.children[0].after(el('div', { class: 'left-out' }, `${left.toLocaleString()} earlier ${left === 1 ? 'line' : 'lines'} left out`));
  if (atEnd) box.scrollTop = box.scrollHeight;
}

export const toggleOutput = () => (panelShows('output') ? hidePanel() : showPanel('output'));

export function initRun(options) {
  app = options;
  screen = makeConsole();
  $('st-run').onclick = () => showPanel('output');
  $('run-stop').onclick = stopRun;
  $('run-again').onclick = () => { if (lastRun && !lastRun.model.isDisposed()) runFile(lastRun); else say('That file is closed.'); };
  $('run-input').onkeydown = (e) => {
    if (e.key !== 'Enter' || !running) return;
    const { value } = e.target;
    e.target.value = '';
    api.writeRun(running.id, value + (WINDOWS ? '\r\n' : '\n'));
    screen.write(`${value}\n`, 'typed');
    draw();
    $('output').scrollTop = $('output').scrollHeight;
  };
}
