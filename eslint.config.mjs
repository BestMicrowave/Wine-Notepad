import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  { rules: { 'no-control-regex': 'off', 'no-irregular-whitespace': 'off' } },
  { files: ['src/main/**', 'test/**', 'build.mjs', 'build/*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['src/renderer/**', 'test/{app,safety,everyday,files,folders,macros,code,hex,mac}.test.mjs', 'test/harness.mjs'], languageOptions: { globals: globals.browser } },
  { files: ['src/shared/**'], languageOptions: { globals: globals['shared-node-browser'] } },
];
