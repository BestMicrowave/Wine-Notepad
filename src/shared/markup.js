// Finds mistakes in HTML that a browser would silently work around.
import { Tokenizer, TokenizerMode } from 'parse5';

const words = (text) => new Set(text.split(' '));
const VOID = words('area base br col embed hr img input link meta param source track wbr');
// These may be left open: the next tag or the end of their parent closes them.
const OPTIONAL = words('html head body p li dt dd rt rp option optgroup thead tbody tfoot tr td th colgroup caption');
const ENDS_P = words('address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search section table ul');
const RAW = { script: 'SCRIPT_DATA', style: 'RAWTEXT', xmp: 'RAWTEXT', iframe: 'RAWTEXT', noframes: 'RAWTEXT', textarea: 'RCDATA', title: 'RCDATA', plaintext: 'PLAINTEXT' };

const COMMENT = 'This isn\'t a proper comment. Write <!-- like this -->';
const STRAY = 'Something doesn\'t belong in this tag. Is a quote missing?';
const MISTAKES = {
  'duplicate-attribute': ['This tag already has that attribute'],
  'eof-in-tag': ['This tag never ends. Is a quote or > missing?', true],
  'eof-in-comment': ['This comment never ends', true],
  'eof-in-script-html-comment-like-text': ['This script never ends', true],
  'missing-attribute-value': ['There is no value after this =', true],
  'missing-whitespace-between-attributes': ['There should be a space between attributes'],
  'unexpected-character-in-attribute-name': [STRAY, true],
  'unexpected-character-in-unquoted-attribute-value': [STRAY, true],
  'unexpected-equals-sign-before-attribute-name': [STRAY, true],
  'end-tag-with-attributes': ['A closing tag can\'t have attributes'],
  'missing-end-tag-name': ['This closing tag has no name', true],
  'invalid-first-character-of-tag-name': ['Write &lt; for a plain <'],
  'unknown-named-character-reference': ['There is no character with this name. Write &amp; for a plain &'],
  'missing-semicolon-after-character-reference': ['There should be a ; after this character'],
  'incorrectly-opened-comment': [COMMENT], 'incorrectly-closed-comment': [COMMENT], 'abrupt-closing-of-empty-comment': [COMMENT],
};

// Gives [{ line, column, endLine, endColumn, message, warning }].
export function checkHtml(text) {
  const found = [];
  const add = (at, message, error = false) => found.push({ line: at.startLine, column: at.startCol, endLine: at.endLine, endColumn: at.endCol, message, warning: !error });
  // Templates open a tag in one branch and close it in another, so their tags can't be paired up.
  const template = /\{%|<%|<\?(php|=)|\{\{[#/]/.test(text);
  const open = []; // { name, at }
  let endedP = null; // the tag that ended a <p> early
  let spare = []; // tags already reported as closed in the wrong place
  const foreign = () => open.some(({ name }) => name === 'svg' || name === 'math');

  const unclosed = ({ name, at }, before) => {
    if (OPTIONAL.has(name)) return;
    add(at, before ? `This <${name}> isn't closed before </${before}>` : `This <${name}> is never closed`, true);
  };
  const tokenizer = new Tokenizer({ sourceCodeLocationInfo: true }, {
    onStartTag({ tagName: name, selfClosing, location: at }) {
      if (foreign()) { if (!selfClosing) open.push({ name, at }); return; }
      if (VOID.has(name)) return;
      if (ENDS_P.has(name)) {
        const p = open.findLastIndex((tag) => tag.name === 'p');
        if (p >= 0 && open.slice(p + 1).every((tag) => !/^(button|td|th|caption|object|template)$/.test(tag.name))) { open.splice(p, 1); if (name !== 'p') endedP = name; }
        if (name === 'p') endedP = null;
      }
      if (selfClosing && name !== 'svg' && name !== 'math') { add(at, `The / doesn't close this tag. Write <${name}></${name}>`); return; }
      if (selfClosing) return;
      open.push({ name, at });
      tokenizer.inForeignNode = foreign();
      if (RAW[name] && !tokenizer.inForeignNode) tokenizer.state = TokenizerMode[RAW[name]];
    },
    onEndTag({ tagName: name, location: at }) {
      if (template || (name === 'br' || VOID.has(name))) return;
      const start = open.findLastIndex((tag) => tag.name === name);
      if (start >= 0) {
        for (const tag of open.splice(start).slice(1)) { unclosed(tag, name); spare.push(tag.name); }
        tokenizer.inForeignNode = foreign();
      } else if (spare.includes(name)) spare.splice(spare.indexOf(name), 1);
      else if (name === 'p' && endedP) { add(at, `This <p> already ended at <${endedP}>, which can't be inside it`); endedP = null; } else if (!OPTIONAL.has(name) || name === 'p') add(at, `There is no open <${name}> for this to close`, true);
    },
    onEof() { if (!template) for (const tag of open) unclosed(tag); },
    onParseError(e) {
      const [message, error] = MISTAKES[e.code] || [];
      if (!message) return;
      // What never ends is best shown where it starts.
      const start = e.code.startsWith('eof') && tokenizer.currentToken?.location;
      add(start ? { startLine: start.startLine, startCol: start.startCol, endLine: start.startLine, endCol: start.startCol + 1 } : e, message, error);
    },
    onComment() {}, onDoctype() {}, onCharacter() {}, onNullCharacter() {}, onWhitespaceCharacter() {},
  });
  tokenizer.write(text, true);
  return found.sort((a, b) => a.line - b.line || a.column - b.column);
}
