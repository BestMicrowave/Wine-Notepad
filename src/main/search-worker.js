import { parentPort, workerData } from 'node:worker_threads';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { makePaths } from '../shared/paths.js';
import { buildRegex, globFilter, mayMatch, replaceText, searchText } from '../shared/text-search.js';
import { canEncode, decode, detect, encode, isBinary, isLossless } from './encoding.js';
import { replaceBytes } from './files.js';
import { makeHistory } from './history.js';
import { walk } from './walk.js';

const MAX_FILE = 10 * 1024 * 1024;
const MAX_MATCHES = 5000;
const { pathKey } = makePaths(process.platform === 'win32');

async function load(file) {
  if ((await stat(file)).size > MAX_FILE) return null;
  const buf = await readFile(file);
  if (isBinary(buf)) return null;
  const encoding = detect(buf);
  return { buf, encoding, text: decode(buf, encoding) };
}

// Loads a few files at a time, and hands them over in order.
async function* loadAll(files, atOnce = 8) {
  const coming = [];
  const next = async () => { const [file, loaded] = coming.shift(); return { file, loaded: await loaded }; };
  for await (const file of files) {
    coming.push([file, load(file).catch(() => null)]);
    if (coming.length === atOnce) yield await next();
  }
  while (coming.length) yield await next();
}

async function search({ root, options, include, skip }) {
  const re = buildRegex(options);
  const wanted = globFilter(include);
  const skipped = new Set(skip.map(pathKey));
  const files = async function* () {
    for await (const file of walk(root)) if (!skipped.has(pathKey(file)) && wanted(path.relative(root, file))) yield file;
  };
  let total = 0;
  let scanned = 0;
  for await (const { file, loaded } of loadAll(files())) {
    scanned++;
    if (!loaded || !mayMatch(loaded.text, re, options)) continue;
    const matches = searchText(loaded.text, re, MAX_MATCHES - total);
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
      if (!canEncode(text, loaded.encoding)) { result.failed.push(file); continue; }
      const { time } = await replaceBytes(file, encode(text, loaded.encoding));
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
