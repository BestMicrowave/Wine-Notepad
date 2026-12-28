import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegex, globFilter, replaceText, searchText } from '../src/shared/text-search.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decode, detect, encode, isBinary, isLossless } from '../src/main/encoding.js';
import { replaceBytes } from '../src/main/files.js';
import { keyName } from '../src/renderer/keys.js';
import { makePaths } from '../src/shared/paths.js';
import { fromBase64, lineTools, mapLines, toBase64 } from '../src/shared/text-tools.js';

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
test('paths, including a whole drive', () => {
  const p = makePaths(true);
  assert.equal(p.join('D:\\', 'new.txt'), 'D:\\new.txt');
  assert.equal(p.join('D:\\a', 'new.txt'), 'D:\\a\\new.txt');
  assert.equal(p.relative('D:\\', 'D:\\foo.txt'), 'foo.txt');
  assert.equal(p.relative('D:\\a', 'D:\\a\\b\\foo.txt'), 'b\\foo.txt');
  assert.deepEqual([p.within('d:\\foo.txt', 'D:\\'), p.within('D:\\ab\\c', 'D:\\a'), p.within('D:\\A\\c', 'D:\\a')], [true, false, true]);
  assert.deepEqual([p.baseName('D:\\a\\b.txt'), p.dirName('D:\\a\\b.txt')], ['b.txt', 'D:\\a']);
});
test('line tools', () => {
  assert.equal(mapLines('b\r\na\r\n', lineTools.sortUp), 'a\nb\n');
  assert.equal(mapLines('b10\nb2', lineTools.sortDown), 'b10\nb2');
  assert.equal(mapLines('a\n\nb\n\n', lineTools.dropEmpty), 'a\nb\n');
  assert.equal(mapLines('a\n\na\n\n', lineTools.unique), 'a\n\n');
  assert.equal(mapLines('\n', lineTools.dropEmpty), '');
  assert.equal(fromBase64(toBase64('héllo 😀')), 'héllo 😀');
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
