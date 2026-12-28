// Checks HTML and YAML away from the window, so that typing stays smooth.
import { parseAllDocuments } from 'yaml';
import { checkHtml } from '../shared/markup.js';

const PLAINER = [
  [/^Nested mappings are not allowed/, 'A value with a colon in it needs quotes'],
  [/^A block sequence may not be used/, 'This line isn\'t indented like the ones before it'],
  [/^All mapping items must start/, 'This line isn\'t indented like the ones before it'],
  [/^All sequence items must start/, 'This line isn\'t indented like the ones before it'],
  [/^Map keys must be unique/, 'This name is used twice'],
];

function checkYaml(text) {
  const seen = new Set();
  return parseAllDocuments(text).flatMap(({ errors }) => errors ?? []).flatMap(({ message, linePos }) => {
    const [from, to] = linePos ?? [{ line: 1, col: 1 }];
    // One mistake often leads to several messages.
    if (seen.has(from.line)) return [];
    seen.add(from.line);
    const plain = message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
    return [{ line: from.line, column: from.col, endLine: to?.line, endColumn: to?.col, message: PLAINER.find(([start]) => start.test(plain))?.[1] ?? plain, warning: false }];
  });
}

const CHECKS = { html: checkHtml, yaml: checkYaml };
onmessage = ({ data: { id, language, text } }) => {
  let problems = null;
  try { problems = CHECKS[language](text); } catch { /* the checker gave up on it */ }
  postMessage({ id, problems });
};
