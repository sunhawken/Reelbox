const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('Desktop', {
  platform: 'windows',
  save: (name, buf) => ipcRenderer.invoke('save', name, new Uint8Array(buf)),
  onOpenFiles: cb => ipcRenderer.on('open-files', (e, list) => cb(list)),
  // The renderer supplies a genuine user-selected File, never an arbitrary URL.
  convertBlendFile: (file, options) => ipcRenderer.invoke('blend-convert', webUtils.getPathForFile(file), options),
  pickBlend: options => ipcRenderer.invoke('blend-pick', options),
  onBlendProgress: cb => ipcRenderer.on('blend-progress', (e, message) => cb(message)),
  onOpenUrls: cb => ipcRenderer.on('open-urls', (e, list) => cb(list)),
  releaseModelUrl: url => ipcRenderer.invoke('model-release', url),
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
