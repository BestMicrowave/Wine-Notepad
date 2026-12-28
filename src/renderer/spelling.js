// Underlines misspelled words in notes, Markdown and plain text, and offers corrections.
import * as monaco from 'monaco-editor';
import { codeBlocks, wordsIn } from '../shared/spelling.js';
import { openPalette, say, showMenu } from './ui.js';

const LANGUAGES = { 'en-US': 'English (US)', 'en-GB': 'English (UK)' };
const LONGEST_LINE = 20000; // longer ones are data, not prose
const PAUSE = 1500; // a word being typed is left alone for this long

// app: { editors, settings, set, systemLanguage, focusEditor, ed }
let app;
let worker = null;
let lastId = 0;
let lastEdit = 0;
let timer = null;
const waiting = new Map();
const verdicts = new Map(); // word to true (right) or false, for the current language
const marks = new WeakMap(); // editor to its underlines
const checks = new WeakMap(); // editor to the number of its latest check

const language = () => app.settings.spellingLanguage || (/^en-(GB|AU|NZ|IE|IN|ZA)/i.test(app.systemLanguage) ? 'en-GB' : 'en-US');
// Until the user chooses, it is on for people whose Windows is in English.
export const spellingOn = () => app.settings.spelling ?? /^en\b/i.test(app.systemLanguage);
const added = (word) => app.settings.words.includes(plain(word));
const plain = (word) => word.replaceAll('’', "'").toLowerCase();

function askWorker(request) {
  if (!worker) {
    worker = new Worker('workers/spelling.js');
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data.answer); waiting.delete(data.id); };
  }
  return new Promise((resolve) => {
    waiting.set(++lastId, resolve);
    worker.postMessage({ id: lastId, language: language(), ...request });
  });
}

// Prose only. Log files and unknown types are also "plain text" but full of names and codes.
function isProse(model) {
  const kind = model.getLanguageId();
  if (kind === 'markdown') return true;
  const path = app.pathOf(model);
  return kind === 'plaintext' && (!path || /(^|[\\/])[^.\\/]+$|\.(txt|text)$/i.test(path));
}

async function wrongWords(model, from, to) {
  const markdown = model.getLanguageId() === 'markdown';
  const inCode = markdown ? codeBlocks() : () => false;
  const found = [];
  for (let line = markdown ? 1 : from; line <= to; line++) {
    const text = model.getLineContent(line);
    if (inCode(text) || line < from || text.length > LONGEST_LINE) continue;
    for (const { word, at } of wordsIn(text, markdown)) found.push({ word, range: new monaco.Range(line, at + 1, line, at + 1 + word.length) });
  }
  const now = language();
  const unknown = [...new Set(found.map((f) => f.word))].filter((w) => !verdicts.has(w));
  if (unknown.length) {
    const answers = await askWorker({ words: unknown });
    if (now !== language()) return [];
    unknown.forEach((w, i) => verdicts.set(w, answers[i]));
  }
  return found.filter((f) => !verdicts.get(f.word) && !added(f.word));
}

async function check(editor) {
  if (!marks.has(editor)) marks.set(editor, editor.createDecorationsCollection());
  const run = (checks.get(editor) || 0) + 1;
  checks.set(editor, run);
  const model = editor.getModel();
  if (!model || !spellingOn() || !isProse(model)) return marks.get(editor).clear();
  const seen = editor.getVisibleRanges();
  if (!seen.length) return;
  const version = model.getVersionId();
  const wrong = await wrongWords(model, Math.max(1, seen[0].startLineNumber - 20), Math.min(model.getLineCount(), seen.at(-1).endLineNumber + 20));
  if (checks.get(editor) !== run || model.isDisposed() || editor.getModel() !== model || model.getVersionId() !== version) return;
  const wait = lastEdit + PAUSE - Date.now();
  const typing = wait > 0 && editor.hasTextFocus() ? editor.getSelections().map((s) => s.getPosition()) : [];
  const shown = wrong.filter(({ range }) => !typing.some((p) => p.equals(range.getEndPosition())));
  if (shown.length < wrong.length) recheck(wait);
  marks.get(editor).set(shown.map(({ range }) => ({
    range, options: { inlineClassName: 'misspelled', stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges },
  })));
}

export function recheck(wait = 200) {
  clearTimeout(timer);
  timer = setTimeout(() => { for (const editor of app.editors) if (editor) check(editor); }, wait);
}

// Call for each editor as it is made.
export function watchEditor(editor) {
  editor.onDidChangeModelContent(() => { lastEdit = Date.now(); recheck(); });
  for (const event of ['onDidChangeModel', 'onDidChangeModelLanguage', 'onDidScrollChange', 'onDidLayoutChange']) editor[event](() => recheck());
}

async function offer(editor, range, x, y) {
  const model = editor.getModel();
  const word = model.getValueInRange(range);
  const list = await askWorker({ word });
  if (editor.getModel() !== model || model.getValueInRange(range) !== word) return;
  const use = (text) => () => {
    app.focusEditor();
    if (model.getValueInRange(range) !== word) return;
    editor.pushUndoStop();
    editor.executeEdits('spelling', [{ range, text }]);
    editor.pushUndoStop();
  };
  showMenu([
    ...(list.length ? list.map((s) => ({ label: s, run: use(s) })) : [{ label: 'No suggestions', run: app.focusEditor }]),
    null,
    { label: `Add “${word}” to your dictionary`, run: () => { app.set('words', [...app.settings.words, plain(word)].sort()); recheck(0); app.focusEditor(); } },
    spellingOn() && { label: 'Turn off spell check', run: () => { app.set('spelling', false); recheck(0); app.focusEditor(); } },
  ].filter((item) => item !== false), x, y);
}

export async function nextMistake() {
  const editor = app.ed();
  const model = editor.getModel();
  if (!model) return;
  if (!isProse(model)) return say('Spell check works in notes, Markdown and plain text.');
  const start = editor.getSelection().getEndPosition();
  const count = model.getLineCount();
  const version = model.getVersionId();
  const search = async (from, to, fits) => {
    for (let line = from; line <= to; line += 500) {
      const hit = (await wrongWords(model, line, Math.min(to, line + 499))).find(fits);
      if (hit || model.isDisposed() || model.getVersionId() !== version) return hit;
    }
  };
  const hit = await search(start.lineNumber, count, ({ range }) => !range.getStartPosition().isBefore(start)) || await search(1, start.lineNumber, () => true);
  if (!hit) return say('No misspelled words found.');
  if (editor.getModel() !== model || model.getVersionId() !== version) return;
  editor.setSelection(hit.range);
  editor.revealRangeInCenterIfOutsideViewport(hit.range, monaco.editor.ScrollType.Immediate);
  const at = editor.getScrolledVisiblePosition(hit.range.getStartPosition());
  const box = editor.getDomNode().getBoundingClientRect();
  offer(editor, hit.range, box.left + at.left, box.top + at.top + at.height + 2);
}

export function pickSpelling() {
  const { settings } = app;
  openPalette((query) => ({ query, items: [
    ...Object.entries(LANGUAGES).map(([id, label]) => ({
      label, detail: id === language() ? 'Current' : '',
      run: () => { verdicts.clear(); app.set('spellingLanguage', id); recheck(0); app.focusEditor(); },
    })),
    ...settings.words.map((word) => ({
      label: `Remove “${word}” from your dictionary`,
      run: () => { app.set('words', settings.words.filter((w) => w !== word)); recheck(0); app.focusEditor(); },
    })),
  ] }), { placeholder: 'Spelling language, and words you added', oncancel: app.focusEditor });
}

export function initSpelling(options, panes) {
  app = options;
  // Right-clicking a misspelled word shows corrections instead of the usual menu.
  panes.addEventListener('contextmenu', (e) => {
    const editor = app.editors.find((x) => x?.getDomNode()?.contains(e.target));
    const at = editor?.getTargetAtClientPoint(e.clientX, e.clientY)?.position;
    const range = at && marks.get(editor)?.getRanges().find((r) => r.containsPosition(at));
    if (!range || editor.getSelections().some((s) => !s.isEmpty() && s.containsPosition(at))) return;
    e.preventDefault();
    e.stopPropagation();
    offer(editor, range, e.clientX, e.clientY);
  }, true);
}
