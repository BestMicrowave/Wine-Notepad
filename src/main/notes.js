// The notes folder: listing notes by their first line, and naming new ones.
import { existsSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { decode, detect } from './encoding.js';

// Newest first.
export async function listNotes(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => e.isFile() && /\.(md|txt)$/i.test(e.name)).map((e) => path.join(dir, e.name));
  return (await Promise.all(files.map(describe))).sort((a, b) => b.mtime - a.mtime);
}

async function describe(file) {
  let fh;
  try {
    fh = await open(file, 'r');
    const { mtimeMs } = await fh.stat();
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(1024), 0, 1024, 0);
    const head = buffer.subarray(0, bytesRead);
    // The cut at 1 KB can split a character, which makes UTF-8 look like Windows 1252.
    const encoding = detect(head) === 'windows1252' ? 'utf8' : detect(head);
    const first = decode(head, encoding).split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean);
    return { path: file, title: first || path.basename(file), mtime: mtimeMs };
  } catch {
    // Locked or not downloaded yet. Still list it, by its file name.
    return { path: file, title: path.basename(file), mtime: 0 };
  } finally { await fh?.close(); }
}

const given = new Set(); // names of notes that may not be on the disk yet
export function newNotePath(dir, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const stem = `Note ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  let file = path.join(dir, `${stem}.md`);
  for (let n = 2; given.has(file) || existsSync(file); n++) file = path.join(dir, `${stem} (${n}).md`);
  given.add(file);
  return file;
}
