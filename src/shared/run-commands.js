// The commands that run a file, and how the file's name is put into them.

// commands: tried in turn until the program is on the computer. windows: used there instead.
// site: where to get the program.
const NODE = { name: 'Node.js', site: 'nodejs.org', commands: ['node {file}'] };
const USUAL = {
  python: { name: 'Python', site: 'python.org', commands: ['python3 {file}', 'python {file}'], windows: ['py {file}', 'python {file}'] },
  javascript: NODE,
  typescript: NODE,
  powershell: { name: 'PowerShell', site: 'github.com/PowerShell/PowerShell', commands: ['pwsh -NoProfile -File {file}'], windows: ['powershell -NoProfile -ExecutionPolicy Bypass -File {file}'] },
  bat: { name: 'Windows', commands: [], windows: ['{file}'] },
  shell: { name: 'Bash', site: 'git-scm.com', commands: ['bash {file}'] },
  php: { name: 'PHP', site: 'php.net', commands: ['php {file}'] },
  ruby: { name: 'Ruby', site: 'ruby-lang.org', commands: ['ruby {file}'] },
  perl: { name: 'Perl', site: 'perl.org', commands: ['perl {file}'] },
  lua: { name: 'Lua', site: 'lua.org', commands: ['lua {file}'] },
  go: { name: 'Go', site: 'go.dev', commands: ['go run {file}'] },
  java: { name: 'Java', site: 'adoptium.net', commands: ['java {file}'] },
  r: { name: 'R', site: 'r-project.org', commands: ['Rscript {file}'] },
  julia: { name: 'Julia', site: 'julialang.org', commands: ['julia {file}'] },
  dart: { name: 'Dart', site: 'dart.dev', commands: ['dart run {file}'] },
  c: { name: 'A C compiler', commands: ['gcc {file} -o {out} && {out}', 'clang {file} -o {out} && {out}'] },
  cpp: { name: 'A C++ compiler', commands: ['g++ {file} -o {out} && {out}', 'clang++ {file} -o {out} && {out}'] },
  rust: { name: 'Rust', site: 'rust-lang.org', commands: ['rustc {file} -o {out} && {out}'] },
};
export function usualFor(language, windows) {
  const usual = USUAL[language];
  if (!usual) return null;
  const commands = (windows && usual.windows) || usual.commands;
  return commands.length ? { ...usual, commands } : null;
}

// What a chosen command is remembered under: the language, or the ending of a file without one.
export function runKey(language, name) {
  if (language && language !== 'plaintext') return language;
  return name?.match(/[^.](\.[^.]+)$/)?.[1].toLowerCase() ?? null;
}

// Puts values in the place of {file} and the like, with the quotes that the shell needs there.
export function fillIn(command, values, windows) {
  let quote = '';
  return command.replace(/\{(\w+)\}|\\.|["']/g, (piece, name) => {
    if (name !== undefined) {
      const value = values[name];
      if (value === undefined) return piece;
      if (windows) return quote ? value : `"${value}"`;
      if (quote === '"') return value.replace(/["\\$`]/g, '\\$&');
      const single = value.replaceAll("'", "'\\''");
      return quote ? single : `'${single}'`;
    }
    if (piece.length > 1) {
      if (!windows && quote !== "'") return piece; // \" is not the end of the quotes
      piece.slice(1).replace(/["']/, (q) => { quote = turn(quote, q, windows); });
      return piece;
    }
    quote = turn(quote, piece, windows);
    return piece;
  });
}
function turn(quote, mark, windows) {
  if (windows && mark === "'") return quote; // only an apostrophe there
  return !quote ? mark : quote === mark ? '' : quote;
}

// The program a command starts with, or null when it is a path, a shell word or something in quotes.
export const programOf = (command) => command.match(/^\s*([\w.+-]+)(?=\s|$)/)?.[1] ?? null;
