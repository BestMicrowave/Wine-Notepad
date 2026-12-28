// Turns Markdown into safe HTML for the preview and for printing.
import { marked } from 'marked';
import DOMPurify from 'dompurify';

let place = { dir: '', root: '' };

// Pictures on this computer are served by the main process, which decides what may be shown.
DOMPurify.addHook('beforeSanitizeAttributes', (node) => {
  const src = node.nodeName === 'IMG' && node.getAttribute('src');
  if (src && !/^(https?|data):/i.test(src)) node.setAttribute('src', `app://picture/?${new URLSearchParams({ src, ...place })}`);
});

// dir: the document's folder. root: the open folder, if it holds the document.
export function toHtml(text, dir, root) {
  place = { dir, root };
  return DOMPurify.sanitize(marked.parse(text), {
    FORBID_TAGS: ['style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'id', 'class', 'srcset'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|app):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  });
}
