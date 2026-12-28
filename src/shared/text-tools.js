// Text conversions behind the Tools menu.
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

// Runs fn on the lines. A final line break ends the last line rather than starting an empty one.
export function mapLines(text, fn) {
  const lines = text.split(/\r\n|\r|\n/);
  const ended = lines.length > 1 && lines.at(-1) === '';
  if (ended) lines.pop();
  const out = fn(lines);
  return out.join('\n') + (ended && out.length ? '\n' : '');
}

export const lineTools = {
  sortUp: (lines) => lines.sort(compare),
  sortDown: (lines) => lines.sort((a, b) => compare(b, a)),
  reverse: (lines) => lines.reverse(),
  unique: (lines) => [...new Set(lines)],
  dropEmpty: (lines) => lines.filter((l) => l.trim()),
  trimEnds: (lines) => lines.map((l) => l.trimEnd()),
};

export function countWords(text) {
  let words = 0;
  const word = /\S+/g;
  while (word.test(text)) words++;
  return words;
}

// How many characters of two texts, or items of two lists, are the same at the start and at the end.
export function inCommon(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  let end = 0;
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return { start, end };
}

export function toBase64(text) {
  let bytes = '';
  for (const b of new TextEncoder().encode(text)) bytes += String.fromCharCode(b);
  return btoa(bytes);
}
export function fromBase64(text) {
  const bytes = Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
