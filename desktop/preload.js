const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('Desktop', {
  platform: 'windows',
  save: (name, buf) => ipcRenderer.invoke('save', name, buf),
  onOpenFiles: cb => ipcRenderer.on('open-files', (e, list) => cb(list)),
});
