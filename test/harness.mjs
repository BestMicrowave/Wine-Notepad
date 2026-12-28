// Starts the real app in a scratch folder. Set APP_BIN to test a packaged build
// and SHOTS to a folder to keep screenshots. SLOW=8 slows the window down eightfold,
// which shows up tests that look before the app has drawn.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

// Electron downloads itself when it is first asked for, so a packaged build doesn't ask.
const packaged = process.env.APP_BIN;
export const binary = packaged ? { path: packaged, args: [] } : { path: (await import('electron')).default, args: ['.'] };

export const mac = process.platform === 'darwin';
// The tests press the keys used on Windows and Linux. A Mac has Command in place of Ctrl, and these.
const ON_MAC = {
  Home: 'Meta+ArrowLeft', End: 'Meta+ArrowRight', 'Control+Home': 'Meta+ArrowUp', 'Control+End': 'Meta+ArrowDown',
  'Control+Shift+ArrowRight': 'Alt+Shift+ArrowRight', 'Control+G': 'Control+g', 'Control+q': 'Control+q', 'Control+Shift+q': 'Control+Shift+q',
  'Control+Alt+H': 'Control+Meta+h', 'Control+Alt+F': 'Control+Meta+Shift+f', 'Control+Alt+D': 'Meta+Alt+c', 'Alt+Shift+Digit2': 'Meta+Alt+Digit2',
};
const pressed = (k) => (mac ? ON_MAC[k] ?? k.replace('Control+', 'Meta+') : k);

// GitHub's machines sometimes stand still for several seconds.
export async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`timed out: ${check}`);
    await new Promise((r) => setTimeout(r, 60));
  }
}

export function makeApp() {
  const root = mkdtempSync(path.join(tmpdir(), 'wine-editor-'));
  const errors = [];
  let app;
  let page;
  let pid;

  // Resolves once the app has ended, and says what was left if it did not.
  async function ended(stop) {
    const done = app.waitForEvent('close');
    await stop();
    await done.catch((e) => {
      let running = true;
      try { process.kill(pid, 0); } catch { running = false; }
      throw new Error(`the app did not close (its process is ${running ? 'still running' : 'gone'})`, { cause: e });
    });
  }

  const self = {
    root,
    // Errors in the window since the first start, and helper processes that crashed since the last.
    problems: async () => [...errors, ...await app.evaluate(() => globalThis.gone).catch(() => [])],
    get page() { return page; },
    // ownProfile: let the app pick its own data and notes folders, inside env.
    async launch(...args) { return self.start({ args }); },
    async start({ args = [], env = {}, ownProfile = false, wait = true }) {
      app = await _electron.launch({
        executablePath: binary.path,
        args: [...binary.args, '--no-sandbox', ...(ownProfile ? [] : [`--user-data-dir=${path.join(root, 'user')}`]), ...args],
        env: { ...process.env, ...(ownProfile ? {} : { WINE_NOTES_DIR: path.join(root, 'notes') }), ...env },
      });
      page = await app.firstWindow();
      // The graphics or another helper process ending by itself, which the window recovers from without a word.
      await app.evaluate(({ app: a }) => { globalThis.gone = []; a.on('child-process-gone', (_e, { type, reason }) => { if (reason !== 'clean-exit') globalThis.gone.push(`${type} ${reason}`); }); });
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/inline event handler|404/.test(m.text())) errors.push(m.text()); });
      if (process.env.SLOW) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) });
      if (wait) { await page.waitForSelector('body[data-ready]'); await page.waitForTimeout(200); pid = await app.evaluate(() => process.pid); }
      return page;
    },
    quit: () => ended(() => { page.evaluate(() => { window.api.quit(); }).catch(() => {}); }),
    // Not app.process(): on Windows that is the shell Playwright starts the app from.
    kill: () => ended(() => process.kill(pid, 'SIGKILL')),
    async dispose() { await app?.close().catch(() => {}); rmSync(root, { recursive: true, force: true }); },
    evaluate: (fn, arg) => app.evaluate(fn, arg),
    stub: (name, value) => app.evaluate(({ dialog }, [n, v]) => { dialog[n] = async () => v; }, [name, value]),
    key: (k) => page.keyboard.press(pressed(k)),
    type: (t) => page.keyboard.type(t),
    tabs: () => page.locator('.tab .name').allTextContents(),
    text: async () => (await page.locator('.pane:not([hidden]) .view-lines').first().innerText()).replace(/\u00a0/g, ' '),
    async command(name) { await self.key('Control+Shift+P'); await self.type(name); await self.key('Enter'); await page.waitForTimeout(150); },
    // What a menu of the menu bar shows: [{ label, keys, checked }].
    async menu(name) {
      if (mac) return app.evaluate(({ Menu }, n) => Menu.getApplicationMenu().items.find((i) => i.label === n).submenu.items.filter((i) => i.type !== 'separator').map((i) => ({ label: i.label, keys: i.accelerator || '', checked: i.checked })), name);
      await page.locator('#menubar button', { hasText: name }).click();
      const items = await page.locator('#menu button').evaluateAll((list) => list.map((b) => ({ label: b.querySelector('.label').textContent, keys: b.querySelector('.keys')?.textContent || '', checked: b.classList.contains('checked') })));
      await page.keyboard.press('Escape');
      return items;
    },
    async pick(name, label) {
      if (mac) return app.evaluate(({ Menu }, [n, l]) => Menu.getApplicationMenu().items.find((i) => i.label === n).submenu.items.find((i) => i.label === l).click(), [name, label]);
      await page.locator('#menubar button', { hasText: name }).click();
      await page.locator('#menu button', { hasText: label }).click();
    },
    answer: (label) => page.locator('#ask-buttons button', { hasText: label }).click(),
    shot: (name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }),
  };
  return self;
}
