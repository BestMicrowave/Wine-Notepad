// Shows two texts side by side with their differences marked. The right side is the open tab
// and can be edited. The left side is only for reading, and its text can be copied across.
import * as monaco from 'monaco-editor';
import { $, say } from './ui.js';

let app; // { options, watch, closed }
const options = () => ({ ...app.options(), minimap: { enabled: false } });
let editor = null;
let view = null; // { doc, model, own, other }

export const comparing = () => view;
export const compareEditor = () => (view ? editor.getModifiedEditor() : null);

export function initCompare(parts) {
  app = parts;
  $('cmp-next').onclick = () => goDifference('next');
  $('cmp-previous').onclick = () => goDifference('previous');
  $('cmp-close').onclick = closeCompare;
  $('compare').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) closeCompare(); });
}

function make() {
  editor = monaco.editor.createDiffEditor($('cmp-editor'), {
    ...options(), theme: 'current', automaticLayout: true, originalEditable: false, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false,
    ignoreTrimWhitespace: false, scrollBeyondLastLine: false, fixedOverflowWidgets: true, padding: { top: 8 },
    unicodeHighlight: { ambiguousCharacters: false }, bracketPairColorization: { enabled: false }, stickyScroll: { enabled: false },
  });
  editor.onDidUpdateDiff(drawCount);
  app.watch(editor.getModifiedEditor());
}

// doc: the tab for the right side. other: another tab, if that is what is on the left.
// text: what to show on the left otherwise. action: [label, run] for an extra button.
export function compare({ doc, other, text, name, title, action }) {
  closeCompare({ focus: false });
  $('compare').hidden = false;
  if (!editor) make();
  updateCompare();
  const model = other ? other.model : monaco.editor.createModel(text, doc.model.getLanguageId());
  view = { doc, model, own: !other, other, found: false };
  $('cmp-left').textContent = name;
  $('cmp-right').textContent = title;
  $('cmp-count').textContent = 'Comparing…';
  $('cmp-action').hidden = !action;
  if (action) { $('cmp-action').textContent = action[0]; $('cmp-action').onclick = action[1]; }
  editor.setModel({ original: model, modified: doc.model });
  editor.getModifiedEditor().focus();
}

function drawCount() {
  const changes = view && editor.getLineChanges();
  if (!changes) return;
  const count = changes.length;
  const ends = view.model.getEOL() !== view.doc.model.getEOL();
  $('cmp-count').textContent = count
    ? `${count.toLocaleString()} ${count === 1 ? 'difference' : 'differences'}`
    : ends ? 'The text is the same, but the line endings differ' : 'No differences';
  $('cmp-next').disabled = $('cmp-previous').disabled = !count;
  if (count && !view.found) editor.revealFirstDiff();
  view.found = true;
}

export function goDifference(to) {
  if (!view) return say('Compare two files first, with Tools > Compare with.');
  if (editor.getLineChanges()?.length) editor.goToDiff(to);
  compareEditor().focus();
}

export function closeCompare({ focus = true } = {}) {
  if (!view) return;
  const { model, own } = view;
  const at = compareEditor().getPosition();
  view = null;
  editor.setModel(null);
  if (own) model.dispose();
  $('compare').hidden = true;
  if (focus) app.closed(at);
}
export const updateCompare = () => editor?.updateOptions(options());
