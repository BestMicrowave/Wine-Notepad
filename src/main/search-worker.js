import { parentPort, workerData } from 'node:worker_threads';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildRegex, globFilter, replaceText, searchText } from '../shared/text-search.js';
import { decode, detect, encode, isBinary, isLossless } from './encoding.js';
import { replaceBytes } from './files.js';
import { makeHistory } from './history.js';
import { walk } from './walk.js';

const MAX_FILE = 10 * 1024 * 1024;
const MAX_MATCHES = 5000;

async function load(file) {
  if ((await stat(file)).size > MAX_FILE) return null;
  const buf = await readFile(file);
  if (isBinary(buf)) return null;
  const encoding = detect(buf);
  return { buf, encoding, text: decode(buf, encoding) };
}

async function search({ root, options, include, skip }) {
  const re = buildRegex(options);
  const wanted = globFilter(include);
  const skipped = new Set(skip.map((p) => p.toLowerCase()));
  let total = 0;
  let scanned = 0;
  for await (const file of walk(root)) {
    if (skipped.has(file.toLowerCase()) || !wanted(path.relative(root, file))) continue;
    scanned++;
    let matches;
    try {
      const loaded = await load(file);
      if (!loaded) continue;
      matches = searchText(loaded.text, re, MAX_MATCHES - total);
    } catch { continue; }
    if (!matches.length) continue;
    total += matches.length;
    parentPort.postMessage({ type: 'file', path: file, matches });
    if (total >= MAX_MATCHES) return { scanned, truncated: true };
  }
  return { scanned, truncated: false };
}

async function replace({ files, options, replacement, history }) {
  const kept = history && makeHistory(history);
  const re = buildRegex(options);
  const result = { changed: [], count: 0, failed: [] };
  for (const file of files) {
    try {
      const loaded = await load(file);
      // Leave a file alone if it can't be rewritten byte for byte in its own encoding.
      if (!loaded || !isLossless(loaded.buf, loaded.encoding)) { result.failed.push(file); continue; }
      const { text, count } = replaceText(loaded.text, re, replacement, options.regex);
      if (!count) continue;
      const out = encode(text, loaded.encoding);
      if (decode(out, loaded.encoding) !== text) { result.failed.push(file); continue; }
      const { mtimeMs: time } = await stat(file);
      await replaceBytes(file, out);
      await kept?.keep(file, [{ text: loaded.text, time, found: true }, { text }], loaded.encoding).catch(() => {});
      result.changed.push(file);
      result.count += count;
    } catch { result.failed.push(file); }
  }
  return result;
}

const job = workerData.kind === 'replace' ? replace : search;
job(workerData).then(
  (result) => parentPort.postMessage({ type: 'done', ...result }),
  (error) => parentPort.postMessage({ type: 'error', message: error.message }),
);
