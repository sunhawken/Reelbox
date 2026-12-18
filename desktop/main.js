// Reelbox for Windows: the same app as the Android build, served offline from ./www
const { app, BrowserWindow, protocol, session, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

const ROOT = path.join(__dirname, 'www');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain' };
let win = null;

if (!app.requestSingleInstanceLock()) app.quit();

function openPaths(list) {
  const files = list.filter(p => p && !p.startsWith('-') && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!files.length || !win) return;
  const payload = files.map(p => ({ name: path.basename(p), data: fs.readFileSync(p) }));
  win.webContents.send('open-files', payload);
}

app.on('second-instance', (e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); openPaths(argv.slice(1)); } });

app.whenReady().then(() => {
  protocol.handle('app', req => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname); if (p === '/' || !p) p = '/index.html';
    const f = path.normalize(path.join(ROOT, p));
    if (!f.startsWith(ROOT)) return new Response('Forbidden', { status: 403 });
    try { return new Response(fs.readFileSync(f), { headers: { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' } }); }
    catch (e) { return new Response('Not found', { status: 404 }); }
  });
  const ok = new Set(['media', 'fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ok.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ok.has(perm));

  ipcMain.handle('save', async (e, name, buf) => {
    const kind = /\.(mp4|webm|mov)$/i.test(name) ? 'videos' : /\.(png|jpe?g)$/i.test(name) ? 'pictures' : 'downloads';
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath(kind), name) });
    if (r.canceled || !r.filePath) return 'cancel';
    try { fs.writeFileSync(r.filePath, Buffer.from(buf)); shell.showItemInFolder(r.filePath); return 'ok'; } catch (err) { return String(err.message || err); }
  });

  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 600, backgroundColor: '#0b0d12', title: 'Reelbox',
    icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i')) { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  win.loadURL('app://reelbox/index.html');
  win.webContents.once('did-finish-load', () => setTimeout(() => openPaths(process.argv.slice(1)), 600));
  if (process.env.REELBOX_SMOKE) {   // CI/dev smoke test: log console errors, snapshot, quit
    win.webContents.on('console-message', (e, lvl, msg) => { if (lvl >= 2) console.log('[page]', msg); });
    setTimeout(async () => { const img = await win.webContents.capturePage(); fs.writeFileSync(process.env.REELBOX_SMOKE, img.toPNG()); console.log('desktop:', await win.webContents.executeJavaScript('!!window.Desktop')); app.quit(); }, +(process.env.REELBOX_SMOKE_MS || 8000));
  }
});
app.on('window-all-closed', () => app.quit());
