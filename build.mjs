import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer/spelling', { recursive: true });

const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', metafile: true };
// encoding.js holds the big tables of the old encodings, so the app and its search share one copy.
const node = { ...common, platform: 'node', format: 'cjs', outdir: 'dist', external: ['electron', './encoding.js'] };

const results = await Promise.all([
  build({ ...node, entryPoints: ['main', 'search-worker', 'preload', 'encoding'].map((name) => `src/main/${name}.js`) }),
  build({
    ...common,
    entryPoints: { app: 'src/renderer/app.js' },
    outdir: 'dist/renderer',
    format: 'esm',
    loader: { '.ttf': 'file' },
  }),
  build({
    ...common,
    entryPoints: {
      editor: 'monaco-editor/editor/editor.worker.js',
      json: 'monaco-editor/language/json/json.worker.js',
      css: 'monaco-editor/language/css/css.worker.js',
      html: 'monaco-editor/language/html/html.worker.js',
      ts: 'monaco-editor/language/typescript/ts.worker.js',
      spelling: 'src/renderer/spelling-worker.js',
      checks: 'src/renderer/checks-worker.js',
    },
    outdir: 'dist/renderer/workers',
    format: 'iife',
  }),
]);
cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('build/icon.png', 'dist/icon.png');
for (const [name, language] of [['dictionary-en', 'en-US'], ['dictionary-en-gb', 'en-GB']]) {
  for (const ext of ['aff', 'dic']) cpSync(`node_modules/${name}/index.${ext}`, `dist/renderer/spelling/${language}.${ext}`);
}

// The licences of everything bundled above, which have to travel with the app.
const packages = new Set(['node_modules/dictionary-en', 'node_modules/dictionary-en-gb']);
for (const { metafile } of results) {
  for (const file of Object.keys(metafile.inputs)) packages.add(file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]);
}
packages.delete(undefined);
const licences = [...packages].sort().map((dir) => {
  const { name, version, license } = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  const texts = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|thirdpartynotices)/i.test(f)).map((f) => readFileSync(`${dir}/${f}`, 'utf8').trim());
  return [`${name} ${version} (${license})`, ...texts].join('\n\n');
});
writeFileSync('dist/licenses.txt', licences.join(`\n\n${'='.repeat(80)}\n\n`));
