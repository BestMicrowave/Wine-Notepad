import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegex, globFilter, mayMatch, replaceText, searchText } from '../src/shared/text-search.js';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import nspell from 'nspell';
import { findBytes, readBytes } from '../src/main/bytes.js';
import { checkCode, columnOf, readBash, readC, readGo, readLua, readPhp, readPowerShell, readRuby, readRuff } from '../src/main/checkers.js';
import { decode, detect, encode, isBinary, isLossless } from '../src/main/encoding.js';
import { readText, renamePath, replaceBytes, retry, writeText } from '../src/main/files.js';
import { makeHistory } from '../src/main/history.js';
import { newNotePath } from '../src/main/notes.js';
import { picturePath } from '../src/main/pictures.js';
import { loadsFiles } from '../src/shared/outside.js';
import { findProgram, programEnv } from '../src/main/programs.js';
import { makeQueue } from '../src/main/queue.js';
import { makeRunner } from '../src/main/runner.js';
import { readAdded, wholeCharacters } from '../src/main/tail.js';
import { keyName } from '../src/renderer/keys.js';
import { forMac, inSymbols } from '../src/renderer/mac-keys.js';
import { hexText, kindOf, needlesFor, parseBytes, parsePosition, plainText } from '../src/shared/bytes.js';
import { EXTRA_WORDS } from '../src/shared/extra-words.js';
import { checkHtml } from '../src/shared/markup.js';
import { makeConsole, placesIn } from '../src/shared/output.js';
import { makePaths } from '../src/shared/paths.js';
import { fillIn, programOf, runKey, usualFor } from '../src/shared/run-commands.js';
import { codeBlocks, makeSpeller, wordsIn } from '../src/shared/spelling.js';
import { countWords, fromBase64, inCommon, lineTools, mapLines, toBase64 } from '../src/shared/text-tools.js';

const o = (query, x = {}) => ({ query, regex: false, caseSensitive: false, wholeWord: false, ...x });

test('search reports line, column and preview', () => {
  const [a, b] = searchText('one\r\ntwo One\nx', buildRegex(o('one')));
  assert.deepEqual([a.line, a.column, b.line, b.column], [1, 1, 2, 5]);
  assert.equal(b.preview.slice(b.at, b.at + b.length), 'One');
});
test('literal search escapes special characters', () => {
  assert.equal(searchText('a.b axb $1', buildRegex(o('a.b'))).length, 1);
  assert.equal(searchText('a-b (c)', buildRegex(o('a-b (c)', { wholeWord: false }))).length, 1);
  assert.equal(searchText('a-b x', buildRegex(o('a-b', { wholeWord: true }))).length, 1);
});
test('whole word handles accents', () => {
  assert.equal(searchText('café caf', buildRegex(o('caf', { wholeWord: true }))).length, 1);
});
test('patterns matching nothing end', () => assert.equal(searchText('abc', buildRegex(o('x*', { regex: true }))).length, 0));
test('replace keeps mixed line endings and literal dollars', () => {
  assert.deepEqual(replaceText('a\r\na\nb', buildRegex(o('a')), '$1', false), { text: '$1\r\n$1\nb', count: 2 });
});
test('replace fills in groups', () => {
  const r = replaceText('john smith', buildRegex(o('(\\w+) (\\w+)', { regex: true })), '$2, $1 $$ $&', true);
  assert.equal(r.text, 'smith, john $ john smith');
});
test('file filters', () => {
  const f = globFilter('*.js, src/**/*.md');
  assert.deepEqual(['a/b.js', 'b.jsx', 'src\\x\\y.md', 'y.md'].map(f), [true, false, true, false]);
});
test('encodings survive a round trip', () => {
  for (const id of ['utf8', 'utf8bom', 'utf16le', 'utf16be', 'windows1252']) {
    const buf = encode('héllo\r\nwörld', id);
    assert.equal(detect(buf), id);
    assert.equal(decode(buf, id), 'héllo\r\nwörld');
    assert.equal(isBinary(buf), false);
  }
  assert.equal(isBinary(Buffer.from([1, 0, 2])), true);
});
test('replacement groups follow String.replace', () => {
  for (const [text, pattern, by] of [['size=12', '(size=)\\d+', '$10'], ['ab', '(a)(b)?(z)?', '[$2$1$3]$4'], ['k=v', '(?<k>\\w)=(?<v>\\w)', '$<v>=$<k>'], ['a', 'a', '$1$0$$']]) {
    const re = buildRegex(o(pattern, { regex: true }));
    assert.equal(replaceText(text, re, by, true).text, text.replace(re, by), by);
  }
});
test('damaged text is noticed', () => {
  assert.equal(isLossless(Buffer.from([0x41, 0x81]), 'windows1252'), false);
  assert.equal(isLossless(Buffer.from('é', 'latin1'), 'windows1252'), true);
  assert.equal(isLossless(Buffer.from('hi', 'utf16le'), 'utf16le'), true); // no byte order mark
});
test('an old encoding is only assumed when the bytes need one', () => {
  assert.equal(detect(encode('日本', 'shiftjis'), 'shiftjis'), 'shiftjis');
  assert.equal(detect(Buffer.from('日本'), 'shiftjis'), 'utf8');
});
test('a failed save puts the old contents back', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wine-unit-'));
  const file = path.join(dir, 'f.txt');
  writeFileSync(file, 'the original contents');
  let writes = 0;
  const failing = async (...args) => {
    const handle = await open(...args);
    return {
      write: (buf, at, length, to) => {
        writes++;
        if (writes === 2) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        return handle.write(buf, at, writes === 1 ? 4 : length, to); // the first write is cut short
      },
      truncate: (n) => handle.truncate(n), sync: () => handle.sync(), close: () => handle.close(),
    };
  };
  await assert.rejects(replaceBytes(file, Buffer.from('a much longer replacement text'), failing), { code: 'ENOSPC' });
  assert.equal(readFileSync(file, 'utf8'), 'the original contents');
  await replaceBytes(file, Buffer.from('short'));
  assert.equal(readFileSync(file, 'utf8'), 'short');
  rmSync(dir, { recursive: true });
});
test('a save never takes another program\'s version for its own', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'save-'));
  const file = path.join(dir, 'f.txt');
  writeFileSync(file, 'before');
  assert.equal((await writeText(file, 'mine', 'utf8')).mtime, statSync(file).mtimeMs);
  // The other program writes just as this save ends.
  const interrupted = async (...args) => {
    const handle = await open(...args);
    const close = handle.close.bind(handle);
    handle.close = async () => { await close(); writeFileSync(file, 'theirs'); };
    return handle;
  };
  assert.notEqual((await writeText(file, 'mine again', 'utf8', interrupted)).mtime, statSync(file).mtimeMs);
  assert.equal(readFileSync(file, 'utf8'), 'theirs');
  rmSync(dir, { recursive: true });
});
test('renaming never replaces another file', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rename-'));
  const at = (name) => path.join(dir, name);
  writeFileSync(at('a.txt'), 'a'); writeFileSync(at('b.txt'), 'b');
  await assert.rejects(renamePath(at('a.txt'), at('b.txt')), { code: 'EEXIST' });
  await renamePath(at('a.txt'), at('A.txt'));
  assert.deepEqual(readdirSync(dir).sort(), ['A.txt', 'b.txt']);
  if (!existsSync(at('B.txt'))) { // where B.txt can be another file than b.txt
    writeFileSync(at('B.txt'), 'other');
    await assert.rejects(renamePath(at('b.txt'), at('B.txt')), { code: 'EEXIST' });
    assert.equal(readFileSync(at('B.txt'), 'utf8'), 'other');
  }
  rmSync(dir, { recursive: true });
});
test('a file held by another program for a moment is tried again', async () => {
  let tries = 0;
  const held = (code, times) => async () => { if (++tries <= times) throw Object.assign(new Error(code), { code }); return 'done'; };
  assert.equal(await retry(held('EPERM', 2), [1, 1, 1]), 'done');
  tries = 0; await assert.rejects(retry(held('EPERM', 9), [1, 1, 1]), { code: 'EPERM' }); assert.equal(tries, 4);
  tries = 0; await assert.rejects(retry(held('ENOSPC', 9), [1, 1, 1]), { code: 'ENOSPC' }); assert.equal(tries, 1);
});
test('writes to one file keep their order, also after one fails', async () => {
  const queue = makeQueue();
  const done = [];
  const slow = (name, ms) => () => new Promise((r) => { setTimeout(() => { done.push(name); r(name); }, ms); });
  const failing = queue.run('a', () => Promise.reject(new Error('full')));
  queue.run('a', slow('first', 30)); const last = queue.run('a', slow('second', 1)); queue.run('b', slow('other', 1));
  await assert.rejects(failing, /full/);
  assert.equal(await last, 'second');
  assert.deepEqual(done, ['other', 'first', 'second']);
  assert.deepEqual(await queue.settled(), []);
});
test('notes started in the same second get names of their own', () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  const names = [1, 2, 3].map(() => path.basename(newNotePath(path.join(tmpdir(), 'no-notes'), now)));
  assert.deepEqual(names, ['Note 2026-01-02 030405.md', 'Note 2026-01-02 030405 (2).md', 'Note 2026-01-02 030405 (3).md']);
});
test('the quick look before a search never rules out a match', () => {
  const texts = ['one\r\ntwo\nthree', 'One', 'café', '', 'a.b', 'end\n'];
  const searches = [o('ONE'), o('one', { caseSensitive: true }), o('two', { wholeWord: true }), o('caf', { wholeWord: true }), o('a.b'), o('^t', { regex: true }), o('e$', { regex: true })];
  for (const options of searches) {
    const re = buildRegex(options);
    for (const text of texts) if (searchText(text, re).length) assert.ok(mayMatch(text, re, options), `${options.query} in ${text}`);
  }
  assert.equal(mayMatch('one two', buildRegex(o('three')), o('three')), false);
});
test('paths, including a whole drive', () => {
  const p = makePaths(true);
  assert.equal(p.join('D:\\', 'new.txt'), 'D:\\new.txt');
  assert.equal(p.join('D:\\a', 'new.txt'), 'D:\\a\\new.txt');
  assert.equal(p.relative('D:\\', 'D:\\foo.txt'), 'foo.txt');
  assert.equal(p.relative('D:\\a', 'D:\\a\\b\\foo.txt'), 'b\\foo.txt');
  assert.deepEqual([p.within('d:\\foo.txt', 'D:\\'), p.within('D:\\ab\\c', 'D:\\a'), p.within('D:\\A\\c', 'D:\\a')], [true, false, true]);
  assert.equal(p.pathKey('D:\\A.txt'), p.pathKey('d:\\a.TXT'));
  assert.notEqual(makePaths(false).pathKey('/A.txt'), makePaths(false).pathKey('/a.txt'));
  assert.deepEqual([p.baseName('D:\\a\\b.txt'), p.dirName('D:\\a\\b.txt')], ['b.txt', 'D:\\a']);
});
test('line tools', () => {
  assert.equal(mapLines('b\r\na\r\n', lineTools.sortUp), 'a\nb\n');
  assert.equal(mapLines('b10\nb2', lineTools.sortDown), 'b10\nb2');
  assert.equal(mapLines('a\n\nb\n\n', lineTools.dropEmpty), 'a\nb\n');
  assert.equal(mapLines('a\n\na\n\n', lineTools.unique), 'a\n\n');
  assert.equal(mapLines('\n', lineTools.dropEmpty), '');
  assert.equal(fromBase64(toBase64('héllo 😀')), 'héllo 😀');
  assert.deepEqual(['', ' \n', 'one', ' one  two\nthree\u00a0four '].map(countWords), [0, 0, 1, 4]);
  assert.deepEqual([inCommon('abcd', 'abXd'), inCommon('aa', 'aaa'), inCommon('', 'a'), inCommon('ab', 'ab')],
    [{ start: 2, end: 1 }, { start: 2, end: 0 }, { start: 0, end: 0 }, { start: 2, end: 0 }]);
});
test('shortcuts on different keyboards', () => {
  const press = (key, code, mods = '') => keyName({ key, code, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: false, getModifierState: () => false });
  assert.equal(press('-', 'Slash', 'c'), 'Ctrl+-'); // German
  assert.equal(press('-', 'Digit6', 'c'), 'Ctrl+-'); // French
  assert.equal(press('/', 'Slash', 'c'), 'Ctrl+/');
  assert.equal(press('?', 'Slash', 'cs'), 'Ctrl+Shift+/');
  assert.equal(press('=', 'Equal', 'c'), 'Ctrl+=');
  assert.equal(press('+', 'NumpadAdd', 'c'), 'Ctrl+=');
  assert.equal(press('@', 'Digit2', 'as'), 'Alt+Shift+2');
  assert.equal(press('2', 'Digit2', 'a'), 'Alt+2');
  assert.equal(press('2', 'Numpad2', 'a'), null);
  assert.equal(press('ArrowUp', 'ArrowUp', 'cs'), 'Ctrl+Shift+Up');
  assert.equal(press('F2', 'F2', 'c'), 'Ctrl+F2');
});

test('shortcuts on a Mac', () => {
  const press = (key, code, mods = '') => keyName({ key, code, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: mods.includes('m'), getModifierState: () => false }, true);
  assert.equal(press('s', 'KeyS', 'm'), 'Cmd+S');
  assert.equal(press('q', 'KeyQ', 'c'), 'Ctrl+Q');
  assert.equal(press('Dead', 'KeyN', 'ma'), 'Cmd+Alt+N'); // Option+N waits for a letter to put ˜ on
  assert.equal(press('÷', 'Slash', 'ma'), 'Cmd+Alt+/');
  assert.equal(press('™', 'Digit2', 'ma'), 'Cmd+Alt+2');
  assert.equal(press('ы', 'KeyS', 'm'), 'Cmd+S'); // Russian
  assert.equal(press('ArrowUp', 'ArrowUp', 'cm'), 'Ctrl+Cmd+Up');
  const keys = (group, title, own, hint) => { const c = forMac({ group, title, keys: own, hint }); return c.hint || c.keys; };
  assert.deepEqual(keys('File', 'Save', 'Ctrl+S'), ['Cmd+S']);
  assert.deepEqual(keys('View', 'Sidebar', 'Ctrl+K Ctrl+B'), ['Cmd+K Cmd+B']);
  assert.deepEqual(keys('Go', 'Tab 3', 'Alt+3'), ['Cmd+3']);
  assert.deepEqual(keys('View', 'Larger text', ['Ctrl+=', 'Ctrl+Shift+=']), ['Cmd+=', 'Cmd+Shift+=']);
  assert.equal(keys('Edit', 'Redo', null, 'Ctrl+Y'), 'Cmd+Shift+Z');
  assert.equal(keys('Edit', 'Copy', null, 'Ctrl+C'), 'Cmd+C');
  assert.equal(keys('File', 'Close folder', null), null);
  assert.equal(inSymbols('Ctrl+Cmd+Alt+Shift+Up'), '⌃⌥⇧⌘↑');
  assert.equal(inSymbols('Cmd+K Cmd+B'), '⌘K ⌘B');
});

const spelled = (line, markdown) => wordsIn(line, markdown).map((w) => w.word);

test('spell check picks out prose and leaves the rest', () => {
  assert.deepEqual(spelled("Don't tell James's mum and/or dad"), ["Don't", 'tell', "James's", 'mum', 'and', 'or', 'dad']);
  assert.deepEqual(spelled('See https://exmaple.com/abc or mail me@exmaple.com now'), ['See', 'or', 'mail', 'now']);
  assert.deepEqual(spelled('Edit C:\\Usrs\\me and ./srcs/main and notez.txt here'), ['Edit', 'and', 'and', 'here']);
  assert.deepEqual(spelled('NASA iPhone foo_barr abc123 Wi-Fi x'), []);
  assert.deepEqual(spelled('привет wrld 你好'), ['wrld']);
  assert.deepEqual(wordsIn('a teh cat'), [{ word: 'teh', at: 2 }, { word: 'cat', at: 6 }]);
});

test('spell check skips code and links in Markdown', () => {
  assert.deepEqual(spelled('Run `npm instal` or [the gide](htp//x yz) <br clas="x"> &nbsp; end', true), ['Run', 'or', 'the', 'gide', 'end']);
  const inCode = codeBlocks();
  assert.deepEqual(['hi', '```js', 'cosnt x', '~~~', '```', 'bye', '~~~~', '```', '~~~', '~~~~~', 'end'].map(inCode),
    [false, true, true, true, true, false, true, true, true, true, false]);
});

test('spelling and suggestions', () => {
  for (const [name, right, wrong] of [['dictionary-en', 'color', 'colour'], ['dictionary-en-gb', 'colour', 'color']]) {
    const read = (ext) => readFileSync(path.join('node_modules', name, `index.${ext}`), 'utf8');
    const { isRight, suggest } = makeSpeller(nspell(read('aff'), read('dic')), EXTRA_WORDS);
    for (const w of [right, 'Don’t', 'café', 'website’s', 'todo', 'YouTube', 'Tuesday']) assert.ok(isRight(w), w);
    for (const w of [wrong, 'teh', 'recieve', 'definately']) assert.ok(!isRight(w), w);
    assert.equal(suggest('teh')[0], 'the');
    assert.equal(suggest('wierd')[0], 'weird');
    assert.ok(suggest('dont').includes("don't"));
    assert.ok(suggest('recieve').includes('receive'));
  }
});

test('pictures in Markdown', () => {
  const win = (src, dir = 'C:\\docs\\trip', root = '') => picturePath(src, dir, root, path.win32);
  assert.equal(win('img/a.png'), 'C:\\docs\\trip\\img\\a.png');
  assert.equal(win('../my%20photo.JPG?raw=true'), 'C:\\docs\\my photo.JPG');
  assert.equal(win('D:%5Cpics%5Ca.png'), 'D:\\pics\\a.png');
  assert.equal(win('file:///D:/pics/a%20b.png'), 'D:\\pics\\a b.png');
  assert.equal(win('/img/a.png', 'C:\\proj\\docs', 'C:\\proj'), 'C:\\proj\\img\\a.png');
  assert.equal(win('a.png', ''), null);
  assert.equal(win('secrets.txt'), null);
  assert.equal(win('100%.png'), null);
  // Other computers are off limits, unless the document came from there.
  for (const src of ['\\\\evil\\share\\a.png', '//evil/share/a.png', '%5C%5Cevil%5Cshare%5Ca.png', 'file://evil/share/a.png', '\\\\?\\UNC\\evil\\share\\a.png']) assert.equal(win(src), null, src);
  assert.equal(win('a.png', '\\\\nas\\home\\notes'), '\\\\nas\\home\\notes\\a.png');
  assert.equal(win('\\\\evil\\share\\a.png', '\\\\nas\\home\\notes'), null);
});

test('history keeps every save, but thins out what a file saves by itself', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'history-'));
  try {
    const history = makeHistory(path.join(root, 'kept'), { ignoreCase: true });
    const file = path.join(root, 'A.txt');
    const texts = async () => Promise.all((await history.list(file)).map(async (v) => (await history.read(file, v.time)).text));
    const minute = 60000;
    await history.keep(file, [{ text: 'by hand', time: 0 }], 'utf8');
    await history.keep(file, [{ text: 'by hand', time: 1, found: true }, { text: 'by hand 2', time: minute }], 'utf8');
    assert.deepEqual(await texts(), ['by hand 2', 'by hand']);
    let text = 'by hand 2';
    for (let i = 1; i <= 60; i++) {
      const before = text;
      text += ` ${i}`;
      await history.keep(file, [{ text: before, time: 0, found: true }, { text, time: minute * (1 + i / 4), auto: true }], 'utf8');
    }
    const kept = await history.list(file);
    assert.equal((await texts())[0], text, 'the newest is always there');
    assert.ok(kept.length >= 4 && kept.length <= 7, `kept ${kept.length} of 62`);
    // Losing a lot of text at once keeps what was there.
    await history.keep(file, [{ text: 'x', time: minute * 17, auto: true }], 'utf8');
    assert.deepEqual((await texts()).slice(0, 2), ['x', text]);
    // Windows does not tell names apart by case.
    assert.equal((await history.list(file.toUpperCase())).length, kept.length + 1);
    assert.deepEqual((await history.gone()).map((f) => f.path), [file]);
    await history.renamed(file, path.join(root, 'B.txt'));
    assert.deepEqual([(await history.list(file)).length, (await history.gone())[0].path], [0, path.join(root, 'B.txt')]);
    for (let i = 0; i < 130; i++) await history.keep(file, [{ text: `save ${i}`, time: i }], 'utf8');
    assert.deepEqual([(await history.list(file)).length, (await texts())[0]], [100, 'save 129']);
    await makeHistory(path.join(root, 'kept'), { room: 500 }).prune();
    assert.ok((await history.list(file)).length < 20);
    await makeHistory(path.join(root, 'kept'), { room: 0 }).prune();
    assert.deepEqual(readdirSync(path.join(root, 'kept')), [], 'nothing is left of a file without versions');
    await history.keep(file, [{ text: 'again' }], 'utf8');
    await history.forget(file);
    assert.equal((await history.list(file)).length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('history goes along when a file or its folder gets a new name', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'moved-'));
  try {
    const history = makeHistory(path.join(root, 'kept'), { ignoreCase: false });
    const at = (...names) => path.join(root, ...names);
    const count = async (...names) => (await history.list(at(...names))).length;
    for (const name of ['old/a.txt', 'old/in/b.txt', 'older.txt']) await history.keep(at(name), [{ text: 'one', time: 1 }, { text: 'two', time: 2 }], 'utf8');
    mkdirSync(at('new', 'in'), { recursive: true });
    await history.renamed(at('old'), at('new'));
    assert.deepEqual([await count('new', 'a.txt'), await count('new', 'in', 'b.txt'), await count('old', 'a.txt'), await count('older.txt')], [2, 2, 0, 2]);
    // A name that had a history of its own keeps that too.
    await history.renamed(at('older.txt'), at('new', 'a.txt'));
    await history.keep(at('new', 'a.txt'), [{ text: 'three', time: 9 }], 'utf8');
    assert.deepEqual([await count('new', 'a.txt'), await count('older.txt')], [3, 0]);
    assert.deepEqual((await history.gone()).map((f) => f.path).sort(), [at('new', 'a.txt'), at('new', 'in', 'b.txt')]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('following a file reads only what was added, and notices a new file', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tail-'));
  try {
    const file = path.join(root, 'app.log');
    for (const encoding of ['utf8', 'utf16le', 'windows1252', 'shiftjis']) {
      writeFileSync(file, encode('one\r\n', encoding));
      let at = await readText(file, { force: encoding });
      const all = encode('one\r\ntwo é\r\nthree\r\n'.replace('é', encoding === 'shiftjis' ? 'あ' : 'é'), encoding);
      let added = '';
      // One byte at a time, so every character is cut in two at some point.
      for (let n = at.size + 1; n <= all.length; n++) {
        writeFileSync(file, all.subarray(0, n));
        const next = await readAdded(file, { ...at, encoding });
        added += next.text;
        assert.ok(!next.text.endsWith('\r'), 'a line break arrives in one piece');
        at = next;
      }
      assert.equal(`one\r\n${added}`, decode(all, encoding), encoding);
    }
    const at = await readText(file, { force: 'utf8' });
    writeFileSync(file, 'a different file that is longer than before');
    assert.deepEqual(await readAdded(file, { ...at, encoding: 'utf8' }), { again: true });
    writeFileSync(file, 'x');
    assert.deepEqual(await readAdded(file, { ...at, encoding: 'utf8' }), { again: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.equal(wholeCharacters(Buffer.from('a😀').subarray(0, 4), 'utf8').length, 1);
  assert.equal(wholeCharacters(Buffer.alloc(0), 'utf8').length, 0);
});

const brief = (list) => list.map((p) => `${p.line}${p.column ? `:${p.column}` : ''} ${p.warning ? 'warning' : 'error'} ${p.message}`);
test('mistakes in HTML', () => {
  const said = (text) => brief(checkHtml(text));
  assert.deepEqual(said('<!doctype html>\n<html><head><title>a & b</title></head><body><ul><li>1<li>2</ul><p>One<p>Two<br><img src=x /></body></html>'), []);
  assert.deepEqual(said('<div>\n<b>x</div>'), ['2:1 error This <b> isn\'t closed before </div>']);
  assert.deepEqual(said('<div>\n</span></div>'), ['2:1 error There is no open <span> for this to close']);
  assert.deepEqual(said('<main><p>x'), ['1:1 error This <main> is never closed']);
  assert.deepEqual(said('<b><i>x</b></i>'), ['1:4 error This <i> isn\'t closed before </b>'], 'one mistake is told once');
  assert.deepEqual(said('<p>a<div>b</div></p>'), ['1:17 warning This <p> already ended at <div>, which can\'t be inside it']);
  assert.deepEqual(said('x <a href="y>z</a>\n'), ['1:3 error This tag never ends. Is a quote or > missing?']);
  assert.deepEqual(said('<script>if (a < b) x = "</div>"</script><style>a > b {}</style><svg><path d=""/></svg>'), []);
  assert.deepEqual(said('{% if a %}<div class="a">{% else %}<div>{% endif %}x</div>'), [], 'templates');
});

test('what the checkers of other languages say', () => {
  assert.deepEqual(brief(readPhp({ out: '\nParse error: syntax error, unexpected token "echo" in Standard input code on line 3\nErrors parsing Standard input code\n', err: '' })), ['3 error Unexpected token "echo"']);
  assert.deepEqual(brief(readRuby({ out: '', err: '-:3: syntax error, unexpected local variable or method, expecting \')\'\nputs "hi"\n^~~~\nruby: compile error (SyntaxError)\n' })), ['3 error Unexpected local variable or method, expecting \')\'']);
  assert.deepEqual(brief(readRuby({ out: '', err: '-:2: warning: assigned but unused variable - unused\nSyntax OK\n' })), ['2 warning Assigned but unused variable - unused']);
  assert.deepEqual(brief(readRuby({ out: '', err: 'ruby: -:2: syntax errors found (SyntaxError)\n  1 | x = [1, 2\n> 2 | puts x)\n    | ^ unexpected local variable or method; expected a `,` separator\n    |     ^ unexpected local variable\n' })), ['2:1 error Unexpected local variable or method; expected a `,` separator']);
  assert.deepEqual(brief(readBash({ err: 'bash: line 2: syntax error near unexpected token `fi\'\nbash: line 2: `fi\'\n' })), ['2 error Unexpected \'fi\'']);
  assert.deepEqual(brief(readBash({ err: 'bash: line 3: syntax error: unexpected end of file\n' })), ['3 error Unexpected end of file']);
  assert.deepEqual(brief(readGo({ err: '<standard input>:4:1: expected operand, found \'}\'\n<standard input>:5:5: expected \';\', found \'EOF\'\n<standard input>:5:5: expected \'}\', found \'EOF\'\n' })), ['4:1 error Expected operand, found \'}\'', '5:5 error Expected \';\', found \'EOF\'']);
  assert.deepEqual(brief(readLua({ err: 'luac: stdin:3: \'end\' expected (to close \'if\' at line 2) near <eof>\n' })), ['3 error \'end\' expected (to close \'if\' at line 2) near <eof>']);
  assert.deepEqual(brief(readC({ err: '<stdin>: In function \'main\':\n<stdin>:4:17: error: \'y\' undeclared (first use in this function)\n<stdin>:4:17: note: each one\n<stdin>:3:6: warning: unused variable \'x\' [-Wunused-variable]\n<stdin>:1:10: fatal error: nope.h: No such file or directory\n' })), ['4:17 error \'y\' undeclared (first use in this function)', '3:6 warning Unused variable \'x\'', '1:10 error nope.h: No such file or directory']);
  assert.deepEqual(brief(readPowerShell({ out: '2\t16\t2\t17\tMissing closing \')\'.\n1\t12\t1\t13\tMissing closing \'}\'.' })), ['2:16 error Missing closing \')\'.', '1:12 error Missing closing \'}\'.']);
  const at = (row, column) => ({ row, column });
  assert.deepEqual(brief(readRuff({ out: JSON.stringify([{ code: 'F401', message: '`os` imported but unused', location: at(1, 8), end_location: at(1, 10) }, { code: 'F821', message: 'Undefined name `y`', location: at(2, 7), end_location: at(2, 8) }]) })), ['1:8 warning "os" imported but unused', '2:7 error Undefined name "y"']);
  assert.equal(columnOf('é😀x', 8, 'byte') - 1, 'é😀x'.indexOf('x') + 1);
  assert.equal(columnOf('é😀x', 3), 'é😀x'.indexOf('x') + 1);
});

test('code is checked with the languages on this computer, and never run', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'wine-check-'));
  const trace = path.join(cwd, 'ran');
  const samples = { // broken code, the line of the mistake, and code that would leave a trace
    python: ['x = 1\nprint(x\n', 2, `open(${JSON.stringify(trace)}, 'w').close()\n`],
    php: ['<?php\n$a = 1\necho $a;\n', 3, `<?php touch(${JSON.stringify(trace)});\n`],
    ruby: ['x = 1\nputs x)\n', 2, `BEGIN { File.write(${JSON.stringify(trace)}, '') }\nputs 1\n`],
    shell: ['echo a\nfi\n', 2, `#!/bin/bash -x\n: $(touch '${trace}')\ntouch '${trace}'\n`],
    powershell: ['$a = 1\nif ($a {\n', 2, `New-Item '${trace}'\n`],
    go: ['package main\n\nfunc main() { x := }\n', 3, 'package main\n'],
    lua: ['x = 1\nx = = 2\n', 2, `io.open([[${trace}]], 'w')\n`],
    c: ['int main(void) {\n  return y;\n}\n', 2, 'int main(void) { return 0; }\n'],
    cpp: ['int main() {\n  return y;\n}\n', 2, 'int main() { return 0; }\n'],
  };
  const checked = [];
  await Promise.all(Object.entries(samples).map(async ([language, [broken, line, fine]]) => {
    const { problems, missing } = await checkCode({ language, text: broken, file: path.join(cwd, 'x'), cwd });
    if (missing) return;
    checked.push(language);
    assert.ok(problems.some((p) => p.line === line && !p.warning && p.message), `${language}: ${JSON.stringify(problems)}`);
    assert.deepEqual((await checkCode({ language, text: fine, cwd })).problems.filter((p) => !p.warning), [], language);
  }));
  assert.ok(checked.length, 'at least one language is here');
  assert.equal(existsSync(trace), false, 'nothing ran');
  rmSync(cwd, { recursive: true });
});

test('code that loads other files is only checked when it is trusted', async () => {
  const loads = {
    c: [
      '#include "a.h"', '#include "//elsewhere/share/a.h"', '#include <//elsewhere/a.h>', '#include <../../../dev/zero>', '#include <C:/a.h>', '#include NAME',
      '%:include "a.h"', '??=include "a.h"', '#inc\\\nlude "a.h"', '#inc\\ \t\nlude "a.h"', '#inc\\\r\nlude "a.h"', '# /* x */ include /* <stdio.h> */ "a.h"', '#/**/include"a.h"', '#include_next <a.h>', '#import "a.h"', '#embed "/dev/zero"',
      '#line 3 "//elsewhere/a.c"', '# 1 "//elsewhere/a.c"', '#if __has_include("//elsewhere/a.h")', '#pragma GCC dependency "//elsewhere/a.h"', '_Pragma("GCC dependency \\"//elsewhere/a.h\\"")', 'import "a.h";', 'export import a;',
      'char *a = "/*";\n#include "//elsewhere/a.h"\nchar *b = "*/";', '/* x */ # include "a.h"', '/* x\n*/#include "a.h"', '\0#include "a.h"', '// ??/\n#include "a.h"',
      '#define J(a, b) a##b\n#if J(__has_, include)("//elsewhere/a.h")\n#endif', '#define P(x) _Pragma(#x)', '__pragma(GCC dependency "//elsewhere/a.h")', '#pragma include_alias(<stdio.h>, <//elsewhere/a.h>)\n#include <stdio.h>',
      '__asm { .include "//elsewhere/a.h" }', '#define A __asm__\n(void)0;', '/**/import "//elsewhere/a.h";', '#ident "a"',
    ],
    powershell: ['using module //elsewhere/share/a.psd1', 'USING  Module a', 'us`ing `\nmodule a', 'using <# x #> module a', 'using assembly a.dll', 'using # x\n module a', 'configuration A { Import-DscResource -ModuleName a }'],
  };
  const alone = {
    c: ['#include <stdio.h>\n#  include <sys/types.h>\r\n#include<c++/v.h> // x\n', '#define line 1\n#pragma once\n#ifdef A\n#\n#elif B\n#else\n#endif\n', '#define S(x) #x\nint important = 5 % 3; // #1, not "#2"', '#pragma GCC diagnostic push\n__asm__ ("nop");\n'],
    powershell: ['using namespace System.IO\n', '# Using the Az module\n$using:module\n', 'Import-Module a\n'],
    python: ['import os\n'],
  };
  for (const [language, list] of Object.entries(loads)) for (const text of list) assert.ok(loadsFiles(language, `x\n${text}\n`), text);
  for (const [language, list] of Object.entries(alone)) for (const text of list) assert.ok(!loadsFiles(language, text), text);
  assert.ok(loadsFiles('cpp', '#include "a.h"'));
  const start = Date.now();
  for (const text of ['#/**/', '#/**//', '# ', '\n', ' ', '*/', '*/ ', '\\ ', '#include <a', '_', '#include <a.', '#\n']) loadsFiles('c', (text[0] === '#' ? '#' : '') + text.repeat(200000));
  for (const text of ['<# #>', '#a', '#a\n', '`', '<#']) loadsFiles('powershell', `using ${text.repeat(200000)}`);
  assert.ok(Date.now() - start < 5000, 'crafted text is looked through quickly');

  const cwd = mkdtempSync(path.join(tmpdir(), 'wine-check-'));
  writeFileSync(path.join(cwd, 'own.h'), 'int own;\n');
  const job = { language: 'c', text: '#include "own.h"\nint main(void) { return own; }\n', file: path.join(cwd, 'a.c'), cwd: tmpdir() };
  const { problems, missing } = await checkCode({ ...job, trusted: true });
  assert.deepEqual(await checkCode(job), missing ? { missing } : { untrusted: true });
  if (!missing) assert.deepEqual(problems, [], 'its own files are found once it is trusted');
  rmSync(cwd, { recursive: true });
});

test('commands that run a file', () => {
  const file = '/a b/it\'s $x".py';
  assert.equal(fillIn('python3 {file} -x', { file }), `python3 '/a b/it'\\''s $x".py' -x`);
  assert.equal(fillIn('sh -c "cat {file}"', { file: '/a b/$x' }), 'sh -c "cat /a b/\\$x"');
  assert.equal(fillIn('awk \'{print $1}\' {file} {other}', { file: '/a' }), 'awk \'{print $1}\' \'/a\' {other}');
  assert.equal(fillIn('py {file} "{file}"', { file: 'C:\\a b\\x.py' }, true), 'py "C:\\a b\\x.py" "C:\\a b\\x.py"');
  assert.equal(programOf('python3 {file}'), 'python3');
  assert.equal(programOf('g++ {file} -o {out} && {out}'), 'g++');
  for (const command of ['{file}', '"C:\\My programs\\x.exe" {file}', './x {file}', 'A=1 x']) assert.equal(programOf(command), null, command);
  assert.equal(runKey('python', 'x.py'), 'python');
  assert.equal(runKey('plaintext', 'x.ABC'), '.abc');
  assert.equal(runKey('plaintext', '.env'), null);
  assert.equal(usualFor('bat', false), null);
  assert.deepEqual(usualFor('bat', true).commands, ['{file}']);
});

test('programs are only looked for in full folders of PATH', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wine-find-'));
  const name = 'wine-find-me';
  const file = path.join(dir, process.platform === 'win32' ? `${name}.cmd` : name);
  writeFileSync(file, '', { mode: 0o755 });
  const list = (...dirs) => ({ PATH: dirs.join(path.delimiter), SystemRoot: process.env.SystemRoot });
  assert.equal((await findProgram(name, { env: list(tmpdir(), dir) }))?.toLowerCase(), file.toLowerCase());
  const back = process.cwd();
  process.chdir(dir); // where the program lies
  try { assert.equal(await findProgram(name, { env: list('.', '', path.join('..', path.basename(dir))) }), null); } finally { process.chdir(back); }
  rmSync(dir, { recursive: true });
  const env = programEnv({ A: '1', B: undefined }, { APPDIR: '/tmp/.mount_x', APPIMAGE: '/x', B: '2', PATH: '/tmp/.mount_x/usr/bin:/usr/bin', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib:' });
  assert.deepEqual(JSON.parse(JSON.stringify(env)), { A: '1', PATH: '/usr/bin' }, 'what the AppImage added stays out');
});

test('a program gets input, says how it ended, and can be stopped', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wine run it\'s '));
  const runner = makeRunner({ temp: dir });
  const run = async (name, code, commands, { input, stopAt, ...options } = {}) => {
    const file = path.join(dir, name);
    writeFileSync(file, code);
    const { id, missing } = await runner.start(file, commands, options);
    if (missing) return { missing };
    if (input) runner.write(id, input);
    const said = { stdout: '', stderr: '' };
    for (;;) {
      const { parts, ended } = await runner.read(id);
      for (const { kind, text } of parts) said[kind] += text;
      if (ended) return { ...said, ...ended };
      if (stopAt && said.stdout.includes(stopAt)) runner.stop(id);
    }
  };
  const node = ['node {file}'];
  const [hello, stopped, much, missing, typed, odd] = await Promise.all([
    run('a é.js', 'process.stdin.once("data", (d) => { console.log("hi " + String(d).trim(), process.cwd()); console.error("bad"); process.exit(3); });', node, { input: 'Zoë\n' }),
    run('b.js', 'const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" }); console.log("child", c.pid, "started"); setInterval(() => {}, 1000);', node, { stopAt: 'started' }),
    run('c.js', 'for (let i = 0; i < 60000; i++) console.log("line " + i);', node),
    run('d.js', '', ['no-such-program {file}', 'nor-this-one {file}']),
    run('e.js', 'console.log(process.argv[2])', ['node {file} "{name}"'], { typed: true }),
    run('100%PATH% & $(echo x) `y` ^.js', 'console.log(process.argv[2])', ['node {file} "{name}"'], { typed: true }),
  ]);
  assert.equal(hello.stdout.trim().normalize(), `hi Zoë ${hello.stdout.includes('/private') ? '/private' : ''}${dir}`);
  assert.deepEqual([hello.stderr.trim(), hello.code, hello.stopped], ['bad', 3, false]);
  assert.equal(stopped.stopped, true);
  const child = Number(stopped.stdout.match(/child (\d+)/)[1]);
  const lives = () => { try { process.kill(child, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && lives(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(lives(), false, 'what it started ends too');
  assert.equal(much.stdout.trim().split(/\r?\n/).at(-1), 'line 59999');
  assert.deepEqual(missing, { missing: true });
  assert.equal(typed.stdout.trim(), 'e.js');
  assert.equal(odd.stdout.trim(), '100%PATH% & $(echo x) `y` ^.js', 'nothing in a name is run or filled in');
  runner.stopAll();
  rmSync(dir, { recursive: true, maxRetries: 5 });
});

test('output reads as it would in a console', () => {
  const lines = (...pieces) => { const c = makeConsole(); for (const p of pieces) c.write(p, 'stdout'); const { done, line } = c.take(); return [...done, line].map((l) => l.map((p) => p.text).join('')); };
  assert.deepEqual(lines('a\nb'), ['a', 'b']);
  assert.deepEqual(lines('a\r', '\nb\r\n'), ['a', 'b', '']);
  assert.deepEqual(lines('10%\r20%', '\r30%\n'), ['30%', '']);
  assert.deepEqual(lines('\x1b[31mred\x1b', '[0m and \x1b]0;title\x07plain\x07'), ['red and plain']);
  assert.deepEqual(lines('abc\b\bX'), ['aX']);
  assert.deepEqual(lines('x'.repeat(9000)).map((l) => l.length), [4000, 4000, 1000]);
});

test('places in output', () => {
  const place = (text) => placesIn(text).map((p) => p.url ?? `${p.path}|${p.line}${p.column ? `|${p.column}` : ''}`).join(' ');
  assert.equal(place('  File "/a b/x.py", line 12, in <module>'), '/a b/x.py|12');
  assert.equal(place('  File "C:\\a b\\x.py", line 12'), 'C:\\a b\\x.py|12');
  assert.equal(place('    at main (/a b/x.js:3:9)'), '/a b/x.js|3|9');
  assert.equal(place('    at file:///C:/a/x.mjs:3:9'), 'C:/a/x.mjs|3|9');
  assert.equal(place('    at file:///a%20b/%C3%A9.mjs:3:9'), '/a b/é.mjs|3|9');
  assert.equal(place('At C:\\my dir\\x.ps1:3 char:5'), 'C:\\my dir\\x.ps1|3|5');
  assert.equal(place('PHP Fatal error:  Uncaught Error in C:\\my files\\x.php:5'), 'C:\\my files\\x.php|5');
  assert.equal(place('/a b/x.sh: line 3: foo: command not found'), '/a b/x.sh|3');
  assert.equal(place('./x.go:3:5: undefined: a'), './x.go|3|5');
  assert.equal(place('Serving on http://0.0.0.0:8000/. Stop with Ctrl+C'), 'http://0.0.0.0:8000/');
  assert.equal(place('12:30:45 took 10:20, a 3.5:2 ratio'), '');
});

test('bytes are found forwards and backwards, also across the pieces a file is read in', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bytes-'));
  const file = path.join(dir, 'x.bin');
  const piece = 1024 * 1024;
  const all = Buffer.alloc(piece * 2 + 5000, 1);
  const places = [0, 3000, piece - 3, piece * 2 - 1, all.length - 6];
  for (const at of places) all.write('NeeDle', at);
  all.write('wide', piece + 501, 'utf16le');
  writeFileSync(file, all);
  const find = (text, from, back = false, how = {}) => findBytes(file, { needles: needlesFor(text, how), from, back });
  for (const [i, at] of places.entries()) {
    assert.deepEqual(await find('needle', at), { at, length: 6 });
    assert.deepEqual(await find('needle', at + 1), i < 4 ? { at: places[i + 1], length: 6 } : { at: 0, length: 6, wrapped: true });
    assert.deepEqual(await find('needle', at, true), i ? { at: places[i - 1], length: 6 } : { at: places[4], length: 6, wrapped: true });
  }
  assert.deepEqual(await find('needle', 0, false, { matchCase: true }), { none: true });
  assert.deepEqual(await find('NeeDle', 1, false, { matchCase: true }), { at: 3000, length: 6 });
  assert.deepEqual(await find('WIDE', 0), { at: piece + 501, length: 8 });
  assert.deepEqual(await find('4e 65 65', 1, false, { hex: true }), { at: 3000, length: 3 });
  assert.deepEqual(await findBytes(file, { needles: needlesFor('absent'), from: 0 }, () => true), { cancelled: true });

  const read = await readBytes(file, all.length - 6, 100);
  assert.deepEqual([read.bytes.toString(), read.size], ['NeeDle', all.length]);
  assert.equal((await readBytes(file, all.length + 10, 100)).bytes.length, 0);
  writeFileSync(file, '');
  assert.deepEqual(await find('x', 0), { none: true });
  rmSync(dir, { recursive: true });
});

test('reading what is typed for bytes and positions', () => {
  assert.equal(hexText(parseBytes('4D 5a')), '4D 5A');
  assert.equal(hexText(parseBytes(' 0x4D, 0x5A ')), '4D 5A');
  assert.equal(hexText(parseBytes('4d5a00')), '4D 5A 00');
  for (const wrong of ['', '4', '4D 5', 'xy', '4D-5A']) assert.equal(parseBytes(wrong), null, wrong);
  assert.deepEqual(['1,234', '0x4D2', '4d2', '99999', '-3', '', 'zz'].map((t) => parsePosition(t, 5000)), [1234, 1234, 1234, 4999, null, null, null]);
  assert.equal(parsePosition('0', 0), null);
  assert.equal(plainText(Buffer.from('H\0i\0', 'latin1')), 'Hi');
  // Half of a Chinese character can look like a capital letter, which must not be changed.
  assert.deepEqual(needlesFor('\u4142').map((n) => n.fold), [true, false]);
});

test('kinds of files are recognised by their first bytes', () => {
  const kind = (text, name) => kindOf(Buffer.from(text, 'latin1'), name);
  assert.equal(kind('\x89PNG\r\n\x1a\n\0\0'), 'PNG picture');
  assert.equal(kind('RIFF\0\0\0\0WEBPVP8 '), 'WebP picture');
  assert.equal(kind('MZ\x90\0\x03\0'), 'Windows program');
  assert.equal(kind('MZ is how this text begins'), 'Text');
  assert.equal(kind('PK\x03\x04\0\0', 'C:\\a.b\\Letter.DOCX'), 'Word document');
  assert.equal(kind('PK\x03\x04\0\0', 'a.zip'), 'ZIP archive');
  assert.equal(kind('\0\0\0\x18ftypmp42'), 'MP4 or QuickTime video');
  assert.equal(kind('hello'), 'Text');
  assert.equal(kind('\x01\0\x02\0'), 'Unknown kind of file');
  assert.equal(kind(''), 'Empty file');
});

test('a file that is not text can be opened as text, with a warning if saving would change it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'astext-'));
  const file = path.join(dir, 'x.log');
  const as = async (content, options) => { writeFileSync(file, content); return readText(file, options); };
  assert.equal((await as('a\0b\n')).binary, true);
  assert.equal((await as('a\0b\n')).text, undefined);
  const log = await as('a\0b\nc\n', { asText: true });
  assert.deepEqual([log.text, log.binary, log.damaged], ['a\0b\nc\n', true, false]);
  assert.equal((await as('a\0b\r\nc\n', { asText: true })).damaged, true);
  assert.equal((await as(Buffer.from([0, 0x81, 0xff]), { asText: true })).damaged, true);
  rmSync(dir, { recursive: true });
});
