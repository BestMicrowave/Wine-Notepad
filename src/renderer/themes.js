// ui: window colours. code: token colours for the editor.
export const THEMES = {
  Harbor: {
    dark: true,
    ui: { frame: '#191e22', side: '#1c2226', bg: '#20262b', raised: '#2a3238', line: '#323b41', text: '#d5dbd9', dim: '#8d999c', accent: '#f2a65a', onAccent: '#20160b', select: '#3b4a54' },
    code: { comment: '#6f7f84', keyword: '#e58fa8', string: '#a3c98b', number: '#f2a65a', type: '#7cc4c9', tag: '#e58fa8', attr: '#f0c987', op: '#b9c4c6', heading: '#f2a65a' },
  },
  Midnight: {
    dark: true,
    ui: { frame: '#0a0c10', side: '#0c0f14', bg: '#0f1218', raised: '#1b202a', line: '#232a36', text: '#cdd5e3', dim: '#7e8aa0', accent: '#6fb3ff', onAccent: '#06121f', select: '#26364f' },
    code: { comment: '#5f6c82', keyword: '#b79cff', string: '#7fd1ae', number: '#ffb27a', type: '#6fb3ff', tag: '#6fb3ff', attr: '#b79cff', op: '#9fadc4', heading: '#6fb3ff' },
  },
  Monokai: {
    dark: true,
    ui: { frame: '#1d1e19', side: '#21221d', bg: '#272822', raised: '#35362e', line: '#3e3f36', text: '#f8f8f2', dim: '#a09f8c', accent: '#a6e22e', onAccent: '#1a2106', select: '#49483e' },
    code: { comment: '#88846f', keyword: '#f92672', string: '#e6db74', number: '#ae81ff', type: '#66d9ef', tag: '#f92672', attr: '#a6e22e', op: '#f8f8f2', heading: '#a6e22e' },
  },
  Paper: {
    dark: false,
    ui: { frame: '#e4e8ea', side: '#eef1f2', bg: '#ffffff', raised: '#ffffff', line: '#ced5d8', text: '#1e2528', dim: '#5c696e', accent: '#0b6e99', onAccent: '#ffffff', select: '#c5dfeb' },
    code: { comment: '#4b7a4b', keyword: '#1540c4', string: '#a03a1c', number: '#b05a00', type: '#6a2fa0', tag: '#1540c4', attr: '#a02020', op: '#33424a', heading: '#0b6e99' },
  },
};

// system: the light or dark mode of the system picked this theme.
export function applyTheme(monaco, name, system = false) {
  const { dark, ui, code } = THEMES[name];
  for (const [key, value] of Object.entries(ui)) document.documentElement.style.setProperty(`--${key}`, value);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const rule = (token, foreground, fontStyle) => ({ token, foreground: foreground.slice(1), ...(fontStyle && { fontStyle }) });
  monaco.editor.defineTheme('current', {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      rule('', ui.text), rule('comment', code.comment, 'italic'), rule('keyword', code.keyword), rule('string', code.string),
      rule('string.key.json', code.type), rule('string.value.json', code.string), rule('number', code.number), rule('regexp', code.string),
      rule('type', code.type), rule('tag', code.tag), rule('metatag', code.tag), rule('attribute.name', code.attr), rule('attribute.value', code.string),
      rule('delimiter', code.op), rule('operator', code.op), rule('predefined', code.type), rule('variable', ui.text),
      rule('keyword.md', code.heading, 'bold'), rule('strong', ui.text, 'bold'), rule('emphasis', ui.text, 'italic'), rule('string.link', code.type),
    ],
    colors: {
      'editor.background': ui.bg, 'editor.foreground': ui.text, 'editorCursor.foreground': ui.accent,
      'editorLineNumber.foreground': `${ui.dim}99`, 'editorLineNumber.activeForeground': ui.text, 'editor.lineHighlightBackground': `${ui.dim}18`, 'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': ui.select, 'editor.inactiveSelectionBackground': `${ui.select}99`, 'editorIndentGuide.background1': `${ui.dim}30`, 'editorIndentGuide.activeBackground1': `${ui.dim}80`,
      'editorWidget.background': ui.raised, 'editorWidget.border': ui.line, 'editorSuggestWidget.background': ui.raised, 'editorSuggestWidget.selectedBackground': ui.select, 'editorHoverWidget.background': ui.raised,
      'input.background': ui.bg, 'input.foreground': ui.text, 'input.border': ui.line, 'focusBorder': ui.accent, 'inputOption.activeBackground': `${ui.accent}40`,
      'editor.findMatchBackground': `${ui.accent}70`, 'editor.findMatchHighlightBackground': `${ui.accent}38`,
      'editorBracketMatch.border': ui.accent, 'editorBracketMatch.background': '#00000000', 'editorGutter.background': ui.bg, 'minimap.background': ui.bg,
      'diffEditor.insertedTextBackground': dark ? '#6cc07a40' : '#2f9e4433', 'diffEditor.insertedLineBackground': dark ? '#6cc07a1c' : '#2f9e4417',
      'diffEditor.removedTextBackground': dark ? '#f0686840' : '#e0313130', 'diffEditor.removedLineBackground': dark ? '#f068681c' : '#e0313114', 'diffEditor.diagonalFill': `${ui.dim}30`,
      'scrollbar.shadow': '#00000000', 'editorOverviewRuler.border': '#00000000', 'editorStickyScroll.background': ui.bg,
      'editorBracketHighlight.foreground1': code.op, 'editorBracketHighlight.foreground2': code.op, 'editorBracketHighlight.foreground3': code.op,
    },
  });
  monaco.editor.setTheme('current');
  window.api.setChrome({ dark, system, color: ui.frame, symbolColor: ui.text });
}
