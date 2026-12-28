// Picks out the words worth checking in a line of text.
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const NOT_PROSE = [
  /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, // web addresses
  /\S+@\S+/g,
  /\S*\\\S*/g, // Windows paths
  /(?<!\S)[~.]{0,2}\/\S+/g, // other paths
  /[\w-]+(?:\.[\w-]+)*\.[a-z][a-z0-9]{0,5}\b/g, // file and site names
];
const MARKUP = [
  /(`+)(?!`).*?\1/g, // code
  /(?<=\])\([^)]*\)/g, // link targets
  /^\s*\[[^\]]+\]:.*$/g,
  /<[^>]+>/g,
  /&\w+;/g,
];

export function wordsIn(line, markdown = false) {
  let text = line;
  for (const pattern of markdown ? [...MARKUP, ...NOT_PROSE] : NOT_PROSE) text = text.replace(pattern, (m) => ' '.repeat(m.length));
  const found = [];
  for (const { 0: word, index } of text.matchAll(WORD)) {
    const around = [text[index - 1], text[index + word.length]];
    const base = word.replace(/['’]s$/i, '');
    if (base.length < 2 || !/^[\p{Script=Latin}\p{M}'’]+$/u.test(word)) continue;
    if (base === base.toUpperCase() || /\p{Ll}\p{Lu}/u.test(base)) continue; // NASA, iPhone
    if (around.some((c) => c && /[\d_]/.test(c))) continue; // names in code
    if (base.length < 4 && around.includes('-')) continue; // co-op, Wi-Fi
    found.push({ word, at: index });
  }
  return found;
}

// Returns a function to call on each line in turn. It says whether the line is in a code block.
export function codeBlocks() {
  let fence = null;
  return (line) => {
    const mark = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (!fence) {
      if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) fence = mark[1];
      return !!fence;
    }
    if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    return true;
  };
}

// dictionary: has correct(word) and suggest(word).
export function makeSpeller(dictionary, extraWords = []) {
  const extra = new Set(extraWords);
  const known = (w) => dictionary.correct(w) || extra.has(w.toLowerCase());
  const isRight = (word) => {
    const w = word.replaceAll('’', "'");
    const plain = w.normalize('NFD').replace(/\p{M}/gu, '');
    return [w, w.replace(/'s$/i, ''), plain].some(known);
  };
  const suggest = (word) => {
    const w = word.replaceAll('’', "'");
    // The commonest slips come first: two letters in the wrong order, or a missing apostrophe.
    const slips = [...w].slice(1).flatMap((_, i) => [
      w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2),
      `${w.slice(0, i + 1)}'${w.slice(i + 1)}`,
    ]);
    const list = [...slips.filter((s) => s !== w && dictionary.correct(s)), ...dictionary.suggest(w)];
    return [...new Set(list)].slice(0, 6).map((s) => (word.includes('’') ? s.replaceAll("'", '’') : s));
  };
  return { isRight, suggest };
}
