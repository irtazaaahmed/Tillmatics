const { contextBridge, ipcRenderer } = module.require('electron');

/**
 * The only surface the renderer gets. It mirrors `PosDesktopBridge` in
 * lib/print-bridge.ts exactly — if the two drift, the renderer silently keeps using
 * the browser path, which is the opposite of a useful failure.
 */
contextBridge.exposeInMainWorld('posDesktop', {
  openDisplay: (kind) => ipcRenderer.invoke('pos:open-display', kind),
  printers: () => ipcRenderer.invoke('pos:printers'),
  print: (request) => ipcRenderer.invoke('pos:print', request),
  printRaw: (request) => ipcRenderer.invoke('pos:raw', request),
  printImage: (request) => ipcRenderer.invoke('pos:print-image', request),
  waStatus: () => ipcRenderer.invoke('pos:wa-status'),
  waConnect: () => ipcRenderer.invoke('pos:wa-connect'),
  waDisconnect: () => ipcRenderer.invoke('pos:wa-disconnect'),
  waSendImage: (request) => ipcRenderer.invoke('pos:wa-send-image', request),
  vaultEncrypt: (plainText) => ipcRenderer.invoke('pos:vault-encrypt', plainText),
  vaultDecrypt: (cipherText) => ipcRenderer.invoke('pos:vault-decrypt', cipherText),
  storageLoad: () => ipcRenderer.invoke('pos:storage-load'),
  storageSave: (payload) => ipcRenderer.invoke('pos:storage-save', payload),
});
