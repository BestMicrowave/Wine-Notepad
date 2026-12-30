// Turns Markdown into safe HTML for the preview and for printing.
import { marked } from 'marked';
import DOMPurify from 'dompurify';

let place = {};
let key = '';
// The main process only hands out pictures to addresses with this key.
export const usePictureKey = (it) => { key = it; };

// Checklist boxes remember the line they stand on, so ticking one can change the text.
marked.use({ renderer: { checkbox: ({ checked, line }) => `<input type="checkbox"${checked ? ' checked=""' : ''}${line ? ` data-line="${line}"` : ' disabled=""'}> ` } });
const TASK = /^[\s>]*(?:[-*+]|\d+[.)])\s+\[[ x]\]\s/i;

function numberTasks(tokens, text) {
  const lines = text.split(/\r\n|\r|\n/);
  let at = 0;
  marked.walkTokens(tokens, (token) => {
    if (token.type !== 'list_item' || !token.task) return;
    const box = [token.tokens[0], token.tokens[0]?.tokens?.[0]].find((t) => t?.type === 'checkbox');
    const start = token.raw.split('\n')[0].trim();
    const found = lines.findIndex((line, i) => i >= at && TASK.test(`${line} `) && line.replace(/^[\s>]*/, '').trim() === start);
    if (!box || found < 0) return;
    box.line = found + 1;
    at = found + 1;
  });
  return tokens;
}
// The same line with its box ticked or cleared, or null if there is no box on it.
export const toggleTask = (line) => (TASK.test(`${line} `) ? line.replace(/\[([ x])\]/i, (_, mark) => (mark === ' ' ? '[x]' : '[ ]')) : null);

// Pictures on this computer are served by the main process, which decides what may be shown.
DOMPurify.addHook('beforeSanitizeAttributes', (node) => {
  const src = node.nodeName === 'IMG' && node.getAttribute('src');
  if (src && !/^(https?|data):/i.test(src)) node.setAttribute('src', `app://picture/?${new URLSearchParams({ src, ...place, key })}`);
});

// Pointing at a link shows where it really goes.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const href = node.nodeName === 'A' && node.getAttribute('href');
  if (href) node.setAttribute('title', href);
});

// The only boxes a document may show are ones to tick.
DOMPurify.addHook('uponSanitizeElement', (node) => {
  if (node.nodeName === 'INPUT' && node.getAttribute('type') !== 'checkbox') node.remove();
});

// dir: the document's folder. root: the open folder, if it holds the document.
export function toHtml(text, dir, root) {
  place = { dir, root };
  let html;
  try { html = marked.parser(numberTasks(marked.lexer(text), text)); } catch { return '<p>This text is nested too deeply to preview.</p>'; }
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'button'],
    FORBID_ATTR: ['style', 'id', 'class', 'srcset', 'background', 'poster'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|app):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  });
}
