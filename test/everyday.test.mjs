// Notes, pictures in the preview, printing and spell check in the real app.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeApp, until } from './harness.mjs';

const app = makeApp();
const { root, launch, quit, stub, key, type, tabs, text, command, shot } = app;
const notes = path.join(root, 'notes');
const trip = path.join(root, 'trip');
let page;

const openFile = async (file) => {
  await stub('showOpenDialog', { filePaths: [file] });
  await key('Control+O');
  await until(async () => (await page.locator('.tab.active').getAttribute('title')) === file);
};
const marked = () => page.locator('.pane:not([hidden]) .misspelled').allTextContents();
const settle = (list) => until(async () => JSON.stringify(await marked()) === JSON.stringify(list));
const menu = () => page.locator('#menu button').allTextContents();

// Stands in for Windows' print window, and keeps what would have been printed as a PDF.
const printed = async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    webContents.print = (options, done) => {
      webContents.printToPDF({ pageSize: 'Letter' }).then((pdf) => { globalThis.printed = { title: options.header, pdf: pdf.toString('base64') }; done(true); });
    };
    globalThis.printed = null;
  });
  await key('Control+Alt+P');
  await until(() => app.evaluate(() => !!globalThis.printed));
  const { title, pdf } = await app.evaluate(() => globalThis.printed);
  const bytes = Buffer.from(pdf, 'base64');
  if (process.env.SHOTS) writeFileSync(path.join(process.env.SHOTS, `print ${title.replace(/[^\w ]/g, '')}.pdf`), bytes);
  return { title, pages: bytes.toString('latin1').match(/\/Type \/Page\b/g).length };
};

before(async () => {
  for (const dir of [notes, path.join(trip, 'img')]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(notes, 'Note 1.md'), '# Garden\n');
  utimesSync(path.join(notes, 'Note 1.md'), 1e9, 1e9);
  writeFileSync(path.join(notes, 'Note 2.md'), '# Groceries\n');
  cpSync('build/icon.png', path.join(trip, 'img', 'my logo.png'));
  writeFileSync(path.join(trip, 'secret.txt'), 'x');
  page = await launch('--lang=en-US');
});
after(app.dispose);

test('Open note lists notes, newest first', async () => {
  await key('Control+Alt+O');
  await until(async () => (await page.locator('.p-item').count()) === 2);
  assert.deepEqual(await page.locator('.p-item .label').allTextContents(), ['Groceries', 'Garden']);
  await shot('open-note');
  await type('gard'); await key('Enter');
  await until(async () => (await tabs()).includes('Garden'));
});

test('the preview shows pictures from this computer, and only pictures', async () => {
  const file = path.join(trip, 'trip.md');
  const logo = path.join(trip, 'img', 'my logo.png');
  writeFileSync(file, `# Trip\n\n![one](img/my%20logo.png)\n\n<img alt="two" src="./img/my logo.png" width="40">\n\n![three](<${logo}>)\n\n![no](secret.txt)\n\n![gone](img/none.png)\n`);
  await openFile(file);
  await key('Control+Shift+M');
  const sizes = () => page.locator('#preview img').evaluateAll((all) => all.map((i) => i.complete && i.naturalWidth));
  await until(async () => (await sizes()).length === 5 && (await sizes()).every((n) => n !== false));
  const [one, two, three, no, gone] = await sizes();
  assert.ok(one > 0 && two === one && three === one, JSON.stringify([one, two, three]));
  assert.deepEqual([no, gone], [0, 0]);
  await shot('pictures');
});

test('a document can only show pictures through the check, and links show where they go', async () => {
  const picture = (name) => `app://picture/?${new URLSearchParams({ src: path.join(trip, 'img', 'my logo.png'), dir: trip, root: '', key: name })}`;
  const file = path.join(trip, 'crafted.md');
  writeFileSync(file, `<svg><image href="${picture('a')}"/><image xlink:href="${picture('b')}"/><filter><feImage href="${picture('c')}"/></filter></svg>\n\n<table background="${picture('d')}"><tr><td background="${picture('e')}">x</td></tr></table>\n\n<video poster="${picture('f')}"></video>\n\n<img src="${picture('g')}">\n\n![own](img/my%20logo.png)\n\n<a href="https://elsewhere.example/" title="https://bank.example/">bank.example</a>\n`);
  await app.evaluate(({ session }) => {
    globalThis.answers = [];
    session.defaultSession.webRequest.onCompleted({ urls: ['app://picture/*'] }, ({ url, statusCode }) => {
      globalThis.answers.push([new URL(url).searchParams.get('key'), statusCode]);
    });
  });
  await openFile(file);
  await until(async () => (await page.locator('#preview img').last().evaluate((i) => i.complete && i.naturalWidth)) > 0);
  await page.waitForTimeout(300);
  const answers = await app.evaluate(({ session }) => {
    session.defaultSession.webRequest.onCompleted(null);
    return globalThis.answers;
  });
  const crafted = answers.filter(([key]) => key?.length === 1);
  assert.ok(crafted.length, 'the crafted addresses were asked for');
  assert.ok(crafted.every(([, status]) => status >= 400), `none is handed out: ${JSON.stringify(crafted)}`);
  assert.equal(await page.locator('#preview img').first().evaluate((i) => i.naturalWidth), 0, 'nor through a plain picture');
  assert.equal(await page.locator('#preview a').getAttribute('title'), 'https://elsewhere.example/');
  await openFile(path.join(trip, 'trip.md'));
});

test('text that is nested too deeply does not stop the preview', async () => {
  const file = path.join(trip, 'deep.md');
  writeFileSync(file, `${'>'.repeat(20000)} a\n`);
  await openFile(file);
  await until(async () => /nested too deeply/.test(await page.locator('#preview').innerText()));
  await openFile(path.join(trip, 'trip.md'));
  await until(async () => /Trip/.test(await page.locator('#preview').innerText()));
});

test('printing uses the preview when it is showing', async () => {
  const { title, pages } = await printed();
  assert.equal(title, 'trip.md');
  assert.ok(pages <= 2);
  assert.equal(await page.locator('#print').innerHTML(), '');
  await key('Control+Shift+M');
});

test('printing text covers every page', async () => {
  const file = path.join(trip, 'long.js');
  writeFileSync(file, Array.from({ length: 200 }, (_, i) => `const line${i + 1} = ${'"wide " + '.repeat(i % 20)}1;`).join('\n'));
  await openFile(file);
  const { title, pages } = await printed();
  assert.equal(title, 'long.js');
  assert.ok(pages >= 4 && pages <= 8, `${pages} pages`);
});

test('a printing problem is reported', async () => {
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.print = (_o, done) => done(false, 'No printers found'); });
  await key('Control+Alt+P');
  await until(async () => /Couldn't print\. No printers found/.test(await page.locator('#st-msg').textContent()));
});

test('misspelled words are underlined and corrected from the right-click menu', async () => {
  const file = path.join(trip, 'letter.txt');
  writeFileSync(file, 'I recieve teh mail.\nSee notez.txt or NASA.\n');
  await openFile(file);
  await settle(['recieve', 'teh']);
  await shot('spelling');
  await page.locator('.misspelled', { hasText: 'teh' }).click({ button: 'right' });
  await until(async () => (await menu())[0] === 'the');
  await shot('spelling-menu');
  await page.locator('#menu button').first().click();
  await until(async () => /I recieve the mail/.test(await text()));
  await settle(['recieve']);
  await key('Control+Z');
  await until(async () => /I recieve teh mail/.test(await text()));
});

test('F7 goes from one mistake to the next', async () => {
  await key('Control+Home'); await key('F7');
  await until(async () => (await menu()).includes('receive'));
  await key('Escape'); await key('F7');
  await until(async () => (await menu()).includes('the'));
  await key('Escape'); await key('F7'); // starts again at the top
  await until(async () => (await menu()).includes('receive'));
  await key('Enter');
  await until(async () => /I (receive|relieve) teh mail/.test(await text()));
});

test('words can be added to the dictionary and taken out again', async () => {
  await settle(['teh']);
  await key('Control+Home'); await key('F7');
  await page.locator('#menu button', { hasText: 'Add “teh”' }).click();
  await settle([]);
  await key('Control+S');
  await quit(); page = await launch('--lang=en-US');
  await until(async () => /teh mail/.test(await text()));
  await page.waitForTimeout(800);
  assert.deepEqual(await marked(), []);
  await command('Preferences: Spelling'); await type('Remove teh'); await key('Enter');
  await settle(['teh']);
});

test('UK spelling, and turning it off', async () => {
  await key('Control+End'); await type('The colour is nice');
  await settle(['teh', 'colour']);
  await command('Preferences: Spelling'); await type('English (UK)'); await key('Enter');
  await settle(['teh']);
  await command('Tools: Check spelling');
  await settle([]);
  await until(() => JSON.parse(readFileSync(path.join(root, 'user', 'settings.json'), 'utf8')).spelling === false);
  await command('Tools: Check spelling');
  await settle(['teh']);
});

test('code is not spell checked, and a word being typed is left alone', async () => {
  await openFile(path.join(trip, 'long.js'));
  await page.waitForTimeout(600);
  assert.deepEqual(await marked(), []);
  await key('Control+N'); await page.waitForTimeout(150); await type('hello wrold');
  await page.waitForTimeout(700);
  assert.deepEqual(await marked(), []);
  await settle(['wrold']);
});

test('no errors in the window', async () => assert.deepEqual(await app.problems(), []));
