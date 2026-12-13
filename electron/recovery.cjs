const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LIMIT = 256 * 1024;
// Diagnostics deliberately exclude messages, stacks, URLs and renderer content.
function createLogger(directory, version) {
  return (event, details = {}) => {
    try {
      fs.mkdirSync(directory, { recursive: true });
      const file = path.join(directory, 'desktop.log');
      if (fs.existsSync(file) && fs.statSync(file).size >= LIMIT) {
        fs.rmSync(`${file}.1`, { force: true });
        fs.renameSync(file, `${file}.1`);
      }
      const record = { time: new Date().toISOString(), event, version };
      if (Number.isInteger(details.code)) record.code = details.code;
      if (/^ERR_[A-Z_]{1,60}$/.test(details.code || '')) record.code = details.code;
      if (['SERVICE_MISSING', 'SERVICE_EXITED_OR_PORT_BUSY', 'SERVICE_START_TIMEOUT'].includes(details.code)) record.code = details.code;
      if (['clean-exit', 'abnormal-exit', 'killed', 'crashed', 'oom', 'launch-failed', 'integrity-failure'].includes(details.reason)) record.reason = details.reason;
      fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
    } catch { /* diagnostics must never prevent recovery */ }
  };
}

function installRecovery({ app, BrowserWindow, ipcMain, shell, dialog }) {
  const directory = path.join(app.getPath('userData'), 'desktop-logs');
  const log = createLogger(directory, app.getVersion());
  const recoveryFile = path.join(__dirname, 'recovery.html');
  const recoveryUrl = pathToFileURL(recoveryFile).href;
  let recoveryWindow;
  let active;
  let busy = false;
  const trusted = (event) => recoveryWindow && !recoveryWindow.isDestroyed()
    && event.sender === recoveryWindow.webContents && event.sender.getURL() === recoveryUrl;

  async function show(win, retry, reason) {
    if (app.isQuitting || !win || win.isDestroyed()) return;
    active = { win, retry };
    log(reason);
    if (recoveryWindow && !recoveryWindow.isDestroyed()) {
      recoveryWindow.show();
      recoveryWindow.focus();
      return;
    }
    recoveryWindow = new BrowserWindow({
      width: 620, height: 460, resizable: false, autoHideMenuBar: true,
      title: 'Tillmatics recovery',
      webPreferences: { preload: path.join(__dirname, 'recovery-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    recoveryWindow.setMenu(null);
    recoveryWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    recoveryWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    recoveryWindow.on('closed', () => {
      recoveryWindow = null;
      if (active && !app.isQuitting) app.quit();
    });
    try { await recoveryWindow.loadFile(recoveryFile); }
    catch {
      log('recovery-load-failed');
      dialog.showErrorBox('Tillmatics could not load', 'Close and reopen Tillmatics. Diagnostic logs are in the desktop-logs folder inside the application data folder.');
    }
  }

  ipcMain.handle('pos:recovery-retry', async (event) => {
    if (!trusted(event) || !active || busy) return { ok: false };
    busy = true;
    const current = active;
    log('retry');
    try {
      await current.retry();
      active = null;
      if (recoveryWindow && !recoveryWindow.isDestroyed()) recoveryWindow.close();
      current.win.show();
      current.win.focus();
      log('recovered');
      return { ok: true };
    } catch (error) {
      log('retry-failed', { code: error.code });
      return { ok: false };
    } finally { busy = false; }
  });
  ipcMain.handle('pos:recovery-logs', async (event) => {
    if (!trusted(event)) return { ok: false };
    try {
      fs.mkdirSync(directory, { recursive: true });
      return { ok: !(await shell.openPath(directory)) };
    } catch { return { ok: false }; }
  });
  process.on('uncaughtExceptionMonitor', (error) => log('main-exception', { code: error.code }));
  app.on('child-process-gone', (_event, details) => log('child-process-gone', { reason: details.reason, code: details.exitCode }));
  log('started');

  return { log, show, attach(win, retry) {
    win.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // ignore cancelled navigation and subresources
      log('load-failed', { code });
      void show(win, retry, 'load-recovery');
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      if (app.isQuitting) return;
      log('renderer-gone', { reason: details.reason, code: details.exitCode });
      void show(win, retry, 'renderer-recovery');
    });
    let prompting = false;
    win.on('unresponsive', async () => {
      if (prompting || app.isQuitting || active) return;
      prompting = true;
      log('unresponsive');
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', title: 'Tillmatics is taking longer',
          message: 'Wait for the till, or reload it?',
          detail: 'Reloading may discard work that has not been saved. Check any pending payment or print before repeating it.',
          buttons: ['Keep waiting', 'Reload'], defaultId: 0, cancelId: 0,
        });
        if (response === 1 && !win.isDestroyed()) await show(win, retry, 'unresponsive-recovery');
      } catch { log('unresponsive-prompt-failed'); }
      finally { prompting = false; }
    });
    win.on('closed', () => {
      if (active?.win !== win) return;
      active = null;
      if (recoveryWindow && !recoveryWindow.isDestroyed()) recoveryWindow.close();
    });
    return async () => {
      try { await retry(); }
      catch (error) {
        log('startup-load-failed', { code: error.code });
        await show(win, retry, 'startup-recovery');
      }
    };
  } };
}

module.exports = { createLogger, installRecovery, LIMIT };
