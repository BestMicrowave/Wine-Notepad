// Everyday use of the real app, from first launch to closing every tab.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { binary, mac, makeApp, until } from './harness.mjs';

const app = makeApp();
const { root, launch, quit, kill, stub, key, type, tabs, text, command, shot, answer } = app;
const proj = path.join(root, 'proj');
const file = (...p) => path.join(proj, ...p);
let page;

before(async () => {
  mkdirSync(file('src'), { recursive: true });
  writeFileSync(file('src', 'app.js'), '// Greets people\nimport { readFile } from "node:fs";\n\nexport function greet(name) {\n  const total = 42;\n  return `Hello ${name}, ${total}`;\n}\n\nclass Person {\n  constructor(name) { this.name = name; }\n}\n');
  writeFileSync(file('src', 'other.js'), 'greet("one");\r\ngreet("two");\r\n');
  writeFileSync(file('latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  writeFileSync(file('pic.bin'), Buffer.from([1, 0, 2, 0]));
  page = await launch();
});
after(app.dispose);

test('typing in a new tab names it from the first line', async () => {
  await type('shopping list'); await key('Enter'); await type('milk');
  await until(async () => (await tabs())[0] === 'shopping list');
});

test('unsaved tabs come back after closing, without a prompt', async () => {
  await quit(); page = await launch();
  assert.deepEqual(await tabs(), ['shopping list']);
  await until(async () => /milk/.test(await text()));
});

test('unsaved text survives a crash', async () => {
  await key('Control+End'); await type(' and eggs');
  const backups = path.join(app.root, 'user', 'backups');
  await until(() => readdirSync(backups).some((name) => name.endsWith('.txt') && /milk and eggs/.test(readFileSync(path.join(backups, name), 'utf8'))));
  await kill();
  page = await launch();
  await until(async () => /milk and eggs/.test(await text()));
});

test('open folder, open a file, highlight it', async () => {
  await stub('showOpenDialog', { filePaths: [proj] });
  await key('Control+Shift+O');
  await page.locator('#tree .row', { hasText: 'src' }).click();
  await page.locator('#tree .row', { hasText: 'app.js' }).click();
  await until(async () => (await tabs()).includes('app.js'));
  await until(async () => await page.locator('#st-lang').textContent() === 'JavaScript');
  await until(() => page.evaluate(() => new Set([...document.querySelectorAll('#pane0 .view-line span[class*=mtk]')].map((n) => n.className)).size > 3));
  await page.waitForTimeout(500);
  await shot('editor');
});

test('edit and save keeps the file, dirty mark clears', async () => {
  await key('Control+Home'); await key('Control+Shift+D'); await page.waitForTimeout(200);
  await until(async () => await page.locator('.tab.active.dirty').count() === 1);
  await key('Control+S');
  await until(() => readFileSync(file('src', 'app.js'), 'utf8').startsWith('// Greets people\n// Greets people\n'));
  await until(async () => (await page.locator('.tab.active.dirty').count()) === 0);
  await key('Control+Shift+K'); await key('Control+S');
  await until(() => /^\/\/ Greets people\nimport/.test(readFileSync(file('src', 'app.js'), 'utf8')));
});

test('Ctrl+D edits several matches at once', async () => {
  await key('Control+G'); await type('4'); await key('Enter');
  await until(async () => /^Line 4,/.test(await page.locator('#st-pos').textContent()));
  await key('Home'); for (let i = 0; i < 22; i++) await key('ArrowRight');
  await key('Control+D'); await key('Control+D'); await key('Control+D');
  await until(async () => /^3 cursors/.test(await page.locator('#st-pos').textContent()));
  await type('who');
  await until(async () => /greet\(who\)[\s\S]*\$\{who\}/.test(await text()));
  await key('Control+Z'); await key('Escape');
});

test('go to file by typing part of its name', async () => {
  await key('Control+P'); await page.waitForTimeout(300); await type('other'); await shot('goto'); await key('Enter');
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'other.js');
  await until(async () => await page.locator('#st-eol').textContent() === 'CRLF');
});

test('find in files covers disk and unsaved tabs, replace changes both', async () => {
  await key('Control+W');
  await until(async () => !(await tabs()).includes('other.js'));
  await key('Control+Shift+F'); await page.fill('#s-query', 'greet'); await key('Enter');
  await until(async () => /matches in 2 files/.test(await page.locator('#s-status').textContent()));
  await shot('find');
  await page.fill('#s-replace', 'welcome'); await page.click('#s-replace-go');
  await answer('Replace');
  await until(async () => /^Replaced 4/.test(await page.locator('#s-status').textContent()));
  assert.equal(readFileSync(file('src', 'other.js'), 'utf8'), 'welcome("one");\r\nwelcome("two");\r\n');
  assert.match(readFileSync(file('src', 'app.js'), 'utf8'), /greet/); // open tab, not saved yet
  await key('Escape');
  await until(async () => /welcome\(name\)/.test(await text()));
  await key('Control+S');
  await until(() => /welcome/.test(readFileSync(file('src', 'app.js'), 'utf8')));
});

test('changes from other programs load, and never overwrite unsaved edits', async () => {
  await page.waitForTimeout(300);
  writeFileSync(file('src', 'app.js'), 'let outside = 1;\n');
  await until(async () => /outside = 1/.test(await text()));
  await until(async () => await page.locator('.tab.active.dirty').count() === 0);
  await key('Control+Home'); await type('mine ');
  writeFileSync(file('src', 'app.js'), 'let outside = 2;\n');
  await until(() => page.locator('#notice').isVisible());
  await until(async () => /mine let outside = 1/.test(await text()));
  await page.locator('#notice button', { hasText: 'Keep mine' }).click();
  await until(() => readFileSync(file('src', 'app.js'), 'utf8') === 'mine let outside = 1;\n');
});

test('old encodings are detected and kept', async () => {
  await page.locator('#tree .row', { hasText: 'latin.txt' }).click();
  await until(async () => /café/.test(await text()));
  await key('Control+End'); await type('s'); await key('Control+S');
  await until(() => readFileSync(file('latin.txt')).equals(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x73])));
  await type('\u4f60'); await key('Control+S');
  await answer('Save as UTF-8');
  await until(() => readFileSync(file('latin.txt'), 'utf8') === 'cafés你');
});

test('binary files are refused with a reason', async () => {
  await page.locator('#tree .row', { hasText: 'pic.bin' }).click();
  await until(async () => /binary/.test(await page.locator('#ask-text').textContent()));
  await key('Escape');
});

test('notes save themselves and are found with Go to file', async () => {
  await key('Control+Alt+N'); await page.waitForTimeout(300);
  await type('# Weekend plans'); await key('Enter'); await type('- hike *early*');
  await until(() => existsSync(path.join(root, 'notes')) && readdirSync(path.join(root, 'notes')).length === 1);
  const [name] = readdirSync(path.join(root, 'notes'));
  await until(() => /hike/.test(readFileSync(path.join(root, 'notes', name), 'utf8')));
  await key('Control+Shift+M');
  await until(async () => (await page.locator('#preview h1').textContent()) === 'Weekend plans');
  await type(' <img src=x onerror="window.hacked=1">'); await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  await key('Control+Z');
  await shot('note');
  await key('Control+Shift+M');
  await until(async () => !(await page.locator('.tab.active.dirty').count()));
  await key('Control+W');
  await until(async () => !(await tabs()).includes('Weekend plans'));
  await key('Control+P'); await page.waitForTimeout(300); await type('weekend'); await key('Enter');
  await until(async () => (await tabs()).includes('Weekend plans'));
  assert.equal(await page.locator('#sidebar').getByText('Notes').count(), 0);
});

test('closing an edited tab asks, and it can be reopened', async () => {
  await key('Control+N'); await page.waitForTimeout(150); await type('throwaway'); await key('Control+W');
  await until(() => page.locator('#ask').isVisible());
  await answer("Don't save");
  await until(async () => !(await tabs()).includes('throwaway'));
  await key('Control+Shift+T');
  await until(async () => (await tabs()).includes('throwaway'));
});

test('save as picks a name and language', async () => {
  await stub('showSaveDialog', { filePath: file('made.py') });
  await key('Control+S');
  await until(() => existsSync(file('made.py')));
  await until(async () => (await page.locator('#st-lang').textContent()) === 'Python');
});

test('line tools and case', async () => {
  await key('Control+N'); await page.waitForTimeout(150);
  await type('b10\nb2\na\na'); await key('F9');
  await until(async () => /^a\s+a\s+b2\s+b10/.test(await text()));
  await command('Tools: Remove duplicate lines');
  await until(async () => /^a\s+b2\s+b10$/.test((await text()).trim()));
  await key('Control+A'); await key('Control+K'); await key('Control+U');
  await until(async () => /B10/.test(await text()));
  await command('Tools: Base64 encode'); await command('Tools: Base64 decode');
  await until(async () => /^A\s+B2\s+B10$/.test((await text()).trim()));
});

test('bookmarks', async () => {
  await key('Control+Home'); await key('Control+F2'); await key('Control+End'); await key('F2');
  await until(async () => /^Line 1,/.test(await page.locator('#st-pos').textContent()));
  await until(async () => await page.locator('.bookmark').count() === 1);
});

test('menus open by mouse and keyboard', { skip: mac && 'the menus of a Mac are tested in mac.test.mjs' }, async () => {
  await page.locator('#menubar button', { hasText: 'View' }).click();
  await shot('menu');
  await page.locator('#menu button', { hasText: 'Word wrap' }).click();
  await key('Alt');
  await until(() => page.locator('#menu').isVisible());
  await key('ArrowRight'); await key('Escape');
  await until(async () => await page.locator('#menu').isVisible() === false);
  await type('Z');
  await until(async () => /^Z?/.test(await text()) && /Z/.test(await text()));
});

test('format JSON and jump to a symbol use the background workers', async () => {
  writeFileSync(file('data.json'), '{"a":[1,2],"b":{"c":true}}');
  writeFileSync(file('sym.js'), 'function alpha() {}\n\n\nfunction beta() {}\n');
  await until(() => page.locator('#tree .row', { hasText: 'sym.js' }).isVisible());
  await page.locator('#tree .row', { hasText: 'data.json' }).click(); await page.waitForTimeout(400);
  await key('Alt+Shift+F');
  await until(async () => /"b": \{/.test(await text()));
  await key('Control+S');
  await page.locator('#tree .row', { hasText: 'sym.js' }).click(); await page.waitForTimeout(400);
  await key('Control+R');
  await until(async () => /beta/.test(await page.locator('.quick-input-list').innerText().catch(() => '')));
  await type('beta'); await key('Enter');
  await until(async () => /^Line 4,/.test(await page.locator('#st-pos').textContent()));
});

test('Ctrl+Tab returns to the last used tab', async () => {
  await page.keyboard.down('Control'); await key('Tab'); await page.keyboard.up('Control');
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'data.json');
  await page.keyboard.down('Control'); await key('Tab'); await page.keyboard.up('Control');
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'sym.js');
});

test('opening a file from outside goes to the running window', async () => {
  writeFileSync(path.join(root, 'from explorer.txt'), 'hello');
  const child = spawn(binary.path, [...binary.args, '--no-sandbox', `--user-data-dir=${path.join(root, 'user')}`, path.join(root, 'from explorer.txt')], { stdio: 'ignore' });
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'from explorer.txt', 15000);
  child.kill();
  await key('Control+W');
});

test('themes', async () => {
  for (const t of ['Paper', 'Monokai', 'Midnight']) {
    await command('Preferences: Colour theme'); await type(t); await key('Enter'); await page.waitForTimeout(200);
    await page.locator('.tab', { hasText: 'made.py' }).click(); await shot(`theme-${t}`);
  }
});

test('a hidden sidebar stays hidden after a restart', async () => {
  await key('Control+K'); await key('Control+B');
  await quit(); page = await launch();
  await until(async () => await page.locator('#sidebar').isVisible() === false);
  await page.locator('.pane .view-lines').first().click();
  await key('Control+K'); await key('Control+B');
  await until(() => page.locator('#sidebar').isVisible());
});

test('split view, then everything returns after restart', async () => {
  await key('Alt+Shift+Digit2'); await page.waitForTimeout(300);
  await until(() => page.locator('#pane1').isVisible());
  await shot('split');
  const was = await tabs();
  await quit(); page = await launch(file('src', 'other.js'));
  assert.deepEqual(await tabs(), [...was, 'other.js']);
  await until(() => page.locator('#pane1').isVisible());
  await until(() => page.locator('#tree .row', { hasText: 'app.js' }).isVisible());
  await key('Alt+Shift+Digit2');
  await until(async () => await page.locator('#pane1').isVisible() === false);
});

test('close every tab', async () => {
  await command('File: Close all tabs');
  for (let i = 0; i < 8 && (await tabs()).length; i++) {
    if (await page.locator('#ask').isVisible()) await answer("Don't save");
    await page.waitForTimeout(200);
  }
  assert.deepEqual(await tabs(), []);
  await shot('empty');
});

test('no errors in the window', async () => assert.deepEqual(await app.problems(), []));
