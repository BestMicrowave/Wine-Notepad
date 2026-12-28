// Starts the Linux packages the way a desktop does. Needs `npm run dist:linux`, and the .deb installed.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { until } from './harness.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'wine-linux-'));
const doc = path.join(root, 'my notes.txt');
const ENTRY = '/usr/share/applications/wine-notepad.desktop';
const entry = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(ENTRY, 'utf8'))?.[1];

before(() => { mkdirSync(root, { recursive: true }); writeFileSync(doc, 'hello from the desktop\n'); });
// An app that was just stopped can still be writing.
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// Runs a program with its own home folder until its saved session lists the document.
async function opens(program, name) {
  const home = path.join(root, name);
  mkdirSync(home);
  const child = spawn(program, [pathToFileURL(doc).href], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (text) => { said += text; });
  const session = path.join(home, '.config', 'Wine Notepad', 'session.json');
  try {
    await until(() => existsSync(session) && readFileSync(session, 'utf8').includes('my notes.txt'), 40000)
      .catch(() => assert.fail(`${name} did not open the document. It said:\n${said}`));
  } finally { try { process.kill(-child.pid); } catch { /* it has ended */ } }
}

test('the package adds the app to the menu, for text files', () => {
  assert.equal(entry('Name'), 'Wine Notepad');
  assert.equal(entry('Exec'), '"/opt/Wine Notepad/wine-notepad" %U');
  assert.match(entry('MimeType'), /text\/plain;.*text\/markdown;/);
  assert.equal(entry('StartupWMClass'), 'wine-notepad');
  assert.ok(existsSync('/usr/share/icons/hicolor/512x512/apps/wine-notepad.png'));
  execFileSync('desktop-file-validate', [ENTRY]);
});

test('the installed app opens a file that the desktop passes it', () => opens('/opt/Wine Notepad/wine-notepad', 'package'));

test('the AppImage does too', () => {
  const [name] = readdirSync('release').filter((f) => f.endsWith('.AppImage'));
  return opens(path.resolve('release', name), 'appimage');
});
