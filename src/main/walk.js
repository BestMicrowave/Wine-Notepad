import { readdir } from 'node:fs/promises';
import path from 'node:path';

const SKIP = new Set(['.git', '.hg', '.svn', 'node_modules', '__pycache__', '.venv', '.idea', '.vs', '$RECYCLE.BIN', 'System Volume Information']);

export async function* walk(root) {
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) queue.push(full); }
      else if (e.isFile()) yield full;
    }
  }
}
