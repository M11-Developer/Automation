const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('m11Automation', {
  desktop: true,
  platform: process.platform,
  appVersion: '1.0.1',
  runWorkflow: (workflow) => ipcRenderer.invoke('m11:run-workflow', workflow),
  onRunProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('m11:run-progress', listener);
    return () => ipcRenderer.removeListener('m11:run-progress', listener);
  },
  openExternal: (url) => ipcRenderer.invoke('m11:open-external', url),
  getSystemInfo: () => ipcRenderer.invoke('m11:system-info'),
  showNotification: (title, body) => ipcRenderer.invoke('m11:notify', title, body),
});
