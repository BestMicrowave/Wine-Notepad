import { isUtf8 } from 'node:buffer';
import iconv from 'iconv-lite';

// id -> [iconv name, byte order mark]
export const ENCODINGS = {
  'utf8': ['utf8', []],
  'utf8bom': ['utf8', [0xef, 0xbb, 0xbf]],
  'utf16le': ['utf16-le', [0xff, 0xfe]],
  'utf16be': ['utf16-be', [0xfe, 0xff]],
  'windows1252': ['win1252', []],
  'windows1251': ['win1251', []],
  'windows1250': ['win1250', []],
  'shiftjis': ['shiftjis', []],
  'gbk': ['gbk', []],
  'big5': ['big5', []],
  'euckr': ['euckr', []],
  'cp437': ['cp437', []],
};

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);

function withoutMark(buf, id) {
  const bom = ENCODINGS[id][1];
  return bom.length && startsWith(buf, bom) ? buf.subarray(bom.length) : buf;
}

export function isBinary(buf) {
  if (startsWith(buf, [0xff, 0xfe]) || startsWith(buf, [0xfe, 0xff])) return false;
  return buf.subarray(0, 8000).includes(0);
}

// hint: the encoding this file had before, for the old ones that can't be told apart.
export function detect(buf, hint) {
  if (buf.length >= 3 && startsWith(buf, [0xef, 0xbb, 0xbf])) return 'utf8bom';
  if (buf.length >= 2 && startsWith(buf, [0xff, 0xfe])) return 'utf16le';
  if (buf.length >= 2 && startsWith(buf, [0xfe, 0xff])) return 'utf16be';
  if (isUtf8(buf)) return 'utf8';
  return hint && ENCODINGS[hint] && !hint.startsWith('utf') ? hint : 'windows1252';
}

export function decode(buf, id) {
  return iconv.decode(withoutMark(buf, id), ENCODINGS[id][0], { stripBOM: false });
}

// False when some bytes have no meaning in this encoding, so saving would change them.
export function isLossless(buf, id) {
  const bytes = withoutMark(buf, id);
  return ENCODINGS[id][0] === 'utf8' ? isUtf8(bytes) : withoutMark(encode(decode(buf, id), id), id).equals(bytes);
}

// False when this encoding has no way to write some of the characters.
export function canEncode(text, id) {
  return ENCODINGS[id][0] === 'utf8' ? text.isWellFormed() : decode(encode(text, id), id) === text;
}

export function encode(text, id) {
  const [name, bom] = ENCODINGS[id];
  return Buffer.concat([Buffer.from(bom), iconv.encode(text, name, { addBOM: false })]);
}
