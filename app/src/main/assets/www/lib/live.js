import {liveMode,liveGuide,faceMetrics,faceSignals,inFrame,LiveCalibration,alignDirection} from './live-face.js';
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
    this.base = base; this.on = false; this.pts = null; this.vis = null; this.img = null; this.fps = 0; this.status = ''; this.calibration=new LiveCalibration();this.generation=0;this.face=null;this.faceImg=null;this.lastFace=0;
    this.video = document.createElement('video'); this.video.playsInline = true; this.video.muted = true; this.video.setAttribute('playsinline', '');
  }
  loadLib() {
    if (window.Pose) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = this.base + 'pose.js'; s.onload = () => res(); s.onerror = () => rej(new Error('Couldn’t load the body tracker')); document.head.append(s); });
  }
  async loadFace(){
    if(!window.FaceMesh)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=this.base+'face/face_mesh.js';s.onload=res;s.onerror=()=>rej(Error('Face model unavailable'));document.head.append(s)});
    if(!this.faceTracker){this.faceTracker=new window.FaceMesh({locateFile:f=>this.base+'face/'+f});this.faceTracker.onResults(r=>{
      this.faceImg=r.multiFaceLandmarks?.[0]||null;const m=faceMetrics(this.faceImg,(this.video.videoWidth||4)/(this.video.videoHeight||3),this.opt?.mirror);
      this.face=m;this.lastFace=performance.now();
    });this.faceTracker.setOptions({maxNumFaces:1,refineLandmarks:true,minDetectionConfidence:.6,minTrackingConfidence:.6});await this.faceTracker.initialize()}
  }
  async start(opt) {
    this.opt = {...opt,mode:liveMode(opt.mode)};this.calibration.clear();this.faceError='';this.status = 'Loading trackers…';
    const mode=this.opt.mode;
    if(mode!=='face'){await this.loadLib();
    if (!this.pose) {
      this.pose = new window.Pose({ locateFile: f => this.base + f });
      this.pose.onResults(r => this.results(r));
    }
    this.pose.setOptions({ modelComplexity: opt.accuracy === 'better' ? 1 : 0, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5, selfieMode: false });
    await this.pose.initialize();}
    try{await this.loadFace()}catch(e){this.faceError='Face tracker unavailable';if(mode==='face')throw e;}
    this.status = 'Starting camera…';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This view can’t use the camera');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: opt.facing === 'back' ? 'environment' : 'user', width: { ideal: opt.accuracy==='better'?960:640 }, height: { ideal: opt.accuracy==='better'?720:480 }, frameRate: { ideal: 30 } } });
    this.video.srcObject = this.stream; await this.video.play();
    this.on = true; this.pts = null; this.status = liveGuide(mode);
    this.loop(++this.generation);
  }
  async loop(generation) {
    let n = 0, t0 = performance.now(), frame=0;
    while (this.on&&generation===this.generation) {
      if (this.video.readyState >= 2) {
        try {
          if(this.opt.mode!=='face')await this.pose.send({image:this.video});
          if(this.faceTracker&&(this.opt.mode==='face'||frame++%2===0))await this.faceTracker.send({image:this.video});
          this.updateCalibration();
        } catch (e) { this.status = 'Tracker error: ' + (e.message || e); }
        n++; const t = performance.now(); if (t - t0 > 1000) { this.fps = Math.round(n * 1000 / (t - t0)); n = 0; t0 = t; }
      }
      await new Promise(r => requestAnimationFrame(r));
    }
  }
  results(r) {
    this.img = r.poseLandmarks || null;
    const W = r.poseWorldLandmarks;
    if (!W || !W.length) { this.lost = (this.lost || 0) + 1; if (this.lost > 4){this.pts=null;this.vis=null;this.status = 'No body found — step into view.';} return; }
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
    this.pts = next; this.vis = vis;this.lastBody=performance.now();
    const legs = [LM.knL, LM.knR, LM.anL, LM.anR].every(i => vis[i] > 0.5);
    this.status = legs ? 'Tracking full body' : 'Tracking upper body (legs out of view)';
  }
  beginCalibration(seconds){this.calibration.start(seconds)}
  bodyFrame(){
    const P=this.pts,V=this.vis;if(!P||!V||performance.now()-this.lastBody>700)return null;
    const ok=(...ix)=>ix.every(i=>V[i]>.45);if(!ok(LM.shL,LM.shR))return null;
    const sh=mid(P[LM.shL],P[LM.shR]),lr=norm(sub(P[LM.shL],P[LM.shR]));
    const up=ok(LM.hipL,LM.hipR)?norm(sub(sh,mid(P[LM.hipL],P[LM.hipR]))):ok(LM.earL,LM.earR)?norm(sub(mid(P[LM.earL],P[LM.earR]),sh)):[0,1,0];
    return {up,front:norm(cross(lr,up))};
  }
  currentFace(){return this.face&&performance.now()-this.lastFace<650?this.face:null}
  faceSignals(){return this.calibration.active?null:faceSignals(this.currentFace(),this.calibration.reference?.face)}
  updateCalibration(){
    const mode=this.opt.mode,f=this.currentFace(),b=this.bodyFrame(),faceOK=!!f&&f.center.x>.08&&f.center.x<.92&&f.center.y>.05&&f.center.y<.95;
    const valid=mode==='face'?faceOK:!!b&&inFrame(this.img,mode);
    if(this.calibration.active){
      this.calibration.update(performance.now(),valid,f,b);
      this.status=this.calibration.active?(valid?'Hold still · '+Math.ceil(this.calibration.remaining)+' s':'Align yourself · '+liveGuide(mode)):'Calibrated · tracking '+mode;
    }else this.status=(mode==='face'?(faceOK?'Tracking face, eyes and mouth':'Move your face into view'):valid?'Tracking '+mode+' body':'Align yourself · '+liveGuide(mode))+(this.faceError?' · '+this.faceError:faceOK&&mode!=='face'?' · face tracked':'');
  }
  /** Generate only the requested bone groups; preserve the authored rig. */
  spec(opt = {}) {
    if(this.calibration.active)return null;
    const mode=liveMode(opt.mode||this.opt?.mode),P=this.pts,V=this.vis,F=this.currentFace(),B=this.bodyFrame();
    const ref=this.calibration.reference;
    const out={ground:mode==='full'};
    const dir=v=>r3(norm(alignDirection(v,ref?.body)));
    const head=v=>r3(norm(alignDirection(v,ref?.face||ref?.body)));
    const ok=(...ix)=>!!V&&ix.every(i=>V[i]>.45);
    if(opt.head!==false&&F){
      out.head={dir:head(F.up),face:head(F.front)};
      out.neck={dir:r3(norm(add(head(F.up),[0,1,0])))};
    }else if(opt.head!==false&&P&&ok(LM.earL,LM.earR,LM.nose)){
      const ear=mid(P[LM.earL],P[LM.earR]),lr=norm(sub(P[LM.earL],P[LM.earR])),hf=norm(sub(P[LM.nose],ear)),hu=norm(cross(hf,lr));
      out.head={dir:dir(hu),face:dir(hf)};out.neck={dir:dir(hu)};
    }
    if(mode==='face')return out.head?out:null;
    if(!P||!B)return out.head?out:null;
    const up=B.up,cf=B.front,legs=mode==='full'&&!opt.upper&&ok(LM.knL,LM.knR,LM.anL,LM.anR,LM.hipL,LM.hipR);
    if(legs){const hipLeft=sub(P[LM.hipL],P[LM.hipR]);out.pelvis={dir:dir(up),face:dir(norm(cross(hipLeft,up)))}}
    else out.pelvis={dir:[0,1,0],face:dir(norm([cf[0],0,cf[2]]))};
    out.spine={dir:dir(up)};out.chest={dir:dir(up),face:dir(cf)};
    for(const [sd,S,E,W,I,Pi] of [['L',LM.shL,LM.elL,LM.wrL,LM.inL,LM.piL],['R',LM.shR,LM.elR,LM.wrR,LM.inR,LM.piR]]){
      if(ok(S,E))out['upperArm_'+sd]={dir:dir(sub(P[E],P[S]))};
      if(ok(E,W))out['forearm_'+sd]={dir:dir(sub(P[W],P[E]))};
      if(opt.hands!==false&&ok(W,I,Pi)){const f=norm(sub(mid(P[I],P[Pi]),P[W])),across=norm(sub(P[I],P[Pi])),palm=norm(cross(f,across));out['hand_'+sd]={dir:dir(f),palm:dir(palm)}}
    }
    if(legs)for(const [sd,H,K,A,He,Ft] of [['L',LM.hipL,LM.knL,LM.anL,LM.heL,LM.ftL],['R',LM.hipR,LM.knR,LM.anR,LM.heR,LM.ftR]]){
      out['thigh_'+sd]={dir:dir(sub(P[K],P[H]))};out['shin_'+sd]={dir:dir(sub(P[A],P[K]))};
      if(ok(He,Ft))out['foot_'+sd]={dir:dir(sub(P[Ft],P[He]))};
    }
    return out;
  }
  /** draw camera + skeleton into a canvas */
  draw(cv) {
    const x = cv.getContext('2d'), w = cv.width, h = cv.height, vw = this.video.videoWidth || 4, vh = this.video.videoHeight || 3;
    const sc = Math.min(w / vw, h / vh), dw = vw * sc, dh = vh * sc, ox = (w - dw) / 2, oy = (h - dh) / 2;
    const flip = this.opt && this.opt.facing !== 'back';
    x.save(); if (flip) { x.translate(w, 0); x.scale(-1, 1); }
    if (this.video.readyState >= 2) x.drawImage(this.video, ox, oy, dw, dh); else { x.fillStyle = '#000'; x.fillRect(0, 0, w, h); }
    const L = this.img;
    if (L) {
      x.strokeStyle = '#7fd3ff'; x.lineWidth = 2.5; x.lineCap = 'round';
      for (const [a, b] of BONES) { const p = L[a], q = L[b]; if ((p.visibility || 1) < 0.45 || (q.visibility || 1) < 0.45) continue; x.beginPath(); x.moveTo(ox + p.x * dw, oy + p.y * dh); x.lineTo(ox + q.x * dw, oy + q.y * dh); x.stroke(); }
      x.fillStyle = '#fff'; for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) { const p = L[i]; if ((p.visibility || 1) < 0.45) continue; x.beginPath(); x.arc(ox + p.x * dw, oy + p.y * dh, 2.5, 0, 7); x.fill(); }
    }
    const F=this.faceImg;
    if(F){x.fillStyle='#9cf7b4';for(const i of [33,133,159,145,362,263,386,374,468,473,13,14,78,308,1]){const p=F[i];if(!p)continue;x.beginPath();x.arc(ox+p.x*dw,oy+p.y*dh,1.7,0,7);x.fill()}}
    x.restore();
    if(this.calibration.active){x.strokeStyle='#ffd56a';x.lineWidth=2;x.setLineDash([5,4]);const mode=this.opt.mode,q=mode==='face'?.2:.07;x.strokeRect(ox+dw*q,oy+dh*.07,dw*(1-2*q),dh*.86);x.setLineDash([]);x.fillStyle='#000b';x.fillRect(0,h-32,w,32);x.fillStyle='#fff';x.font='bold 17px sans-serif';x.textAlign='center';x.fillText('Align · '+Math.ceil(this.calibration.remaining)+' s',w/2,h-10)}
  }
  stop() {
    this.on = false;this.generation++;this.calibration.clear();this.face=null;this.faceImg=null;
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    this.video.srcObject = null; this.pts = null; this.img = null; this.status = 'Stopped';
  }
}
