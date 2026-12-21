// Phone ↔ PC link. Same protocol on both ends:
//  - text frames: JSON control messages {t:...}
//  - binary frames: [u32 header length][JSON header][bytes]  — files are sent in chunks
// Android connects to the Windows app's link server (ws://PC:47800). The Windows renderer talks to its
// own server through the Electron bridge (window.Desktop.linkSend / onLinkMsg).
const enc = new TextEncoder(), dec = new TextDecoder();
const CHUNK = 512 * 1024;

export class Link {
  constructor(handlers) {
    this.h = handlers; this.peer = false; this.ws = null; this.inbox = new Map(); this.desk = window.Desktop || null; this.sending = 0;
    if (this.desk) {
      this.desk.onLinkMsg(d => this.recv(d));
      // the server's client list is the truth (a reloaded or newly opened window missed the 'peer' events)
      const st = s => { this.status = s; this.peer = !!(s.clients && s.clients.length); this.h.status && this.h.status(); };
      this.desk.onLinkStatus(st);
      this.desk.linkStatus().then(st);
    }
  }
  get isPC() { return !!this.desk; }
  get connected() { return this.isPC ? this.peer : !!(this.ws && this.ws.readyState === 1 && this.authed); }
  /** phone side: connect to a PC */
  connect(ip, port, code, token) {
    this.close(true);
    return new Promise((res, rej) => {
      const wired=ip==='127.0.0.1',usbError='USB link unavailable. Run Reelbox-Quest-USB.cmd and open Reelbox on the PC.';
      let ws;
      try { ws = new WebSocket(`ws://${ip}:${port || 47800}`); } catch (e) { rej(e); return; }
      ws.binaryType = 'arraybuffer'; this.ws = ws; this.authed = false; this.lastRx = Date.now();
      // the PC sends {t:'hb'} every 8 s; nothing at all for 25 s means the network is gone (no close ever arrives)
      clearInterval(this.hbT);
      this.hbT = setInterval(() => {
        if (this.ws !== ws) { clearInterval(this.hbT); return; }
        if (this.authed && Date.now() - this.lastRx > 25000) { clearInterval(this.hbT); this.drop(ws); }
      }, 5000);
      const to = setTimeout(() => { try { ws.close(); } catch (e) { } rej(new Error(wired?usbError:'No answer from ' + ip + '. Is Reelbox open on the PC, and on the same network?')); }, 6000);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', code, token, device: wired?'Meta Quest 3S (USB)':'Meta Quest 3S' }));
      ws.onmessage = e => {
        if(this.ws!==ws)return;
        this.lastRx = Date.now();
        if (!this.authed && typeof e.data === 'string') {
          const m = JSON.parse(e.data);
          if (m.t === 'welcome') { clearTimeout(to); this.authed = true; this.peer = true; this.pcName = m.name; res(m); this.h.peer && this.h.peer(true, m.name); return; }
          if (m.t === 'denied') { clearTimeout(to); const err = new Error(m.why || 'Pairing refused'); err.denied = true; rej(err); return; }
        }
        this.recv(e.data);
      };
      ws.onclose = () => {
        clearTimeout(to);
        if(!this.authed)rej(new Error(wired?usbError:'Could not reach Reelbox. Check the PC address, Wi-Fi, and local network permission in Quest Browser.'));
        this.drop(ws);
      };
      ws.onerror = () => { };
    });
  }
  /** phone side: forget a socket (closed, or silently dead) and report the disconnect once */
  drop(ws) {
    if (this.ws !== ws) return;
    const was = this.authed; this.authed = false; this.peer = false; this.ws = null; this.inbox.clear();
    try { ws.close(); } catch (e) { }
    if (was) this.h.peer && this.h.peer(false);
  }
  close(quiet) { if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch (e) { } } this.authed = false; if (!this.isPC) this.peer = false; if (!quiet) this.h.peer && this.h.peer(false); }
  raw(d) { if (this.isPC) this.desk.linkSend(d); else if (this.ws && this.ws.readyState === 1) this.ws.send(d); }
  send(obj) { if (this.connected) this.raw(JSON.stringify(obj)); }
  /** send a Blob with metadata, in chunks; onProg(0..1) */
  async sendFile(meta, blob, onProg) {
    if (!this.connected) throw new Error('Not connected');
    const id = Math.random().toString(36).slice(2), n = Math.max(1, Math.ceil(blob.size / CHUNK));
    this.sending++;
    try {
      for (let i = 0; i < n; i++) {
        const part = new Uint8Array(await blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
        const head = enc.encode(JSON.stringify(i === 0 ? { id, i, n, size: blob.size, meta } : { id, i, n }));
        const buf = new Uint8Array(4 + head.length + part.length);
        new DataView(buf.buffer).setUint32(0, head.length); buf.set(head, 4); buf.set(part, 4 + head.length);
        this.raw(buf.buffer);
        // don't flood the socket: wait for the send buffer to drain on the phone side
        if (this.ws) while (this.ws && this.ws.bufferedAmount > 4 * CHUNK) await new Promise(r => setTimeout(r, 15));
        else if (i % 4 === 3) await new Promise(r => setTimeout(r, 0));
        onProg && onProg((i + 1) / n);
      }
    } finally { this.sending--; }
  }
  recv(d) {
    if (typeof d === 'string') {
      let m; try { m = JSON.parse(d); } catch (e) { return; }
      if (m.t === 'hb') return;
      if (m.t === 'peer' && this.isPC) { this.peer = !!m.on; this.h.peer && this.h.peer(this.peer, m.device); return; }
      this.h.msg && this.h.msg(m); return;
    }
    const u8 = new Uint8Array(d), hl = new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0);
    const head = JSON.parse(dec.decode(u8.subarray(4, 4 + hl))), body = u8.slice(4 + hl);
    let box = this.inbox.get(head.id);
    if (!box) { if (head.i !== 0) return; box = { meta: head.meta, n: head.n, size: head.size, parts: [], got: 0 }; this.inbox.set(head.id, box); this.h.fileStart && this.h.fileStart(box.meta); }
    box.parts[head.i] = body; box.got++;
    this.h.fileProg && this.h.fileProg(box.meta, box.got / box.n);
    if (box.got === box.n) { this.inbox.delete(head.id); this.h.file && this.h.file(box.meta, new Blob(box.parts)); }
  }
}
