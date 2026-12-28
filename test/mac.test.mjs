// What only a Mac has: the menu bar at the top of the screen, files opened from Finder, and quitting.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mac, makeApp, until } from './harness.mjs';

const only = { skip: !mac && 'needs a Mac' };
const app = makeApp();
const { root, launch, quit, key, type, tabs, text, command, menu, pick, shot } = app;
const work = path.join(root, 'work');
const file = (name) => path.join(work, name);
let page;

const active = () => page.locator('.tab.active').getAttribute('title');
// Chooses an item inside a submenu of the File menu.
const recent = (label) => app.evaluate(({ Menu }, l) => {
  const items = Menu.getApplicationMenu().items.find((i) => i.label === 'File').submenu.items.find((i) => i.label === 'Open recent…').submenu.items;
  if (l) items.find((i) => i.label === l).click();
  return items.map((i) => i.label);
}, label);
const itemNamed = async (name, label) => (await menu(name)).find((i) => i.label === label);
const openFromFinder = (name) => app.evaluate(({ app: electron }, f) => electron.emit('open-file', { preventDefault() {} }, f), file(name));

before(async () => {
  if (!mac) return;
  mkdirSync(work, { recursive: true });
  for (const name of ['one', 'two']) writeFileSync(file(`${name}.txt`), `This is ${name}\n`);
  page = await launch('--lang=en-US');
});
after(app.dispose);

test('the menu bar holds every menu, with the keys of a Mac', only, async () => {
  assert.equal(await page.locator('#menubar').isVisible(), false, 'the one in the window is gone');
  const bar = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
  assert.deepEqual(bar.slice(1), ['File', 'Edit', 'Selection', 'Find', 'View', 'Go', 'Tools', 'Macro', 'Preferences', 'Window']);
  const own = (await menu(bar[0])).map((i) => i.label);
  assert.deepEqual(own.slice(0, 2), ['About Wine Notepad', 'Check for updates…']);
  assert.equal(own.at(-1), 'Quit Wine Notepad');
  assert.equal((await itemNamed('File', 'Save')).keys, 'Cmd+S');
  assert.equal((await itemNamed('Find', 'Replace…')).keys, 'Cmd+Alt+F');
  assert.ok(!(await menu('File')).some((i) => i.label === 'Exit'));
  assert.ok((await menu('View')).some((i) => i.label === 'Sidebar  [⌘K ⌘B]'));
  await shot('mac-window');
});

test('no two items share their keys, and none take keys from macOS', only, async () => {
  const bar = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((m) => m.submenu.items.map((i) => i.accelerator || '')));
  const keys = bar.filter(Boolean).map((k) => k.toLowerCase().replaceAll('commandorcontrol', 'cmd').replaceAll('command', 'cmd').split('+').sort().join('+'));
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
  // Log out, Dock, Spotlight, screenshots, app and window switching.
  for (const taken of ['cmd+q+shift', 'alt+cmd+d', 'cmd+space', '3+cmd+shift', '4+cmd+shift', '5+cmd+shift', 'cmd+tab']) assert.ok(!keys.includes(taken), taken);
});

test('choosing from the menu bar works, and marks what is on', only, async () => {
  await type('from the menu');
  await until(async () => (await text()).includes('from the menu'));
  await pick('Edit', 'Undo');
  await until(async () => !(await text()).includes('menu'));
  await pick('Edit', 'Redo');
  await until(async () => (await text()).includes('from the menu'));
  await pick('View', 'Word wrap');
  await until(async () => (await itemNamed('View', 'Word wrap')).checked);
  await pick('View', 'Word wrap');
  await until(async () => !(await itemNamed('View', 'Word wrap')).checked);
});

test('undo and select all also work in the boxes you type in', only, async () => {
  await key('Control+P'); await type('abc');
  await until(async () => (await page.inputValue('#p-input')) === 'abc');
  await pick('Edit', 'Undo');
  await until(async () => (await page.inputValue('#p-input')) !== 'abc');
  await page.fill('#p-input', 'xyz');
  await pick('Selection', 'Select all'); await page.waitForTimeout(200); await type('w');
  await until(async () => (await page.inputValue('#p-input')) === 'w');
  // While that box is open, the other commands wait.
  await pick('File', 'New file');
  await page.waitForTimeout(300);
  assert.equal((await tabs()).length, 1);
  await key('Escape');
});

test('files opened from Finder open in tabs and show up under Open recent', only, async () => {
  await openFromFinder('one.txt');
  await until(async () => (await active()) === file('one.txt'));
  await openFromFinder('two.txt');
  await until(async () => (await active()) === file('two.txt'));
  await until(async () => (await recent()).slice(0, 2).join() === 'two.txt,one.txt');
  await recent('one.txt');
  await until(async () => (await active()) === file('one.txt'));
});

test('a shortcut you choose shows in the menu bar', only, async () => {
  await command('Preferences: Keyboard shortcuts');
  await page.fill('#keys-filter', 'reverse lines');
  await page.getByRole('button', { name: 'Change the shortcut of Tools: Reverse lines' }).click();
  await page.keyboard.press('Control+Meta+r'); await key('Enter');
  await until(async () => (await page.locator('.k-keys').first().textContent()) === '⌃⌘R');
  await page.click('#keys-close');
  await until(async () => (await itemNamed('Tools', 'Reverse lines')).keys === 'Ctrl+Cmd+R');
});

// Playwright gives keys straight to the page. These go through macOS, which also shows them to the menu bar.
// They need permission to control the computer, so this only runs where REAL_KEYS says there is.
test('real key presses run each command once', { skip: !(mac && process.env.REAL_KEYS) && 'needs REAL_KEYS on a Mac' }, async () => {
  const system = (does) => execFileSync('osascript', ['-e', `tell application "System Events" to ${does}`]);
  const count = async () => (await tabs()).length;
  await app.evaluate(({ app: electron }) => electron.focus({ steal: true }));
  await page.waitForTimeout(1000);
  const before = await count();
  system('keystroke "n" using command down');
  await until(async () => (await count()) === before + 1);
  await page.waitForTimeout(500);
  assert.equal(await count(), before + 1, 'one new tab, not two');
  system('keystroke "real keys"');
  await until(async () => (await text()).trim() === 'real keys');
  system('keystroke "a" using command down'); system('keystroke "c" using command down');
  await until(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === 'real keys');
  system('key code 124'); // Right
  system('keystroke "v" using command down');
  await until(async () => (await text()).trim() === 'real keysreal keys');
  system('keystroke "z" using command down');
  await until(async () => (await text()).trim() === 'real keys');
  system('keystroke "z" using {command down, shift down}');
  await until(async () => (await text()).trim() === 'real keysreal keys');
  // In a box: select all and cut there, and leave the document alone.
  system('keystroke "p" using {command down, shift down}');
  await until(() => page.locator('#palette').isVisible());
  system('keystroke "word"');
  await until(async () => (await page.inputValue('#p-input')) === 'word');
  system('keystroke "n" using command down');
  system('keystroke "a" using command down'); system('keystroke "x" using command down');
  await until(async () => (await page.inputValue('#p-input')) === '');
  assert.equal(await count(), before + 1, 'no new tab while the box is open');
  system('key code 53'); // Esc
  await until(async () => !(await page.locator('#palette').isVisible()));
  assert.equal((await text()).trim(), 'real keysreal keys');
  system('keystroke "z" using option down');
  await until(async () => (await itemNamed('View', 'Word wrap')).checked);
  system('keystroke "z" using option down');
  await until(async () => !(await itemNamed('View', 'Word wrap')).checked);
  assert.equal((await text()).trim(), 'real keysreal keys', 'Option typed nothing');
  const was = await active();
  system('key code 48 using control down'); // Tab
  await until(async () => (await active()) !== was);
});

test('quitting from the menu keeps unsaved text', only, async () => {
  await pick('File', 'New file'); await type('still here');
  await until(async () => (await tabs()).at(-1) === 'still here');
  await quit();
  page = await launch('--lang=en-US');
  await until(async () => (await tabs()).at(-1) === 'still here');
});

test('no errors in the window', only, async () => assert.deepEqual(await app.problems(), []));
