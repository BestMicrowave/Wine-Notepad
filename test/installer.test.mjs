// Installs, updates and uninstalls the app for real, so run it on Windows and not on a computer
// where Wine Notepad is in use. Needs `npm run dist` first, and the 0.1.5 installer in
// OLD_SETUP: that was the last version to delete its whole folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const { OLD_SETUP } = process.env;
const NEW = JSON.parse(readFileSync('package.json', 'utf8')).version;
const SETUP = path.resolve('release', `Wine-Notepad-Setup-${NEW}.exe`);
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'Wine Notepad');
const moved = path.join(process.env.LOCALAPPDATA, 'Programs', 'Elsewhere', 'Wine Notepad');
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';

const documents = {
  'reference.txt': 'at the top',
  'my notes\\deep\\idea.md': 'in a folder of my own',
  'resources\\beside the app.txt': 'in one of the app\'s folders',
};
const write = (dir) => {
  for (const [name, text] of Object.entries(documents)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
};
const check = (dir) => {
  for (const [name, text] of Object.entries(documents)) assert.equal(readFileSync(path.join(dir, name), 'utf8'), text, name);
};
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => !e.isDirectory()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))).sort();

// The installer only understands /D= without quotes.
const install = (setup, ...args) => execFileSync(setup, ['/S', ...args], { windowsVerbatimArguments: true });
const reg = (...args) => execFileSync('reg', ['query', ...args], { encoding: 'utf8' });
const version = () => {
  const [key] = /^HKEY.*$/m.exec(reg(KEY, '/s', '/f', 'Wine Notepad', '/d'));
  return /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(reg(key))[1];
};
const wait = async (dir, done) => {
  for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(done(), `timed out: ${done}. Still there: ${existsSync(dir) ? files(dir).join(', ') : 'nothing'}`);
};
// The uninstaller carries on from a copy of itself, so its own end says nothing.
const uninstall = async (dir) => {
  execFileSync(path.join(dir, 'Uninstall Wine Notepad.exe'), ['/currentuser', '/S']);
  await wait(dir, () => !existsSync(path.join(dir, 'Uninstall Wine Notepad.exe')));
};
const installed = (dir) => existsSync(path.join(dir, 'Wine Notepad.exe')) && existsSync(path.join(dir, 'resources', 'app.asar'));

test('updating from 0.1.5 keeps documents in the app\'s folder', () => {
  install(OLD_SETUP);
  assert.ok(installed(home));
  assert.equal(version(), '0.1.5');
  write(home);
  install(SETUP, '--updated');
  assert.ok(installed(home));
  assert.equal(version(), NEW);
  check(home);
});

test('so does updating again', () => {
  install(SETUP, '--updated');
  assert.ok(installed(home));
  check(home);
});

test('uninstalling leaves the documents and nothing else', async () => {
  await uninstall(home);
  await wait(home, () => files(home).length === 3);
  assert.deepEqual(files(home), Object.keys(documents).sort());
  check(home);
  rmSync(home, { recursive: true });
});

test('moving from 0.1.5 to another folder keeps them too', async () => {
  install(OLD_SETUP);
  write(home);
  install(SETUP, `/D=${moved}`);
  assert.ok(installed(moved));
  assert.deepEqual(files(home), Object.keys(documents).sort());
  check(home);
  rmSync(home, { recursive: true });
  await uninstall(moved);
  await wait(moved, () => !existsSync(moved));
});

test('uninstalling waits for a file that another program holds for a moment', async () => {
  install(SETUP, `/D=${moved}`);
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${path.join(moved, 'Wine Notepad.exe')}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 4; $f.Close()`]);
  await once(holder.stdout, 'data');
  await uninstall(moved);
  await wait(moved, () => !existsSync(moved));
});
