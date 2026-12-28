// The hex view, in the real app.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeApp, until } from './harness.mjs';

const app = makeApp();
const { launch, quit, key, type, command, shot, tabs, answer, menu } = app;
const work = path.join(app.root, 'work');
const at = (name) => path.join(work, name);
let page;

// A tiny program: MZ, some text of both kinds, and enough zeros to scroll.
const program = Buffer.alloc(200_000);
program.write('MZ\x90', 'latin1');
program.write('This program needs Windows', 100);
program.write('Version one', 70_001, 'utf16le');
program.write('THE END', 200_000 - 7);

const openFile = async (name) => {
  await page.locator('#tree .row', { hasText: name }).click();
  await until(async () => (await page.locator('.tab.active').getAttribute('title')) === at(name));
};
const view = () => page.locator('.pane:not([hidden]) .hex:not([hidden])').first();
const kind = () => view().locator('.hex-kind').textContent();
const position = (words) => until(async () => (await page.locator('#st-pos').textContent()) === words);
const message = (words) => until(async () => (await page.locator('#st-msg').textContent()).includes(words));
// The row that starts at a position, as [bytes, text].
const row = async (start) => {
  const found = view().locator('.hex-rows .hex-row', { hasText: start });
  await until(async () => await found.count() === 1);
  return [await found.locator('.hex-digits').textContent(), await found.locator('.hex-text').textContent()];
};
const copied = () => app.evaluate(() => globalThis.copied);

before(async () => {
  mkdirSync(work);
  writeFileSync(at('setup.exe'), program);
  writeFileSync(at('notes.txt'), 'Hello there\nsecond line\n');
  writeFileSync(at('crash.log'), 'started\n\0\0\0\nstopped\n');
  writeFileSync(at('empty.dat'), '');
  writeFileSync(at('huge.txt'), 'all work and no play\n'.repeat(3_300_000));
  page = await launch('--lang=en-US', work);
  // The real clipboard is shared with the other tests.
  await app.evaluate(({ clipboard }) => { clipboard.writeText = (text) => { globalThis.copied = text; }; });
});
after(app.dispose);

test('a file that is not text opens as bytes', async () => {
  await openFile('setup.exe');
  assert.equal(await kind(), 'Windows program, 200,000 bytes');
  assert.deepEqual(await row('00000000'), ['4D 5A 90 00 00 00 00 00  00 00 00 00 00 00 00 00', 'MZ..............']);
  assert.deepEqual(await row('00000060'), ['00 00 00 00 54 68 69 73  20 70 72 6F 67 72 61 6D', '....This program']);
  await position('Position 0 (00)');
  assert.equal(await page.locator('#st-lang').isVisible(), false);
  assert.equal((await menu('View')).find((i) => i.label === 'Hex view').checked, true);
  await shot('hex');
});

test('moving, selecting and copying', async () => {
  await key('ArrowDown'); await key('ArrowRight'); await position('Position 17 (11)');
  await key('ArrowUp'); await key('ArrowUp'); await position('Position 1 (01)');
  await key('End'); await position('Position 15 (0F)');
  await key('Control+End'); await position('Position 199,999 (30D3F)');
  assert.deepEqual(await row('00030D30'), ['00 00 00 00 00 00 00 00  00 54 48 45 20 45 4E 44', '.........THE END']);
  await key('ArrowDown'); await position('Position 199,999 (30D3F)');
  await key('Control+Home'); await key('Shift+ArrowRight'); await position('Position 0 (00), 2 selected');
  await key('Control+C'); await until(async () => (await copied()) === '4D 5A');
  await message('Copied 2 bytes as bytes');
  await view().click({ button: 'right', position: { x: 400, y: 300 } });
  await page.keyboard.press('Escape');

  // Drag over "This" in the text column.
  const line = view().locator('.hex-rows .hex-row', { hasText: '00000060' }).locator('.hex-text');
  const box = await line.boundingBox();
  const x = (letter) => box.x + (box.width / 16) * (letter + 0.5);
  await page.mouse.move(x(4), box.y + 5); await page.mouse.down();
  await page.mouse.move(x(7), box.y + 5, { steps: 4 }); await page.mouse.up();
  await position('Position 100 (64), 4 selected');
  await key('Control+C'); await until(async () => (await copied()) === 'This');
  await line.click({ button: 'right', position: { x: box.width / 16 * 5.5, y: 5 } });
  await page.locator('#menu button', { hasText: 'Copy as bytes' }).click();
  await until(async () => (await copied()) === '54 68 69 73');
  await key('Control+A'); await position('Position 0 (00), 200,000 selected');
});

test('finding text and bytes', async () => {
  await key('Control+Home');
  await key('Control+F'); await type('WINDOWS'); await key('Enter');
  await position('Position 119 (77), 7 selected');
  await key('Control+F'); await type('version'); await key('Enter');
  await position('Position 70,001 (11171), 14 selected');
  await shot('hex-found');
  await key('F3'); await position('Position 70,001 (11171), 14 selected');
  await message('Went on from the start');
  await key('Control+F'); await type('nothing like it'); await key('Enter');
  await message('No match for "nothing like it"');
  await view().locator('.toggle', { hasText: '4D' }).click();
  await key('Control+F'); await type('4d 5'); await key('Enter');
  await message('Type bytes as pairs');
  await key('Control+F'); await type('4D 5A'); await key('Enter');
  await position('Position 0 (00), 2 selected');
  await view().locator('.toggle', { hasText: '4D' }).click();
  await key('Escape'); await key('ArrowRight'); await position('Position 2 (02)');
});

test('going to a position', async () => {
  await key('Control+G'); await type('0x11171'); await key('Enter');
  await position('Position 70,001 (11171)');
  assert.equal((await row('00011170'))[1], '.V.e.r.s.i.o.n. ');
  await key('Control+G'); await type('100'); await key('Enter');
  await position('Position 100 (64)');
});

test('a text file can be seen as bytes beside its text, and follows changes', async () => {
  await openFile('notes.txt');
  await until(async () => /^Line/.test(await page.locator('#st-pos').textContent()));
  await key('Control+Shift+H');
  await until(async () => await page.locator('.tab.active .kind').count() === 1);
  assert.equal(await kind(), 'Text, 24 bytes');
  assert.deepEqual(await tabs(), ['setup.exe', 'notes.txt', 'notes.txt']);
  await command('Split view');
  await until(async () => await page.locator('#pane1').isVisible());
  // Half a window has room for eight bytes in a row.
  assert.deepEqual(await row('00000008'), ['65 72 65 0A 73 65 63 6F', 'ere.seco']);
  await shot('hex-split');
  appendFileSync(at('notes.txt'), 'third');
  await until(async () => (await kind()) === 'Text, 29 bytes');
  assert.deepEqual(await row('00000018'), ['74 68 69 72 64', 'third']);
  await view().locator('.hex-digits').first().click();
  await command('Split view');
  await until(async () => (await row('00000000'))[0].length === 48);

  // Saving the text must not treat the other tab as a different file in the way.
  await page.locator('.tab', { hasText: 'notes.txt' }).first().click();
  await key('Control+End'); await type('!'); await key('Control+S');
  await until(() => readFileSync(at('notes.txt'), 'utf8').endsWith('third!'));
  assert.equal(await page.locator('#ask').isVisible(), false);
  await page.locator('.tab', { hasText: 'hex' }).last().click();
  await until(async () => (await kind()) === 'Text, 30 bytes');
  await key('Control+Shift+H');
  await until(async () => (await page.locator('.tab.active .kind').count()) === 0);
});

test('commands for text leave a file shown as bytes alone', async () => {
  await openFile('setup.exe');
  for (const name of ['Delete line', 'Insert date and time', 'Sort lines A to Z', 'Fold all', 'Toggle bookmark', 'Next problem', 'Run this file', 'Save', 'Print', 'File history', 'Compare with']) await command(name);
  await type('typed'); await key('Delete'); await key('Control+V'); await key('Control+S');
  await page.waitForTimeout(900);
  assert.ok(readFileSync(at('setup.exe')).equals(program));
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await page.locator('.tab.dirty').count(), 0);
  assert.match(await kind(), /^Windows program/);
});

test('a log with a few odd bytes can still be opened as text', async () => {
  await openFile('crash.log');
  assert.equal(await kind(), 'Unknown kind of file, 20 bytes');
  await view().locator('.btn', { hasText: 'Open as text' }).click();
  await answer('Cancel');
  assert.equal(await page.locator('.tab.active .kind').count(), 1);
  await view().locator('.btn', { hasText: 'Open as text' }).click();
  await answer('Open as text');
  await until(async () => /stopped/.test(await app.text()));
  await key('Control+End'); await type('again'); await key('Control+S');
  await until(() => readFileSync(at('crash.log'), 'utf8') === 'started\n\0\0\0\nstopped\nagain');
});

test('a text file that is too large to edit is offered as bytes, and an empty file works too', async () => {
  await page.locator('#tree .row', { hasText: 'huge.txt' }).click();
  await until(async () => /too large/.test(await page.locator('#ask-title').textContent()));
  await answer('Open in the hex view');
  await until(async () => (await tabs()).includes('huge.txt'));
  assert.equal(await kind(), 'Text, 69,300,000 bytes');
  await key('Control+End'); await position('Position 69,299,999 (4216F1F)');
  await until(async () => /no play/.test(await view().locator('.hex-rows').innerText()));
  await page.mouse.move(700, 400); await page.mouse.wheel(0, -21 * 30);
  await until(async () => !(await view().locator('.hex-row', { hasText: '04216F10' }).count()));
  await page.locator('#tree .row', { hasText: 'empty.dat' }).click();
  await until(async () => (await tabs()).includes('empty.dat'));
  await key('Control+Shift+H');
  await until(async () => (await kind()) === 'Empty file, 0 bytes');
  await key('ArrowDown'); await key('Control+A'); await key('Control+F'); await type('x'); await key('Enter');
  await message('No match');
});

test('tabs that show bytes come back after a restart, and after closing', async () => {
  await openFile('setup.exe');
  await key('Control+G'); await type('70001'); await key('Enter'); await position('Position 70,001 (11171)');
  await quit();
  page = await launch('--lang=en-US');
  await position('Position 70,001 (11171)');
  assert.equal(await kind(), 'Windows program, 200,000 bytes');
  assert.equal(await page.locator('.tab .kind').count(), 5);
  assert.match((await row('00011170'))[1], /V\.e\.r\.s/);
  await key('Control+W');
  await until(async () => !(await tabs()).includes('setup.exe'));
  await key('Control+Shift+T');
  await until(async () => (await kind()) === 'Windows program, 200,000 bytes');
  renameSync(at('setup.exe'), at('gone.exe'));
  await until(async () => /moved or deleted/.test(await page.locator('#notice').textContent()));
  renameSync(at('gone.exe'), at('setup.exe'));
  await until(async () => !(await page.locator('#notice').isVisible()));
});

test('nothing went wrong along the way', async () => { assert.deepEqual(await app.problems(), []); });
