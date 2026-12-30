import { randomUUID } from 'node:crypto';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, protocol, screen, shell } from 'electron';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { makePaths } from '../shared/paths.js';
import { findBytes, readBytes } from './bytes.js';
import { checkCode } from './checkers.js';
import { readText, renamePath, retry, textOf, writeAtomic, writeText } from './files.js';
import { makeHistory } from './history.js';
import { drawMacMenu } from './mac-menu.js';
import { migrate } from './migrate.js';
import { listNotes, newNotePath } from './notes.js';
import { picturePath } from './pictures.js';
import { makeQueue } from './queue.js';
import { makeRunner } from './runner.js';
import { readAdded } from './tail.js';
import { initUpdates } from './updates.js';
import { walk } from './walk.js';

const RENDERER = path.join(__dirname, 'renderer');
const MAC = process.platform === 'darwin';
const SYSTEM = { win32: 'Windows', darwin: 'macOS' }[process.platform] || 'Linux';

let win = null;
let flushed = false;
let ready = false;
let pendingPaths = [];
let folderWatcher = null;
let searchWorker = null;
let migrationError = null;
let afterFlush = null;
// The preview puts this in the address of every picture. A document can't know it, so it can't
// write such an address itself and claim to lie in another folder.
const pictureKey = randomUUID();

if (process.platform === 'win32') app.setAppUserModelId('com.winenotepad.app');
const startedIn = process.cwd();
if (!app.requestSingleInstanceLock()) app.exit(0);
// Windows also looks for missing parts of a program in the current folder, which is the one of the
// document that was opened. A download could bring such a part along.
if (process.platform === 'win32') process.chdir(path.dirname(process.execPath));

// The app has its own spell check. Electron's would fetch a dictionary from Google.
app.on('session-created', (session) => {
  session.setSpellCheckerLanguages([]);
  session.setSpellCheckerEnabled(false);
  // The window needs no camera, microphone, location or the like.
  const allowed = (permission) => permission.startsWith('clipboard');
  session.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed(permission)));
  session.setPermissionCheckHandler((_contents, permission) => allowed(permission));
});

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

const userFile = (...parts) => path.join(app.getPath('userData'), ...parts);
const history = makeHistory(userFile('file-history'));
const runner = makeRunner({ temp: app.getPath('temp') });
const notesDir = () => process.env.WINE_NOTES_DIR || path.join(app.getPath('documents'), app.getName());

const fromUrl = (url) => { try { return fileURLToPath(url); } catch { return url; } };
function argPaths(argv, cwd) {
  return argv.slice(1)
    .filter((a) => !a.startsWith('-'))
    .map((a) => path.resolve(cwd, /^file:\/\//i.test(a) ? fromUrl(a) : a)) // Linux passes files as addresses
    .filter((p) => existsSync(p) && (app.isPackaged || p !== app.getAppPath()));
}

// ---- saved state -------------------------------------------------------

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

const saves = makeQueue();
const store = (file, text) => saves.run(file, () => writeAtomic(file, text, { flush: true }));

const backupFile = (id) => {
  if (!/^[\w-]+$/.test(id)) throw new Error('Bad backup id');
  return userFile('backups', `${id}.txt`);
};

// The unsaved text of every tab, by the id of the tab.
async function readBackups() {
  const names = (await readdir(userFile('backups')).catch(() => [])).filter((name) => /^[\w-]+\.txt$/.test(name));
  const texts = await Promise.all(names.map((name) => readFile(userFile('backups', name), 'utf8').catch(() => null)));
  return Object.fromEntries(names.map((name, i) => [name.slice(0, -4), texts[i]]).filter(([, text]) => text !== null));
}

// ---- window ------------------------------------------------------------

function windowState() {
  try {
    const s = JSON.parse(readFileSync(userFile('window.json'), 'utf8'));
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y >= a.y - 10 && s.y < a.y + a.height - 80);
    return visible ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch { return { width: 1280, height: 820 }; }
}

function createWindow() {
  const state = windowState();
  win = new BrowserWindow({
    ...state,
    minWidth: 680,
    minHeight: 360,
    show: false,
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#20262b',
    titleBarStyle: 'hidden',
    ...(MAC ? { trafficLightPosition: { x: 11, y: 10 } } : { titleBarOverlay: { color: '#191e22', symbolColor: '#c9d1d3', height: 34 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, spellcheck: false },
  });
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); openExternal(url); });

  // Closing never asks about unsaved work: the window writes it to backups first
  // and it comes back on the next start.
  win.on('close', (e) => {
    if (flushed || !ready || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.webContents.send('flush');
    // Edits are backed up as they are typed, so a hung window can still be closed.
    setTimeout(() => win?.destroy(), 5000);
  });
  win.on('close', () => {
    const file = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    store(userFile('window.json'), JSON.stringify(file)).catch(() => {});
  });
  win.on('closed', () => { win = null; });
  win.loadURL('app://main/index.html');
}

function openExternal(url) {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
}

function sendPaths(paths) {
  if (!paths.length) return;
  if (ready && win) win.webContents.send('open-paths', describe(paths));
  else pendingPaths.push(...paths);
}

const describe = (paths) => paths.flatMap((p) => {
  try { return [{ path: p, isDir: statSync(p).isDirectory() }]; } catch { return []; }
});

app.on('second-instance', (_e, argv, cwd) => {
  sendPaths(argPaths(argv, cwd));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
// How a Mac passes on files opened from Finder, also while the app starts.
app.on('open-file', (e, file) => { e.preventDefault(); sendPaths([file]); });
// Programs started from the app end with it.
app.on('will-quit', runner.stopAll);
app.on('window-all-closed', async () => {
  searchWorker?.terminate();
  await Promise.all([saves.settled(), history.settled()]);
  app.quit();
});

app.whenReady().then(() => {
  if (MAC) macMenu([{ items: [] }]); else Menu.setApplicationMenu(null);
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    const file = url.host === 'picture'
      ? url.searchParams.get('key') === pictureKey && picturePath(...['src', 'dir', 'root'].map((name) => url.searchParams.get(name) || ''))
      : path.normalize(path.join(RENDERER, decodeURIComponent(url.pathname)));
    const allowed = file && (url.host === 'picture' || file.startsWith(RENDERER + path.sep));
    if (!allowed) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('Not found', { status: 404 }));
  });
  try {
    migrate({
      appData: app.getPath('appData'),
      documents: app.getPath('documents'),
      newData: app.getPath('userData'),
      newNotes: notesDir(),
    });
  } catch (e) { migrationError = e.message; }
  pendingPaths.push(...argPaths(process.argv, startedIn));
  createWindow();
  setTimeout(() => history.prune().catch(() => {}), 30000);
});

// ---- requests from the window ------------------------------------------

// Errors cross as { error } so the window can show the plain reason.
const REASONS = {
  ENOENT: 'It no longer exists.', EACCES: `${SYSTEM} denied access to it.`, EPERM: `${SYSTEM} denied access to it.`,
  EBUSY: 'Another program is using it.', ENOSPC: 'The disk is full.', EEXIST: 'Something with that name already exists.',
  EROFS: 'The drive is read-only.', EISDIR: 'It is a folder.', ENOTDIR: 'It is not a folder.',
};
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || event.sender !== win.webContents) return { error: 'Not allowed.' };
    try { return await fn(...args); } catch (e) { return { error: REASONS[e.code] || e.message, code: e.code }; }
  });
}

handle('boot', async () => {
  const settings = await readJson(userFile('settings.json'), {});
  const backups = await readBackups();
  let session = await readJson(userFile('session.json'), null);
  // Without the list of tabs, unsaved text can still come back in tabs of its own.
  if (!Array.isArray(session?.tabs)) session = { tabs: Object.keys(backups).map((id) => ({ id })) };
  ready = true;
  const open = describe(pendingPaths);
  pendingPaths = [];
  return {
    session, settings, backups, open, migrationError, pictureKey,
    notesDir: notesDir(), version: app.getVersion(), language: systemLanguage(),
  };
});
// C and POSIX are what a Linux system without a chosen language says. Its programs speak English.
function systemLanguage() {
  const [first] = app.getPreferredSystemLanguages();
  return !first || /^(c|posix)\b/i.test(first) ? 'en-US' : first;
}
handle('session:save', (text) => store(userFile('session.json'), text));
handle('settings:save', (data) => store(userFile('settings.json'), JSON.stringify(data, null, 2)));
handle('backup:write', (id, text) => store(backupFile(id), text));
handle('backup:delete', (id) => saves.run(backupFile(id), () => rm(backupFile(id), { force: true })));

const isFolder = (target) => stat(target).then((s) => s.isDirectory(), () => false);

// These windows start in the folder asked for, or Documents. With no folder, Windows can
// offer the app's own, which is where the app runs from and no place for documents.
async function startIn(folder) {
  const { within } = makePaths(process.platform === 'win32');
  const wanted = folder && path.join(folder, path.sep); // D: alone means something else to Windows
  const usable = wanted && !within(wanted, path.dirname(process.execPath)) && await isFolder(wanted);
  return usable ? wanted : app.getPath('documents');
}
handle('dialog:open', async (folder) => (await dialog.showOpenDialog(win, { defaultPath: await startIn(folder), properties: ['openFile', 'multiSelections'] })).filePaths);
handle('dialog:folder', async (folder) => (await dialog.showOpenDialog(win, { defaultPath: await startIn(folder), properties: ['openDirectory'] })).filePaths[0]);
handle('dialog:save', async (folder, name) => (await dialog.showSaveDialog(win, {
  defaultPath: path.join(await startIn(folder), name),
  filters: [{ name: 'All files', extensions: ['*'] }, { name: 'Text', extensions: ['txt'] }, { name: 'Markdown', extensions: ['md'] }],
})).filePath);

handle('file:read', readText);
// keep: also remember this version, and the one it replaces if another program wrote that.
// auto: the file saves itself, so not every version is worth keeping.
handle('file:write', async (file, text, encoding, { keep = false, auto = false } = {}) => {
  const { before, ...result } = await writeText(file, text, encoding);
  if (keep && !result.lossy) {
    const versions = [...(before ? [{ text: textOf(before.buf, encoding), time: before.time, found: true }] : []), { text, auto }];
    history.keep(file, versions, encoding).catch(() => {}); // the save itself worked
  }
  return result;
});
handle('file:added', (file, last) => retry(() => readAdded(file, last)));
handle('bytes:read', readBytes);
let byteSearch = 0;
handle('bytes:stop', () => { byteSearch++; });
handle('bytes:find', (file, job) => { const mine = ++byteSearch; return findBytes(file, job, () => mine !== byteSearch); });
handle('history:list', history.list);
handle('history:read', history.read);
handle('history:gone', history.gone);
handle('history:forget', history.forget);
handle('file:stat', (files) => Promise.all(files.map((f) => stat(f).then((s) => s.mtimeMs, () => null))));

const byName = new Intl.Collator(undefined, { numeric: true }).compare;
handle('dir:list', async (dir) => {
  const shown = (await readdir(dir, { withFileTypes: true })).filter((e) => e.name !== '.git' && e.name !== '.DS_Store');
  const entries = await Promise.all(shown.map(async (e) => {
    const full = path.join(dir, e.name);
    return { name: e.name, path: full, isDir: e.isDirectory() || (e.isSymbolicLink() && await isFolder(full)) };
  }));
  return entries.sort((a, b) => b.isDir - a.isDir || byName(a.name, b.name));
});
handle('dir:index', async (dir) => {
  const files = [];
  for await (const f of walk(dir)) if (files.push(f) >= 30000) break;
  return files;
});
handle('dir:watch', (dir) => {
  folderWatcher?.close();
  folderWatcher = null;
  if (!dir) return;
  let timer = null;
  folderWatcher = watch(dir, { recursive: true }, () => {
    timer ??= setTimeout(() => { timer = null; win?.webContents.send('dir-changed'); }, 250);
  });
  folderWatcher.on('error', () => {});
});

handle('path:create', async (target, isDir) => {
  if (isDir) await mkdir(target);
  else { await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, '', { flag: 'wx' }); }
});
handle('path:rename', async (from, to) => {
  await renamePath(from, to);
  await history.renamed(from, to).catch(() => {});
});
handle('path:trash', (target) => shell.trashItem(target));
handle('path:reveal', (target) => shell.showItemInFolder(target));

handle('notes:list', () => listNotes(notesDir()));
handle('notes:new', () => newNotePath(notesDir()));

function runWorker(workerData, onMessage) {
  return new Promise((resolve) => {
    const worker = new Worker(path.join(__dirname, 'search-worker.js'), { workerData });
    if (workerData.kind === 'search') searchWorker = worker;
    worker.on('message', (m) => {
      if (m.type === 'file') onMessage?.(m);
      else resolve(m.type === 'error' ? { error: m.message } : m);
    });
    worker.on('error', (e) => resolve({ error: e.message }));
    worker.on('exit', () => resolve({ cancelled: true }));
  });
}
// The end of a search is sent the same way as its matches. A reply to the call
// travels separately and can arrive before the last matches do.
handle('search:start', async (id, job) => {
  searchWorker?.terminate();
  const send = (m) => win?.webContents.send('search-result', id, m);
  send(await runWorker({ ...job, kind: 'search' }, send));
});
handle('search:cancel', () => { searchWorker?.terminate(); });
handle('search:replace', (job) => runWorker({ ...job, history: job.keep && userFile('file-history'), kind: 'replace' }));

handle('clipboard:read', () => clipboard.readText());
handle('clipboard:write', (text) => clipboard.writeText(text));
// system: the window follows the light or dark mode of the system, so it must be able to see it.
handle('window:chrome', ({ dark, system, color, symbolColor }) => {
  nativeTheme.themeSource = system ? 'system' : dark ? 'dark' : 'light';
  if (!MAC) win.setTitleBarOverlay({ color, symbolColor, height: 34 });
});
// Resolves once the print window has closed. Changing your mind is not an error.
handle('window:print', (title) => new Promise((resolve) => {
  win.webContents.print({ header: title }, (ok, reason) => resolve(ok || /cancel/i.test(reason) ? {} : { error: reason }));
}));
// Windows only lets people choose their default apps themselves. The name is the one build/installer.nsh registers.
handle('window:default-apps', () => shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(app.getName())}`));
const macMenu = (groups) => drawMacMenu({
  name: app.getName(), groups, quit: () => app.quit(), choose: (id, byKeys) => win?.webContents.send('menu', id, byKeys),
});
handle('menu:set', macMenu);
handle('window:on-top', (on) => { win.setAlwaysOnTop(on); return win.isAlwaysOnTop(); });
handle('window:fullscreen', () => win.setFullScreen(!win.isFullScreen()));
handle('window:quit', () => win.close());
handle('window:flushed', () => {
  flushed = true;
  if (afterFlush) afterFlush(); else win.close();
});

handle('code:check', (job) => checkCode({ ...job, cwd: app.getPath('userData') }));
handle('run:start', runner.start);
handle('run:read', runner.read);
handle('run:write', runner.write);
handle('run:stop', runner.stop);
handle('run:browser', async (file) => {
  // Windows would run a script, whatever language was chosen for it here.
  if (!/\.(x?html?|shtml)$/i.test(file)) throw new Error('Its name has to end in .html.');
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
});

const updates = initUpdates({
  app,
  tell: (update) => win?.webContents.send('update', update),
  saveAll: () => new Promise((resolve) => { afterFlush = resolve; win.webContents.send('flush'); }),
  carryOn: () => { flushed = false; afterFlush = null; },
});
handle('update:check', updates.check);
handle('update:install', updates.install);
handle('update:start', updates.start);
