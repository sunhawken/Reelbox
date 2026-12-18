const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('Desktop', {
  platform: 'windows',
  save: (name, buf) => ipcRenderer.invoke('save', name, new Uint8Array(buf)),
  onOpenFiles: cb => ipcRenderer.on('open-files', (e, list) => cb(list)),
  // phone link
  linkSend: data => ipcRenderer.send('link-send', typeof data === 'string' ? data : new Uint8Array(data)),
  onLinkMsg: cb => ipcRenderer.on('link-msg', (e, data) => cb(data)),
  onLinkStatus: cb => ipcRenderer.on('link-status', (e, s) => cb(s)),
  linkStatus: () => ipcRenderer.invoke('link-status'),
  linkNewCode: () => ipcRenderer.invoke('link-newcode'),
  // Windows wallpaper
  setWallpaper: (name, buf, kind) => ipcRenderer.invoke('wallpaper-set', name, new Uint8Array(buf), kind),
  stopWallpaper: () => ipcRenderer.invoke('wallpaper-stop'),
  wallpaperStatus: () => ipcRenderer.invoke('wallpaper-status'),
  wallpaperStartup: on => ipcRenderer.invoke('wallpaper-startup', on),
});
