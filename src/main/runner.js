// Runs programs on the user's files. The window asks for their output piece by piece, so a program
// that writes faster than it can be shown has to wait, as it would in a console.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fillIn, programOf } from '../shared/run-commands.js';
import { endProgram, findProgram, programEnv } from './programs.js';

const WINDOWS = process.platform === 'win32';
const MOST = 500_000; // characters handed over at a time

// Programs write UTF-8, and write it at once instead of saving it up, though this isn't a console.
const SETTINGS = {
  PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', NO_COLOR: '1',
  NoDefaultCurrentDirectoryInExePath: '1', // Windows would look for programs beside the file first
};

function inShell(line, options) {
  const all = { ...options, windowsHide: true };
  if (!WINDOWS) return spawn('/bin/sh', ['-c', line], { ...all, detached: true });
  const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  return spawn(cmd, ['/d', '/s', '/c', `"chcp 65001>nul & ${line}"`], { ...all, windowsVerbatimArguments: true });
}

// temp: where a folder can be made for programs that are built to be run.
export function makeRunner({ temp }) {
  const runs = new Map();
  let last = 0;
  let scratch = null;

  // Answers the window once there is something to say.
  function answer(run) {
    if (!run.reader || (!run.parts.length && !run.ended)) return;
    const { reader, parts, ended, child } = run;
    Object.assign(run, { reader: null, parts: [], size: 0 });
    if (ended) runs.delete(run.id);
    child.stdout?.resume();
    child.stderr?.resume();
    reader({ parts, ended });
  }
  function end(run, how) {
    if (run.ended) return;
    run.ended = { ms: Date.now() - run.start, stopped: run.stopped, ...how };
    answer(run);
  }

  return {
    // commands: tried in turn until the program is there, or a single one the user typed.
    // Gives { id, command }, or { missing: true }.
    async start(file, commands, { typed = false } = {}) {
      const env = programEnv(SETTINGS);
      let command;
      let program;
      for (command of commands) {
        const name = programOf(command);
        program = name && await findProgram(name, { env });
        if (program || !name) break;
      }
      const name = programOf(command);
      if (name && !program && !typed) return { missing: true };
      const { dir, name: stem, base } = path.parse(file);
      if (command.includes('{out}')) scratch ??= await mkdtemp(path.join(temp, 'wine-notepad-'));
      const values = { file, name: base, folder: dir, out: path.join(scratch ?? temp, stem + (WINDOWS ? '.exe' : '')) };
      const own = { ...values, program };
      if (WINDOWS) for (const it of Object.keys(own)) if (own[it]) { env[`WINE_NOTEPAD_${it}`] = own[it]; own[it] = `%WINE_NOTEPAD_${it}%`; } // a name can hold a % itself
      const line = fillIn(program ? command.replace(name, '{program}') : command, own, WINDOWS);
      const child = inShell(line, { cwd: dir, env });
      const run = { id: ++last, child, start: Date.now(), parts: [], size: 0, reader: null, ended: null, stopped: false };
      runs.set(run.id, run);
      for (const kind of ['stdout', 'stderr']) {
        child[kind].setEncoding('utf8').on('data', (text) => {
          run.parts.push({ kind, text });
          run.size += text.length;
          if (run.size >= MOST) { child.stdout.pause(); child.stderr.pause(); }
          answer(run);
        });
      }
      child.stdin.on('error', () => {}); // it no longer listens
      child.on('error', (e) => end(run, { error: e.message }));
      child.on('close', (code, signal) => end(run, { code, signal }));
      return { id: run.id, command: command.replace(/\{(file|name)\}/g, base).replaceAll('{folder}', '.').replaceAll('{out}', path.join('.', stem)) };
    },

    // Gives { parts: [{ kind: 'stdout' or 'stderr', text }], ended }. Waits until there is something.
    read(id) {
      return new Promise((resolve) => {
        const run = runs.get(id);
        if (!run) return resolve({ parts: [], ended: { stopped: true } });
        run.reader = resolve;
        answer(run);
      });
    },
    write(id, text) { runs.get(id)?.child.stdin.write(text); },
    stop(id) {
      const run = runs.get(id);
      if (!run) return;
      run.stopped = true;
      endProgram(run.child);
      // Something it started may have slipped away and still hold the output open.
      setTimeout(() => { if (!run.ended) { run.child.stdout.destroy(); run.child.stderr.destroy(); end(run, {}); } }, 4000).unref();
    },
    stopAll() {
      for (const { child } of runs.values()) endProgram(child, { now: true });
      try { if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the system clears that folder in time */ }
    },
  };
}
