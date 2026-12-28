// Keeps earlier versions of saved files, so old text can be brought back even if the file is gone.
// Each file has a folder with file.json and one compressed copy per version, named by its time.
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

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
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  let end = 0;
  while (end < most - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return before.length - start - end;
}

export function makeHistory(root, { ignoreCase = process.platform === 'win32', room = ROOM } = {}) {
  const jobs = new Map(); // changes to one file's history run one after another
  const folderOf = (file) => path.join(root, createHash('sha256').update(ignoreCase ? file.toLowerCase() : file).digest('hex').slice(0, 32));
  const nameOf = ({ time, chars, auto }) => `${time}.${chars}${auto ? 'a' : ''}.gz`;

  function queue(file, fn) {
    const key = folderOf(file);
    const job = (jobs.get(key) || Promise.resolve()).catch(() => {}).then(() => fn(key));
    jobs.set(key, job);
    return job;
  }

  // Newest first.
  async function versions(folder) {
    const names = await readdir(folder).catch(() => []);
    return names.map((name) => name.match(/^(\d+)\.(\d+)(a?)\.gz$/)).filter(Boolean)
      .map(([, time, chars, auto]) => ({ time: Number(time), chars: Number(chars), auto: !!auto }))
      .sort((a, b) => b.time - a.time);
  }
  const load = async (folder, version) => (await unpack(await readFile(path.join(folder, nameOf(version))))).toString('utf8');
  const about = async (folder) => JSON.parse(await readFile(path.join(folder, 'file.json'), 'utf8'));

  async function put(folder, name, data) {
    const side = path.join(folder, `${name}.tmp`);
    await writeFile(side, data);
    await rename(side, path.join(folder, name));
  }

  async function add(folder, file, { text, time = Date.now(), auto = false, found = false }, encoding) {
    if (!text || text.length > LARGEST) return;
    const [last, previous, ...older] = await versions(folder);
    const lastText = last && await load(folder, last).catch(() => null);
    if (lastText === text) {
      if (last.auto && !auto && !found) await rename(path.join(folder, nameOf(last)), path.join(folder, nameOf({ ...last, auto })));
      return;
    }
    await mkdir(folder, { recursive: true });
    await put(folder, 'file.json', JSON.stringify({ path: file, encoding }));
    const version = { time: Math.max(Math.round(time), last ? last.time + 1 : 0), chars: text.length, auto };
    await put(folder, nameOf(version), await pack(text));
    // While a file saves itself every second, only now and then is worth keeping.
    const spare = auto && last?.auto && lastText && previous && last.time - previous.time < GAP && removed(lastText, text) < LOSS;
    for (const old of [...(spare ? [last] : []), ...older.slice(MOST - 3)]) await rm(path.join(folder, nameOf(old)), { force: true });
  }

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
    renamed: (from, to) => queue(from, async (folder) => {
      const target = folderOf(to);
      if (target === folder || !(await exists(folder)) || await exists(target)) return;
      const { encoding } = await about(folder);
      await rename(folder, target);
      await put(target, 'file.json', JSON.stringify({ path: to, encoding }));
    }),
    // Files that have a history but are no longer there, latest first.
    async gone() {
      const found = await Promise.all((await readdir(root).catch(() => [])).map(async (name) => {
        const folder = path.join(root, name);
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
      for (const name of await readdir(root).catch(() => [])) {
        const folder = path.join(root, name);
        for (const version of await versions(folder)) {
          const file = path.join(folder, nameOf(version));
          all.push({ file, time: version.time, size: await stat(file).then((s) => s.size, () => 0) });
        }
      }
      all.sort((a, b) => b.time - a.time);
      let used = 0;
      for (const { file, size } of all) if ((used += size) > room) await rm(file, { force: true });
    },
    settled: () => Promise.allSettled(jobs.values()),
  };
}
