const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('recovery', {
  retry: () => ipcRenderer.invoke('pos:recovery-retry'),
  logs: () => ipcRenderer.invoke('pos:recovery-logs'),
});
