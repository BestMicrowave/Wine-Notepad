# Wine Notepad

A tabbed text editor and notepad for Windows (not related to the Wine compatibility layer), built on Electron and the Monaco editor.

- `npm install`, then `npm start` runs it.
- `npm run lint` checks the code.
- `npm test` runs the unit tests. `npm run test:app` drives the real app (set `APP_BIN` to test a packaged build).
- `npm run dist` builds the installer and the portable exe into `release/`. On Linux this needs Wine, with 32-bit support.

`src/main` reads and writes files, `src/renderer` is the window, `src/shared` is the search code both use.
Unsaved text, open tabs and settings live in `%APPDATA%\Wine Notepad`. Notes live in `Documents\Wine Notepad`.
Earlier versions were called Sublime Notepad (1.0.0) and Wine (1.1.0). `src/main/migrate.js` carries their data over on the first start, and the installer removes the old app.

## Releasing

1. Raise the version with `npm version patch --no-git-tag-version` and push it to `main`.
2. On GitHub, publish a new release with a matching tag, such as `v0.1.3`. Pushing the tag works too.

GitHub then tests the app on Windows, builds the installer and puts it on the releases page.
Installed copies see it within six hours, or the next time they start, and offer to update.
