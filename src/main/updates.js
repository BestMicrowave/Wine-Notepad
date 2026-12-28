// Finds new versions on the project's GitHub releases page and installs them.
import { autoUpdater } from 'electron-updater';

const CHECK_EVERY = 6 * 60 * 60 * 1000;

// tell(update): shows the state in the window. saveAll(): resolves once unsaved text is safe.
// carryOn(): the app stays open after all, so it must save again when it closes.
export function initUpdates({ app, tell, saveAll, carryOn }) {
  autoUpdater.autoDownload = false; // the user decides when
  autoUpdater.logger = null;
  let found = null;
  let installing = false;
  autoUpdater.on('download-progress', ({ percent }) => tell({ state: 'downloading', version: found, percent: Math.floor(percent) }));
  // Errors while checking or downloading also reject the call that caused them.
  let handedOver = false;
  autoUpdater.on('error', () => { if (handedOver) giveUp(); });
  function giveUp() {
    installing = handedOver = false;
    carryOn();
    tell({ state: 'broken', version: found });
  }

  async function check() {
    if (!app.isPackaged || !autoUpdater.isUpdaterActive()) return { state: 'unsupported' };
    if (installing) return { state: 'busy' };
    try {
      const result = await autoUpdater.checkForUpdates();
      found = result?.isUpdateAvailable ? result.updateInfo.version : null;
      return found ? { state: 'available', version: found } : { state: 'current' };
    } catch { return { state: 'failed' }; }
  }

  async function install() {
    if (!found || installing) return;
    installing = true;
    try {
      tell({ state: 'downloading', version: found, percent: 0 });
      await autoUpdater.downloadUpdate();
      tell({ state: 'restarting', version: found });
      await saveAll();
      handedOver = true;
      autoUpdater.quitAndInstall(true, true);
    } catch { giveUp(); }
  }

  async function checkQuietly() {
    const update = await check();
    if (update.state === 'available') tell(update);
  }
  return { check, install, start: () => { checkQuietly(); setInterval(checkQuietly, CHECK_EVERY).unref(); } };
}
