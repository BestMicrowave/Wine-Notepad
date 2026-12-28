// Choosing how the editor looks and how a file is read, from the menus or the bar at the bottom.
import * as monaco from 'monaco-editor';
import { $, ask, openPalette, showMenu } from './ui.js';
import * as D from './docs.js';
import { ENCODING_NAMES } from './defaults.js';
import { MAC, SYSTEM } from './system.js';
import { applyTheme, THEMES } from './themes.js';

const api = window.api;
const { env } = D;
let app; // { current, set, act, activated, drawStatus, drawTheme, focusEditor }

export function initPickers(options) {
  app = options;
  $('st-indent').onclick = pickIndent;
  $('st-enc').onclick = pickEncoding;
  $('st-lang').onclick = pickLanguage;
  $('st-eol').onclick = pickLineEnding;
}

export function pickTheme() {
  const { settings } = env;
  const { drawTheme } = app;
  const use = (name) => {
    settings.matchWindows = !name;
    if (name) { settings.theme = name; settings.themes = { ...settings.themes, [THEMES[name].dark ? 'dark' : 'light']: name }; }
    drawTheme();
    api.saveSettings(settings);
    app.focusEditor();
  };
  const { dark, light } = settings.themes;
  const items = [
    ...Object.keys(THEMES).map((name) => ({ label: name, name, detail: THEMES[name].dark ? 'Dark' : 'Light', run: () => use(name) })),
    { label: `Match ${SYSTEM}`, detail: `${light} while ${SYSTEM} is light, ${dark} while it is dark`, run: () => use(null) },
  ];
  openPalette((query) => ({ query, items }), { placeholder: 'Choose a colour theme', onhover: (item) => applyTheme(monaco, item.name || settings.theme), oncancel: drawTheme });
}

export async function pickFont() {
  const name = await ask({ title: 'Editor font', text: 'Type the name of a font installed on this computer.', input: env.settings.fontFamily || (MAC ? 'Menlo' : 'Cascadia Mono'), buttons: ['Use font', 'Cancel'] });
  if (name) app.set('fontFamily', name);
}

export function pickLanguage() {
  const doc = app.current();
  if (!doc) return;
  openPalette((query) => ({ query, items: monaco.languages.getLanguages().filter((l) => !l.id.includes('.')).map((l) => ({
    label: l.aliases?.[0] || l.id,
    run: () => { monaco.editor.setModelLanguage(doc.model, l.id); doc.languageSet = true; app.activated(); app.focusEditor(); },
  })).sort((a, b) => a.label.localeCompare(b.label)) }), { placeholder: 'Highlight this file as' });
}

export function pickIndent() {
  const doc = app.current();
  if (!doc) return;
  const choice = (insertSpaces, tabSize) => ({
    label: insertSpaces ? `Indent with ${tabSize} spaces` : `Indent with tabs, ${tabSize} wide`,
    run: () => {
      doc.model.updateOptions({ insertSpaces, tabSize, indentSize: tabSize });
      Object.assign(env.settings, { insertSpaces, tabSize });
      api.saveSettings(env.settings);
      app.drawStatus();
      app.focusEditor();
    },
  });
  openPalette((query) => ({ query, items: [
    ...[2, 4, 8].map((n) => choice(true, n)), ...[2, 4, 8].map((n) => choice(false, n)),
    { label: 'Convert indentation to spaces', run: app.act('editor.action.indentationToSpaces') },
    { label: 'Convert indentation to tabs', run: app.act('editor.action.indentationToTabs') },
  ] }), { placeholder: 'Indentation' });
}

export function pickEncoding() {
  const doc = app.current();
  if (!doc) return;
  const items = Object.entries(ENCODING_NAMES).map(([id, name]) => ({
    label: `Save as ${name}`, detail: id === doc.encoding ? 'Current' : '',
    run: () => { if (id !== doc.encoding) D.changeEncoding(doc, id); app.activated(); app.focusEditor(); },
  }));
  if (doc.path && doc.mtime && !D.isDirty(doc)) {
    items.push(...Object.entries(ENCODING_NAMES).map(([id, name]) => ({ label: `Reopen as ${name}`, run: async () => { await D.reload(doc, { force: id }); app.focusEditor(); } })));
  }
  openPalette((query) => ({ query, items }), { placeholder: 'Encoding' });
}

function pickLineEnding(e) {
  const doc = app.current();
  const choice = (label, eol, sequence) => ({
    label, checked: doc.model.getEOL() === eol,
    run: () => { doc.model.pushEOL(sequence); D.hooks.changed(doc); app.drawStatus(); },
  });
  const { LF, CRLF } = monaco.editor.EndOfLineSequence;
  showMenu([choice('CRLF (Windows)', '\r\n', CRLF), choice('LF (Linux, macOS)', '\n', LF)], e.clientX - 40, innerHeight - 90);
}
