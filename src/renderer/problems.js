// Underlines errors in code as you type, and lists them in the panel at the bottom.
import * as monaco from 'monaco-editor';
import { $, el, say } from './ui.js';
import { baseName, dirName, within } from './docs.js';
import { hidePanel, panelShows, showPanel } from './panel.js';

const { MarkerSeverity } = monaco;
const LARGEST = 2e6; // characters
const PAUSE = 500; // milliseconds without typing before a check
const SLOWER = { powershell: 1000 }; // it takes long to start
const BY_EDITOR = new Set(['javascript', 'typescript', 'json', 'css', 'scss', 'less']);
const BY_WORKER = new Set(['html', 'yaml']);
const BY_PROGRAM = new Set(['python', 'php', 'ruby', 'shell', 'powershell', 'go', 'lua', 'c', 'cpp']);
// Files that go by the name of a language but have a grammar of their own.
const OTHER_GRAMMAR = /\.(tsx|jsonl|json5|vue|svelte|zsh|h|hpp|hxx|hh|ino|cu|blade\.php)$/i;

let app; // { current, editors, ed, settings, set, pathOf, languageName, focusEditor }
let worker = null;
let lastId = 0;
const waiting = new Map();
// model to { version, language, on, path, checked, large, missing, untrusted, failed }. Models without one weren't looked at yet.
const results = new WeakMap();
const busy = new WeakSet();
const timers = new WeakMap();
const trusted = new WeakSet(); // models the user trusts until they are closed

function howToCheck(model) {
  const language = model.getLanguageId();
  if (OTHER_GRAMMAR.test(app.pathOf(model) || '')) return null;
  if (language === 'shell' && /^#!.*\b(zsh|fish|t?csh|ksh)\b/.test(model.getLineContent(1))) return null;
  if (BY_EDITOR.has(language)) return checkedByEditor;
  if (BY_WORKER.has(language)) return askWorker;
  if (language === 'xml') return checkXml;
  if (BY_PROGRAM.has(language)) return askProgram;
  return null;
}

// ---- the ways to check -------------------------------------------------

// The editor marks these by itself, a moment after each change.
const checkedByEditor = () => new Promise((resolve) => { setTimeout(resolve, 700, {}); });

function askWorker(model, text) {
  if (!worker) {
    worker = new Worker('workers/checks.js');
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.({ problems: data.problems ?? [] }); waiting.delete(data.id); };
  }
  return new Promise((resolve) => {
    waiting.set(++lastId, resolve);
    worker.postMessage({ id: lastId, language: model.getLanguageId(), text });
  });
}

async function checkXml(_model, text) {
  if (!text.trim()) return { problems: [] };
  const error = new DOMParser().parseFromString(text, 'text/xml').querySelector('parsererror > div');
  if (!error) return { problems: [] };
  return { problems: [...error.textContent.matchAll(/error on line (\d+) at column (\d+): (.+)/g)].slice(0, 1).map(([, line, column, message]) => ({
    line: Number(line), column: Number(column), message: message.replace(/^Unexpected closing tag: (\S+) != (\S+)$/, '</$1> comes before the end of <$2>'),
  })) };
}

const isTrusted = (model) => trusted.has(model) || app.settings.trusted.some((dir) => within(app.pathOf(model), dir));
const askProgram = (model, text) => window.api.checkCode({ language: model.getLanguageId(), text, file: app.pathOf(model), trusted: isTrusted(model) });

// ---- checking ----------------------------------------------------------

function markerOf(model, { line, column, endLine, endColumn, message, warning }) {
  const startLineNumber = Math.min(Math.max(1, line), model.getLineCount());
  const code = { startLineNumber, startColumn: model.getLineFirstNonWhitespaceColumn(startLineNumber) || 1, endLineNumber: startLineNumber, endColumn: model.getLineLastNonWhitespaceColumn(startLineNumber) || 1 };
  const sign = column && /[^\s\w]/.test(model.getLineContent(startLineNumber)[column - 1] ?? ' '); // a bracket or the like, not a whole word
  const isAfter = endLine > line || (endLine === line && endColumn > column);
  const place = !column ? code : { ...code, startColumn: column, ...(isAfter ? { endLineNumber: endLine, endColumn } : { endColumn: sign ? column + 1 : column }) };
  return { ...model.validateRange(place), message, severity: warning ? MarkerSeverity.Warning : MarkerSeverity.Error };
}

const isDone = (model) => {
  const last = results.get(model);
  return !!last && last.version === model.getVersionId() && last.language === model.getLanguageId() && last.on === app.settings.checkErrors && last.path === app.pathOf(model);
};

async function check(model) {
  if (model.isDisposed() || isDone(model)) return;
  if (busy.has(model)) { checkSoon(model); return; }
  const now = { version: model.getVersionId(), language: model.getLanguageId(), on: app.settings.checkErrors, path: app.pathOf(model) };
  const how = now.on && howToCheck(model);
  let answer = {};
  if (how && model.getValueLength() > LARGEST) answer.large = true;
  else if (how) {
    busy.add(model);
    try { answer = await how(model, model.getValue(monaco.editor.EndOfLinePreference.LF)); } finally { busy.delete(model); }
    if (model.isDisposed()) return;
    // The text has changed since, so the places are no longer right.
    if (model.getVersionId() !== now.version || model.getLanguageId() !== now.language) { checkSoon(model); return; }
  }
  monaco.editor.setModelMarkers(model, 'check', (answer.problems ?? []).map((p) => markerOf(model, p)));
  results.set(model, { ...now, checked: !!how, large: answer.large, missing: answer.missing, untrusted: answer.untrusted, failed: answer.error });
  draw();
}

function checkSoon(model) {
  clearTimeout(timers.get(model));
  timers.set(model, setTimeout(() => check(model), SLOWER[model.getLanguageId()] ?? PAUSE));
}

// Call for each editor as it is made.
export function watchForErrors(editor) {
  const soon = () => { const model = editor.getModel(); if (model && !isDone(model)) checkSoon(model); };
  editor.onDidChangeModelContent(soon);
  editor.onDidChangeModelLanguage(soon);
  editor.onDidChangeModel(soon);
}

function useSetting() {
  const on = app.settings.checkErrors;
  // Loose files rarely have their project around them, so types are not checked.
  for (const lang of [monaco.typescript.javascriptDefaults, monaco.typescript.typescriptDefaults]) lang.setDiagnosticsOptions({ noSemanticValidation: true, noSuggestionDiagnostics: true, noSyntaxValidation: !on });
  const { jsonDefaults } = monaco.json;
  jsonDefaults.setDiagnosticsOptions({ ...jsonDefaults.diagnosticsOptions, validate: on });
  for (const lang of [monaco.css.cssDefaults, monaco.css.scssDefaults, monaco.css.lessDefaults]) lang.setOptions({ ...lang.options, validate: on });
}

// Lets code load other files while it is checked.
export function trustFile(model) {
  trusted.add(model);
  checkAgain((it) => it === model);
}
function trustFolder(folder) {
  app.set('trusted', [...app.settings.trusted.filter((dir) => !within(dir, folder)), folder]);
  checkAgain((model) => within(app.pathOf(model), folder));
}
function checkAgain(which) {
  for (const model of monaco.editor.getModels()) if (results.get(model)?.untrusted && which(model)) { results.delete(model); check(model); }
  draw();
}

export function toggleChecking() {
  app.set('checkErrors', !app.settings.checkErrors);
  useSetting();
  for (const editor of app.editors) { const model = editor?.getModel(); if (model) check(model); }
  draw();
  say(app.settings.checkErrors ? 'Code is checked for errors as you type.' : 'Error checking is off.');
}

// ---- showing them ------------------------------------------------------

const markersOf = (model) => monaco.editor.getModelMarkers({ resource: model.uri })
  .filter((m) => m.severity >= MarkerSeverity.Info)
  .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
const isError = (m) => m.severity === MarkerSeverity.Error;
const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function summary(markers) {
  const errors = markers.filter(isError).length;
  const warnings = markers.length - errors;
  return [errors && count(errors, 'error'), warnings && count(warnings, 'warning')].filter(Boolean).join(', ');
}

let last = '';
function draw() {
  const model = app.current()?.model;
  const markers = model ? markersOf(model) : [];
  const result = model && results.get(model);
  const button = $('st-problems');
  const unable = result?.checked && (result.missing || result.large || result.untrusted || result.failed);
  const text = markers.length ? summary(markers) : unable ? 'Not checked' : result?.checked ? 'No problems' : '';
  button.hidden = !text;
  button.textContent = text;
  button.className = markers.length ? (markers.some(isError) ? 'errors' : 'warnings') : '';
  $('tab-problems').textContent = markers.length ? `Problems (${markers.length})` : 'Problems';
  if (!panelShows('problems')) { last = ''; return; }
  const key = JSON.stringify([model?.id, text, result?.checked, app.settings.checkErrors, markers.map((m) => [m.startLineNumber, m.startColumn, m.message, m.severity])]);
  if (key === last) return; // so that the row with the focus stays
  last = key;
  $('problems').replaceChildren(...(markers.length ? markers.map(row) : [el('p', {}, ...why(model, result))]));
}
const row = (m) => el('button', { class: isError(m) ? 'problem' : 'problem warning', onclick: () => goTo(m) },
  el('span', {}, m.message), el('i', {}, `Line ${m.startLineNumber}`));

function why(model, result) {
  if (!model) return ['Open a file to check it for errors.'];
  if (!app.settings.checkErrors) return ['Error checking is off. ', el('button', { onclick: toggleChecking }, 'Turn it on')];
  if (!result) return ['Checking…'];
  if (result.failed) return [`This file couldn't be checked. ${result.failed}`];
  if (result.large) return ['This file is too large to check for errors.'];
  if (result.untrusted) {
    const folder = dirName(app.pathOf(model) ?? '');
    return [
      'This code loads other files while it\'s checked, so check it only if you know where it came from. ',
      el('button', { onclick: () => trustFile(model) }, 'Check this file'),
      ...(folder ? [' or ', el('button', { onclick: () => trustFolder(folder) }, `everything in ${baseName(folder) || folder}`)] : []),
    ];
  }
  if (result.missing) return [`${result.missing} isn't on this computer, or not where programs are looked for, so this file can't be checked. Install it, then start the app again.`];
  if (!result.checked) {
    const ending = app.pathOf(model)?.match(/[^\\/](\.[^.\\/]+)$/)?.[1];
    return [`${ending ? `${ending} files aren't` : `${app.languageName(model.getLanguageId())} isn't`} checked for errors.`];
  }
  return ['No problems found.'];
}

function goTo({ startLineNumber, startColumn }) {
  const editor = app.ed();
  editor.setPosition({ lineNumber: startLineNumber, column: startColumn });
  editor.revealLineInCenterIfOutsideViewport(startLineNumber);
  editor.focus();
}

// Goes to the next problem and shows its message in the text.
export function nextProblem(way) {
  const model = app.current()?.model;
  if (!model) return;
  if (!markersOf(model).length) { const { textContent } = $('st-problems'); say(textContent === 'No problems' ? 'No problems found.' : 'This file isn\'t checked for errors.'); return; }
  app.ed().focus();
  app.ed().getAction(`editor.action.marker.${way}`).run();
}

export const toggleProblems = () => (panelShows('problems') ? hidePanel() : showPanel('problems'));
export const drawProblems = () => draw();

export function initProblems(options) {
  app = options;
  useSetting();
  $('st-problems').onclick = toggleProblems;
  monaco.editor.onDidChangeMarkers((uris) => {
    for (const uri of uris) {
      const model = monaco.editor.getModel(uri);
      if (!model || !BY_EDITOR.has(model.getLanguageId()) || howToCheck(model)) continue;
      for (const { owner } of monaco.editor.getModelMarkers({ resource: uri })) monaco.editor.setModelMarkers(model, owner, []);
    }
    draw();
  });
}
