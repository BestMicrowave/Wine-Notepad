import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });

const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning' };
const node = { ...common, platform: 'node', format: 'cjs', external: ['electron'] };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/main.js'], outfile: 'dist/main.js' }),
  build({ ...node, entryPoints: ['src/main/search-worker.js'], outfile: 'dist/search-worker.js' }),
  build({ ...node, entryPoints: ['src/main/preload.js'], outfile: 'dist/preload.js' }),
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
    },
    outdir: 'dist/renderer/workers',
    format: 'iife',
  }),
]);
cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('build/icon.png', 'dist/icon.png');
