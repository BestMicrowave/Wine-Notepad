// Shows a file as bytes: their position, each byte as two digits, and the same bytes as text.
// The file is read in blocks around what is on screen, so it can be any size.
import { el, say, showMenu } from './ui.js';
import { baseName } from './docs.js';
import { BLOCK, hexText, inHex, kindOf, needlesFor, plainText } from '../shared/bytes.js';

const api = window.api;
const KEPT = 64; // blocks in memory for one file
const TALLEST = 8e6; // px. Browsers can't scroll something much taller.
const MOST_COPIED = 1024 * 1024;
const GAP = 3; // characters between the columns
const column = (i) => i * 3 + (i >= 8 ? 1 : 0); // where a byte's digits start, in characters
const spaced = (list) => list.map((digits, i) => `${i === 8 ? '  ' : i ? ' ' : ''}${digits}`);

const views = [];
export function drawBytes(doc) { for (const view of views) if (view.doc === doc) view.draw(); }

// ---- reading -----------------------------------------------------------

async function load(doc, block) {
  const { hex } = doc;
  if (hex.loading || hex.failed) return;
  hex.loading = true;
  const read = await api.readBytes(doc.path, block * BLOCK, BLOCK);
  hex.loading = false;
  if (read.error) {
    hex.failed = true; // until something changes, or it would be asked again without end
    say(`Couldn't read ${baseName(doc.path)}. ${read.error}`);
  } else {
    if (read.size !== hex.size || read.mtime !== doc.mtime) { hex.blocks.clear(); hex.size = read.size; hex.kind = null; }
    doc.mtime = read.mtime;
    hex.blocks.set(block, read.bytes);
    if (hex.blocks.size > KEPT) hex.blocks.delete(hex.blocks.keys().next().value);
  }
  drawBytes(doc);
}
function byteAt({ hex }, at) { return hex.blocks.get(Math.floor(at / BLOCK))?.[at % BLOCK]; }

// ---- the view ----------------------------------------------------------

// app: { style, changed, focused, openAsText, goTo, keysFor }. Returns the view for one pane.
export function makeHexView(pane, app) {
  let caret = 0;
  let anchor = 0;
  let side = 'hex'; // or 'text': the column that was used last, which is what Copy goes by
  let perRow = 16; // bytes. Half of that in a narrow pane.
  let top = 0; // the first row on screen. Not a whole number while scrolling.
  let rowHeight = 21;
  let found = null; // where the last match starts
  let search = 0; // the number of the newest one
  let running = null; // the timer that says so once a search takes long
  let searching = false; // and it does

  const kind = el('span', { class: 'hex-kind' });
  const query = el('input', { placeholder: 'Find text', spellcheck: false, 'aria-label': 'Find in this file' });
  const matchCase = el('button', { class: 'toggle', title: 'Match case', 'aria-pressed': 'false', onclick: () => press(matchCase) }, 'Aa');
  const asBytes = el('button', { class: 'toggle', title: 'Find bytes, such as 4D 5A', 'aria-pressed': 'false', onclick: () => press(asBytes) }, '4D');
  const bar = el('div', { class: 'hex-bar' }, kind,
    el('div', { class: 'field' }, query, matchCase, asBytes),
    el('button', { class: 'btn', onclick: () => find(true) }, 'Previous'),
    el('button', { class: 'btn', onclick: () => find() }, 'Next'),
    el('button', { class: 'btn', onclick: () => app.openAsText(self.doc) }, 'Open as text'));
  const head = el('div', { class: 'hex-row hex-head', 'aria-hidden': 'true' });
  const rows = el('div', { class: 'hex-rows' });
  const layer = el('div', { class: 'hex-layer' }, head, rows);
  const space = el('div', { class: 'hex-space' }, layer);
  const scroll = el('div', { class: 'hex-scroll', tabIndex: 0, role: 'textbox', 'aria-readonly': 'true', 'aria-multiline': 'true' }, space);
  const box = el('section', { class: 'hex', hidden: true }, bar, scroll);
  pane.append(box);

  function press(button) {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', on);
    button.classList.toggle('on', on);
    query.placeholder = isOn(asBytes) ? 'Find 4D 5A' : 'Find text';
    matchCase.disabled = isOn(asBytes);
    found = null;
    query.focus();
  }
  const isOn = (button) => button.getAttribute('aria-pressed') === 'true';

  // ---- scrolling -------------------------------------------------------

  const count = () => Math.ceil(self.doc.hex.size / perRow);
  const fits = () => Math.max(1, scroll.clientHeight / rowHeight - 1); // rows, without the heading
  const tall = () => (count() + 2) * rowHeight;
  const furthest = () => Math.max(0, count() + 1 - fits());
  // The scroll bar of a long file stands for more rows than it has pixels.
  const squeezed = () => tall() > TALLEST;
  const toBar = () => (squeezed() ? (furthest() ? top / furthest() : 0) * (TALLEST - scroll.clientHeight) : top * rowHeight);

  const setHeight = () => { space.style.height = `${Math.min(tall(), TALLEST)}px`; };
  function scrollTo(row) {
    top = Math.max(0, Math.min(row, furthest()));
    setHeight();
    scroll.scrollTop = toBar();
    draw();
  }
  scroll.addEventListener('scroll', () => {
    if (!self.doc || Math.abs(scroll.scrollTop - toBar()) < 1) return;
    self.doc.hex.failed = false;
    top = squeezed() ? (scroll.scrollTop / (TALLEST - scroll.clientHeight)) * furthest() : scroll.scrollTop / rowHeight;
    draw();
    app.changed();
  });
  scroll.addEventListener('wheel', (e) => {
    if (!self.doc || !squeezed() || !e.deltaY) return;
    e.preventDefault();
    scrollTo(top + (e.deltaMode ? e.deltaY * 3 : e.deltaY / rowHeight));
    app.changed();
  }, { passive: false });
  // Fits the rows to the width of the pane, with the same bytes at the top.
  function fitWidth() {
    const letter = head.querySelector('.hex-digits')?.getBoundingClientRect().width / (column(perRow - 1) + 2);
    const wide = (digitsOfPosition() + column(15) + 2 + 16 + 2 * GAP) * letter + 28;
    const now = letter && scroll.clientWidth < wide ? 8 : 16;
    if (now === perRow) return;
    top *= perRow / now;
    perRow = now;
  }
  const digitsOfPosition = () => Math.max(8, (self.doc.hex.size - 1).toString(16).length);
  function reveal(at, { middle = false } = {}) {
    const row = Math.floor(at / perRow);
    if (row >= top && row + 1 <= top + fits()) draw();
    else scrollTo(middle ? row - fits() / 2 : row < top ? row : row + 1 - fits());
  }

  // ---- drawing ---------------------------------------------------------

  // list: [[text, dim]]. Neighbours that look the same share one element.
  function join(list) {
    const out = [];
    for (const [text, dim] of list) if (out.at(-1)?.[1] === dim) out.at(-1)[0] += text; else out.push([text, dim]);
    return out.map(([text, dim]) => (dim ? el('i', {}, text) : text));
  }
  const selected = () => [Math.min(caret, anchor), Math.max(caret, anchor)];

  function rowAt(row) {
    const { doc } = self;
    const from = row * perRow;
    const bytes = [];
    const letters = [];
    for (let i = 0; i < perRow && from + i < doc.hex.size; i++) {
      const byte = byteAt(doc, from + i);
      if (byte === undefined) break;
      const letter = byte >= 32 && byte < 127;
      bytes.push(byte);
      letters.push([letter ? String.fromCharCode(byte) : '.', !letter]);
    }
    const [start, end] = selected();
    const marks = [[], []];
    if (doc.hex.size && start < from + perRow && end >= from) {
      const [a, b] = [Math.max(0, start - from), Math.min(perRow - 1, end - from)];
      const mark = (left, width, name) => el('b', { class: name, style: `left:${left}ch;width:${width}ch` });
      marks[0].push(mark(column(a), column(b) + 2 - column(a), 'picked'));
      marks[1].push(mark(a, b - a + 1, 'picked'));
      if (caret >= from && caret < from + perRow) {
        marks[0].push(mark(column(caret - from), 2, 'caret'));
        marks[1].push(mark(caret - from, 1, 'caret'));
      }
    }
    return el('div', { class: 'hex-row', style: `height:${rowHeight}px` },
      el('span', { class: 'hex-at' }, inHex(from, digitsOfPosition())),
      el('span', { class: 'hex-digits' }, ...marks[0], ...join(spaced(bytes.map((b) => inHex(b))).map((text, i) => [text, bytes[i] === 0]))),
      el('span', { class: 'hex-text' }, ...marks[1], ...join(letters)));
  }

  function draw() {
    const { doc } = self;
    if (!doc || box.hidden) return;
    const { size } = doc.hex;
    if (size) [caret, anchor] = [caret, anchor].map((at) => Math.min(at, size - 1)); else caret = anchor = 0;
    top = Math.min(top, furthest());
    const first = doc.hex.blocks.get(0);
    if (first) doc.hex.kind ??= kindOf(first, doc.path);
    kind.textContent = searching ? 'Searching… Press Esc to stop.' : `${doc.hex.kind ? `${doc.hex.kind}, ` : ''}${size.toLocaleString()} ${size === 1 ? 'byte' : 'bytes'}`;
    kind.title = kind.textContent;
    scroll.setAttribute('aria-label', `${baseName(doc.path)} as bytes`);

    setHeight();
    layer.style.height = `${scroll.clientHeight}px`;
    head.replaceChildren(
      el('span', { class: 'hex-at' }, 'Position'.padEnd(digitsOfPosition())),
      el('span', { class: 'hex-digits' }, spaced(Array.from({ length: perRow }, (_, i) => inHex(i))).join('')),
      el('span', { class: 'hex-text' }, 'Text'));
    head.style.height = `${rowHeight}px`;
    layer.style.setProperty('--digits', `${column(perRow - 1) + 2}ch`);
    layer.style.setProperty('--letters', `${perRow}ch`);
    const from = Math.floor(top);
    const to = Math.min(count(), Math.ceil(top + fits()) + 1);
    rows.replaceChildren(...Array.from({ length: Math.max(0, to - from) }, (_, i) => rowAt(from + i)));
    rows.style.transform = `translateY(${-(top - from) * rowHeight}px)`;

    const needed = to > from ? [from * perRow, Math.min(size, to * perRow) - 1].map((at) => Math.floor(at / BLOCK)) : [];
    if (!doc.hex.kind) needed.push(0);
    const missing = needed.find((block) => !doc.hex.blocks.has(block));
    if (missing !== undefined) load(doc, missing);
  }
  function resize() {
    draw();
    fitWidth();
    scrollTo(top);
  }
  new ResizeObserver(() => { if (self.doc) resize(); }).observe(scroll);

  // ---- selecting -------------------------------------------------------

  function select(to, { extend = false, middle = false } = {}) {
    const { size } = self.doc.hex;
    caret = Math.max(0, Math.min(to, size - 1));
    if (!extend) anchor = caret;
    reveal(caret, { middle });
    app.changed();
  }
  function selectAll() {
    if (!self.doc.hex.size) return;
    [anchor, caret] = [0, self.doc.hex.size - 1];
    draw();
    app.changed();
  }

  // The byte under the mouse, or the nearest one.
  function byteUnder(e, keep) {
    const area = layer.getBoundingClientRect();
    const line = rows.firstElementChild;
    if (!line) return null;
    const [digits, text] = [line.querySelector('.hex-digits'), line.querySelector('.hex-text')].map((n) => n.getBoundingClientRect());
    if (!keep) side = e.clientX < (digits.right + text.left) / 2 ? 'hex' : 'text';
    const chars = side === 'hex' ? ((e.clientX - digits.left) / digits.width) * (column(perRow - 1) + 2) : ((e.clientX - text.left) / text.width) * perRow;
    const at = side === 'text' ? Math.floor(chars) : Math.floor((chars > column(8) - 1 ? chars - 1 : chars) / 3);
    const row = Math.floor(top + (e.clientY - area.top) / rowHeight - 1);
    return Math.max(0, Math.min(row, count() - 1)) * perRow + Math.max(0, Math.min(at, perRow - 1));
  }
  let drag = null;
  layer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !self.doc.hex.size) return;
    e.preventDefault();
    scroll.focus({ preventScroll: true });
    select(byteUnder(e), { extend: e.shiftKey });
    layer.setPointerCapture(e.pointerId);
    drag = { event: e, timer: setInterval(() => dragTo(drag.event), 60) }; // keeps going past the edge while the mouse is still
  });
  function dragTo(e) {
    if (!self.doc) return;
    const at = byteUnder(e, true);
    if (at !== null && at !== caret) select(at, { extend: true });
  }
  layer.addEventListener('pointermove', (e) => { if (drag) drag.event = e; });
  for (const name of ['pointerup', 'pointercancel']) {
    layer.addEventListener(name, (e) => { if (!drag) return; clearInterval(drag.timer); drag = null; dragTo(e); });
  }
  layer.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const at = self.doc.hex.size ? byteUnder(e) : null;
    if (at === null) return;
    const [start, end] = selected();
    if (at < start || at > end) select(at);
    showMenu([
      { label: 'Copy as bytes', run: () => copy('hex') },
      { label: 'Copy as text', run: () => copy('text') },
      null,
      { label: 'Select all', keys: app.keysFor('Selection: Select all'), run: selectAll },
      { label: 'Go to position…', keys: app.keysFor('Go: Go to line…'), run: app.goTo },
    ], e.clientX, e.clientY, { onclose: () => self.focus() });
  });

  async function copy(as = side) {
    const { doc } = self;
    if (!doc.hex.size) return;
    const [start, end] = selected();
    const length = end - start + 1;
    if (length > MOST_COPIED) return say(`Up to ${MOST_COPIED.toLocaleString()} bytes can be copied at once.`);
    const read = await api.readBytes(doc.path, start, length);
    if (read.error) return say(`Couldn't copy that. ${read.error}`);
    await api.writeClipboard(as === 'hex' ? hexText(read.bytes) : plainText(read.bytes));
    say(`Copied ${length.toLocaleString()} ${length === 1 ? 'byte' : 'bytes'} as ${as === 'hex' ? 'bytes' : 'text'}`);
  }

  scroll.addEventListener('keydown', (e) => {
    if (!self.doc || e.altKey) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const extend = e.shiftKey;
    const page = Math.max(1, Math.floor(fits()) - 1) * perRow;
    const inRow = caret % perRow;
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow, PageUp: -page, PageDown: page };
    const last = self.doc.hex.size - 1;
    if (e.key === 'Escape' && stopSearch()) draw();
    else if (ctrl && e.key.toLowerCase() === 'c') copy();
    else if (ctrl && e.key.toLowerCase() === 'a') selectAll();
    else if (e.key === 'Home') select(ctrl ? 0 : caret - inRow, { extend });
    else if (e.key === 'End') select(ctrl ? last : caret - inRow + perRow - 1, { extend });
    else if (steps[e.key] && !ctrl) {
      const to = caret + steps[e.key];
      // There is no row above the first or below the last.
      const leaves = Math.abs(steps[e.key]) === perRow && (to < 0 || (to > last && Math.floor(last / perRow) === Math.floor(caret / perRow)));
      if (!leaves) select(to, { extend });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---- finding ---------------------------------------------------------

  function openFind() { query.focus(); query.select(); }
  async function find(back = false) {
    const { doc } = self;
    if (!query.value) return openFind();
    const needles = needlesFor(query.value, { hex: isOn(asBytes), matchCase: isOn(matchCase) });
    if (!needles) return say('Type bytes as pairs of the digits 0 to 9 and A to F, such as 4D 5A.');
    const [start] = selected();
    stopSearch();
    const mine = ++search;
    running = setTimeout(() => { searching = true; draw(); }, 400);
    const r = await api.findBytes(doc.path, { needles, back, from: back || found !== start ? start : start + 1 });
    if (mine !== search) return;
    searchEnded();
    draw();
    if (r.cancelled) return;
    if (r.error) return say(`Couldn't search ${baseName(doc.path)}. ${r.error}`);
    if (r.none) return say(`No match for "${query.value}"`);
    say(r.wrapped ? `Went on from the ${back ? 'end' : 'start'} of the file` : '');
    found = anchor = r.at;
    caret = r.at + r.length - 1;
    reveal(anchor, { middle: true });
    app.changed();
  }
  // Returns false if there was nothing to stop.
  function stopSearch() {
    if (!running) return false;
    search++;
    searchEnded();
    api.stopFindBytes();
    return true;
  }
  function searchEnded() {
    clearTimeout(running);
    running = null;
    searching = false;
  }
  query.addEventListener('input', () => { found = null; });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (stopSearch()) draw(); else self.focus(); }
    else if (e.key === 'Enter' && e.target === query) find(e.shiftKey);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  box.addEventListener('focusin', app.focused);

  // ---- what the window uses --------------------------------------------

  const self = {
    doc: null,
    draw, find, openFind, copy, selectAll,
    show(doc, state) {
      ({ caret = 0, anchor = 0, side = 'hex' } = state || {});
      top = (state?.from || 0) / perRow;
      stopSearch();
      found = null;
      self.doc = doc;
      doc.hex.failed = false;
      box.hidden = false;
      self.style();
    },
    hide() { stopSearch(); box.hidden = true; self.doc = null; },
    state: () => ({ caret, anchor, side, from: Math.round(top * perRow) }),
    focus: () => scroll.focus({ preventScroll: true }),
    goTo(at) { select(at, { middle: true }); self.focus(); },
    selected,
    style() {
      const { fontSize, fontFamily } = app.style();
      rowHeight = Math.round(fontSize * 1.5);
      Object.assign(scroll.style, { fontSize: `${fontSize}px`, fontFamily, lineHeight: `${rowHeight}px` });
      if (self.doc) resize();
    },
  };
  views.push(self);
  return self;
}
