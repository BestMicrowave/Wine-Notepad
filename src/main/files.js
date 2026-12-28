// Reading and writing text files without losing what was there before.
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decode, detect, encode, ENCODINGS, isBinary, isLossless } from './encoding.js';
import { endOf } from './tail.js';

const MAX_OPEN = 64 * 1024 * 1024;

// force: decode with exactly this encoding. hint: the encoding it had last time.
export async function readText(file, { force, hint } = {}) {
  const info = await stat(file);
  if (info.isDirectory()) throw Object.assign(new Error('Is a folder'), { code: 'EISDIR' });
  if (info.size > MAX_OPEN) return { error: 'It is larger than 64 MB, which is more than this editor can handle.' };
  const buf = await readFile(file);
  const forced = force && ENCODINGS[force] ? force : null;
  if (!forced && isBinary(buf)) return { error: 'It is a binary file, not text.' };
  const encoding = forced || detect(buf, hint);
  return { text: decode(buf, encoding), encoding, mtime: info.mtimeMs, damaged: !isLossless(buf, encoding), size: buf.length, end: endOf(buf) };
}

export async function writeText(file, text, encoding, openFile) {
  const buf = encode(text, encoding);
  if (decode(buf, encoding) !== text) return { lossy: true };
  await mkdir(path.dirname(file), { recursive: true });
  await replaceBytes(file, buf, openFile);
  const { mtimeMs } = await stat(file);
  // If another program wrote in the meantime, that time is its own. 1 is a time no file has, so its version gets noticed.
  return { mtime: (await readFile(file)).equals(buf) ? mtimeMs : 1 };
}

// Writes into the existing file, which keeps its permissions and links, and puts
// the old contents back if the new ones can't be written in full.
export async function replaceBytes(file, buf, openFile = open) {
  let before;
  try { before = await readFile(file); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return writeFile(file, buf);
  }
  const handle = await openFile(file, 'r+');
  try {
    try { await overwrite(handle, buf); } catch (e) {
      await overwrite(handle, before).catch(() => {});
      throw e;
    }
  } finally { await handle.close(); }
}

async function overwrite(handle, buf) {
  let at = 0;
  while (at < buf.length) {
    const { bytesWritten } = await handle.write(buf, at, buf.length - at, at);
    if (!bytesWritten) throw new Error('The disk stopped accepting data.');
    at += bytesWritten;
  }
  await handle.truncate(buf.length);
  await handle.sync();
}
