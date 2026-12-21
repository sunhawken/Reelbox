// Reelbox for Windows: the same app as the Android build, served offline from ./www
//  + phone link (pairing, live settings sync, model transfer) over the local network:
//    Wi-Fi, USB tethering or Bluetooth tethering all give the phone and PC a shared network
//  + live video wallpaper pinned behind the desktop icons (and still-image wallpapers)
const { app, BrowserWindow, protocol, session, ipcMain, dialog, shell, Menu, Tray, nativeImage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const { Readable } = require('node:stream');
const { requiresConversion, findBlender, convertBlend } = require('./blender');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

const ROOT = path.join(__dirname, 'www');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const LINK_PORT = 47800, BEACON_PORT = 47801;
let win = null, tray = null, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();

// ---------- small persistent config ----------
const cfgPath = () => path.join(app.getPath('userData'), 'reelbox-desktop.json');
let cfg = {};
function loadCfg() { try { cfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch (e) { cfg = {}; } cfg.tokens = cfg.tokens || []; }
function saveCfg() { try { fs.writeFileSync(cfgPath(), JSON.stringify(cfg, null, 1)); } catch (e) { } }

// A short-lived opaque URL serves a user-chosen file without sending a gigabyte
// over Electron IPC. Only registered paths are available to the renderer.
const modelUrls = new Map();
function modelUrl(file, name = path.basename(file), temporaryDir = null) {
  const id = crypto.randomUUID();
  modelUrls.set(id, { file, temporaryDir });
  return { name, url: 'app://reelbox/model-import/' + id };
}
function releaseModelUrl(url) {
  const id = String(url || '').split('/').pop(), entry = modelUrls.get(id);
  if (!entry) return;
  modelUrls.delete(id);
  if (entry.temporaryDir) fs.rm(entry.temporaryDir, { recursive: true, force: true }, () => {});
}
ipcMain.handle('model-release', (e, url) => releaseModelUrl(url));
let converting = false;
function blendProgress(message) { if (win && !win.isDestroyed()) win.webContents.send('blend-progress', message); }
async function convertPath(source, options = {}) {
  if (converting) throw new Error('A Blender conversion is already running.');
  if (!source || !/\.blend$/i.test(source)) throw new Error('Select a local .blend file (extract it from any ZIP first).');
  converting = true;
  let dir;
  try {
    let executable = findBlender(cfg.blender);
    if (!executable) {
      const chosen = await dialog.showOpenDialog(win, { title: 'Locate Blender (blender.exe)', properties: ['openFile'], filters: process.platform === 'win32' ? [{ name: 'Blender', extensions: ['exe'] }] : [] });
      if (chosen.canceled) return null;
      executable = findBlender(chosen.filePaths[0]);
      if (!executable) throw new Error('Blender was not found. Install Blender 5.1 or newer and select blender.exe.');
      cfg.blender = executable; saveCfg();
    }
    dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'reelbox-blend-'));
    const destination = path.join(dir, 'converted.glb');
    const script = app.isPackaged ? path.join(process.resourcesPath, 'convert_blend.py') : path.join(__dirname, 'tools', 'convert_blend.py');
    blendProgress('Opening Blender scene…');
    await convertBlend({ executable, source, destination, script, textureSize: options.textureSize || 2048, scope: options.scope || 'character', animations: options.animations === true, expressions: options.expressions !== false, frameStep: options.frameStep || 4, progress: blendProgress });
    return modelUrl(destination, path.basename(source, path.extname(source)) + '.glb', dir);
  } catch (e) {
    if (dir) fs.rm(dir,{recursive:true,force:true},()=>{});
    throw e;
  } finally { converting = false; blendProgress(''); }
}
ipcMain.handle('blend-convert', (e, source, options) => convertPath(source, options));
ipcMain.handle('blend-pick', async (e, options) => {
  const chosen = await dialog.showOpenDialog(win, { title: 'Open Blender scene', properties: ['openFile'], filters: [{name:'Blender scene',extensions:['blend']}] });
  if (chosen.canceled) return null;
  return convertPath(chosen.filePaths[0], options);
});
async function openPaths(list) {
  const files = list.filter(p => p && !p.startsWith('-') && /\.(blend|glb|gltf|fbx|zip|png|jpe?g|tga|bmp|webp|gif|json|txt|bin)$/i.test(p) && fs.existsSync(p) && fs.statSync(p).isFile());
  if (!files.length || !win) return;
  if (list.includes('--resume-backup') || list.includes('--play-on-recent')) {
  win.webContents.send('open-files', files.map(p => ({ name: path.basename(p), resume: list.includes('--resume-backup'), playRecent: list.includes('--play-on-recent'), data: fs.readFileSync(p) })));
    return;
  }
  try {
    const urls = [];
    for (const file of files) {
      if (requiresConversion(file, fs.statSync(file).size)) {
        const converted = await convertPath(file);
        if (converted) urls.push(converted);
      } else urls.push(modelUrl(file));
    }
    if (urls.length && win) win.webContents.send('open-urls', urls);
  } catch (error) { dialog.showErrorBox('Could not open model', String(error.message || error)); }

}
app.on('second-instance', (e, argv) => {   // e.g. the Start-menu icon while only the background wallpaper is running
  if (!win) { createMain(); win.webContents.once('did-finish-load', () => setTimeout(() => openPaths(argv.slice(1)), 600)); }
  else { showMain(); openPaths(argv.slice(1)); }
});
function showMain() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

// ---------- phone link ----------
const link = { wss: null, clients: new Set(), code: String(crypto.randomInt(100000, 1000000)), beacon: null, timer: null };
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const ip = a.address.split('.').map(Number), m = a.netmask.split('.').map(Number);
    out.push({ name, ip: a.address, bcast: ip.map((v, i) => (v & m[i]) | (~m[i] & 255)).join('.') });
  }
  return out;
}
function linkStatus() {
  const s = { code: link.code, port: LINK_PORT, addresses: lanAddresses().map(a => ({ name: a.name, ip: a.ip })), clients: [...link.clients].map(c => c.device || 'Phone'), name: os.hostname(), listening: !!link.wss, error: link.error || '' };
  if (win) win.webContents.send('link-status', s);
  return s;
}
function startLink() {
  let WebSocketServer;
  try { ({ WebSocketServer } = require('ws')); } catch (e) { link.error = 'link module missing'; return; }
  try {
    link.wss = new WebSocketServer({ port: LINK_PORT, maxPayload: 64 * 1024 * 1024 });
    link.wss.on('error', e => { link.error = String(e.message || e); link.wss = null; linkStatus(); });
  } catch (e) { link.error = String(e.message || e); return; }
  // heartbeat: a phone that drops off the network (hotspot off, cable out) never sends a close, so ping it and
  // drop it when it stops answering; the {t:'hb'} text lets the phone notice a vanished PC the same way
  setInterval(() => {
    for (const c of link.wss ? link.wss.clients : []) {
      if (c.alive === false) { c.terminate(); continue; }
      c.alive = false; try { c.ping(); if (c.authed) c.send('{"t":"hb"}'); } catch (e) { }
    }
  }, 8000);
  link.wss.on('connection', (ws, req) => {
    ws.authed = false; ws.addr = req.socket.remoteAddress; ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (data, isBinary) => {
      ws.alive = true;
      if (!ws.authed) {
        if (isBinary) return ws.close();
        let m; try { m = JSON.parse(data.toString()); } catch (e) { return ws.close(); }
        if (m.t !== 'hello') return ws.close();
        const okToken = m.token && cfg.tokens.includes(m.token), okCode = m.code && String(m.code) === link.code;
        if (!okToken && !okCode) { ws.send(JSON.stringify({ t: 'denied', why: 'Wrong pairing code' })); return setTimeout(() => ws.close(), 200); }
        let token = m.token;
        if (!okToken) { token = crypto.randomBytes(16).toString('hex'); cfg.tokens = [...cfg.tokens.slice(-7), token]; saveCfg(); }
        ws.authed = true; ws.device = String(m.device || 'Phone').slice(0, 40); link.clients.add(ws);
        ws.send(JSON.stringify({ t: 'welcome', token, name: os.hostname() }));
        linkStatus(); if (win) win.webContents.send('link-msg', JSON.stringify({ t: 'peer', on: true, device: ws.device }));
        return;
      }
      if (!win) return;
      if (isBinary) { const b = Buffer.isBuffer(data) ? data : Buffer.concat(data); win.webContents.send('link-msg', b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
      else win.webContents.send('link-msg', data.toString());
    });
    ws.on('close', () => { if (link.clients.delete(ws)) { linkStatus(); if (win) win.webContents.send('link-msg', JSON.stringify({ t: 'peer', on: link.clients.size > 0 })); } });
    ws.on('error', () => { });
  });
  // announce on every local network so the phone can find this PC
  link.beacon = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  link.beacon.on('error', () => { });
  link.beacon.bind(() => { try { link.beacon.setBroadcast(true); } catch (e) { } });
  link.timer = setInterval(() => {
    const msg = Buffer.from(JSON.stringify({ app: 'reelbox', name: os.hostname(), port: LINK_PORT, v: 1 }));
    const targets = new Set(['255.255.255.255', ...lanAddresses().map(a => a.bcast)]);
    for (const t of targets) try { link.beacon.send(msg, BEACON_PORT, t); } catch (e) { }
  }, 1000);
}
ipcMain.on('link-send', (e, data) => {
  const payload = typeof data === 'string' ? data : Buffer.from(data);
  for (const c of link.clients) if (c.readyState === 1) c.send(payload);
});
ipcMain.handle('link-status', () => linkStatus());
ipcMain.handle('link-newcode', () => { link.code = String(crypto.randomInt(100000, 1000000)); cfg.tokens = []; saveCfg(); for (const c of link.clients) c.close(); return linkStatus(); });

// ---------- Windows wallpaper ----------
const wp = { win: null, file: null };
let W32 = null;
function win32() {
  if (W32 !== null) return W32;
  try {
    const koffi = require('koffi'), u = koffi.load('user32.dll');
    const EnumProc = koffi.proto('bool __stdcall EnumWindowsProc(intptr_t hwnd, intptr_t lp)');
    koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
    W32 = {
      koffi, EnumProc,
      FindWindowW: u.func('intptr_t __stdcall FindWindowW(str16 cls, str16 name)'),
      FindWindowExW: u.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 name)'),
      SendMessageTimeoutW: u.func('intptr_t __stdcall SendMessageTimeoutW(intptr_t hwnd, uint32_t msg, uintptr_t w, intptr_t l, uint32_t flags, uint32_t timeout, _Out_ uintptr_t *res)'),
      EnumWindows: u.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lp)'),
      SetParent: u.func('intptr_t __stdcall SetParent(intptr_t child, intptr_t parent)'),
      SystemParametersInfoW: u.func('bool __stdcall SystemParametersInfoW(uint32_t action, uint32_t param, str16 pv, uint32_t ini)'),
      ShowWindow: u.func('bool __stdcall ShowWindow(intptr_t hwnd, int cmd)'),
      RedrawWindow: u.func('bool __stdcall RedrawWindow(intptr_t hwnd, void *rect, intptr_t rgn, uint32_t flags)'),
      GetParent: u.func('intptr_t __stdcall GetParent(intptr_t hwnd)'),
      GetWindowLongPtrW: u.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int idx)'),
      SetWindowLongPtrW: u.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int idx, intptr_t v)'),
      SetWindowPos: u.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      GetWindowRect: u.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ RECT *r)'),
    };
  } catch (e) { console.warn('win32 unavailable', e); W32 = false; }
  return W32;
}
const hwndOf = bw => { const b = bw.getNativeWindowHandle(); return b.length >= 8 ? b.readBigInt64LE(0) : BigInt(b.readInt32LE(0)); };
const nz = h => h !== 0 && h !== 0n && h != null;
/** where to put the wallpaper window: { parent, below } — `below` is the icon view to sit under (24H2+), or 0 */
function desktopLayer() {
  const w = win32(); if (!w) return null;
  const progman = w.FindWindowW('Progman', null); if (!nz(progman)) return null;
  w.SendMessageTimeoutW(progman, 0x052C, 0xD, 0x1, 0, 1000, [0]);   // ask Explorer to spawn the WorkerW layer
  w.SendMessageTimeoutW(progman, 0x052C, 0, 0, 0, 1000, [0]);
  // Windows 11 24H2 and later: the icons (SHELLDLL_DefView) live inside Progman, with the wallpaper WorkerW
  // as a child of Progman under them. We become a child of Progman, between the two.
  const innerView = w.FindWindowExW(progman, 0, 'SHELLDLL_DefView', null);
  if (nz(innerView)) return { parent: progman, below: innerView };
  // Windows 10 / older 11: the icons live in a top-level WorkerW; the wallpaper WorkerW is the next one after it
  let worker = 0;
  const cb = w.koffi.register((hwnd) => {
    const view = w.FindWindowExW(hwnd, 0, 'SHELLDLL_DefView', null);
    if (nz(view)) { const ww = w.FindWindowExW(0, hwnd, 'WorkerW', null); if (nz(ww)) worker = ww; }
    return true;
  }, w.koffi.pointer(w.EnumProc));
  try { w.EnumWindows(cb, 0); } finally { w.koffi.unregister(cb); }
  return nz(worker) ? { parent: worker, below: 0 } : null;
}
/** pin a window into the desktop layer, covering the primary screen (physical pixels, so any DPI scaling works) */
function pinToDesktop(bw, layer) {
  const w = win32(), h = Number(hwndOf(bw));
  const GWL_STYLE = -16, WS_CHILD = 0x40000000, WS_POPUP = 0x80000000;
  const style = BigInt(w.GetWindowLongPtrW(h, GWL_STYLE));
  w.SetWindowLongPtrW(h, GWL_STYLE, Number((style & ~BigInt(WS_POPUP)) | BigInt(WS_CHILD)));
  w.SetParent(h, layer.parent);
  const pr = {}; w.GetWindowRect(layer.parent, pr);
  const r = screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds);   // physical pixels
  // SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED (+ SWP_NOZORDER when there is nothing to sit under)
  w.SetWindowPos(h, layer.below || 0, r.x - pr.left, r.y - pr.top, r.width, r.height, 0x0010 | 0x0040 | 0x0020 | (layer.below ? 0 : 0x0004));
  bw.showInactive();   // Chromium only paints once Electron itself has shown the window (else it stays blank white)
}
function setStill(file) {
  const w = win32(); if (!w) return 'Windows wallpaper control isn’t available';
  return w.SystemParametersInfoW(20, 0, file, 3) ? 'ok' : 'Windows refused the image';
}
function stopLive(refresh = true) {
  if (wp.win) { try { wp.win.destroy(); } catch (e) { } wp.win = null; }
  cfg.live = null; saveCfg(); updateTray();
  // repaint the normal wallpaper. (Not by re-applying the registry file: that would turn Spotlight / slideshow into a fixed picture.)
  if (refresh && wp.layer) try { win32().RedrawWindow(wp.layer.parent, null, 0, 0x1 | 0x4 | 0x80 | 0x100); } catch (e) { }   // INVALIDATE|ERASE|ALLCHILDREN|UPDATENOW
  // the window was only kept (hidden) for the wallpaper: with no wallpaper and no tray icon, really quit
  if (refresh && (!win || !win.isVisible())) { quitting = true; app.quit(); }
}
function startLive(file) {
  if (process.platform !== 'win32') return 'Live wallpapers only work on Windows';
  const layer = desktopLayer(); if (!layer) return 'Couldn’t find the Windows desktop layer';
  if (wp.win) try { wp.win.destroy(); } catch (e) { }
  const pb = screen.getPrimaryDisplay().bounds;
  const html = path.join(path.dirname(file), 'wallpaper.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:cover}</style><video src="${encodeURIComponent(path.basename(file))}" autoplay loop muted playsinline></video>`);
  const bw = new BrowserWindow({ x: pb.x, y: pb.y, width: pb.width, height: pb.height, frame: false, show: false, skipTaskbar: true, focusable: false, resizable: false, hasShadow: false, backgroundColor: '#000000', webPreferences: { backgroundThrottling: false } });
  bw.setMenu(null); bw.loadFile(html);
  bw.once('ready-to-show', () => { try { pinToDesktop(bw, layer); } catch (e) { console.warn('wallpaper pin failed', e); } });
  wp.win = bw; wp.file = file; wp.layer = layer; cfg.live = file; saveCfg(); updateTray();
  return 'ok';
}
ipcMain.handle('wallpaper-set', async (e, name, buf, kind) => {
  try {
    const dir = path.join(app.getPath('userData'), 'wallpapers'); fs.mkdirSync(dir, { recursive: true });
    const safe = String(name || 'wallpaper').replace(/[^\w.\- ]+/g, '_').slice(-80);
    const file = path.join(dir, Date.now() + '_' + safe); fs.writeFileSync(file, Buffer.from(buf));
    for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (p !== file && !/\.html$/.test(f) && (Date.now() - fs.statSync(p).mtimeMs) > 864e5 * 3 && p !== cfg.live && p !== cfg.still) try { fs.unlinkSync(p); } catch (x) { } }
    if (kind === 'image' || /\.(png|jpe?g|bmp)$/i.test(file)) { stopLive(false); const r = setStill(file); if (r === 'ok') { cfg.still = file; saveCfg(); } return r; }
    return startLive(file);
  } catch (err) { return String(err.message || err); }
});
ipcMain.handle('wallpaper-stop', () => { stopLive(); return 'ok'; });
// the portable exe unpacks itself to a temp folder on every run: register the .exe the user actually has
const LOGIN = { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--background'] };
ipcMain.handle('wallpaper-status', () => ({ live: !!wp.win, file: wp.file ? path.basename(wp.file) : '', startup: app.getLoginItemSettings(LOGIN).openAtLogin }));
ipcMain.handle('wallpaper-startup', (e, on) => { app.setLoginItemSettings({ ...LOGIN, openAtLogin: !!on }); return app.getLoginItemSettings(LOGIN).openAtLogin; });

// ---------- tray: keeps the live wallpaper running when the window is closed ----------
function updateTray() {
  if (!wp.win) { if (tray) { tray.destroy(); tray = null; } return; }
  if (!tray) { tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 })); tray.setToolTip('Reelbox wallpaper'); tray.on('click', () => { if (!win) createMain(); else showMain(); }); }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Reelbox', click: () => { if (!win) createMain(); else showMain(); } },
    { label: 'Stop live wallpaper', click: () => stopLive() },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; stopLive(); app.quit(); } },
  ]));
}

ipcMain.handle('save', async (e, name, buf) => {
  const kind = /\.(mp4|webm|mov)$/i.test(name) ? 'videos' : /\.(png|jpe?g)$/i.test(name) ? 'pictures' : 'downloads';
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath(kind), name) });
  if (r.canceled || !r.filePath) return 'cancel';
  try { fs.writeFileSync(r.filePath, Buffer.from(buf)); shell.showItemInFolder(r.filePath); return 'ok'; } catch (err) { return String(err.message || err); }
});

function createMain(hidden) {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 600, backgroundColor: '#0b0d12', title: 'Reelbox', show: !hidden,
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
  win.on('close', e => {   // with a live wallpaper running, closing hides to the tray instead of quitting
    if (wp.win && !quitting) { e.preventDefault(); win.hide(); if (tray) tray.displayBalloon && tray.displayBalloon({ title: 'Reelbox', content: 'Your live wallpaper keeps playing. Use the tray icon to open or quit.' }); }
  });
  win.on('closed', () => { win = null; });
  win.loadURL('app://reelbox/index.html');
  win.webContents.once('did-finish-load', () => { setTimeout(() => openPaths(process.argv.slice(1)), 600); linkStatus(); });
  if (process.env.REELBOX_SMOKE) {   // dev smoke test: log console errors, snapshot, quit
    win.webContents.on('console-message', (e, lvl, msg) => { if (lvl >= 2) console.log('[page]', msg); });
    setTimeout(async () => { const img = await win.webContents.capturePage(); fs.writeFileSync(process.env.REELBOX_SMOKE, img.toPNG()); console.log('desktop:', await win.webContents.executeJavaScript('!!window.Desktop'), JSON.stringify(linkStatus())); console.log('PCSTATE', await win.webContents.executeJavaScript("JSON.stringify({exposure:document.querySelector('[data-k=exposure]').value,result:document.getElementById('result').classList.contains('on'),resInfo:document.getElementById('resInfo').textContent,linkMsg:document.getElementById('linkMsg').textContent,fname:document.getElementById('fname').textContent})")); quitting = true; app.quit(); }, +(process.env.REELBOX_SMOKE_MS || 8000));
  }
}

app.whenReady().then(() => {
  loadCfg();
  protocol.handle('app', req => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname); if (p === '/' || !p) p = '/index.html';
    if (p.startsWith('/model-import/')) {
      const entry = modelUrls.get(p.slice('/model-import/'.length));
      if (!entry) return new Response('Not found', { status: 404 });
      try {
        return new Response(Readable.toWeb(fs.createReadStream(entry.file)), { headers: {'content-type':'application/octet-stream','content-length':String(fs.statSync(entry.file).size)} });
      } catch (_) { return new Response('Not found', { status: 404 }); }
    }
    const f = path.normalize(path.join(ROOT, p));
    if (!f.startsWith(ROOT)) return new Response('Forbidden', { status: 403 });
    try { return new Response(fs.readFileSync(f), { headers: { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' } }); }
    catch (e) { return new Response('Not found', { status: 404 }); }
  });
  const ok = new Set(['media', 'fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ok.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ok.has(perm));
  Menu.setApplicationMenu(null);
  startLink();
  if (process.env.REELBOX_SMOKE) console.log('LINKCODE', link.code);
  const bg = process.argv.includes('--background');
  const resume = cfg.live && fs.existsSync(cfg.live) && process.platform === 'win32' ? cfg.live : null;
  if (resume) {   // at login Explorer's desktop may not be up yet: keep trying for ~1 minute
    let tries = 0;
    const go = () => { if (startLive(resume) === 'ok') return; if (++tries < 20) setTimeout(go, 3000); else if (!win) createMain(); };
    go();
  }
  if (!bg) createMain();
  else if (!resume) app.quit();   // started with Windows but there is no live wallpaper to play
});
app.on('before-quit', () => { quitting = true; for (const id of [...modelUrls.keys()]) releaseModelUrl(id); });
app.on('window-all-closed', () => { if (!wp.win) app.quit(); });
