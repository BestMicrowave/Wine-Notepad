// The folder tree, renaming, and files whose names or places are out of the ordinary.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeApp, until } from './harness.mjs';

const app = makeApp();
const { root, launch, stub, key, type, tabs, text, command, answer } = app;
const proj = path.join(root, 'proj');
const file = (...p) => path.join(proj, ...p);
const read = (...p) => readFileSync(file(...p), 'utf8');
const row = (name) => page.locator('#tree .row').filter({ has: page.getByText(name, { exact: true }) });
const active = () => page.locator('.tab.active').getAttribute('title');
const status = () => page.locator('#st-msg').textContent();
const items = () => page.locator('.p-item .label').allTextContents();
let page;
const linux = { skip: process.platform === 'linux' ? false : 'only Linux tells names apart by case' };

const rename = async (name, to) => {
  await row(name).click({ button: 'right' });
  await page.locator('#menu button', { hasText: 'Rename…' }).click();
  await page.fill('#ask-input', to);
  await key('Enter');
};

before(async () => {
  mkdirSync(file('plans', 'deep'), { recursive: true });
  for (const [name, words] of [['a.txt', 'first'], ['b.txt', 'second'], ['plans/trip.txt', 'one'], ['plans/deep/list.txt', 'x']]) writeFileSync(file(name), words);
  page = await launch();
  await stub('showOpenDialog', { filePaths: [proj] });
  await key('Control+Shift+O');
  await until(() => row('a.txt').isVisible());
});
after(app.dispose);

test('the tree keeps up while another program writes all the time, and only changes when it has to', async () => {
  const log = setInterval(() => appendFileSync(file('b.txt'), '.'), 40);
  try {
    await page.evaluate(() => { document.querySelector('#tree .row').mark = 'same'; });
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(() => document.querySelector('#tree .row').mark), 'same');
    writeFileSync(file('new.txt'), '');
    await until(() => row('new.txt').isVisible(), 5000);
  } finally { clearInterval(log); }
});

test('opening a folder with the keyboard keeps your place in the tree', async () => {
  await row('plans').focus();
  await key('Enter');
  await until(() => row('trip.txt').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.dataset.path), file('plans'));
});

test('renaming a folder takes its tabs, recent files and file history along', async () => {
  await row('trip.txt').click();
  await until(async () => (await active()) === file('plans', 'trip.txt'));
  await key('Control+End'); await type(' two'); await key('Control+S');
  await until(() => read('plans', 'trip.txt') === 'one two');
  await rename('plans', 'journeys');
  await until(async () => (await active()) === file('journeys', 'trip.txt'));
  await until(() => row('trip.txt').isVisible());
  await key('Control+Alt+H');
  await until(async () => (await items()).length === 3); // two versions, and Delete this file's history
  await key('Escape');
  await command('File: Recover a deleted file');
  await until(async () => (await page.locator('.p-none').textContent()).startsWith('No deleted files'));
  await key('Escape');
  await key('Control+W');
  await command('File: Open recent');
  await until(async () => (await page.locator('.p-item .detail').first().textContent()) === file('journeys'));
  await key('Enter');
  await until(async () => (await active()) === file('journeys', 'trip.txt'));
});

test('a file is never renamed over another one', async () => {
  await rename('a.txt', 'b.txt');
  await until(async () => /already exists/.test(await status()));
  assert.equal(read('a.txt'), 'first');
  await rename('a.txt', 'A.txt'); // the same file on Windows and a Mac
  await until(() => row('A.txt').isVisible());
  assert.equal(read('A.txt'), 'first');
});

test('two files whose names only differ in case stay two files', linux, async () => {
  writeFileSync(file('twin.txt'), 'small'); writeFileSync(file('TWIN.txt'), 'large');
  await until(() => row('TWIN.txt').isVisible());
  await rename('twin.txt', 'TWIN.txt');
  await until(async () => /already exists/.test(await status()));
  assert.deepEqual([read('twin.txt'), read('TWIN.txt')], ['small', 'large']);
  await row('twin.txt').click();
  await until(async () => (await active()) === file('twin.txt'));
  await key('Control+P'); await type('twin.txt');
  await until(async () => (await items()).filter((n) => /twin/i.test(n)).length === 2);
  await key('Escape');
  await key('Control+Shift+F'); await page.fill('#s-query', 'large'); await key('Enter');
  await until(async () => (await page.locator('#s-status').textContent()) === '1 match in 1 file');
  await key('Escape');
});

test('a link to a folder opens like a folder', linux, async () => {
  mkdirSync(path.join(root, 'elsewhere')); writeFileSync(path.join(root, 'elsewhere', 'far.txt'), 'far');
  symlinkSync(path.join(root, 'elsewhere'), file('link'));
  await row('link').click();
  await until(() => row('far.txt').isVisible());
});

test('a file saved under a new name is in Open recent', async () => {
  await key('Control+N'); await type('fresh');
  await stub('showSaveDialog', { filePath: file('fresh.txt') });
  await key('Control+S');
  await until(async () => (await active()) === file('fresh.txt'));
  await command('File: Open recent');
  await until(async () => (await items())[0] === 'fresh.txt');
  await key('Escape');
});

test('bookmarks and the cursor stay with their lines when the text is replaced', async () => {
  const session = () => JSON.parse(readFileSync(path.join(root, 'user', 'session.json'), 'utf8'));
  const marksAre = (...lines) => until(() => session().tabs.find((t) => t.path === file('marks.txt'))?.marks.join() === lines.join());
  const lines = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`);
  writeFileSync(file('marks.txt'), lines.join('\n'));
  await until(() => row('marks.txt').isVisible());
  await row('marks.txt').click();
  await until(async () => /line 9/.test(await text()));
  const at = async (n) => (await page.locator('#st-pos').textContent()).startsWith(`Line ${n},`);
  for (const n of [2, 8]) { await key('Control+G'); await type(String(n)); await key('Enter'); await until(() => at(n)); await key('Control+F2'); }
  await marksAre(2, 8);
  // Another program adds two lines in between.
  const longer = lines.toSpliced(4, 0, 'new', 'new');
  writeFileSync(file('marks.txt'), longer.join('\n'));
  await marksAre(2, 10);
  // Replace all in a folder changes open tabs, and can be undone.
  await key('Control+Shift+F'); await page.fill('#s-query', 'line'); await page.fill('#s-replace', 'row');
  await page.click('#s-replace-go'); await answer('Replace');
  await until(async () => /row 9/.test(await text()) && !/line/.test(await text()));
  await key('Escape');
  await page.waitForTimeout(700); await marksAre(2, 10);
  assert.ok(await at(8));
  await key('Control+Z');
  await until(async () => /line 9/.test(await text()));
  await page.waitForTimeout(700); await marksAre(2, 10);
  await key('Control+W');
});

test('text at either end, or none at all, can be replaced', async () => {
  writeFileSync(file('ends.txt'), 'm');
  await until(() => row('ends.txt').isVisible());
  await row('ends.txt').click();
  const lines = () => page.evaluate(() => [...document.querySelectorAll('#pane0 .view-line')].map((line) => [parseFloat(line.style.top), line.textContent.replaceAll('\u00a0', ' ')])
    .sort((a, b) => a[0] - b[0]).map(([, words]) => words).join('\n'));
  const shows = (words) => until(async () => (await lines()) === words);
  await shows('m');
  for (const next of ['a\nm', 'a\nm\nz', 'm\nz', 'z', 'z\n', '', 'one\ntwo\nthree', 'one\nthree', 'three', 'three\nfour\n', 'four\n', 'x\n\n\ny', 'x\n\ny']) {
    renameSync(file('ends.txt'), file('ends.old')); writeFileSync(file('ends.txt'), next);
    await shows(next);
  }
  assert.equal(await page.locator('.tab.active.dirty').count(), 0);
  await key('Control+W');
});

test('choosing the encoding a file already has changes nothing', async () => {
  await row('b.txt').click();
  await until(async () => (await active()) === file('b.txt'));
  await page.click('#st-enc'); await type('Save as UTF-8'); await key('Enter');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.tab.active.dirty').count(), 0);
});

test('closing a folder leaves its tabs', async () => {
  const before = await tabs();
  await command('File: Close folder');
  await until(() => page.locator('#tree button', { hasText: 'Open a folder' }).isVisible());
  assert.deepEqual(await tabs(), before);
});

test('no errors in the window', async () => assert.deepEqual(await app.problems(), []));
