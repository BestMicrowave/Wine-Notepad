// Turns what a program writes into lines the way a console does, and finds the places it names.

const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\^_=>78]|[\x00-\x07\x0b\x0c\x0e-\x1a\x7f]/g;
const LONGEST = 4000; // a longer line goes on in the next one

// Each line is a list of { text, kind }.
export function makeConsole() {
  let line = [];
  let length = 0;
  let back = false; // a return without a new line: what follows writes over the line
  let held = ''; // the start of a colour code that isn't complete yet
  let lines = [];
  const end = () => { lines.push(line); line = []; length = 0; };
  const add = (text, kind) => {
    for (let rest = text; rest;) {
      const part = rest.slice(0, LONGEST - length);
      rest = rest.slice(part.length);
      const last = line.at(-1);
      if (last?.kind === kind) line[line.length - 1] = { text: last.text + part, kind }; else line.push({ text: part, kind });
      length += part.length;
      if (length >= LONGEST) end();
    }
  };
  return {
    write(text, kind) {
      const all = held + text;
      held = all.match(/\x1b(\[[0-?]*[ -/]*|\][^\x07\x1b]*)?$/)?.[0] ?? '';
      if (held.length > 200) held = '';
      for (const piece of all.slice(0, all.length - held.length).replace(ESCAPES, '').split(/(\r\n|\n|\r|\x08+)/)) {
        if (!piece) continue;
        if (piece === '\r') { back = true; continue; }
        if (piece === '\n' || piece === '\r\n') { back = false; end(); continue; }
        if (piece[0] === '\x08') { const last = line.pop(); if (last) { length -= last.text.length; const kept = last.text.slice(0, -piece.length); if (kept) add(kept, last.kind); } continue; }
        if (back) { line = []; length = 0; back = false; }
        add(piece, kind);
      }
    },
    // The lines finished since the last call, and the one still being written.
    take() { const done = lines; lines = []; return { done, line: [...line] }; },
  };
}

const DRIVE = String.raw`(?:[A-Za-z]:)?`;
const PATH = String.raw`${DRIVE}[^\s:"'<>|*?()\[\],;]*\.[A-Za-z]\w{0,9}`;
const SPACED = String.raw`${DRIVE}[^:"<>|*?\r\n]+\.[A-Za-z]\w{0,9}`;
const PLACES = [
  /(?<url>https?:\/\/[^\s"'<>]*[^\s"'<>.,;:!?)\]])/, // http://localhost:8000
  new RegExp(String.raw`File "(?<path>[^"]+)", line (?<line>\d+)`), // Python
  new RegExp(String.raw`\bin (?<path>${SPACED})(?: on line |:)(?<line>\d+)`), // PHP
  new RegExp(String.raw`\bat (?<path>${SPACED}) line (?<line>\d+)`), // Perl
  new RegExp(String.raw`\bAt (?<path>${SPACED}):(?<line>\d+) char:(?<column>\d+)`), // PowerShell
  new RegExp(String.raw`^(?<path>${SPACED}): line (?<line>\d+)(?=:)`), // Bash
  new RegExp(String.raw`file://(?<path>${PATH}):(?<line>\d+)(?::(?<column>\d+))?`), // Node.js
  new RegExp(String.raw`^(?<path>${DRIVE}[\\/]${SPACED.slice(DRIVE.length)}):(?<line>\d+)(?::(?<column>\d+))?`), // a full path with spaces
  new RegExp(String.raw`\((?<path>${DRIVE}[\\/][^:()]+\.\w+):(?<line>\d+)(?::(?<column>\d+))?\)`),
  new RegExp(String.raw`(?<path>${PATH}):(?<line>\d+)(?::(?<column>\d+))?`), // most others
];
const ANY = new RegExp(PLACES.map((p) => p.source.replace(/\(\?<(\w+)>/g, '(')).join('|'), 'g');
// Which part each group of ANY holds.
const NAMES = [];
for (const p of PLACES) for (const [, name] of p.source.matchAll(/\(\?<(\w+)>/g)) NAMES.push(name);

// Gives [{ at, length, url } or { at, length, path, line, column }].
export function placesIn(text) {
  if (text.length > LONGEST) return [];
  return [...text.matchAll(ANY)].map((m) => {
    const place = { at: m.index, length: m[0].length };
    m.slice(1).forEach((value, i) => { if (value !== undefined) place[NAMES[i]] = /line|column/.test(NAMES[i]) ? Number(value) : value; });
    if (m[0].startsWith('file://')) {
      try { place.path = decodeURIComponent(place.path); } catch { /* not encoded */ }
      if (/^\/[A-Za-z]:/.test(place.path)) place.path = place.path.slice(1); // file:///C:/…
    }
    return place;
  });
}
