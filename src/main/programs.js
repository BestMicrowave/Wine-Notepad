// Finds and ends the programs that run or check the user's files.
import { spawn, spawnSync } from 'node:child_process';
import { access, constants, lstat, stat } from 'node:fs/promises';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';

// The surroundings a program starts in: those of the app, without what the AppImage added for itself.
export function programEnv(more = {}, env = process.env) {
  const clean = { ...env };
  if (env.APPDIR) {
    for (const name of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PYTHONPATH', 'PERLLIB', 'QT_PLUGIN_PATH']) {
      const kept = (env[name] || '').split(':').filter((dir) => dir && !dir.startsWith(env.APPDIR));
      if (kept.length) clean[name] = kept.join(':'); else delete clean[name];
    }
    for (const name of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) delete clean[name];
  }
  return { ...clean, ...more };
}

async function isProgram(file, windows) {
  // Programs from the Microsoft Store are links that only lstat can read.
  if (windows) return lstat(file).then((s) => !s.isDirectory(), () => false);
  return access(file, constants.X_OK).then(() => stat(file)).then((s) => s.isFile(), () => false);
}

// The full path of a program, or null. Only looks in the folders of PATH, never in the current
// one, so that a file lying next to a document is not mistaken for the program.
export async function findProgram(name, { env = programEnv(), windows = WINDOWS } = {}) {
  const { join, isAbsolute } = windows ? path.win32 : path.posix;
  const list = env[Object.keys(env).find((key) => key.toUpperCase() === 'PATH')] || '';
  const dirs = list.split(windows ? ';' : ':').map((dir) => dir.replace(/^"(.*)"$/, '$1')).filter((dir) => isAbsolute(dir));
  if (windows && name === 'bash') {
    // The bash in the Windows folder starts a whole Linux system, which has other names for files.
    // The one of Git is usually not in PATH.
    const system = (env.SystemRoot || 'C:\\Windows').toLowerCase();
    for (let i = dirs.length - 1; i >= 0; i--) if (dirs[i].toLowerCase().startsWith(system) || /\\WindowsApps\\?$/i.test(dirs[i])) dirs.splice(i, 1);
    dirs.push(join(env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin'));
  }
  const endings = !windows || /\.(exe|com|cmd|bat)$/i.test(name) ? [''] : ['.exe', '.com', '.cmd', '.bat'];
  for (const dir of dirs) for (const ending of endings) if (await isProgram(join(dir, name + ending), windows)) return join(dir, name + ending);
  return null;
}

// Ends a program together with everything it started. On Linux and a Mac it must have been started
// with `detached`, which puts them all in one group.
export function endProgram(child, { now = false } = {}) {
  if (!child.pid) return;
  if (WINDOWS) {
    if (child.exitCode !== null) return;
    const taskkill = [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }];
    if (now) spawnSync(...taskkill); else spawn(...taskkill).on('error', () => child.kill());
    return;
  }
  const signal = (name) => { try { process.kill(-child.pid, name); } catch { /* it has ended */ } };
  signal(now ? 'SIGKILL' : 'SIGTERM');
  if (!now) setTimeout(() => signal('SIGKILL'), 1500).unref();
}
