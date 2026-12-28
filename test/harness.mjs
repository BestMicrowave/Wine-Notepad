// Starts the real app in a scratch folder. Set APP_BIN to test a packaged build
// and SHOTS to a folder to keep screenshots. SLOW=8 slows the window down eightfold,
// which shows up tests that look before the app has drawn.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';

const packaged = process.env.APP_BIN;
export const binary = { path: packaged || electronPath, args: packaged ? [] : ['.'] };

export async function until(check, ms = 6000) {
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
    errors,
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
    key: (k) => page.keyboard.press(k),
    type: (t) => page.keyboard.type(t),
    tabs: () => page.locator('.tab .name').allTextContents(),
    text: async () => (await page.locator('.pane:not([hidden]) .view-lines').first().innerText()).replace(/\u00a0/g, ' '),
    async command(name) { await self.key('Control+Shift+P'); await self.type(name); await self.key('Enter'); await page.waitForTimeout(150); },
    answer: (label) => page.locator('#ask-buttons button', { hasText: label }).click(),
    shot: (name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }),
  };
  return self;
}
