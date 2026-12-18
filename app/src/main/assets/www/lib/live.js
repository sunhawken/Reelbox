// Live body capture: phone camera → MediaPipe Pose (bundled, runs on-device) → Poser spec every frame.
// Landmarks are 3D "world" points in metres around the hips. Directions are mapped to the model's
// body frame (+x = character's left, +y up, +z forward) so any rig can follow.

const LM = { nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16, piL: 17, piR: 18, inL: 19, inR: 20,
  hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, heL: 29, heR: 30, ftL: 31, ftR: 32 };
const SWAP = (() => { const m = []; for (let i = 0; i < 33; i++) m[i] = i; for (const [a, b] of [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) { m[a] = b; m[b] = a; } return m; })();
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [15, 19], [16, 20], [0, 11], [0, 12]];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a); return l > 1e-9 ? mul(a, 1 / l) : [0, 1, 0]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mid = (a, b) => mul(add(a, b), 0.5);
const r3 = a => a.map(v => Math.round(v * 1000) / 1000);

export class LiveCapture {
  constructor(base) {
    this.base = base; this.on = false; this.pts = null; this.vis = null; this.img = null; this.fps = 0; this.status = '';
    this.video = document.createElement('video'); this.video.playsInline = true; this.video.muted = true; this.video.setAttribute('playsinline', '');
  }
  loadLib() {
    if (window.Pose) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = this.base + 'pose.js'; s.onload = () => res(); s.onerror = () => rej(new Error('Couldn’t load the body tracker')); document.head.append(s); });
  }
  async start(opt) {
    this.opt = opt; this.status = 'Loading body tracker…';
    await this.loadLib();
    if (!this.pose) {
      this.pose = new window.Pose({ locateFile: f => this.base + f });
      this.pose.onResults(r => this.results(r));
    }
    this.pose.setOptions({ modelComplexity: opt.accuracy === 'better' ? 1 : 0, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5, selfieMode: false });
    await this.pose.initialize();
    this.status = 'Starting camera…';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This view can’t use the camera');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: opt.facing === 'back' ? 'environment' : 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    this.video.srcObject = this.stream; await this.video.play();
    this.on = true; this.pts = null; this.status = 'Step back so your whole body is in view.';
    this.loop();
  }
  async loop() {
    let n = 0, t0 = performance.now();
    while (this.on) {
      if (this.video.readyState >= 2) {
        try { await this.pose.send({ image: this.video }); } catch (e) { this.status = 'Tracker error: ' + (e.message || e); }
        n++; const t = performance.now(); if (t - t0 > 1000) { this.fps = Math.round(n * 1000 / (t - t0)); n = 0; t0 = t; }
      }
      await new Promise(r => requestAnimationFrame(r));
    }
  }
  results(r) {
    this.img = r.poseLandmarks || null;
    const W = r.poseWorldLandmarks;
    if (!W || !W.length) { this.lost = (this.lost || 0) + 1; if (this.lost > 8) this.status = 'No body found — step into view.'; return; }
    this.lost = 0;
    const mir = this.opt && this.opt.mirror, a = this.opt ? 1 - Math.min(0.95, this.opt.smooth) : 1;
    const next = [], vis = [];
    for (let i = 0; i < 33; i++) {
      const p = W[mir ? SWAP[i] : i];
      // camera frame → body frame: image-right = subject's left, up = -y, toward camera = -z
      const v = [mir ? -p.x : p.x, -p.y, -p.z];
      next.push(this.pts ? add(mul(this.pts[i], 1 - a), mul(v, a)) : v);
      vis.push(p.visibility == null ? 1 : p.visibility);
    }
    this.pts = next; this.vis = vis;
    const legs = [LM.knL, LM.knR, LM.anL, LM.anR].every(i => vis[i] > 0.5);
    this.status = legs ? 'Tracking full body' : 'Tracking upper body (legs out of view)';
  }
  /** Poser spec from the latest landmarks. opt: {upper, head, hands} */
  spec(opt = {}) {
    const P = this.pts, V = this.vis; if (!P) return null;
    const ok = (...ix) => ix.every(i => V[i] > 0.45);
    const s = { ground: true };
    const hip = mid(P[LM.hipL], P[LM.hipR]), sh = mid(P[LM.shL], P[LM.shR]);
    const up = norm(sub(sh, hip));
    const hipLeft = sub(P[LM.hipL], P[LM.hipR]), shLeft = sub(P[LM.shL], P[LM.shR]);
    const legs = !opt.upper && ok(LM.knL, LM.knR, LM.anL, LM.anR, LM.hipL, LM.hipR);
    const pf = norm(cross(legs ? hipLeft : shLeft, up)), cf = norm(cross(shLeft, up));
    if (legs) { s.pelvis = { dir: r3(up), face: r3(pf) }; s.spine = { dir: r3(up) }; }
    else { const yf = norm([cf[0], 0, cf[2]]); s.pelvis = { dir: [0, 1, 0], face: r3(yf) }; s.spine = { dir: r3(norm(add(up, [0, 1, 0]))) }; }
    s.chest = { dir: r3(up), face: r3(cf) };
    if (opt.head !== false && ok(LM.earL, LM.earR, LM.nose)) {
      const ear = mid(P[LM.earL], P[LM.earR]), hu = norm(add(mul(sub(ear, sh), 1), mul(up, 0.6)));
      let hf = sub(P[LM.nose], ear); hf = norm(sub(hf, mul(hu, hf[0] * hu[0] + hf[1] * hu[1] + hf[2] * hu[2])));
      s.neck = { dir: r3(norm(add(hu, up))) }; s.head = { dir: r3(hu), face: r3(hf) };
    }
    for (const [sd, S, E, W, I, Pi] of [['L', LM.shL, LM.elL, LM.wrL, LM.inL, LM.piL], ['R', LM.shR, LM.elR, LM.wrR, LM.inR, LM.piR]]) {
      if (ok(S, E)) s['upperArm_' + sd] = { dir: r3(norm(sub(P[E], P[S]))) };
      if (ok(E, W)) s['forearm_' + sd] = { dir: r3(norm(sub(P[W], P[E]))) };
      if (opt.hands !== false && ok(W, I, Pi)) s['hand_' + sd] = { dir: r3(norm(sub(mid(P[I], P[Pi]), P[W]))) };
    }
    if (legs) for (const [sd, H, K, A, He, F] of [['L', LM.hipL, LM.knL, LM.anL, LM.heL, LM.ftL], ['R', LM.hipR, LM.knR, LM.anR, LM.heR, LM.ftR]]) {
      s['thigh_' + sd] = { dir: r3(norm(sub(P[K], P[H]))) };
      s['shin_' + sd] = { dir: r3(norm(sub(P[A], P[K]))) };
      if (ok(He, F)) s['foot_' + sd] = { dir: r3(norm(sub(P[F], P[He]))) };
    }
    return s;
  }
  /** draw camera + skeleton into a canvas */
  draw(cv) {
    const x = cv.getContext('2d'), w = cv.width, h = cv.height, vw = this.video.videoWidth || 4, vh = this.video.videoHeight || 3;
    const sc = Math.max(w / vw, h / vh), dw = vw * sc, dh = vh * sc, ox = (w - dw) / 2, oy = (h - dh) / 2;
    const flip = this.opt && this.opt.facing !== 'back';
    x.save(); if (flip) { x.translate(w, 0); x.scale(-1, 1); }
    if (this.video.readyState >= 2) x.drawImage(this.video, ox, oy, dw, dh); else { x.fillStyle = '#000'; x.fillRect(0, 0, w, h); }
    const L = this.img;
    if (L) {
      x.strokeStyle = '#7fd3ff'; x.lineWidth = 2.5; x.lineCap = 'round';
      for (const [a, b] of BONES) { const p = L[a], q = L[b]; if ((p.visibility || 1) < 0.45 || (q.visibility || 1) < 0.45) continue; x.beginPath(); x.moveTo(ox + p.x * dw, oy + p.y * dh); x.lineTo(ox + q.x * dw, oy + q.y * dh); x.stroke(); }
      x.fillStyle = '#fff'; for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) { const p = L[i]; if ((p.visibility || 1) < 0.45) continue; x.beginPath(); x.arc(ox + p.x * dw, oy + p.y * dh, 2.5, 0, 7); x.fill(); }
    }
    x.restore();
  }
  stop() {
    this.on = false;
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    this.video.srcObject = null; this.pts = null; this.img = null; this.status = 'Stopped';
  }
}
