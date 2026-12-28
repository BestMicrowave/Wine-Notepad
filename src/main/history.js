// Keeps earlier versions of saved files, so old text can be brought back even if the file is gone.
// Each file has a folder with file.json and one compressed copy per version, named by its time.
import { createHash } from 'node:crypto';
import { access, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { inCommon } from '../shared/text-tools.js';
import { retry, writeAtomic } from './files.js';
import { makeQueue } from './queue.js';

const LARGEST = 10e6; // characters. Bigger texts are not kept.
const MOST = 100; // versions of one file
const ROOM = 300e6; // bytes for everything
const GAP = 5 * 60 * 1000; // between versions kept while a file saves itself
const LOSS = 40; // characters. Removing more than this keeps the version before it.

const pack = promisify(gzip);
const unpack = promisify(gunzip);
const exists = (file) => access(file).then(() => true, () => false);

// How much of the old text the new one no longer has, if one stretch of it changed.
function removed(before, after) {
  const { start, end } = inCommon(before, after);
  return before.length - start - end;
}

export function makeHistory(root, { ignoreCase = process.platform === 'win32', room = ROOM } = {}) {
  const jobs = makeQueue(); // by folder
  const key = (file) => (ignoreCase ? file.toLowerCase() : file);
  const folderOf = (file) => path.join(root, createHash('sha256').update(key(file)).digest('hex').slice(0, 32));
  const nameOf = ({ time, chars, auto }) => `${time}.${chars}${auto ? 'a' : ''}.gz`;

  const queue = (file, fn) => { const folder = folderOf(file); return jobs.run(folder, () => fn(folder)); };
  const folders = async () => (await readdir(root).catch(() => [])).map((name) => path.join(root, name));

  // Newest first.
  async function versions(folder) {
    const names = await readdir(folder).catch(() => []);
    return names.map((name) => name.match(/^(\d+)\.(\d+)(a?)\.gz$/)).filter(Boolean)
      .map(([, time, chars, auto]) => ({ time: Number(time), chars: Number(chars), auto: !!auto }))
      .sort((a, b) => b.time - a.time);
  }
  const load = async (folder, version) => (await unpack(await readFile(path.join(folder, nameOf(version))))).toString('utf8');
  const about = async (folder) => JSON.parse(await readFile(path.join(folder, 'file.json'), 'utf8'));

  const describe = (folder, file, encoding) => writeAtomic(path.join(folder, 'file.json'), JSON.stringify({ path: file, encoding }));

  async function add(folder, file, { text, time = Date.now(), auto = false, found = false }, encoding) {
    if (!text || text.length > LARGEST) return;
    const [last, previous, ...older] = await versions(folder);
    const lastText = last && await load(folder, last).catch(() => null);
    if (lastText === text) {
      if (last.auto && !auto && !found) await rename(path.join(folder, nameOf(last)), path.join(folder, nameOf({ ...last, auto })));
      return;
    }
    const known = await about(folder).catch(() => null);
    if (known?.path !== file || known.encoding !== encoding) await describe(folder, file, encoding);
    const version = { time: Math.max(Math.round(time), last ? last.time + 1 : 0), chars: text.length, auto };
    await writeAtomic(path.join(folder, nameOf(version)), await pack(text));
    // While a file saves itself every second, only now and then is worth keeping.
    const spare = auto && last?.auto && lastText && previous && last.time - previous.time < GAP && removed(lastText, text) < LOSS;
    for (const old of [...(spare ? [last] : []), ...older.slice(MOST - 3)]) await rm(path.join(folder, nameOf(old)), { force: true });
  }

  // The history of a file that has a new path. What an earlier file of that name left stays in it.
  const move = (from, to) => queue(from, async (folder) => {
    const target = folderOf(to);
    const { encoding } = await about(folder);
    if (target !== folder) {
      if (!(await exists(target))) await retry(() => rename(folder, target));
      else {
        for (const version of await versions(folder)) await rename(path.join(folder, nameOf(version)), path.join(target, nameOf(version)));
        await rm(folder, { recursive: true, force: true });
      }
    }
    await describe(target, to, encoding);
  });

  return {
    // versions: [{ text, time, auto, found }], oldest first. found: it was in the file already,
    // and only counts if another program wrote it.
    keep: (file, list, encoding) => queue(file, async (folder) => { for (const version of list) await add(folder, file, version, encoding); }),
    list: (file) => queue(file, versions),
    read: (file, time) => queue(file, async (folder) => {
      const version = (await versions(folder)).find((v) => v.time === time);
      return { text: await load(folder, version), encoding: (await about(folder)).encoding };
    }),
    forget: (file) => queue(file, (folder) => rm(folder, { recursive: true, force: true })),
    // from and to: a file, or a folder with everything in it.
    async renamed(from, to) {
      if (await exists(folderOf(from))) await move(from, to);
      if (!(await stat(to).then((s) => s.isDirectory(), () => false))) return;
      const inside = key(from + path.sep);
      for (const folder of await folders()) {
        const file = await about(folder).then((it) => it.path, () => '');
        if (key(file).startsWith(inside)) await move(file, to + file.slice(from.length));
      }
    },
    // Files that have a history but are no longer there, latest first.
    async gone() {
      const found = await Promise.all((await folders()).map(async (folder) => {
        try {
          const { path: file } = await about(folder);
          const [last] = await versions(folder);
          return last && !(await exists(file)) ? { path: file, time: last.time } : null;
        } catch { return null; }
      }));
      return found.filter(Boolean).sort((a, b) => b.time - a.time);
    },
    // Drops the oldest versions once everything together takes too much room.
    async prune() {
      const all = [];
      for (const folder of await folders()) {
        for (const version of await versions(folder)) {
          const file = path.join(folder, nameOf(version));
          all.push({ folder, file, time: version.time, size: await stat(file).then((s) => s.size, () => 0) });
        }
      }
      all.sort((a, b) => b.time - a.time);
      let used = 0;
      const spare = all.filter(({ size }) => (used += size) > room);
      for (const { file } of spare) await rm(file, { force: true });
      for (const folder of new Set(spare.map((it) => it.folder))) {
        await jobs.run(folder, async () => { if (!(await versions(folder)).length) await rm(folder, { recursive: true, force: true }); });
      }
    },
    settled: jobs.settled,
  };
}
