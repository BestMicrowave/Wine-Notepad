// Situations where text could be lost or a file damaged.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import iconv from 'iconv-lite';
import { mac, makeApp, until } from './harness.mjs';

const app = makeApp();
const { root, launch, start, quit, stub, key, type, tabs, text, command, answer } = app;
const proj = path.join(root, 'proj');
const file = (...p) => path.join(proj, ...p);
const active = () => page.locator('.tab.active .name').textContent();
const dirty = async () => (await page.locator('.tab.active.dirty').count()) === 1;
const read = (f) => readFileSync(f, 'utf8');
let page;
// These use named pipes and Linux folder settings.
const linux = { skip: process.platform === 'linux' ? false : 'needs Linux' };

const openFile = async (f) => {
  await stub('showOpenDialog', { filePaths: [f] });
  await key('Control+O');
  await until(async () => (await active()) === path.basename(f));
  await page.waitForTimeout(150);
};

before(async () => { mkdirSync(proj); page = await launch(); });
after(app.dispose);

test('saving over a file with unsaved edits in another tab asks, and keeps that text', async () => {
  writeFileSync(file('a.txt'), 'original');
  await openFile(file('a.txt')); await type('EDITED ');
  await key('Control+N'); await page.waitForTimeout(150); await type('newcomer');
  await stub('showSaveDialog', { filePath: file('a.txt') });
  await key('Control+S'); await answer('Cancel');
  assert.equal(read(file('a.txt')), 'original');
  await until(async () => (await tabs()).includes('a.txt'));
  await key('Control+S'); await answer('Replace it');
  await until(() => read(file('a.txt')) === 'newcomer');
  await until(async () => (await page.locator('.tab.dirty').count()) === 0); // the file changes first, then the tab closes
  await key('Control+Shift+T');
  await until(async () => /EDITED original/.test(await text()));
  await key('Control+W'); await answer("Don't save");
});

test('bytes that are not text are never changed without asking', async () => {
  const bytes = Buffer.concat([Buffer.from('Ángel\n'), Buffer.from([0xff, 0x81])]);
  writeFileSync(file('odd.txt'), bytes);
  await openFile(file('odd.txt'));
  await until(() => page.locator('#notice').isVisible());
  await type('x'); await key('Control+S'); await answer('Cancel');
  assert.ok(readFileSync(file('odd.txt')).equals(bytes));
  await until(() => dirty());
  await key('Control+Z'); await key('Control+W');
  if (await page.locator('#ask').isVisible()) await answer("Don't save");
});

test('half an emoji is reported, not silently dropped', async () => {
  writeFileSync(file('emoji.txt'), '😀 hi');
  await openFile(file('emoji.txt'));
  await key('Control+Shift+F'); await page.fill('#s-query', '^.'); await page.click('#s-regex'); await page.fill('#s-replace', '');
  await page.click('#s-replace-go'); await answer('Replace');
  await until(async () => /^Replaced/.test(await page.locator('#s-status').textContent()));
  await page.click('#s-regex'); await key('Escape');
  await until(dirty);
  await key('Control+S'); await answer('Cancel');
  assert.equal(read(file('emoji.txt')), '😀 hi');
  await until(() => dirty());
  await key('Control+S'); await answer('Replace it with');
  await until(() => read(file('emoji.txt')) === '\ufffd hi');
  await key('Control+W');
});

test('a file that vanishes and returns unchanged is still clean', async () => {
  writeFileSync(file('drive.txt'), 'steady');
  await openFile(file('drive.txt'));
  renameSync(file('drive.txt'), file('away'));
  await until(async () => (await page.locator('.tab.active.missing').count()) === 1);
  renameSync(file('away'), file('drive.txt'));
  await until(async () => (await page.locator('.tab.active.missing').count()) === 0);
  await until(async () => await dirty() === false);
  await until(async () => await page.locator('#notice').isVisible() === false);
  writeFileSync(file('drive.txt'), 'moved on');
  await until(async () => /moved on/.test(await text()));
});

test('typing during a reload is kept', linux, async () => {
  // A named pipe holds the read open for as long as the test needs.
  rmSync(file('drive.txt'));
  execFileSync('mkfifo', [file('drive.txt')]);
  await until(async () => !(await page.locator('.tab.active.missing').count()));
  await page.waitForTimeout(3000);
  await key('Control+Home'); await type('typed meanwhile ');
  writeFileSync(file('drive.txt'), 'from outside');
  await until(() => page.locator('#notice').isVisible());
  await until(async () => /typed meanwhile moved on/.test(await text()));
  rmSync(file('drive.txt')); writeFileSync(file('drive.txt'), 'x');
  await key('Control+W'); await answer("Don't save");
});

test('a chosen encoding survives changes from outside and a restart', async () => {
  writeFileSync(file('jp.txt'), iconv.encode('日本語\n', 'shiftjis'));
  await openFile(file('jp.txt'));
  await page.click('#st-enc'); await type('Reopen as Japanese'); await key('Enter');
  await until(async () => /日本語/.test(await text()));
  writeFileSync(file('jp.txt'), iconv.encode('日本語\n追加\n', 'shiftjis'));
  await until(async () => /追加/.test(await text()));
  await quit(); page = await launch();
  await until(async () => /追加/.test(await text()));
  await until(async () => /Shift JIS/.test(await page.locator('#st-enc').textContent()));
  await key('Control+W');
});

test('a conflict is remembered across restarts', async () => {
  writeFileSync(file('c.txt'), 'one');
  await openFile(file('c.txt')); await type('mine ');
  writeFileSync(file('c.txt'), 'two');
  await until(() => page.locator('#notice').isVisible());
  for (let i = 0; i < 2; i++) {
    await quit(); page = await launch();
    await until(() => page.locator('#notice').isVisible());
  }
  assert.equal(read(file('c.txt')), 'two');
  await page.locator('#notice button', { hasText: 'Load that version' }).click();
  await until(async () => /^two/.test(await text()));
  await key('Control+W');
});

test('two notes started at the same moment are two files', async () => {
  const notes = path.join(root, 'notes');
  const own = (name) => path.join(notes, name);
  await page.evaluate(() => { for (let i = 0; i < 2; i++) dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true, altKey: true })); });
  await until(async () => (await tabs()).filter((t) => t === 'New note').length === 2);
  await page.locator('.tab', { hasText: 'New note' }).first().click(); await type('milk');
  await page.locator('.tab', { hasText: 'New note' }).click(); await type('eggs');
  const saved = () => (existsSync(notes) ? readdirSync(notes).map((name) => read(own(name))).sort().join() : '');
  await until(() => saved() === 'eggs,milk');
  await key('Control+W'); await key('Control+W');
});

test('unsaved text comes back even if the list of tabs is damaged', async () => {
  await key('Control+N'); await type('precious words');
  await quit();
  writeFileSync(path.join(root, 'user', 'session.json'), '\0'.repeat(200)); // what a power cut can leave
  page = await launch();
  await page.locator('.tab', { hasText: 'precious words' }).click(); // the order of the tabs is lost
  await until(async () => /precious words/.test(await text()));
  await key('Control+W'); await answer("Don't save");
  await quit(); page = await launch(); // and stays gone once closed
  assert.ok(!(await tabs()).includes('precious words'));
});

test('asking twice to close a tab asks about it once', async () => {
  const before = (await tabs()).length;
  await key('Control+N'); await type('once');
  await page.evaluate(() => { const tab = document.querySelector('.tab.active .close'); tab.click(); tab.click(); });
  await answer("Don't save");
  await until(async () => (await tabs()).length === before);
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#ask').isVisible(), false);
});

test('Save starts in Documents, then in the folder used last, and never in the app\'s own', async () => {
  const saved = path.join(root, 'saved'); mkdirSync(saved);
  // Presses Save as and cancels, or picks a file, and returns where the window started.
  const saveAs = async (pick) => {
    await app.evaluate(({ dialog }, filePath) => {
      globalThis.startedAt = null;
      dialog.showSaveDialog = async (_, options) => { globalThis.startedAt = options.defaultPath; return { filePath }; };
    }, pick);
    await key('Control+Shift+S');
    await until(() => app.evaluate(() => !!globalThis.startedAt));
    return app.evaluate(() => globalThis.startedAt);
  };
  const [documents, own] = await app.evaluate(({ app: a }) => [a.getPath('documents'), process.execPath]);
  const licence = ['LICENSE', 'LICENSE.electron.txt'].map((f) => path.join(path.dirname(own), f)).find(existsSync);
  const lastFolder = () => JSON.parse(readFileSync(path.join(root, 'user', 'settings.json'), 'utf8')).lastFolder;

  writeFileSync(file('here.txt'), 'here');
  await openFile(file('here.txt'));
  assert.equal(await saveAs(''), file('here.txt'));
  await key('Control+W');
  await openFile(licence); // even after opening something there
  await until(() => lastFolder() === path.dirname(own)); await key('Control+W');
  await key('Control+N'); await type('plan');
  assert.equal(await saveAs(path.join(saved, 'plan.txt')), path.join(documents, 'plan.txt'));
  await until(() => lastFolder() === saved);
  await key('Control+N'); await type('second');
  assert.equal(await saveAs(''), path.join(saved, 'second.txt'));
  await key('Control+W'); await answer("Don't save");
  await until(async () => (await active()) === 'plan.txt'); await key('Control+W');
});

test('searching a folder counts every file, every time', async () => {
  const many = path.join(root, 'many'); mkdirSync(many);
  for (let i = 0; i < 5; i++) writeFileSync(path.join(many, `${i}.txt`), 'needle');
  await stub('showOpenDialog', { filePaths: [many] }); await key('Control+Shift+O');
  await until(() => page.locator('#tree .row', { hasText: '4.txt' }).isVisible());
  await key('Control+Shift+F'); await page.fill('#s-query', 'needle');
  for (let i = 0; i < 20; i++) {
    await page.evaluate(() => { document.getElementById('s-status').textContent = 'Searching…'; });
    await key('Enter');
    await until(async () => await page.locator('#s-status').textContent() !== 'Searching…');
    assert.equal(await page.locator('#s-status').textContent(), '5 matches in 5 files');
  }
  await key('Escape');
});

test('replacing in a folder leaves other tabs alone', async () => {
  writeFileSync(path.join(root, 'outside.txt'), 'name');
  writeFileSync(file('inside.txt'), 'name');
  await openFile(path.join(root, 'outside.txt'));
  await stub('showOpenDialog', { filePaths: [proj] }); await key('Control+Shift+O');
  await until(() => page.locator('#tree .row', { hasText: 'inside.txt' }).isVisible());
  await key('Control+Shift+F');
  await until(async () => await page.locator('#s-scope').textContent() === 'In proj');
  await page.fill('#s-query', 'name'); await page.fill('#s-replace', 'title');
  await page.click('#s-replace-go'); await answer('Replace');
  await until(() => read(file('inside.txt')) === 'title');
  await key('Escape');
  await until(async () => /^name/.test(await text()));
  await key('Control+Shift+F'); await page.click('#s-scope'); await page.fill('#s-query', 'name'); await key('Enter');
  await until(async () => (await page.locator('.hit-file').allTextContents()).join().includes('outside.txt'));
  await page.click('#s-scope'); await key('Escape');
});

test('sorting keeps the final line break at the end', async () => {
  writeFileSync(file('sort.txt'), 'b\na\n');
  await openFile(file('sort.txt')); await key('F9'); await key('Control+S');
  await until(() => read(file('sort.txt')) === 'a\nb\n');
});

test('Alt codes on the number pad do not switch tabs', { skip: mac && 'a Mac has no Alt codes' }, async () => {
  const was = await active();
  await page.keyboard.down('Alt'); for (const n of [1, 2, 3]) await key(`Numpad${n}`); await page.keyboard.up('Alt');
  assert.equal(await active(), was);
  await until(async () => await page.locator('#menu').isVisible() === false);
});

test('closing tabs while Ctrl is held after Ctrl+Tab leaves Go to file working', { skip: mac && 'tabs close with Command there' }, async () => {
  await page.keyboard.down('Control');
  await key('Tab');
  while ((await tabs()).length) { await key('w'); await page.waitForTimeout(150); if (await page.locator('#ask').isVisible()) await answer("Don't save"); }
  await page.keyboard.up('Control');
  await key('Control+P'); await type('inside'); await page.waitForTimeout(300); await key('Enter');
  await until(async () => (await active()) === 'inside.txt');
});

test('a late file list never replaces the command palette', async () => {
  await key('Control+P'); await key('Escape'); await key('Control+Shift+P'); await page.waitForTimeout(600);
  assert.match(await page.locator('.p-item .label').first().textContent(), /^File: /);
  await key('Escape');
  await command('File: Close folder');
});

test('closing while the last session is still loading keeps every tab', linux, async () => {
  await key('Control+N'); await page.waitForTimeout(150); await type('precious');
  await quit();
  const state = path.join(root, 'user', 'session.json');
  const session = JSON.parse(read(state));
  execFileSync('mkfifo', [file('slow.txt')]);
  session.tabs.unshift({ id: 'slow', path: file('slow.txt'), mtime: 1, views: [null, null], marks: [] });
  writeFileSync(state, JSON.stringify(session));
  await start({ wait: false });
  await app.page.waitForTimeout(1200);
  assert.equal(await app.page.locator('body[data-ready]').count(), 0);
  const closing = quit();
  await new Promise((r) => setTimeout(r, 1500));
  const kept = JSON.parse(read(state)).tabs;
  writeFileSync(file('slow.txt'), ''); // lets the read finish
  await closing;
  assert.equal(kept.length, session.tabs.length);
  rmSync(file('slow.txt'));
  page = await launch();
  assert.ok((await tabs()).includes('precious'));
  await quit();
});

for (const [name, others] of [['Sublime Notepad', []], ['Wine', ['Sublime Notepad']]]) {
  test(`tabs, settings and notes come over from ${name}`, linux, async () => {
    const home = path.join(root, `home ${name}`);
    const config = path.join(home, '.config');
    const old = path.join(config, name);
    const oldNotes = path.join(home, 'Documents', name);
    mkdirSync(path.join(old, 'backups'), { recursive: true });
    mkdirSync(oldNotes, { recursive: true });
    writeFileSync(path.join(config, 'user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
    writeFileSync(path.join(oldNotes, 'Note 1.md'), '# Garden\n');
    writeFileSync(path.join(old, 'backups', 'u1.txt'), 'unsaved thought');
    writeFileSync(path.join(old, 'settings.json'), '{"theme":"Paper"}');
    writeFileSync(path.join(old, 'session.json'), JSON.stringify({
      tabs: [
        { id: 'u1', path: null, backup: true, encoding: 'utf8', mtime: 0, views: [null, null], eol: 'LF', marks: [] },
        { id: 'n1', path: path.join(oldNotes, 'Note 1.md'), backup: false, encoding: 'utf8', mtime: 5, views: [null, null], eol: 'LF', marks: [] },
      ],
      shown: ['u1', null], pane: 0, split: false, folder: null, expanded: [], recent: [], previewOn: false,
    }));
    for (const older of others) {
      mkdirSync(path.join(config, older));
      writeFileSync(path.join(config, older, 'session.json'), '{"tabs":[]}');
    }
    page = await start({ ownProfile: true, env: { HOME: home, XDG_CONFIG_HOME: config } });
    assert.deepEqual(await tabs(), ['unsaved thought', 'Garden']);
    assert.equal(read(path.join(home, 'Documents', 'Wine Notepad', 'Note 1.md')), '# Garden\n');
    assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), 'light');
    assert.equal(await page.title(), 'unsaved thought - Wine Notepad');
    await quit();
  });
}

test('no errors in the window', async () => assert.deepEqual(await app.problems(), []));
