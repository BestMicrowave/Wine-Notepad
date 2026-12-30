// Error checking and running programs, in the real app.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeApp, until } from './harness.mjs';

const app = makeApp();
const { launch, quit, key, command, shot, menu, pick } = app;
let page;

const at = (name) => path.join(app.root, name);
const text = (id) => page.locator(id).innerText();
const open = async (name, content) => {
  writeFileSync(at(name), content);
  await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-paths', [{ path: p, isDir: false }]), at(name));
  await until(async () => (await page.locator('.tab.active .name').textContent()) === name);
};
const tab = async (name) => { await page.locator('.tab', { hasText: name }).first().click(); await until(async () => (await page.locator('.tab.active .name').textContent()) === name); };
const problems = (words) => until(async () => (await page.locator('#st-problems').textContent()) === words);
const output = (words) => until(async () => (await text('#output')).includes(words));
const ended = (words) => until(async () => (await text('#run-state')).startsWith(words));
const isRunning = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

before(async () => { page = await launch('--lang=en-US'); });
after(app.dispose);

test('errors are counted, listed and underlined, and go away once fixed', async () => {
  await open('a.json', '{\n  "a": 1\n  "b": 2\n}\n');
  await problems('1 error');
  await page.locator('#st-problems').click();
  await until(async () => /comma/i.test(await text('#problems')));
  assert.equal(await page.locator('#problems i').textContent(), 'Line 3');
  await until(async () => page.locator('.squiggly-error').first().isVisible());
  await page.locator('.problem').click();
  await until(async () => (await text('#st-pos')).startsWith('Line 3, column 3'));
  await key('ArrowUp'); await key('End'); await page.keyboard.type(',');
  await problems('No problems');
  await until(async () => (await text('#problems')) === 'No problems found.');
  await shot('problems-none');
});

test('HTML, XML, YAML, CSS and JavaScript are checked by the app itself', async () => {
  await open('b.html', '<div>\n<b>x\n</div>\n');
  await problems('1 error');
  await until(async () => (await text('#problems')).includes('This <b> isn\'t closed before </div>'));
  await open('c.xml', '<a>\n  <b>\n</a>\n');
  await problems('1 error');
  await until(async () => /Line 3/.test(await text('#problems')) && !/rendering/.test(await text('#problems')));
  await open('d.yml', 'a: 1\nb: [1, 2\n');
  await problems('1 error');
  await open('e.css', 'a { color red; }\n');
  await until(async () => /error/.test(await text('#st-problems')));
  await open('f.js', 'let x = 1;\nfunction f( {\n');
  await until(async () => /errors?/.test(await text('#st-problems')));
  await open('g.html', '<!doctype html>\n<p>One<p>Two &amp; three\n');
  await problems('No problems');
});

test('code that loads other files is only checked once it is trusted', async (t) => {
  const code = '#include "own.h"\nint main(void) { return own }\n';
  const asks = async () => /only if you know where it came from/.test(await text('#problems'));
  writeFileSync(at('own.h'), 'extern int own;\n');
  await open('own.c', code);
  await problems('Not checked');
  if (/isn't on this computer/.test(await text('#problems'))) { t.skip('no C compiler here'); return; }
  assert.ok(await asks());
  await page.locator('#problems button', { hasText: 'Check this file' }).click();
  await problems('1 error');
  await open('next.c', code);
  await problems('Not checked');
  await page.locator('#problems button', { hasText: 'everything in' }).click();
  await problems('1 error');
  await open('third.c', code);
  await problems('1 error');
  assert.ok(!await asks(), 'the whole folder is trusted');
});

test('only web pages are handed to the browser', async () => {
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openPath = async (file) => { globalThis.opened.push(file); return ''; }; });
  for (const name of ['page.html', 'script.js', 'program.html.exe', 'PAGE.HTM']) await page.evaluate((file) => window.api.openInBrowser(file), at(name));
  assert.deepEqual(await app.evaluate(() => globalThis.opened), [at('page.html'), at('PAGE.HTM')]);
});

test('files with a grammar of their own, and plain text, are left alone', async () => {
  await open('h.tsx', 'const a = <div className="x">hi</div>;\n');
  await until(async () => (await text('#problems')) === '.tsx files aren\'t checked for errors.');
  await page.waitForTimeout(2500); // the editor marks them a while after they open
  assert.equal(await page.locator('.pane:not([hidden]) .squiggly-error').count(), 0);
  assert.equal(await page.locator('#st-problems').isVisible(), false);
  await open('i.txt', 'hello <b>\n');
  await until(async () => (await text('#problems')).includes('.txt files aren\'t checked'));
});

test('F4 goes to the next problem and says what is wrong', async () => {
  await open('j.json', '[1,\n2,\n3 4\n]\n');
  await until(async () => /error/.test(await text('#st-problems')));
  await page.locator('.pane:not([hidden]) .view-lines').first().click();
  await key('Control+Home');
  await key('F4');
  await until(async () => (await text('#st-pos')).startsWith('Line 3'));
  await until(async () => page.locator('.marker-widget').isVisible());
  await key('Escape');
});

test('error checking can be turned off, for everything', async () => {
  await tab('b.html');
  await problems('1 error');
  await pick('Run', 'Check for errors');
  await until(async () => !(await page.locator('#st-problems').isVisible()));
  await until(async () => (await text('#problems')).startsWith('Error checking is off.'));
  await tab('j.json');
  await until(async () => (await page.locator('.pane:not([hidden]) .squiggly-error').count()) === 0);
  await page.locator('#problems button').click(); // Turn it on
  await until(async () => /error/.test(await text('#st-problems')));
  assert.equal((await menu('Run')).find((i) => i.label === 'Check for errors').checked, true);
  await key('Escape');
});

test('a program runs, takes input, and its errors lead to the line', async () => {
  await open('hello.js', 'process.stdout.write("Name? ");\nprocess.stdin.once("data", (d) => {\n  console.log(`Hello ${String(d).trim()}!`);\n  throw new Error("oops");\n});\n');
  await page.locator('.pane:not([hidden]) .view-lines').first().click();
  await key('Control+b');
  await output('Name?');
  assert.equal(await text('#run-state'), 'Running…');
  await page.locator('#run-input').fill('Zoë');
  await page.locator('#run-input').press('Enter');
  await output('Hello Zoë!');
  await ended('Ended with code 1');
  await shot('run');
  assert.match(await text('#output'), /^> node hello\.js\nName\? Zoë\nHello Zoë!\n/);
  assert.equal(await page.locator('#run-input').isVisible(), false);
  await tab('i.txt');
  await page.locator('#output button', { hasText: /:4/ }).first().click();
  await until(async () => (await page.locator('.tab.active .name').textContent()) === 'hello.js' && (await text('#st-pos')).startsWith('Line 4'));
});

test('running saves the file first, and a new tab asks where', async () => {
  await open('k.js', 'console.log("one");\n');
  await page.locator('.pane:not([hidden]) .view-lines').first().click();
  await key('Control+End');
  await page.keyboard.type('console.log("two");');
  await key('Control+b');
  await output('two');
  await ended('Finished in');
  assert.match(readFileSync(at('k.js'), 'utf8'), /two/);
  await key('Control+n');
  await key('Control+b');
  await until(async () => (await text('#st-msg')).includes('no usual way to run plain text files'));
  await key('Control+w');
});

test('a command of your own is remembered for that kind of file', async () => {
  await open('l.js', 'console.log(process.argv.slice(2).join("+"));\n');
  await key('Control+Shift+B');
  await page.locator('#p-input').fill('node {file} one "two three"');
  await key('Enter');
  await output('one+two three');
  await ended('Finished in');
  await quit();
  assert.deepEqual(JSON.parse(readFileSync(at('user/settings.json'), 'utf8')).run, { javascript: 'node {file} one "two three"' });
  page = await launch('--lang=en-US');
  await tab('l.js');
  await key('Control+b');
  await output('one+two three');
  await ended('Finished in');
  await key('Control+Shift+B');
  await page.locator('.p-item', { hasText: 'The usual command' }).click();
  await until(async () => (await text('#output')).trim() === '> node l.js' && (await text('#run-state')).startsWith('Finished'));
});

const FAMILY = `const child = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
console.log('ids', process.pid, child.pid, 'end');
setInterval(() => {}, 1000);
`;
const family = async () => { await output('end'); return (await text('#output')).match(/ids (\d+) (\d+) end/).slice(1).map(Number); };

test('stopping a program ends everything it started', async () => {
  await open('m.js', FAMILY);
  await key('Control+b');
  const ids = await family();
  assert.ok(ids.every(isRunning));
  await page.locator('#panel-close').click();
  await until(async () => (await text('#st-run')) === 'Running m.js');
  await page.locator('#st-run').click();
  await page.locator('#run-stop').click();
  await ended('Stopped after');
  await until(() => !ids.some(isRunning));
});

test('pressing the keys twice runs the file once', async () => {
  await open('o.js', 'console.log("once"); setTimeout(() => {}, 700);\n');
  await key('Control+b'); await key('Control+b'); await key('Control+b');
  await ended('Finished in');
  assert.equal((await text('#output')).trim(), '> node o.js\nonce');
});

test('running again ends the run before it', async () => {
  await tab('m.js');
  await key('Control+b');
  const first = await family();
  await page.waitForTimeout(500);
  await key('Control+b');
  await until(() => !first.some(isRunning));
  await until(async () => { const m = (await text('#output')).match(/ids (\d+)/); return m && Number(m[1]) !== first[0]; });
  assert.equal(await text('#run-state'), 'Running…');
});

test('closing the app ends the program too', async () => {
  const ids = await family();
  assert.ok(ids.every(isRunning));
  await quit();
  await until(() => !ids.some(isRunning));
  page = await launch('--lang=en-US');
  await until(async () => (await app.tabs()).includes('m.js'));
});

test('a flood of output stays usable and keeps the end', async () => {
  await open('n.js', 'let i = 0;\nconst more = () => { while (i < 200000) if (!process.stdout.write(`line ${i++}\\n`)) return process.stdout.once("drain", more); };\nmore();\n');
  await key('Control+b');
  await ended('Finished in');
  await until(async () => (await page.locator('#output > div').last().textContent()) === 'line 199999');
  assert.ok(await page.locator('#output > div').count() <= 5002);
  assert.match(await text('#output'), /^> node n\.js\n19[45],\d{3} earlier lines left out\n/);
  const end = await page.locator('#output').evaluate((n) => n.scrollHeight - n.scrollTop - n.clientHeight);
  assert.ok(end < 5, 'scrolled to the end');
});

test('search and this panel take turns, and Esc closes them', async () => {
  await command('Find in files');
  await until(async () => page.locator('#search').isVisible());
  assert.equal(await page.locator('#panel').isVisible(), false);
  await command('Show output');
  await until(async () => page.locator('#panel').isVisible());
  assert.equal(await page.locator('#search').isVisible(), false);
  await page.locator('#output').click();
  await key('Escape');
  await until(async () => !(await page.locator('#panel').isVisible()));
  assert.ok(existsSync(at('n.js')));
  assert.deepEqual(await app.problems(), []);
});
