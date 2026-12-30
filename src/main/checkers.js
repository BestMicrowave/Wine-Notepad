// Checks code for errors with the checker of its own language, when that is on the computer.
// The code is only read, never run, and it goes in as text, so unsaved changes count.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { loadsFiles } from '../shared/outside.js';
import { endProgram, findProgram, programEnv } from './programs.js';

const LONGEST_WAIT = 10000;
const MOST = 200; // problems shown for one file

// Things in the user's own surroundings that would run other code first.
const LEFT_OUT = { BASH_ENV: undefined, ENV: undefined, RUBYOPT: undefined, RUBYLIB: undefined, NODE_OPTIONS: undefined };
const env = () => programEnv({
  ...LEFT_OUT, LC_ALL: 'C.UTF-8', NO_COLOR: '1',
  PYTHON_MANAGER_AUTOMATIC_INSTALL: 'false', // looking for errors is no reason to download Python
});

// Gives { code, out, err }, or null when the program couldn't start or took too long.
function ask(file, args, text, cwd) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env: env(), windowsHide: true, detached: process.platform !== 'win32' });
    const parts = { out: [], err: [] };
    const timer = setTimeout(() => { endProgram(child, { now: true }); resolve(null); }, LONGEST_WAIT);
    child.stdout.on('data', (d) => parts.out.push(d));
    child.stderr.on('data', (d) => parts.err.push(d));
    child.stdin.on('error', () => {}); // it stopped reading at the first error
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: Buffer.concat(parts.out).toString(), err: Buffer.concat(parts.err).toString() }); });
    child.stdin.end(text);
  });
}

// ---- positions ---------------------------------------------------------

// Columns count from 1 in the units of the window. Checkers count bytes, or whole characters.
export function columnOf(line, column, unit) {
  if (!column) return undefined;
  if (unit === 'byte') return Buffer.from(line).subarray(0, column - 1).toString().length + 1;
  return [...line].slice(0, column - 1).join('').length + 1;
}

const every = (text, pattern, make) => [...text.matchAll(pattern)].map((m) => make(m.groups)).filter(Boolean);
// Not when the message starts with a name from the code.
const capital = (text) => (/^[a-z]+(?=[ ,:]|$)/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text);

// ---- Python ------------------------------------------------------------

const PYTHON = `
import sys, json, warnings
text = sys.stdin.buffer.read().decode('utf-8', 'replace')
found = []
def add(line, column, message, error, end_line=None, end_column=None):
    found.append(dict(line=line, column=column, endLine=end_line, endColumn=end_column, message=message, warning=not error))
with warnings.catch_warnings(record=True) as seen:
    warnings.simplefilter('always')
    try:
        compile(text, '<text>', 'exec', dont_inherit=True)
    except SyntaxError as e:
        add(e.lineno, e.offset, e.msg, True, getattr(e, 'end_lineno', None), getattr(e, 'end_offset', None))
    except (ValueError, OverflowError, RecursionError, MemoryError) as e:
        add(1, None, str(e) or type(e).__name__, True)
for w in seen:
    add(w.lineno, None, str(w.message), False)
print(json.dumps(found))
`;
export const readPython = ({ out }) => JSON.parse(out).map((p) => ({ ...p, message: capital(p.message) }));
export const readRuff = ({ out }) => JSON.parse(out).map(({ code, message, location, end_location: end }) => ({
  line: location.row, column: location.column, endLine: end.row, endColumn: end.column, message: message.replaceAll('`', '"'),
  warning: !!code && !/^(F821|F82[23]|E9|invalid-syntax)/.test(code), syntax: !code || code === 'invalid-syntax',
}));

// ---- the others --------------------------------------------------------

export const readPhp = ({ out, err }) => every(`${out}\n${err}`, /^(?:PHP )?(?<kind>Parse error|Fatal error|Warning|Deprecated|Notice):\s+(?<message>.*?) in (?:Standard input code|php:\/\/stdin|-)(?:\(\d+\))? on line (?<line>\d+)/gm, (g) => ({
  line: Number(g.line), message: capital(g.message.replace(/^syntax error, /, '').replace(/ in Standard input code:(\d+)/, ' on line $1')), warning: !/error/.test(g.kind),
}));

// Ruby up to 3.3 writes "-:3: message". Later ones show the code, with the messages below it.
export function readRuby({ out, err }) {
  const found = [];
  let line = 0;
  let start = 0;
  for (const row of `${out}\n${err}`.split(/\r?\n/)) {
    const code = row.match(/^(?:>\s*|\s+)(\d+) \| ?/);
    const below = !code && line && row.match(/^\s+\| ?(\s*)\^~*\s+(\S.*)$/);
    const old = row.match(/^(?:.*: )?-:(\d+): (warning: )?(.*)$/);
    if (code) { line = Number(code[1]); start = code[0].length; } else if (below) found.push({ line, column: row.indexOf('^') - start + 1, message: capital(below[2]) });
    else if (old && !/^syntax errors? found|^compile error/.test(old[3])) found.push({ line: Number(old[1]), message: capital(old[3].replace(/^syntax error, /, '')), warning: !!old[2] });
  }
  return firstOfEach(found);
}
// One mistake often leads to several messages. The first one of each line is the useful one.
function firstOfEach(found) {
  const seen = new Set();
  return found.filter(({ line }) => !seen.has(line) && seen.add(line));
}

export const readBash = ({ err }) => every(err, /^.*?: line (?<line>\d+): (?!`.*'$)(?<message>.*)$/gm, (g) => ({ line: Number(g.line), message: capital(g.message.replace(/^syntax error:? /, '').replace(/^near unexpected token/, 'unexpected').replaceAll('`', "'")) }));

export const readGo = ({ err }) => firstOfEach(every(err, /^<standard input>:(?<line>\d+):(?<column>\d+): (?<message>.*)$/gm, (g) => ({ line: Number(g.line), column: Number(g.column), unit: 'byte', message: capital(g.message) })));

export const readLua = ({ err }) => every(err, /stdin:(?<line>\d+): (?<message>.*)$/gm, (g) => ({ line: Number(g.line), message: capital(g.message) }));

export const readC = ({ err }) => every(err, /^<stdin>:(?<line>\d+):(?<column>\d+): (?<kind>fatal error|error|warning): (?<message>.*)$/gm, (g) => ({
  line: Number(g.line), column: Number(g.column), message: capital(g.message.replace(/ \[-W[^\]]*\]$/, '')), warning: g.kind === 'warning',
}));

const POWERSHELL = `
$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding $false))
$text = $reader.ReadToEnd()
$tokens = $null; $errors = $null
[void][Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
$rows = foreach ($e in $errors) { $x = $e.Extent; @($x.StartLineNumber, $x.StartColumnNumber, $x.EndLineNumber, $x.EndColumnNumber, ($e.Message -replace '\\s+', ' ')) -join [char]9 }
$bytes = [Text.Encoding]::UTF8.GetBytes((@($rows) -join [char]10))
$out = [Console]::OpenStandardOutput(); $out.Write($bytes, 0, $bytes.Length); $out.Flush()
`;
export const readPowerShell = ({ out }) => out.split('\n').filter(Boolean).map((row) => {
  const [line, column, endLine, endColumn, message] = row.split('\t');
  return { line: Number(line), column: Number(column), endLine: Number(endLine), endColumn: Number(endColumn), unit: 'window', message };
});

const c = (language) => (file) => ['-fsyntax-only', '-Wall', '-ftabstop=1', '-fdiagnostics-color=never', '-x', language, ...(file ? ['-iquote', path.dirname(file)] : []), '-'];
const powershell = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(POWERSHELL, 'utf16le').toString('base64')];

// programs: tried in turn until one gives an answer. fine: how the program ends when it could check.
const CHECKERS = {
  python: { name: 'Python', programs: process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'], args: () => ['-I', '-X', 'utf8', '-c', PYTHON], read: readPython, fine: [0] },
  php: { name: 'PHP', programs: ['php'], args: () => ['-n', '-d', 'display_errors=1', '-d', 'log_errors=0', '-d', 'html_errors=0', '-d', 'error_reporting=-1', '-l'], read: readPhp, fine: [0, 255] },
  ruby: { name: 'Ruby', programs: ['ruby'], args: () => ['--disable=gems', '-wc', '-'], read: readRuby, fine: [0, 1] },
  shell: { name: 'Bash', programs: ['bash'], args: () => ['--norc', '--noprofile', '-n'], read: readBash, fine: [0, 1, 2] },
  powershell: { name: 'PowerShell', programs: process.platform === 'win32' ? ['powershell', 'pwsh'] : ['pwsh'], args: () => powershell, read: readPowerShell, fine: [0] },
  go: { name: 'Go', programs: ['gofmt'], args: () => ['-e', '-l'], read: readGo, fine: [0, 2] },
  lua: { name: 'Lua', programs: ['luac'], args: () => ['-p', '-'], read: readLua, fine: [0, 1] },
  c: { name: 'A C compiler', programs: ['gcc', 'clang'], args: c('c'), read: readC, fine: [0, 1] },
  cpp: { name: 'A C++ compiler', programs: ['g++', 'clang++'], args: c('c++'), read: readC, fine: [0, 1] },
};
const RUFF = { programs: ['ruff'], args: (file) => ['check', '--isolated', '--select=E9,F', '--output-format=json', '--no-cache', '--quiet', '--stdin-filename', file || 'untitled.py', '-'], read: readRuff, fine: [0, 1] };

const programsOf = async ({ programs }) => (await Promise.all(programs.map((name) => findProgram(name, { env: env() })))).filter(Boolean);

async function check(checker, { text, file, cwd }) {
  const { args, read, fine } = checker;
  for (const program of await programsOf(checker)) {
    const answer = await ask(program, args(file), text, cwd);
    if (!answer || !fine.includes(answer.code)) continue;
    try { return read(answer); } catch { /* not the program it seemed to be */ }
  }
  return null;
}

// Gives { problems: [{ line, column, endLine, endColumn, message, warning }] }, { missing: 'Python' }
// when the language can't be checked on this computer, or { untrusted: true } when the code loads
// other files and the user hasn't said that it may.
// cwd: a folder of the app's own, so that nothing beside the file is loaded.
export async function checkCode({ language, text, file, cwd, trusted = false }) {
  // Options in the first line of a script are for running it.
  const job = { text: text.replace(/^#!.*/, '#'), file, cwd };
  const checker = CHECKERS[language];
  if (!trusted && loadsFiles(language, job.text)) return (await programsOf(checker)).length ? { untrusted: true } : { missing: checker.name };
  let [found, more] = await Promise.all([check(checker, job), language === 'python' ? check(RUFF, job) : null]);
  if (!found && !more) return { missing: checker.name };
  // Python itself knows best which grammar it has.
  if (found && more && found.every((p) => p.warning)) {
    more = more.filter((p) => !p.syntax);
    found = [...more, ...found.filter((p) => !more.some((m) => m.line === p.line))];
  }
  const lines = job.text.split('\n');
  const problems = (found || more).slice(0, MOST).map(({ line, column, endLine, endColumn, message, warning = false, unit }) => {
    const at = (l, col) => (unit === 'window' ? col : columnOf(lines[l - 1] || '', col, unit)) || undefined;
    return { line: line || 1, column: at(line, column), endLine: endLine || undefined, endColumn: endLine ? at(endLine, endColumn) : undefined, message, warning };
  });
  return { problems };
}
