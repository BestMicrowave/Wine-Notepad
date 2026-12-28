// Reads and searches a file piece by piece, so its size doesn't matter.
import { open } from 'node:fs/promises';
import { fold } from '../shared/bytes.js';

const PIECE = 1024 * 1024;

async function fill(handle, buf, at, length) {
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buf, done, length - done, at + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return buf.subarray(0, done);
}

export async function readBytes(file, at, length) {
  const handle = await open(file, 'r');
  try {
    const { size, mtimeMs: mtime } = await handle.stat();
    const wanted = Math.max(0, Math.min(length, size - at));
    return { bytes: await fill(handle, Buffer.alloc(wanted), at, wanted), size, mtime };
  } finally { await handle.close(); }
}

// Finds the first match that starts at from or later, or the last one before it when going back,
// and goes on at the other end of the file. stopped() ends the search.
export async function findBytes(file, { needles, from, back }, stopped = () => false) {
  const longest = Math.max(...needles.map((n) => n.bytes.length));
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const buf = Buffer.alloc(PIECE + longest);
    const folded = Buffer.alloc(needles.some((n) => n.fold) ? buf.length : 0);

    // The match that starts first (or last, going back) in the piece that begins at start.
    const inPiece = async (start, length) => {
      const piece = await fill(handle, buf, start, Math.min(length + longest - 1, size - start));
      if (folded.length) { piece.copy(folded); fold(folded.subarray(0, piece.length)); }
      let best = null;
      for (const { bytes, fold: inFolded } of needles) {
        const hay = (inFolded ? folded : buf).subarray(0, Math.min(piece.length, length + bytes.length - 1));
        const at = back ? hay.lastIndexOf(bytes) : hay.indexOf(bytes);
        if (at >= 0 && (!best || (back ? start + at > best.at : start + at < best.at))) best = { at: start + at, length: bytes.length };
      }
      return best;
    };
    const between = async (low, high) => {
      for (let done = 0; done < high - low; done += PIECE) {
        if (stopped()) return { cancelled: true };
        const length = Math.min(PIECE, high - low - done);
        const match = await inPiece(back ? high - done - length : low + done, length);
        if (match) return match;
      }
      return null;
    };
    const middle = Math.min(from, size);
    const [first, second] = back ? [[0, middle], [middle, size]] : [[middle, size], [0, middle]];
    const match = await between(...first);
    if (match) return match;
    const other = await between(...second);
    return other ? { ...other, wrapped: true } : { none: true };
  } finally { await handle.close(); }
}
