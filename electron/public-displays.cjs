const ROUTES = { customer: '/pole', collection: '/collection' };

function installPublicDisplays({ BrowserWindow, ipcMain, screen, getMainWindow }) {
  const windows = new Map();
  ipcMain.handle('pos:open-display', async (event, kind) => {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender !== main.webContents
      || event.senderFrame !== main.webContents.mainFrame || typeof kind !== 'string' || !Object.hasOwn(ROUTES, kind)) {
      return { ok: false, error: 'Open the display from the cashier screen.' };
    }
    let url;
    try {
      url = new URL(main.webContents.getURL());
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Not ready');
      url.pathname = ROUTES[kind]; url.search = ''; url.hash = '';
    } catch { return { ok: false, error: 'Wait for the cashier screen to finish opening, then retry.' }; }
    const existing = windows.get(kind);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show(); existing.focus();
      return { ok: true };
    }
    const primary = screen.getDisplayMatching(main.getBounds());
    const occupied = new Set([...windows.values()].filter(win => !win.isDestroyed()).map(win => screen.getDisplayMatching(win.getBounds()).id));
    const second = screen.getAllDisplays().find(display => display.id !== primary.id && !occupied.has(display.id));
    const win = new BrowserWindow({
      ...(second ? second.workArea : { width: Math.min(1000, primary.workArea?.width || 1000), height: Math.min(720, primary.workArea?.height || 720) }),
      title: kind === 'customer' ? 'Tillmatics customer display' : 'Tillmatics collection screen',
      backgroundColor: '#0a0a0a', autoHideMenuBar: true,
      // No staff bridge or Node access on customer-facing screens.
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    windows.set(kind, win);
    win.on('page-title-updated', event => event.preventDefault());
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('render-process-gone', () => { if (!win.isDestroyed()) win.destroy(); });
    win.webContents.on('will-navigate', (event, target) => { if (target !== url.href) event.preventDefault(); });
    win.on('closed', () => { if (windows.get(kind) === win) windows.delete(kind); });
    if (second) win.maximize();
    let timer;
    try {
      await Promise.race([win.loadURL(url.href), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Display timed out')), 20_000); })]);
      return { ok: true };
    } catch {
      if (!win.isDestroyed()) win.destroy();
      return { ok: false, error: 'The display could not connect. Check the restaurant service and try again.' };
    } finally { clearTimeout(timer); }
  });
}

module.exports = { installPublicDisplays };
