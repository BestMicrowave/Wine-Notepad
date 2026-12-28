// Reads only what was added to a file since last time, for following a log as it grows.
import { open } from 'node:fs/promises';
import { decode } from './encoding.js';

const MOST = 16 * 1024 * 1024; // at once. A bigger jump is read as a whole.
const LARGEST = 64 * 1024 * 1024;
export const endOf = (buf) => buf.subarray(-64);

// Leaves out a character whose last bytes have not been written yet, and a carriage return
// at the end, since the other half of that line break may still come.
export function wholeCharacters(buf, encoding) {
  const whole = withoutHalf(buf, encoding);
  const size = encoding.startsWith('utf16') ? 2 : 1;
  return decode(whole.subarray(-size), encoding) === '\r' ? whole.subarray(0, -size) : whole;
}
function withoutHalf(buf, encoding) {
  if (encoding.startsWith('utf16')) return buf.subarray(0, buf.length - (buf.length % 2));
  if (encoding.startsWith('utf8')) {
    let start = Math.max(0, buf.length - 1);
    while (start > 0 && buf.length - start < 4 && (buf[start] & 0xc0) === 0x80) start--;
    const lead = buf[start];
    const needs = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    return buf.length - start < needs ? buf.subarray(0, start) : buf;
  }
  if (/^(windows|cp)/.test(encoding)) return buf;
  return buf.subarray(0, buf.lastIndexOf(10) + 1);
}

// size: how many bytes were read before. end: the last of them, which must still be
// there. If they are not, the file was replaced and has to be read again.
export async function readAdded(file, { size: from, end, encoding }) {
  const known = Buffer.from(end);
  const handle = await open(file, 'r');
  try {
    const { size, mtimeMs: mtime } = await handle.stat();
    if (size > LARGEST) return { error: 'It has grown past 64 MB, which is more than this editor can handle.' };
    if (size < from || size - from > MOST) return { again: true };
    const buf = Buffer.alloc(known.length + size - from);
    const { bytesRead } = await handle.read(buf, 0, buf.length, from - known.length);
    if (!buf.subarray(0, known.length).equals(known)) return { again: true };
    const added = wholeCharacters(buf.subarray(known.length, bytesRead), encoding);
    return { text: decode(added, encoding), size: from + added.length, end: endOf(buf.subarray(0, known.length + added.length)), mtime };
  } finally { await handle.close(); }
}
