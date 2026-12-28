// What a file's bytes mean: which kind of file they belong to, and what to look for in them.
export const BLOCK = 64 * 1024; // how much of a file the hex view reads at once

const utf8 = new TextEncoder();
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

// The bytes that kinds of files begin with, or have at the position given last.
const KINDS = [
  ['PNG picture', [0x89, ...ascii('PNG\r\n')]], ['JPEG picture', [0xff, 0xd8, 0xff]], ['GIF picture', ascii('GIF8')],
  ['WebP picture', ascii('WEBP'), 8], ['TIFF picture', [0x49, 0x49, 0x2a, 0]], ['TIFF picture', [0x4d, 0x4d, 0, 0x2a]],
  ['Photoshop picture', ascii('8BPS')], ['Windows icon', [0, 0, 1, 0]],
  ['PDF document', ascii('%PDF-')], ['RTF document', ascii('{\\rtf')], ['Older Office document or Windows installer', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
  ['ZIP archive', [0x50, 0x4b, 3, 4]], ['ZIP archive', [0x50, 0x4b, 5, 6]], ['7-Zip archive', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]], ['RAR archive', ascii('Rar!')],
  ['Gzip archive', [0x1f, 0x8b, 8]], ['XZ archive', [0xfd, ...ascii('7zXZ'), 0]], ['Bzip2 archive', ascii('BZh')], ['Zstandard archive', [0x28, 0xb5, 0x2f, 0xfd]], ['TAR archive', ascii('ustar'), 257],
  ['Linux program', [0x7f, ...ascii('ELF')]], ['Mac program', [0xcf, 0xfa, 0xed, 0xfe]], ['Java class or Mac program', [0xca, 0xfe, 0xba, 0xbe]], ['WebAssembly program', [0, ...ascii('asm')]],
  ['Windows shortcut', [0x4c, 0, 0, 0, 1, 0x14, 2, 0]], ['SQLite database', ascii('SQLite format 3')],
  ['WAV sound', ascii('WAVE'), 8], ['MP3 sound', ascii('ID3')], ['FLAC sound', ascii('fLaC')], ['Ogg sound', ascii('OggS')],
  ['AVI video', ascii('AVI '), 8], ['Matroska or WebM video', [0x1a, 0x45, 0xdf, 0xa3]], ['MP4 or QuickTime video', ascii('ftyp'), 4],
  ['Font', [0, 1, 0, 0, 0]], ['Font', ascii('OTTO')], ['Font', ascii('wOFF')], ['Font', ascii('wOF2')],
  // Two bytes can also be there by chance, so these come last.
  ['Windows program', ascii('MZ')], ['Bitmap picture', ascii('BM')],
];
const IN_ZIP = { docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint presentation', odt: 'OpenDocument text', ods: 'OpenDocument spreadsheet', jar: 'Java program', apk: 'Android app', epub: 'E-book' };

// The same test as for opening a file as text. start: its first bytes.
export const looksBinary = (start) => {
  if ((start[0] === 0xff && start[1] === 0xfe) || (start[0] === 0xfe && start[1] === 0xff)) return false;
  return start.subarray(0, 8000).includes(0);
};
export function kindOf(start, name = '') {
  if (!start.length) return 'Empty file';
  const kind = KINDS.find(([, bytes, at = 0]) => bytes.every((b, i) => start[at + i] === b))?.[0];
  if (kind === 'ZIP archive') return IN_ZIP[name.split('.').at(-1).toLowerCase()] || kind;
  // Text can begin with BM or MZ as well.
  if (kind && (looksBinary(start) || !['Windows program', 'Bitmap picture'].includes(kind))) return kind;
  return looksBinary(start) ? 'Unknown kind of file' : 'Text';
}

export const inHex = (n, digits = 2) => n.toString(16).toUpperCase().padStart(digits, '0');
export const hexText = (bytes) => Array.from(bytes, (b) => inHex(b)).join(' ');
// Without the empty bytes between letters, which is how Windows programs hold most of their text.
export const plainText = (bytes) => new TextDecoder().decode(bytes).replaceAll('\0', '');

// Reads "4D 5A", "4d5a" or "0x4D, 0x5A". Returns null for anything else.
export function parseBytes(text) {
  const parts = text.trim().split(/[\s,]+/).map((part) => part.replace(/^0x/i, ''));
  if (!parts.every((part) => /^([0-9a-f]{2})+$/i.test(part))) return null;
  return Uint8Array.from(parts.join('').match(/../g), (pair) => parseInt(pair, 16));
}

// A position in the file: 1234, 0x4D2 or 4D2. Returns null if it isn't one.
export function parsePosition(text, size) {
  const typed = text.trim().replace(/[,_]/g, '');
  const at = /^\d+$/.test(typed) ? Number(typed) : /^(0x)?[0-9a-f]+$/i.test(typed) ? parseInt(typed.replace(/^0x/i, ''), 16) : null;
  return at === null || !size ? null : Math.min(at, size - 1);
}

// Turns A to Z into small letters, in place.
export function fold(bytes) {
  for (let i = 0; i < bytes.length; i++) if (bytes[i] >= 65 && bytes[i] <= 90) bytes[i] += 32;
  return bytes;
}

// What to look for: [{ bytes, fold }], or null if the text is not a list of bytes.
// Text is looked for in both of the ways that files commonly hold it.
export function needlesFor(text, { hex = false, matchCase = false } = {}) {
  if (hex) { const bytes = parseBytes(text); return bytes && [{ bytes, fold: false }]; }
  const wide = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) { wide[i * 2] = text.charCodeAt(i) & 255; wide[i * 2 + 1] = text.charCodeAt(i) >> 8; }
  // Half of a two-byte character can look like a letter. Those are only looked for as they are.
  const foldWide = !matchCase && !/[\u4100-\u7aff]/.test(text);
  const needle = (bytes, folded) => ({ bytes: folded ? fold(bytes) : bytes, fold: folded });
  return [needle(utf8.encode(text), !matchCase), needle(wide, foldWide)];
}
