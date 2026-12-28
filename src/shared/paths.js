// Path helpers for the window, which has no access to Node's path module.
export function makePaths(isWindows) {
  const sep = isWindows ? '\\' : '/';
  const lastSep = (p) => Math.max(p.lastIndexOf('/'), isWindows ? p.lastIndexOf('\\') : -1);
  // The same for every way to write one path. Only Windows takes A.txt and a.txt for the same file.
  const key = (p) => (isWindows ? p.toLowerCase() : p);
  const same = (a, b) => !!a && !!b && key(a) === key(b);
  // A drive root such as D:\ already ends in a separator.
  const asPrefix = (dir) => (dir.endsWith(sep) ? dir : dir + sep);
  return {
    pathKey: key,
    samePath: same,
    baseName: (p) => p.slice(lastSep(p) + 1),
    dirName: (p) => p.slice(0, Math.max(lastSep(p), 0)),
    join: (dir, name) => asPrefix(dir) + name,
    within: (p, dir) => !!p && !!dir && (same(p, dir) || same(p.slice(0, asPrefix(dir).length), asPrefix(dir))),
    relative: (dir, p) => p.slice(asPrefix(dir).length),
  };
}
