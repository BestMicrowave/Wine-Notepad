import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegex, globFilter, mayMatch, replaceText, searchText } from '../src/shared/text-search.js';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import nspell from 'nspell';
import { decode, detect, encode, isBinary, isLossless } from '../src/main/encoding.js';
import { readText, renamePath, replaceBytes, retry, writeText } from '../src/main/files.js';
import { makeHistory } from '../src/main/history.js';
import { newNotePath } from '../src/main/notes.js';
import { picturePath } from '../src/main/pictures.js';
import { makeQueue } from '../src/main/queue.js';
import { readAdded, wholeCharacters } from '../src/main/tail.js';
import { keyName } from '../src/renderer/keys.js';
import { forMac, inSymbols } from '../src/renderer/mac-keys.js';
import { EXTRA_WORDS } from '../src/shared/extra-words.js';
import { makePaths } from '../src/shared/paths.js';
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
