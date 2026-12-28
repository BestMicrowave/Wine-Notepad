// Reading and writing text files without losing what was there before.
import { lstat, mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { readBytes } from './bytes.js';
import { canEncode, decode, detect, encode, ENCODINGS, isBinary, isLossless } from './encoding.js';
import { endOf } from './tail.js';

const MAX_OPEN = 64 * 1024 * 1024;

// force: decode with exactly this encoding. hint: the encoding it had last time.
// asText: also if it doesn't look like text.
export async function readText(file, { force, hint, asText } = {}) {
  const info = await stat(file);
  if (info.isDirectory()) throw Object.assign(new Error('Is a folder'), { code: 'EISDIR' });
  const large = info.size > MAX_OPEN;
  const buf = large ? (await readBytes(file, 0, 8000)).bytes : await readFile(file);
  const forced = force && ENCODINGS[force] ? force : null;
  const binary = isBinary(buf);
  if (!forced && !asText && binary) return { error: 'It is a binary file, not text.', binary };
  if (large) return { error: 'It is larger than 64 MB, which is the most this editor can open for editing.', large };
  const encoding = forced || detect(buf, hint);
  const text = decode(buf, encoding);
  // The editor gives every line the same ending, which would change a file that isn't text.
  const damaged = !isLossless(buf, encoding) || (binary && new Set(text.match(/\r\n|\r|\n/g)).size > 1);
  return { text, encoding, binary, damaged, mtime: info.mtimeMs, size: buf.length, end: endOf(buf) };
}

// before: what the file held until now, as { buf, time }, or null for a new file.
export async function writeText(file, text, encoding, openFile) {
  if (!canEncode(text, encoding)) return { lossy: true };
  const buf = encode(text, encoding);
  await mkdir(path.dirname(file), { recursive: true });
  const before = await replaceBytes(file, buf, openFile);
  const { mtimeMs } = await stat(file);
  // If another program wrote in the meantime, that time is its own. 1 is a time no file has, so its version gets noticed.
  return { mtime: (await readFile(file)).equals(buf) ? mtimeMs : 1, before };
}

// The text of a file's earlier contents, or nothing if they were not text.
export const textOf = (buf, hint) => (isBinary(buf) ? '' : decode(buf, detect(buf, hint)));

// Writes into the existing file, which keeps its permissions and links, and puts
// the old contents back if the new ones can't be written in full. Returns the old contents.
export async function replaceBytes(file, buf, openFile = open) {
  let before;
  try { before = { time: (await stat(file)).mtimeMs, buf: await readFile(file) }; } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    await writeFile(file, buf);
    return null;
  }
  const handle = await openFile(file, 'r+');
  try {
    try { await overwrite(handle, buf); } catch (e) {
      await overwrite(handle, before.buf).catch(() => {});
      throw e;
    }
  } finally { await handle.close(); }
  return before;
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

// For the app's own files. Written to a side file first, so a crash in the middle can't damage
// the last good copy. flush: nor can a power cut, but it takes longer.
export async function writeAtomic(file, data, { flush = false } = {}) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, data, { flush });
  await retry(() => rename(`${file}.tmp`, file));
}

// On Windows, a virus scanner can hold a new file for a moment.
export async function retry(fn, pauses = [20, 60, 200, 600]) {
  for (const pause of pauses) {
    try { return await fn(); } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await wait(pause);
    }
  }
  return fn();
}

// Never puts one file in the place of another. A name that only changes between capital and
// small letters is taken already on Windows and a Mac, by the file itself.
export async function renamePath(from, to) {
  const [old, taken] = await Promise.all([from, to].map((p) => lstat(p, { bigint: true }).catch(() => null)));
  const itself = old && taken && from.toLowerCase() === to.toLowerCase() && old.ino === taken.ino && old.dev === taken.dev;
  if (taken && !itself) throw Object.assign(new Error('Taken'), { code: 'EEXIST' });
  await rename(from, to);
}
