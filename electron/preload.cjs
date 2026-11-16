const { contextBridge, ipcRenderer } = module.require('electron');

/**
 * The only surface the renderer gets. It mirrors `PosDesktopBridge` in
 * lib/print-bridge.ts exactly — if the two drift, the renderer silently keeps using
 * the browser path, which is the opposite of a useful failure.
 */
contextBridge.exposeInMainWorld('posDesktop', {
  printers: () => ipcRenderer.invoke('pos:printers'),
  print: (request) => ipcRenderer.invoke('pos:print', request),
  printRaw: (request) => ipcRenderer.invoke('pos:raw', request),
  printImage: (request) => ipcRenderer.invoke('pos:print-image', request),
});
