// Prints a document: the Markdown preview when it is showing, otherwise the text.
import { $, ask, el, say } from './ui.js';

const LINES_PER_PAGE = 60;

// preview: the preview element, if it is showing this document.
export async function printDocument({ title, text, tabSize, numbered, preview }) {
  const box = $('print');
  if (preview) {
    box.className = 'markdown';
    box.innerHTML = preview.innerHTML; // already made safe
    await Promise.all([...box.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
  } else {
    const lines = text.split(/\r\n|\r|\n/);
    const pages = Math.ceil(lines.length / LINES_PER_PAGE);
    if (pages > 100 && (await ask({ title: `Print about ${pages.toLocaleString()} pages?`, text: 'You can also pick a few pages in the next window.', buttons: ['Continue', 'Cancel'] })) !== 0) return;
    box.className = '';
    box.replaceChildren(el('div', { class: numbered ? 'lines numbered' : 'lines' }, ...lines.map((line) => el('div', {}, line))));
    box.firstChild.style.tabSize = tabSize;
  }
  try {
    const result = await window.api.print(title);
    if (result?.error) say(`Couldn't print. ${result.error}`);
  } finally { box.replaceChildren(); }
}
