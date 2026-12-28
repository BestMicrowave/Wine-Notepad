// Recording and running macros, and changing shortcuts, in the real app.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, until } from './harness.mjs';

const app = makeApp();
const { launch, quit, key, type, command, shot, answer } = app;
let page;

const message = (words) => until(async () => (await page.locator('#st-msg').textContent()).includes(words));
const steps = (n) => until(async () => (await page.locator('#macro').textContent()).includes(`, ${n} step`));
const record = async (fn) => {
  await key('Control+q');
  await until(async () => page.locator('#macro').isVisible());
  await fn();
  await key('Control+q');
  await message('Recorded');
};
// What the whole tab holds, wherever it is scrolled to.
const all = async () => {
  await key('Control+a'); await key('Control+c');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  return copied.replaceAll('\r\n', '\n');
};
const start = async (content) => {
  await key('Control+n');
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'untitled');
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), content);
  if (content) { await key('Control+v'); await until(async () => (await page.locator('.tab.active .name').textContent()) !== 'untitled'); }
  await key('Control+Home');
  await until(async () => (await page.locator('#st-pos').textContent()) === 'Line 1, column 1');
};
const becomes = (expected) => until(async () => (await all()) === expected);

before(async () => { page = await launch('--lang=en-US'); });
after(app.dispose);

test('a macro repeats typing, arrows and commands, and is one step to undo', async () => {
  await start('one\ntwo\nthree\nfour');
  await record(async () => { await type('- '); await key('End'); await type(';'); await key('ArrowDown'); await key('Home'); await steps(5); await shot('macro-recording'); });
  await key('Control+Shift+q');
  await becomes('- one;\n- two;\nthree\nfour');
  await key('Control+z');
  await becomes('- one;\ntwo\nthree\nfour');
});

test('running to the end does every line once, also the last', async () => {
  await start('one\ntwo\nthree\nfour');
  await key('ArrowDown');
  await command('Macro: Run to the end of the file');
  await message('Ran the macro 3 times');
  await becomes('one\n- two;\n- three;\n- four;');
  await key('Control+z');
  await becomes('one\ntwo\nthree\nfour');
  await start('1\n2\n3\n4\n5\n');
  await command('Macro: Run to the end of the file');
  await message('Ran the macro 5 times');
  await becomes('- 1;\n- 2;\n- 3;\n- 4;\n- 5;\n');
});

test('running it a number of times', async () => {
  await start('a\nb\nc\nd');
  await command('Macro: Run several times');
  await page.fill('#ask-input', '2'); await key('Enter');
  await message('Ran the macro 2 times');
  await becomes('- a;\n- b;\nc\nd');
});

test('find, replace and brackets play back as they were typed', async () => {
  await start('x = cat\ny = dog, cat\nz = none\nw = cat');
  await record(async () => {
    await key('Control+f'); await page.waitForTimeout(300); await type('cat'); await page.waitForTimeout(400); await key('Enter'); await key('Escape');
    await type('(cow'); await key('End'); await type('!');
  });
  await becomes('x = (cow)!\ny = dog, cat\nz = none\nw = cat');
  await key('Control+Home');
  await command('Macro: Run to the end of the file');
  await message('Ran the macro 2 times');
  await becomes('x = (cow)!\ny = dog, (cow)!\nz = none\nw = (cow)!');
  await key('Control+Home');
  await key('Control+Shift+q');
  await message('"cat" wasn\'t found');
});

test('copy, cut and paste use what the macro copied', async () => {
  await start('alpha one\nbeta two\ngamma three');
  await record(async () => {
    await key('Control+Shift+ArrowRight'); await key('Control+x'); await steps(2); await key('End'); await type(' '); await key('Control+v'); await steps(5); await key('ArrowDown'); await key('Home');
  });
  await command('Macro: Run to the end of the file');
  await becomes(' one alpha\n two beta\n three gamma');
  // With nothing selected, copying takes the line, and it is pasted above.
  await start('red\ngreen');
  await record(async () => { await key('Control+c'); await steps(1); await key('Control+v'); await steps(2); await key('ArrowDown'); });
  await key('Control+Shift+q');
  await becomes('red\nred\ngreen\ngreen');
});

test('the app\'s own tools are part of a macro, and other commands are not', async () => {
  await start('b\na\nb');
  await record(async () => {
    await key('F9'); await command('Tools: Remove duplicate lines'); await steps(2);
    await command('View: Minimap'); await message('isn\'t part of the macro'); await steps(2);
    await command('View: Minimap');
  });
  await becomes('a\nb');
  await start('z\ny\nz');
  await key('Control+Shift+q');
  await becomes('y\nz');
});

test('a long run can be stopped with Esc', async () => {
  await start('');
  await record(async () => { await type('x'); await key('Enter'); });
  await command('Macro: Run several times');
  await page.fill('#ask-input', '900000'); await key('Enter');
  await until(async () => (await page.locator('#macro').textContent()).includes('Press Esc to stop'), 15000);
  await key('Escape');
  await message('Ran the macro');
  await until(async () => page.locator('#macro').isHidden());
  await key('Control+z');
  await becomes('x\n');
});

test('a saved macro gets a menu entry and a shortcut, and both last', async () => {
  await start('one\ntwo');
  await record(async () => { await type('> '); await key('ArrowDown'); await key('Home'); });
  await command('Macro: Save macro');
  await page.fill('#ask-input', 'Quote line'); await key('Enter');
  await message('Saved "Quote line"');
  await command('Preferences: Keyboard shortcuts');
  await page.fill('#keys-filter', 'quote'); await page.getByRole('button', { name: 'Change the shortcut of Macro: Quote line' }).click();
  await key('Alt+q'); await key('Enter');
  await until(async () => (await page.locator('.k-keys').allTextContents()).join() === 'Alt+Q');
  await page.click('#keys-close');
  await key('Alt+q');
  await becomes('> one\n> two');
  await quit(); page = await launch('--lang=en-US');
  await page.locator('#menubar button', { hasText: 'Macro' }).click();
  assert.equal(await page.locator('#menu button').last().textContent(), 'Quote lineAlt+Q');
  await shot('macro-menu');
  await key('Escape');
  await start('three'); await key('Alt+q');
  await becomes('> three');
  await command('Macro: Rename or delete macros'); await type('rename'); await key('Enter');
  await page.fill('#ask-input', 'Quote it'); await key('Enter');
  await start('four'); await key('Alt+q');
  await becomes('> four');
  await command('Macro: Rename or delete macros'); await type('delete'); await key('Enter');
  await message('Deleted "Quote it"');
  await page.locator('#menubar button', { hasText: 'Macro' }).click();
  assert.doesNotMatch((await page.locator('#menu button').allTextContents()).join(), /Quote/);
  await key('Escape');
});

test('shortcuts can be changed, with a warning when they are taken', async () => {
  const change = async (filter, name) => { await page.fill('#keys-filter', filter); await page.getByRole('button', { name: `Change the shortcut of ${name}` }).click(); };
  const note = () => page.locator('.k-note').textContent();
  await command('Preferences: Keyboard shortcuts');
  await change('reverse lines', 'Tools: Reverse lines');
  await key('r');
  assert.match(await note(), /Start with Ctrl or Alt/);
  await key('Control+c');
  assert.match(await note(), /always copies/);
  await key('Control+Enter');
  assert.match(await note(), /already used by "Editor: Insert Line Below"/);
  await key('Control+k');
  assert.match(await note(), /press a second one/);
  await key('Control+b');
  assert.match(await note(), /Ctrl\+K Ctrl\+B is already used by "View: Sidebar"/);
  await key('Control+Shift+k');
  assert.match(await note(), /already used by "Edit: Delete line"/);
  await shot('shortcuts');
  await page.locator('.k-row.editing button', { hasText: 'Use' }).click();
  await page.fill('#keys-filter', 'delete line');
  assert.equal(await page.locator('.k-keys').first().textContent(), '');
  await page.click('#keys-close');
  await start('one\ntwo\nthree');
  await key('Control+Shift+k');
  await becomes('three\ntwo\none');
  await page.locator('#menubar button', { hasText: 'Tools' }).click();
  assert.match(await page.locator('#menu button', { hasText: 'Reverse lines' }).textContent(), /Ctrl\+Shift\+K/);
  await key('Escape');
  await command('Preferences: Keyboard shortcuts');
  await page.click('#keys-reset'); await answer('Put them back');
  await page.click('#keys-close');
  await start('one\ntwo'); await key('Control+Shift+k');
  await becomes('two');
});

test('no errors in the window', () => assert.deepEqual(app.errors, []));
