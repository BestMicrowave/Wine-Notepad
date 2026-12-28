// Records typing and commands, and plays them back. A macro is a list of steps:
// { type } text, { command, args } an editor key such as an arrow, { run } one of the app's
// commands, { action } an editor command from the palette, { copy }, { paste }, or { find, with }.
import * as monaco from 'monaco-editor';
import { $, ask, el, openPalette, say } from './ui.js';
import { idOf } from './keys.js';
import { buildRegex, replaceText } from '../shared/text-search.js';

const api = window.api;
const MOST_RUNS = 1e6;
// Suggestions depend on timing, and wrapped lines on the window's size, so neither is used.
const STEADY = { wordWrap: 'off', quickSuggestions: false, suggestOnTriggerCharacters: false, parameterHints: { enabled: false }, find: { cursorMoveOnType: false } };
const USUAL = Object.fromEntries(Object.keys(STEADY).map((name) => [name, monaco.editor.EditorOptions[name].defaultValue]));
// Noticed in other ways, or about the window rather than the text.
const NOT_STEPS = /^(paste|compositionStart|compositionEnd)$|clipboard(Copy|Cut|Paste)|suggest|parameterHints|quickCommand|find|hover|marker|replaceOne|replaceAll|contextmenu/i;
const BY_THEMSELVES = new Set(['Edit: Cut', 'Edit: Copy', 'Edit: Paste']);

let app; // { ed, editors, current, commands, options, settings, set, focusEditor, keysFor, dropKeys, changed }
let steps = null; // while recording
let whole = 0; // more than 0 while a command runs that is recorded as one step
let playing = null; // { stop } while playing
let copied = null; // what the last copy in a macro took

export const recording = () => !!steps;
export const steady = () => (steps || playing ? STEADY : {});
const last = () => app.settings.lastMacro;

export function initMacros(options) {
  app = options;
  addEventListener('copy', (e) => { if (steps && e.target.closest?.('.monaco-editor') && !e.target.closest('.find-widget')) add({ copy: true }); }, true);
  addEventListener('keydown', (e) => {
    if (!playing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') playing.stop = true;
  }, true);
}

// ---- recording ---------------------------------------------------------

let service = null;
export function watchForMacros(editor) {
  // Every key the editor handles goes through this one service, shared by all editors.
  if (!service) {
    service = editor._commandService;
    service.onDidExecuteCommand(({ commandId, args }) => {
      if (!steps || playing || whole || NOT_STEPS.test(commandId)) return;
      if (commandId === 'type') add({ type: args[0].text }); else add({ command: commandId, args: args[0] ?? undefined });
    });
  }
  editor.onDidPaste(() => { if (steps && !playing) add({ paste: true }); });
  const find = editor.getContribution('editor.contrib.findController');
  for (const name of ['moveToNextMatch', 'moveToPrevMatch', 'replace', 'replaceAll', 'selectAllMatches']) {
    const real = find[name];
    find[name] = () => {
      const done = real.call(find);
      if (done && steps && !playing) {
        const s = find.getState();
        add({ find: name, query: s.searchString, regex: s.isRegex, caseSensitive: s.matchCase, wholeWord: s.wholeWord, with: s.replaceString });
      }
      return done;
    };
  }
  if (steps) editor.updateOptions(STEADY);
}

function add(step) {
  const before = steps.at(-1);
  if (step.type !== undefined && before?.type !== undefined) before.type += step.type; else steps.push(step);
  draw();
}

// All of the app's commands run through here, so a macro can hold them.
export function runCommand(command) {
  if (!steps || playing || BY_THEMSELVES.has(idOf(command)) || command.macro === 'seen') return command.run();
  if (command.macro) add({ run: idOf(command) });
  else if (command.group !== 'Macro') say(`"${command.title.replace('…', '')}" isn't part of the macro.`);
  whole++;
  try { return command.run(); } finally { whole--; }
}
export function runAction(id, run) {
  if (steps && !playing && !NOT_STEPS.test(id)) add({ action: id });
  whole++;
  try { return run(); } finally { whole--; }
}

export function toggleRecording() {
  if (playing) return;
  if (!steps) {
    if (!app.current()) return say('Open a file to record a macro in it.');
    steps = [];
    app.editors().forEach((e) => e.updateOptions(STEADY));
  } else {
    const done = steps;
    steps = null;
    usual();
    if (done.length) { app.set('lastMacro', done); say(`Recorded. ${app.keysFor('Macro: Run macro')} runs it, and the Macro menu can save it.`); }
    else say('Nothing was recorded.');
  }
  draw();
  app.focusEditor();
}
const usual = () => app.editors().forEach((e) => e.updateOptions({ ...USUAL, ...app.options() }));

function draw(text) {
  const shown = text || (steps && `Recording a macro${steps.length ? `, ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} so far` : ''}. Type and use shortcuts as usual. Mouse clicks aren't recorded.`);
  $('macro').hidden = !shown;
  if (shown) $('macro').replaceChildren(el('span', { role: 'status' }, shown), text ? el('button', { class: 'btn', onclick: () => { if (playing) playing.stop = true; } }, 'Stop') : el('button', { class: 'btn', onclick: toggleRecording }, 'Stop recording'));
}

// ---- playing -----------------------------------------------------------

// Returns false when the step can't be done, which ends the macro.
function play(editor, step, wrap) {
  if (step.type !== undefined) return editor.trigger('keyboard', 'type', { text: step.type });
  if (step.command === 'cut') { const text = copy(editor); editor.trigger('keyboard', 'cut'); return text; }
  if (step.command) {
    const action = editor.getAction(step.command);
    return action ? action.run(step.args) : editor.trigger('keyboard', step.command, step.args);
  }
  if (step.copy) return copy(editor);
  if (step.paste) return paste(editor);
  if (step.find) return find(editor, step, wrap);
  if (step.action) return editor.getAction(step.action)?.run();
  return app.commands().find((c) => idOf(c) === step.run)?.run();
}

function copy(editor) {
  const picked = editor.getSelections();
  const { sourceText } = editor._getViewModel().getPlainTextToCopy(picked, true, api.platform === 'win32');
  const text = [sourceText].flat().join(api.platform === 'win32' ? '\r\n' : editor.getModel().getEOL());
  // The clipboard only holds text. These are what the editor itself remembers with it.
  copied = { text, pasteOnNewLine: picked.length === 1 && picked[0].isEmpty(), multicursorText: Array.isArray(sourceText) ? sourceText : null };
  return api.writeClipboard(text);
}
async function paste(editor) {
  const text = await api.readClipboard();
  if (typeof text !== 'string' || !text) return;
  const plain = (s) => s.replaceAll('\r\n', '\n');
  const how = copied && plain(copied.text) === plain(text) ? copied : {};
  editor.trigger('keyboard', 'paste', { ...how, text });
}

function find(editor, step, wrap) {
  const model = editor.getModel();
  const separators = step.wholeWord ? editor.getOption(monaco.editor.EditorOption.wordSeparators) : null;
  const next = (from, back = false) => {
    const args = [step.query, from, step.regex, step.caseSensitive, separators, false];
    const hit = back ? model.findPreviousMatch(...args) : model.findNextMatch(...args);
    if (!hit) return null;
    const around = back ? from.isBefore(hit.range.getEndPosition()) : hit.range.getStartPosition().isBefore(from);
    return around && !wrap ? null : hit.range;
  };
  const go = (range) => { if (!range) return false; editor.setSelection(range); editor.revealRangeInCenterIfOutsideViewport(range); };
  const here = editor.getSelection();
  if (step.find === 'moveToPrevMatch') return go(next(here.getStartPosition(), true));
  if (step.find === 'moveToNextMatch') {
    let range = next(here.getEndPosition());
    // A pattern such as ^ matches without taking up any text, so look one character on.
    if (range?.isEmpty() && range.equalsRange(here)) range = next(model.getPositionAt(model.getOffsetAt(here.getEndPosition()) + 1));
    return go(range);
  }
  if (step.find === 'selectAllMatches') {
    const all = model.findMatches(step.query, false, step.regex, step.caseSensitive, separators, false);
    if (!all.length) return false;
    return editor.setSelections(all.map(({ range }) => ({ selectionStartLineNumber: range.startLineNumber, selectionStartColumn: range.startColumn, positionLineNumber: range.endLineNumber, positionColumn: range.endColumn })));
  }
  const swap = (text) => replaceText(text, buildRegex(step), step.with, step.regex).text;
  if (step.find === 'replaceAll') {
    const text = model.getValue();
    const changed = swap(text);
    if (changed === text) return;
    const at = editor.getPosition();
    editor.executeEdits('macro', [{ range: model.getFullModelRange(), text: changed }]);
    return editor.setPosition(model.validatePosition(at));
  }
  // Replace changes the match that is selected and moves on, or goes to the first one.
  const match = next(here.getStartPosition());
  if (!match || !match.equalsRange(here)) return go(match);
  editor.executeEdits('macro', [{ range: here, text: swap(model.getValueInRange(here)) }]);
  const after = next(editor.getSelection().getEndPosition());
  if (after) go(after);
}

const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); });

export async function playMacro(list, { times = 1, toEnd = false } = {}) {
  if (playing) return;
  if (steps) return say('Stop recording first.');
  if (!list) return say(`No macro recorded yet. ${app.keysFor('Macro: Start recording')} starts recording.`);
  if (!app.current()) return;
  const known = new Set(app.commands().map(idOf));
  if (list.some((s) => s.run && !known.has(s.run))) return say('This macro uses a command that no longer exists.');
  app.focusEditor();
  const editor = app.ed();
  const model = editor.getModel();
  const linesLeft = () => model.getLineCount() - editor.getPosition().lineNumber;
  const state = () => `${model.getAlternativeVersionId()} ${editor.getSelections()}`;
  const seeks = list.some((s) => s.find && !/All/.test(s.find));
  const once = times === 1 && !toEnd;
  // All of it becomes one step for Undo, unless the macro itself uses Undo.
  const asOne = !list.some((s) => /\b(undo|redo)$/i.test(s.command || s.run || ''));
  const run = playing = { stop: false };
  let runs = 0;
  let missed = null;
  let shown = performance.now();
  model.pushStackElement();
  if (asOne) model.pushStackElement = () => {};
  editor.updateOptions(STEADY);
  try {
    while (!run.stop && runs < (toEnd ? MOST_RUNS : times)) {
      const left = linesLeft();
      const before = state();
      for (const step of list) {
        let result = play(editor, step, once);
        if (result instanceof Promise) result = await result;
        if (editor.getModel() !== model) return;
        if (result === false) { missed = step; break; }
      }
      if (missed) break;
      runs++;
      if (toEnd && (seeks ? state() === before : linesLeft() >= left)) break;
      // The empty line after the last line break is not one of the file's lines.
      if (toEnd && !seeks && !linesLeft() && !model.getLineLength(model.getLineCount())) break;
      if (performance.now() - shown > 100) {
        draw(`Running the macro, ${runs.toLocaleString()} times so far. Press Esc to stop.`);
        await nextFrame();
        if (editor.getModel() !== model) return;
        shown = performance.now();
      }
    }
  } finally {
    playing = null;
    if (asOne) delete model.pushStackElement;
    if (!model.isDisposed()) model.pushStackElement();
    usual();
    draw();
  }
  if (missed && !runs) say(`"${missed.query}" wasn't found, so the macro stopped there.`);
  else if (!once) say(`Ran the macro ${runs.toLocaleString()} ${runs === 1 ? 'time' : 'times'}.`);
  editor.revealPositionInCenterIfOutsideViewport(editor.getPosition());
}

// ---- saved macros ------------------------------------------------------

const saved = () => app.settings.macros;
export const macroCommands = () => saved().map(({ name, steps: list }) => ({ id: `Saved macro: ${name}`, group: 'Macro', title: name, keys: null, run: () => playMacro(list) }));

// Asks which macro to use when there is more than one.
function choose(placeholder, use) {
  const all = [...(last() ? [{ label: 'Last recorded macro', steps: last() }] : []), ...saved().map((m) => ({ label: m.name, steps: m.steps }))];
  if (all.length < 2) return use(all[0]?.steps);
  openPalette((query) => ({ query, items: all.map((m) => ({ label: m.label, run: () => use(m.steps) })) }), { placeholder, oncancel: app.focusEditor });
}
export const runLast = () => playMacro(last());
export const runToEnd = () => choose('Run which macro to the end of the file?', (list) => playMacro(list, { toEnd: true }));
export const runTimes = () => choose('Run which macro several times?', async (list) => {
  if (!list) return playMacro(list);
  const answer = await ask({ title: 'Run the macro how many times?', input: '10', buttons: ['Run', 'Cancel'] });
  if (answer === null) return app.focusEditor();
  const times = Number(answer);
  if (!Number.isInteger(times) || times < 1) return say('Type a whole number, such as 10.');
  playMacro(list, { times });
});

export async function saveMacro() {
  if (!last()) return say('Record a macro first.');
  const name = await ask({ title: 'Save this macro', text: 'It gets its own place in the Macro menu, and can have its own shortcut.', input: '', buttons: ['Save', 'Cancel'] });
  if (!name) return app.focusEditor();
  const same = saved().find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (same && await ask({ title: `Replace the macro "${same.name}"?`, buttons: ['Replace', 'Cancel'] }) !== 0) return;
  store([...saved().filter((m) => m !== same), { name: same?.name ?? name, steps: last() }]);
  say(`Saved "${name}". Give it a shortcut in Preferences > Keyboard shortcuts.`);
  app.focusEditor();
}
export function manageMacros() {
  const items = saved().flatMap((m) => [
    { label: `Rename "${m.name}"…`, run: () => rename(m) },
    { label: `Delete "${m.name}"`, run: () => { store(saved().filter((x) => x !== m)); app.dropKeys(`Saved macro: ${m.name}`); say(`Deleted "${m.name}".`); app.focusEditor(); } },
  ]);
  openPalette((query) => ({ query, items, empty: saved().length ? 'Nothing matches.' : 'You have no saved macros.' }), { placeholder: 'Rename or delete a macro', oncancel: app.focusEditor });
}
async function rename(macro) {
  const name = await ask({ title: `Rename "${macro.name}"`, input: macro.name, buttons: ['Rename', 'Cancel'] });
  if (!name || name === macro.name) return app.focusEditor();
  if (saved().some((m) => m !== macro && m.name.toLowerCase() === name.toLowerCase())) return say(`There is already a macro called "${name}".`);
  store(saved().map((m) => (m === macro ? { ...m, name } : m)));
  app.dropKeys(`Saved macro: ${macro.name}`, `Saved macro: ${name}`);
  app.focusEditor();
}
function store(list) {
  app.set('macros', list.sort((a, b) => a.name.localeCompare(b.name)));
  app.changed();
}
