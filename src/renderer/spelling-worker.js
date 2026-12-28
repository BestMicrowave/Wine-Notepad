// Runs the spell checker away from the window, so typing never waits for it.
import nspell from 'nspell';
import { EXTRA_WORDS } from '../shared/extra-words.js';
import { makeSpeller } from '../shared/spelling.js';

const spellers = {};
function speller(language) {
  const read = (ext) => fetch(`../spelling/${language}.${ext}`).then((r) => r.text());
  return spellers[language] ??= Promise.all([read('aff'), read('dic')]).then(([aff, dic]) => makeSpeller(nspell(aff, dic), EXTRA_WORDS));
}

self.onmessage = async ({ data: { id, language, words, word } }) => {
  const { isRight, suggest } = await speller(language);
  self.postMessage({ id, answer: word ? suggest(word) : words.map(isRight) });
};
