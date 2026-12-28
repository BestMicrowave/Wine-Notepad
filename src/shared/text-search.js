// Line-based search and replace, shared by the search worker (files on disk)
// and the window (files with unsaved edits), so both give the same matches.

export function buildRegex({ query, regex, caseSensitive, wholeWord }) {
  let source = regex ? query : query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  if (wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  // The u flag rejects some loose escapes people type, so only whole-word needs it.
  return new RegExp(source, `g${caseSensitive ? '' : 'i'}${wholeWord ? 'u' : ''}`);
}

// A quick look at the whole text, which rules most files out. A pattern can depend on where
// a line ends, so it always needs the full search.
export function mayMatch(text, re, { regex }) {
  re.lastIndex = 0;
  return regex || re.test(text);
}

export function searchText(text, re, limit = Infinity) {
  const out = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    re.lastIndex = 0;
    let m;
    while (out.length < limit && (m = re.exec(lines[i]))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      const from = Math.max(0, m.index - 60);
      out.push({
        line: i + 1,
        column: m.index + 1,
        length: m[0].length,
        preview: lines[i].slice(from, m.index + m[0].length + 160),
        at: m.index - from,
      });
    }
  }
  return out;
}

export function replaceText(text, re, replacement, isRegex) {
  let count = 0;
  const parts = text.split(/(\r\n|\r|\n)/);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(re, (...args) => {
      const match = args[0];
      if (match === '') return '';
      count++;
      if (!isRegex) return replacement;
      return expand(replacement, args);
    });
  }
  return { text: parts.join(''), count };
}

// Fills in $1, $&, $$ and $<name>, by the same rules as String.replace.
function expand(replacement, args) {
  const groups = args.findIndex((a, i) => i > 0 && typeof a === 'number') - 1;
  const names = typeof args.at(-1) === 'object' ? args.at(-1) : null;
  return replacement.replace(/\$(?:(\$)|(&)|(\d)(\d)?|<([^>]*)>)/g, (whole, dollar, all, first, second, name) => {
    if (dollar) return '$';
    if (all) return args[0];
    if (name !== undefined) return names ? names[name] ?? '' : whole;
    const both = second === undefined ? 0 : Number(first + second);
    if (both >= 1 && both <= groups) return args[both] ?? '';
    const one = Number(first);
    return one >= 1 && one <= groups ? (args[one] ?? '') + (second ?? '') : whole;
  });
}

export function globFilter(pattern) {
  const globs = (pattern || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!globs.length) return () => true;
  const tests = globs.map((g) => {
    const body = g.replace(/\\/g, '/').replace(/[.+^${}()|[\]]/g, '\\$&')
      .replace(/\*\*\/?/g, '\0').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\0/g, '.*');
    return { re: new RegExp(`^${body}$`, 'i'), full: g.includes('/') };
  });
  return (rel) => {
    const path = rel.replace(/\\/g, '/');
    const base = path.slice(path.lastIndexOf('/') + 1);
    return tests.some((t) => t.re.test(t.full ? path : base));
  };
}
