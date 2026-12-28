// File history, auto save, comparing, following a log, pinned tabs and the rest of the file features.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mac, makeApp, until } from './harness.mjs';

const app = makeApp();
const { root, launch, quit, stub, key, type, tabs, text, command, shot, answer, menu } = app;
const work = path.join(root, 'work');
const notes = path.join(root, 'notes');
const file = (name) => path.join(work, name);
const read = (name) => readFileSync(file(name), 'utf8');
let page;

const active = () => page.locator('.tab.active').getAttribute('title');
const openFile = async (...names) => {
  await stub('showOpenDialog', { filePaths: names.map(file) });
  await key('Control+O');
  await until(async () => (await active()) === file(names.at(-1)));
};
const notice = () => page.locator('#notice').textContent();
const message = (words) => until(async () => (await page.locator('#st-msg').textContent()).includes(words));
const items = () => page.locator('.p-item .label').allTextContents();
const menuItem = (name) => page.locator('#menu button', { hasText: name });
const openMenu = (name) => page.locator('#menubar button', { hasText: name }).click();
const differences = (words) => until(async () => (await page.locator('#cmp-count').textContent()) === words);
const rewrite = async (words) => { await key('Control+A'); await type(words); };

before(async () => {
  for (const dir of [work, path.join(notes, 'trips')]) mkdirSync(dir, { recursive: true });
  writeFileSync(file('story.txt'), 'First draft\n');
  writeFileSync(file('old.ini'), 'name=one\ncolour=red\nsize=4\nend=1\n');
  writeFileSync(file('new.ini'), 'name=one\ncolour=blue\nsize=4\nextra=yes\nend=1\n');
  writeFileSync(file('app.log'), 'start\n');
  writeFileSync(path.join(notes, 'Note 1.md'), '# Garden\nPlant the tulip bulbs\n');
  writeFileSync(path.join(notes, 'trips', 'Note 2.md'), '# Holland\nSee every tulip\n');
  page = await launch('--lang=en-US');
});
after(app.dispose);

test('file history keeps what each save replaced and brings it back', async () => {
  await openFile('story.txt');
  await rewrite('Second draft'); await key('Control+S'); await message('Saved');
  await rewrite('Third draft'); await key('Control+S');
  await until(() => read('story.txt') === 'Third draft');
  await key('Control+Alt+H');
  await until(async () => (await items()).length === 4);
  assert.deepEqual(await page.locator('.p-item .detail').allTextContents(), ['11 characters', '12 characters', '12 characters', '']);
  await shot('history');
  await key('ArrowDown'); await key('ArrowDown'); await key('Enter');
  await differences('1 difference');
  await shot('history-version');
  await page.click('#cmp-action');
  await until(async () => (await text()).includes('First draft'));
  assert.equal(read('story.txt'), 'Third draft', 'nothing is saved until the user saves');
  await key('Control+Z');
  await until(async () => (await text()).includes('Third draft'));
});

test('a deleted file can be recovered, and saving puts it back', async () => {
  await key('Control+W');
  rmSync(file('story.txt'));
  await command('File: Recover a deleted file');
  await until(async () => (await items())[0] === 'story.txt');
  await key('Enter');
  await until(async () => (await notice()).includes('moved or deleted'));
  await until(async () => (await text()).includes('Third draft'));
  await page.locator('#notice button').click();
  await until(() => existsSync(file('story.txt')) && read('story.txt') === 'Third draft');
});

test('deleting a file\'s history leaves the file alone', async () => {
  await key('Control+Alt+H');
  await until(async () => (await items()).length > 1);
  await type('delete'); await key('Enter');
  await answer('Delete history');
  await message('History deleted');
  await key('Control+Alt+H');
  await message('No earlier versions');
  assert.equal(read('story.txt'), 'Third draft');
});

test('auto save writes files as you type, and only while it is on', async () => {
  await rewrite('Not yet'); await page.waitForTimeout(1200);
  assert.equal(read('story.txt'), 'Third draft');
  await until(async () => (await page.locator('.tab.active.dirty').count()) === 1);
  await command('File: Auto save');
  await until(() => read('story.txt') === 'Not yet');
  await until(async () => (await page.locator('.tab.active.dirty').count()) === 0);
  await type(' and more');
  await until(() => read('story.txt') === 'Not yet and more');
  // Another program's version is never overwritten. The window must not look for changes before the typing.
  await page.evaluate(() => { document.hasFocus = () => false; });
  writeFileSync(file('story.txt'), 'From elsewhere');
  await type('!');
  await until(async () => (await notice()).includes('Another program changed'));
  assert.equal(read('story.txt'), 'From elsewhere');
  await page.evaluate(() => { delete document.hasFocus; });
  await page.locator('#notice button', { hasText: 'Load that version' }).click();
  await until(async () => (await text()).includes('From elsewhere'));
  await command('File: Auto save');
});

test('clearing a file that saves itself keeps the text it had', async () => {
  await command('File: Auto save');
  await rewrite('A long paragraph that took a while to write, and is worth keeping.');
  await until(() => read('story.txt').startsWith('A long'));
  await rewrite('x');
  await until(() => read('story.txt') === 'x');
  await key('Control+Alt+H');
  await until(async () => (await page.locator('.p-item .detail').allTextContents()).includes('66 characters, saved by itself'));
  await key('Escape');
  // Closing right after typing saves without asking.
  await rewrite('Last words'); await key('Control+W');
  await until(async () => !(await tabs()).includes('story.txt'));
  assert.equal(read('story.txt'), 'Last words');
  await command('File: Auto save');
});

test('file history keeps the text of closed files that Replace all changed', async () => {
  mkdirSync(file('letters')); writeFileSync(file('letters/one.txt'), 'Dear Sam,\nBye Sam\n');
  await stub('showOpenDialog', { filePaths: [file('letters')] });
  await key('Control+Shift+O');
  await until(async () => (await page.locator('#folder-name').textContent()) === 'letters');
  await key('Control+Shift+F'); await page.fill('#s-query', 'Sam'); await page.fill('#s-replace', 'Alex'); await page.click('#s-replace-go');
  await until(async () => (await page.locator('#ask-text').textContent()).includes('File history keeps the text they had'));
  await answer('Replace');
  await until(async () => (await page.locator('#s-status').textContent()) === 'Replaced 2 matches.');
  assert.equal(read('letters/one.txt'), 'Dear Alex,\nBye Alex\n');
  await page.click('#s-close');
  await openFile('letters/one.txt');
  await key('Control+Alt+H');
  await until(async () => (await items()).length === 3);
  await key('ArrowDown'); await key('Enter');
  await differences('1 difference');
  await page.click('#cmp-action');
  await until(async () => /Bye Sam/.test(await text()));
  await key('Control+Z'); await key('Control+W');
  await command('File: Close folder');
});

test('compare marks the differences between two tabs', async () => {
  await openFile('old.ini'); await openFile('new.ini');
  await key('Control+Alt+D');
  await until(async () => (await items()).includes('old.ini'));
  await type('old.ini'); await key('Enter');
  await differences('2 differences');
  assert.deepEqual(await page.locator('#cmp-names span').allTextContents(), [file('old.ini'), file('new.ini')]);
  const line = () => page.locator('#st-pos').textContent();
  await until(async () => (await page.locator('#compare .line-insert').count()) > 0);
  await page.waitForTimeout(300);
  await shot('compare');
  const seen = new Set();
  for (let i = 0; i < 3; i++) { await key('F8'); await page.waitForTimeout(200); seen.add(await line()); }
  assert.deepEqual([...seen].map((s) => s.match(/Line (\d+)/)[1]).sort(), ['2', '4']);
  // The right side is the tab itself, so editing there counts straight away.
  await key('Control+End'); await type('last=1');
  await differences('3 differences');
  await key('Control+Z');
  await differences('2 differences');
  await key('Escape');
  await until(async () => page.locator('#compare').isHidden());
  assert.equal(await active(), file('new.ini'));
});

test('compare with the saved version shows what changed since then', async () => {
  await key('Control+End'); await type('more=1');
  await key('Control+Alt+D'); await until(async () => (await items()).length > 0);
  await type('saved version'); await key('Enter');
  await differences('1 difference');
  await page.locator('.tab', { hasText: 'old.ini' }).click();
  await until(async () => page.locator('#compare').isHidden());
  assert.equal(await active(), file('old.ini'));
  await page.locator('.tab', { hasText: 'new.ini' }).click();
  await key('Control+Z'); await key('Escape');
});

test('pinned tabs come first and stay when the others close', async () => {
  await openFile('app.log');
  await page.locator('.tab', { hasText: 'app.log' }).click({ button: 'right' });
  await menuItem('Pin tab').click();
  await until(async () => (await tabs())[0] === 'app.log');
  await shot('pinned');
  await command('File: Close all tabs');
  if (await page.locator('#ask').isVisible()) await answer('Don\'t save');
  await until(async () => (await tabs()).length === 1);
  assert.deepEqual(await tabs(), ['app.log']);
  await quit(); page = await launch('--lang=en-US');
  assert.equal(await page.locator('.tab.pinned').count(), 1);
  await openFile('old.ini');
  assert.deepEqual(await tabs(), ['app.log', 'old.ini']);
  await page.locator('.pin').click();
  await until(async () => (await page.locator('.tab.pinned').count()) === 0);
});

test('following a log shows new lines and keeps to the end', async () => {
  await page.locator('.tab', { hasText: 'app.log' }).click();
  await command('View: Follow the end of the file');
  await until(async () => (await notice()).includes('Following this file'));
  for (let i = 0; i < 80; i++) appendFileSync(file('app.log'), `event ${i}\n`);
  await until(async () => /event 79/.test(await text()));
  // Half a character at the end waits for its other half.
  appendFileSync(file('app.log'), Buffer.from([0x63, 0x61, 0x66, 0xc3])); await page.waitForTimeout(1200);
  appendFileSync(file('app.log'), Buffer.from([0xa9, 0x0a]));
  await until(async () => /café/.test(await text()));
  assert.doesNotMatch(await text(), /�/);
  await shot('follow');
  // Scrolling up to read stops the view from moving.
  await key('Control+Home');
  await until(async () => /start/.test(await text()));
  appendFileSync(file('app.log'), 'while reading\n'); await page.waitForTimeout(1200);
  await until(async () => /start/.test(await text()));
  await key('Control+End');
  await until(async () => /while reading/.test(await text()));
  // A log that starts over is read again.
  renameSync(file('app.log'), file('app.log.1')); writeFileSync(file('app.log'), 'new day\n');
  await until(async () => /new day/.test(await text()) && !/event/.test(await text()));
  // Also when there is no log for a while.
  appendFileSync(file('app.log'), 'more\n'.repeat(80));
  await until(async () => /more/.test(await text()) && !/new day/.test(await text()));
  // Not quite at the end, the view must not be left below the shorter text either.
  await page.mouse.move(700, 300); await page.mouse.wheel(0, -200); await page.waitForTimeout(400);
  renameSync(file('app.log'), file('app.log.2'));
  await until(async () => (await notice()).includes('This file was moved or deleted'));
  writeFileSync(file('app.log'), 'next day\n');
  await until(async () => /next day/.test(await text()));
  assert.equal(await page.locator('.tab.active.dirty').count(), 0);
  await page.locator('#notice button', { hasText: 'Stop following' }).click();
  appendFileSync(file('app.log'), 'unseen\n');
  await until(async () => page.locator('#notice').isHidden());
});

test('find in notes searches every note and shows their titles', async () => {
  await key('Control+Alt+F');
  await until(async () => (await page.locator('#s-scope').textContent()) === 'In your notes');
  await page.fill('#s-query', 'tulip'); await key('Enter');
  await until(async () => (await page.locator('#s-status').textContent()) === '2 matches in 2 files');
  assert.match((await page.locator('.hit-file').allTextContents()).join(), /Garden/);
  await shot('find-in-notes');
  await page.locator('.hit', { hasText: 'bulbs' }).click();
  await until(async () => (await tabs()).includes('Garden'));
  await key('Escape'); await page.locator('#s-close').click();
});

test('checklists are ticked from the preview', async () => {
  writeFileSync(file('list.md'), '# Trip\n\n```\n- [ ] not a task\n```\n\n- [ ] Pack\n  - [x] Socks\n  - [ ] Hat\n- plain\n\n> 1. [ ] Book\n\n<input type="text" value="no">\n');
  await openFile('list.md');
  await key('Control+Shift+M');
  await until(async () => (await page.locator('#preview input').count()) === 4);
  await shot('checklist');
  await page.locator('#preview input').nth(2).click();
  await page.locator('#preview input').nth(3).click();
  await page.locator('#preview input').nth(1).click();
  await until(async () => /\[x\] Hat/.test(await text()));
  await key('Control+S');
  await until(() => read('list.md').includes('- [ ] not a task\n```\n\n- [ ] Pack\n  - [ ] Socks\n  - [x] Hat\n- plain\n\n> 1. [x] Book'));
  await page.locator('.pane .view-lines').first().click(); await key('Control+Z');
  await until(async () => (await page.locator('#preview input').nth(1).isChecked()));
  await key('Control+S'); await key('Control+Shift+M');
});

test('Open recent lists earlier files, and can be cleared', { skip: mac && 'the menus of a Mac are tested in mac.test.mjs' }, async () => {
  await openMenu('File');
  await menuItem('Open recent').hover();
  await until(async () => page.locator('#submenu').isVisible());
  const listed = await page.locator('#submenu .label').allTextContents();
  assert.deepEqual(listed.slice(0, 2), ['list.md', 'old.ini']);
  await shot('open-recent');
  await page.locator('#submenu button', { hasText: 'new.ini' }).click();
  await until(async () => (await active()) === file('new.ini'));
  await openMenu('File');
  for (let i = 0; i < 4; i++) await key('ArrowDown');
  await key('ArrowRight');
  await until(async () => page.locator('#submenu').isVisible());
  await page.locator('#submenu button', { hasText: 'Clear this list' }).click();
  await openMenu('File');
  await menuItem('Open recent').hover();
  await until(async () => (await page.locator('#submenu button').allTextContents()).join() === 'No recent files');
  await key('Escape');
});

const match = `Match ${{ win32: 'Windows', darwin: 'macOS' }[process.platform] || 'Linux'}`;
test('the colours follow the system once asked to', async () => {
  const theme = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg'));
  await page.emulateMedia({ colorScheme: 'light' });
  await command('Preferences: Colour theme'); await type(match); await key('Enter');
  await until(async () => (await theme()) === '#ffffff');
  await page.emulateMedia({ colorScheme: 'dark' });
  await until(async () => (await theme()) === '#20262b');
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system');
  // Choosing a dark theme by hand stops that, and is the one used the next time.
  await command('Preferences: Colour theme'); await type('Midnight'); await key('Enter');
  await until(async () => (await theme()) === '#0f1218');
  await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(300);
  assert.equal(await theme(), '#0f1218');
  await page.emulateMedia({ colorScheme: 'dark' });
  await command('Preferences: Colour theme'); await type(match); await key('Enter'); await page.waitForTimeout(200);
  assert.equal(await theme(), '#0f1218');
  await command('Preferences: Colour theme'); await type('Harbor'); await key('Enter');
});

test('always on top goes on and off', async () => {
  const onTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
  await command('View: Always on top');
  await until(onTop);
  await until(async () => (await menu('View')).find((i) => i.label === 'Always on top').checked);
  await command('View: Always on top');
  await until(async () => !(await onTop()));
});

test('what follows a save waits until it is done', async () => {
  await app.evaluate(() => {
    const fs = process.mainModule.require('fs/promises');
    const { open } = fs;
    fs.open = async (...args) => {
      const handle = await open(...args);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => { await new Promise((r) => setTimeout(r, 1000)); return sync(); };
      return handle;
    };
    globalThis.fast = () => { fs.open = open; };
  });
  writeFileSync(file('slow.txt'), 'one');
  await openFile('slow.txt');
  await rewrite('two'); await key('Control+S'); await key('Control+Alt+H');
  await until(async () => (await items()).length === 3);
  await key('Escape');
  await rewrite('three'); await key('Control+S');
  await page.locator('.tab.active').click({ button: 'right' }); await menuItem('Rename…').click();
  await page.fill('#ask-input', 'renamed.txt'); await key('Enter');
  await until(async () => (await active()) === file('renamed.txt'));
  assert.equal(read('renamed.txt'), 'three');
  await rewrite('four'); await key('Control+S'); await key('Control+W');
  await until(async () => (await active()) !== file('renamed.txt'));
  assert.equal(read('renamed.txt'), 'four');
  assert.equal(await page.locator('#ask').isVisible(), false);
  await app.evaluate(() => globalThis.fast());
});

test('no errors in the window', async () => assert.deepEqual(await app.problems(), []));
