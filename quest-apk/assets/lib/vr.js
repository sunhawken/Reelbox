// VR "skin suit" for Meta Quest (WebXR): the model is worn by the player.
//  - head follows the headset, torso hangs below it (leans and crouches)
//  - arms reach the tracked wrists with two-bone IK (elbows bend naturally)
//  - fingers copy hand tracking joint by joint (or curl from controller grip/trigger)
//  - legs step procedurally to stay under the body as you walk and turn
//  - optional mirror wall, stick locomotion and snap turn
// The solver (BodySolver.drive) takes plain poses, so it can be tested without a headset.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { sideOf } from './pose.js';
import {ranniName,primaryPart} from './ranni-rig.js';

const V = THREE.Vector3, Q = THREE.Quaternion, M = THREE.Matrix4;
const UP = new V(0, 1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const yawOf = v => Math.atan2(v.x, v.z);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

const FINGERS = { thumb: /thumb/i, index: /index|pointer/i, middle: /middle/i, ring: /ring/i, pinky: /pinky|pinkie|little/i };
export const XR_FINGER = {
  thumb: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  index: ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'],
  middle: ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'],
  ring: ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'],
  pinky: ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'],
};
// WebXR's short distal-to-tip measurement can tilt either way on an open
// hand. Stabilize in finger space before the glove, IK and contact paths split.
export function alignExtendedTips(joints){
  for(const [finger,keys] of Object.entries(XR_FINGER)){
    const base=joints[keys.at(-4)],mid=joints[keys.at(-3)],end=joints[keys.at(-2)],tip=joints[keys.at(-1)];
    if(!base||!mid||!end)continue;
    const proximal=mid.clone().sub(base),middle=end.clone().sub(mid);
    const length=middle.length();
    if(!Number.isFinite(length)||length<.004||proximal.lengthSq()<.000025)continue;
    const bend=proximal.angleTo(middle);
    const axis=end.clone().sub(base).normalize();
    const delta=tip?.clone().sub(end),span=delta?.length();
    // Reject missing or outlier distal points even on curled fingers. The
    // measurement is in physical metres, independent of avatar scale.
    const min=Math.max(.004,length*.25),max=Math.min(.065,length*1.65);
    if(!(span>=min&&span<=max)){
      joints[keys.at(-1)]=end.clone().addScaledVector(middle.normalize(),length*.75);
      continue;
    }
    if(finger==='thumb')continue;
    const fade=(lo,hi,v)=>{const t=clamp((v-lo)/(hi-lo),0,1);return 1-t*t*(3-2*t)};
    const weight=fade(.14,.4,bend)*fade(.52,.92,axis.angleTo(delta));
    if(weight>0)tip.copy(end).addScaledVector(delta.normalize().lerp(axis,weight).normalize(),span);
  }
}
const XR_JOINTS = ['wrist', ...Object.values(XR_FINGER).flat()];

/** two-bone IK: returns {mid, end, d1, d2} */
export function ik2(A, T, l1, l2, pole) {
  const d = T.clone().sub(A); let dist = d.length();
  const ux = dist > 1e-6 ? d.divideScalar(dist) : new V(0, -1, 0);
  dist = clamp(dist, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const pv = pole.clone().addScaledVector(ux, -pole.dot(ux)); if (pv.lengthSq() < 1e-8) pv.set(0, 0, 1).addScaledVector(ux, -ux.z); pv.normalize();
  const ca = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1), sa = Math.sqrt(1 - ca * ca);
  const mid = A.clone().addScaledVector(ux, l1 * ca).addScaledVector(pv, l1 * sa);
  const end = A.clone().addScaledVector(ux, dist);
  return { mid, end, d1: mid.clone().sub(A).normalize(), d2: end.clone().sub(mid).normalize() };
}

// Ranni has two hand chains on each side; only the actual primary
// deform hand is driven by the player's tracking. Auto Arms owns pair 2.
export function isTrackedFinger(P,b,side,re){
  const n=ranniName(b);
  if(!re.test(n)||/ik|pole|target|track|ref|ctrl|end|tip|nub/i.test(n))return false;
  if(P.ranni)return primaryPart(n)==='hand_'+side&&(!P.primary||P.primary.bones.includes(b));
  return sideOf(n)===side;
}
export function vrFloor(P){return Number.isFinite(P?.footSamples?.low)?P.footSamples.low:P?.restBox?.min?.y??0}
export function vrEyePoint(P){
  const J=P.J,B=P.basis;
  if(P.ranni){
    const pair=['l','r'].map(side=>P.bones.find(b=>new RegExp('^(?:DEF-)?eye[._ ]?'+side+'$','i').test(ranniName(b))&&(!P.primary||P.primary.bones.includes(b))));
    if(pair.every(Boolean))return P.headOf(pair[0]).clone().lerp(P.headOf(pair[1]),.5);
  }
  const eyes=P.bones.filter(b=>/eye/i.test(ranniName(b))&&!/lid|brow|lash|target|track|ref/i.test(ranniName(b))&&sideOf(ranniName(b)));
  if(eyes.length>=2){const eye=new V();eyes.slice(0,8).forEach(b=>eye.add(P.headOf(b)));return eye.divideScalar(Math.min(8,eyes.length))}
  return J.head.clone().lerp(J.headTop||J.head.clone().addScaledVector(B.up,.1*P.H),.45).addScaledVector(B.fwd,.035*P.H);
}
// Independent, ground-aligned external display; headset movement does not
// move the character. Spawn once and explicitly reposition on demand.
export class WalkAroundSolver{
  constructor(root,obj,P,H,adjust={}){this.root=root;this.obj=obj;this.P=P;this.H=H;this.adjust=adjust;this.placed=false;this.startScale=root.scale.x}
  fit(eyeY,size){this.baseScale=this.startScale*1.7/Math.max(.1,this.P?.ok?this.P.H*this.obj.matrixWorld.getMaxScaleOnAxis():this.H)}
  drive({head,floorY=0}){
    if(this.placed||!head)return;
    const f=new V(0,0,-1).applyQuaternion(head.quat);f.y=0;if(f.lengthSq()<1e-6)f.set(0,0,-1);f.normalize();
    this.origin=new V(head.pos.x,floorY,head.pos.z).addScaledVector(f,2);
    this.angle=yawOf(f.clone().negate());this.place();this.placed=true;
  }
  place(){
    if(!this.origin)return;
    const fit=this.adjust||{},root=this.root,P=this.P;
    root.rotation.set(0,0,0);root.position.set(0,0,0);root.scale.setScalar((this.baseScale||this.startScale)*(fit.size||100)/100);root.updateMatrixWorld(true);
    const fw=P?.ok?P.basis.fwd.clone().transformDirection(this.obj.matrixWorld):new V(0,0,1);
    root.rotation.y=this.angle-yawOf(fw)+(fit.turn||0)*Math.PI/180;root.updateMatrixWorld(true);
    const base=P?.ok?new V(P.J.hips.x,vrFloor(P),P.J.hips.z).applyMatrix4(this.obj.matrixWorld):new V();
    const target=this.origin.clone().add(new V((fit.side||0)/100,(fit.height||0)/100,-(fit.depth||0)/100).applyAxisAngle(UP,this.angle));
    root.position.add(target.sub(base));root.updateMatrixWorld(true);
  }
}
export function bindFingerEndpoint(P,b,next,previous){
  const head=P.headOf(b);let tip=next?P.headOf(next):P.tailOf(b);
  const prior=previous?head.clone().sub(P.headOf(previous)):null;
  if(!tip||!Number.isFinite(tip.distanceTo(head))||tip.distanceTo(head)<1e-6||(!next&&prior&&tip.distanceTo(head)>prior.length()*1.8)){
    tip=head.clone().add(prior?.multiplyScalar(.72)||new V(0,.012*P.H,0));
  }
  const span=tip.distanceTo(head),localTip=tip.clone().applyMatrix4(P.rest.get(b).clone().invert());
  return {b,span,localTip,local:localTip.clone().normalize()};
}
export function fingerTipWorld(item,out=new V()){return out.copy(item.localTip).applyMatrix4(item.b.matrixWorld)}
export function significantScaleChange(a,b){return Number.isFinite(a)&&Number.isFinite(b)&&a>0&&b>0&&Math.abs(Math.log(b/a))>.001}
export class BodySolver {
  constructor(root, obj, poser) {
    this.root = root; this.obj = obj; this.P = poser; this.ok = !!(poser && poser.ok);
    if (!this.ok) return;
    const P = poser, J = P.J, B = P.basis, seg = n => P.segs.get(n);
    this.B = B;
    // rest lengths (model units) — converted to world by the current scale each frame
    const L = n => (seg(n) ? seg(n).len : 0);
    this.len = { torso: L('pelvis') + L('spine') + L('chest'), neck: L('neck'), uarm: L('upperArm_L') || L('upperArm_R'), farm: L('forearm_L') || L('forearm_R'),
      thigh: L('thigh_L') || L('thigh_R'), shin: L('shin_L') || L('shin_R') };
    this.hipW = J.hip_L && J.hip_R ? J.hip_L.distanceTo(J.hip_R) : 0.18 * P.H;
    this.ankleH = J.ankle_L ? J.ankle_L.y - P.restBox.min.y : 0.05 * P.H;
    // Use the actual body sole and eye pair, not the hat/cape bounds.
    const eye=vrEyePoint(P),floor=vrFloor(P),ev=eye.clone().sub(J.head);
    this.eyeB=[ev.dot(B.left),ev.dot(B.up),ev.dot(B.fwd)];
    this.eyeRestY=Math.max(.05,eye.y-floor);
    this.ankleH=J.ankle_L?J.ankle_L.y-floor:.05*P.H;
    this.armLength=Object.fromEntries(['L','R'].map(sd=>[sd,[L('upperArm_'+sd),L('forearm_'+sd)]]));
    this.joints=Object.fromEntries(Object.entries(P.found).map(([k,n])=>[k,P.bones.find(b=>b.name===n)]));
    this.handCache={};
    const hd = seg('head'); this.headRestB = hd ? [hd.restDir.dot(B.left), hd.restDir.dot(B.up), hd.restDir.dot(B.fwd)] : [0, 1, 0];
    // finger chains: deforming bones, root → tip
    const used = P.deformBones || new Set();
    if(!P.deformBones)for (const m of P.meshes) { const SI = m.geometry.attributes.skinIndex, SW = m.geometry.attributes.skinWeight; if (!SI) continue;
      for (let i = 0; i < SI.count; i++) for (let k = 0; k < 4; k++) if (SW.getComponent(i, k) > 0.01) used.add(m.skeleton.bones[SI.getComponent(i, k)]); }
    P.deformBones=used;
    const depth = b => { let n = 0, p = b.parent; while (p && p.isBone) { n++; p = p.parent; } return n; };
    this.fingers = { L: {}, R: {} };
    for (const sd of ['L', 'R']) for (const [f, re] of Object.entries(FINGERS)) {
      let chain = P.bones.filter(b => used.has(b) && isTrackedFinger(P,b,sd,re));
      chain = chain.sort((a, b) => depth(a) - depth(b));
      // keep one straight chain (each the child/descendant of the previous)
      const out = []; for (const b of chain) { if (!out.length) { out.push(b); continue; } let p = b.parent; while (p && p !== out[out.length - 1]) p = p.parent; if (p) out.push(b); }
      if (out.length < 2) continue;
      const max = 3;  const use = out.slice(-max);
      // per-bone local direction toward the next bone (last bone: its tail, else parent's)
      const items=use.map((b,i)=>bindFingerEndpoint(P,b,use[i+1],use[i-1])).filter(it=>it.span>1e-7&&it.local.lengthSq()>.5);
      this.fingers[sd][f] = items;
    }
    for(const sd of ['L','R']){
      const f=this.fingers[sd],seg=P.segs.get('hand_'+sd);
      if(seg&&f.index&&f.pinky&&f.middle){
        const base=k=>P.headOf(f[k][0].b);
        P['thumbSide_'+sd]=base('index').sub(base('pinky')).normalize();
        seg.restDir.copy(base('middle').sub(P.J['wrist_'+sd]).normalize());
      }
    }
    this.fingerCount = Object.values(this.fingers.L).length + Object.values(this.fingers.R).length;
    this.feet = null; this.yaw = null; this.hipsXZ = null; this.step = null;
  }
  /** world scale of model units */
  ws() { return this.obj.matrixWorld.getMaxScaleOnAxis(); }
  /** spec direction array from a world vector */
  spec(dw) {
    const q = this.obj.getWorldQuaternion(new Q()).invert(), d = dw.clone().applyQuaternion(q).normalize(), B = this.B;
    return [+d.dot(B.left).toFixed(4), +d.dot(B.up).toFixed(4), +d.dot(B.fwd).toFixed(4)];
  }
  /** Fit the model's size to the player: eyeY = standing eye height in metres. */
  resetTracking(){this.handCache={};this.feet=null;this.step=null;this.hipsXZ=null;this.lastHips=null;this.vel=null}
  fit(eyeY,size=1){
    this.root.updateMatrixWorld(true);
    const old=this.root.scale.x,unit=this.ws()/Math.max(1e-9,old);
    const next=Math.max(.000001,eyeY*size/(this.eyeRestY*unit));
    if(!Number.isFinite(next))return old;
    this.root.scale.setScalar(next);this.root.updateMatrixWorld(true);
    if(significantScaleChange(old,next)){this.resetTracking();this.lastWorldScale=this.ws()}
    return old;
  }
  /**
   * in: {head:{pos:V, quat:Q}, hands:{L:{wrist:V, quat:Q, joints?:{name:V}, curl?:{grip,trigger}}, R:{...}}, floorY}
   */
  drive(inp, dt) {
    if (!this.ok) return;
    const fit=this.adjust||{},cm=k=>(fit[k]||0)*.01;
    const P=this.P,ws=this.ws();if(significantScaleChange(this.lastWorldScale,ws))this.resetTracking();this.lastWorldScale=ws;
    const floorY = (inp.floorY || 0)+cm('hoofY');
    const hq = inp.head.quat, eyeP = inp.head.pos;
    const hf = new V(0, 0, -1).applyQuaternion(hq), hu = new V(0, 1, 0).applyQuaternion(hq), hl = new V().crossVectors(hu, hf).normalize();
    // body yaw: follows the head with a dead zone, plus slow catch-up
    const headYaw = yawOf(new V(hf.x, 0, hf.z).lengthSq() > 1e-4 ? hf : new V(-hu.x, 0, -hu.z));
    if (this.yaw == null) this.yaw = headYaw;
    const dy = angDiff(headYaw, this.yaw), dz = 0.6;
    if (Math.abs(dy) > dz) this.yaw += dy - Math.sign(dy) * dz;
    this.yaw += angDiff(headYaw, this.yaw) * Math.min(1, dt * 0.8);
    const bf = new V(Math.sin(this.yaw), 0, Math.cos(this.yaw)), bl = new V().crossVectors(UP, bf);
    // head joint from the eye point
    const e = this.eyeB, Hj = eyeP.clone().addScaledVector(hl, -e[0] * ws).addScaledVector(hu, -e[1] * ws).addScaledVector(hf, -e[2] * ws);
    const hr = this.headRestB, headDir = new V().addScaledVector(hl, hr[0]).addScaledVector(hu, hr[1]).addScaledVector(hf, hr[2]).normalize();
    const neckDir = headDir.clone().add(UP).normalize();
    const nL = this.len.neck * ws, tL = this.len.torso * ws;
    const neckJ = Hj.clone().addScaledVector(neckDir, -nL);
    if (!this.hipsXZ) this.hipsXZ = new V(neckJ.x, 0, neckJ.z);
    const goal = new V(neckJ.x, 0, neckJ.z).addScaledVector(bf, -0.03 * tL);
    this.hipsXZ.lerp(goal, Math.min(1, dt * 3.5));
    const hipsGuess = new V(this.hipsXZ.x, neckJ.y - tL, this.hipsXZ.z);
    const torsoDir = neckJ.clone().sub(hipsGuess).normalize();
    const hips = neckJ.clone().addScaledVector(torsoDir, -tL);
    // place the model: yaw + hips position
    const rootQ = new Q().setFromAxisAngle(UP, 0);
    this.root.quaternion.copy(rootQ); this.root.position.set(0, 0, 0); this.root.updateMatrixWorld(true);
    const fw0 = P.basis.fwd.clone().transformDirection(this.obj.matrixWorld); const yaw0 = yawOf(fw0);
    this.root.quaternion.setFromAxisAngle(UP, this.yaw - yaw0); this.root.updateMatrixWorld(true);
    const hipsNow = P.J.hips.clone().applyMatrix4(this.obj.matrixWorld);
    this.root.position.add(hips.clone().sub(hipsNow)); this.root.updateMatrixWorld(true);
    // ---- pass 1: torso + head, to read shoulder / hip joint positions
    const S = { ground: false, xrIK:true };
    const chestFace = bf.clone().lerp(new V(hf.x, 0, hf.z).normalize(), 0.35).normalize();
    S.pelvis = { dir: this.spec(torsoDir), face: this.spec(bf) }; S.spine = { dir: this.spec(torsoDir) };
    S.chest = { dir: this.spec(torsoDir), face: this.spec(chestFace) };
    S.neck = { dir: this.spec(neckDir) }; S.head = { dir: this.spec(headDir), face: this.spec(hf) };
    P.drive(S);
    const jw=k=>this.joints[k]?new V().setFromMatrixPosition(this.joints[k].matrixWorld):null;
    // ---- arms
    for (const sd of ['L', 'R']) {
      const h=inp.hands?.[sd],sh=jw('shoulder_'+sd);
      if(!sh)continue;
      const out=sd==='L'?bl:bl.clone().negate(),pole=new V(0,-1,0).addScaledVector(bf,-.5).addScaledVector(out,.45);
      const len=this.armLength[sd],fallback=sh.clone().addScaledVector(UP,-(len[0]+len[1])*ws*.78).addScaledVector(out,(len[0]+len[1])*ws*.22).addScaledVector(bf,.08*ws*P.H);
      let state=this.handCache[sd];
      if(!state)state=this.handCache[sd]={target:(h?.wrist||fallback).clone(),lost:0};
      state.lost=h?.wrist?0:state.lost+dt;
      const target=h?.wrist?h.wrist.clone().addScaledVector(UP,cm('handY')).addScaledVector(bf,cm('handZ')).addScaledVector(out,cm('handX')):state.lost<.23?state.target:fallback;
      state.target.lerp(target,1-Math.exp(-Math.max(0,dt)*(h?32:7)));
      const r=ik2(sh,state.target,Math.max(.0001,len[0]*ws),Math.max(.0001,len[1]*ws),pole);
      S['upperArm_'+sd]={dir:this.spec(r.d1)};S['forearm_'+sd]={dir:this.spec(r.d2)};
      if (h?.dir) { const hs = { dir: this.spec(h.dir) }; const roll=(fit.roll||0)*Math.PI/180*(sd==='L'?1:-1);
        if(h.across)hs.face=this.spec(h.across.clone().applyAxisAngle(h.dir,roll));else if (h.palm) hs.palm = this.spec(h.palm.clone().applyAxisAngle(h.dir,roll)); S['hand_' + sd] = hs; }
    }
    // ---- legs: procedural stepping
    const hipL = jw('hip_L'), hipR = jw('hip_R');
    if (hipL && hipR) {
      const aH = this.ankleH * ws, legLen = (this.len.thigh + this.len.shin) * ws;
      const natural = sd => { const hp = sd === 'L' ? hipL : hipR; return new V(hp.x, floorY + aH, hp.z).addScaledVector(bf, 0.02 * legLen+cm('hoofZ')).addScaledVector(bl,(sd==='L'?1:-1)*cm('hoofX')); };
      if (!this.feet) this.feet = { L: { p: natural('L'), yaw: this.yaw }, R: { p: natural('R'), yaw: this.yaw } };
      const lean = new V(hips.x - this.hipsXZ.x, 0, hips.z - this.hipsXZ.z);
      for(const foot of Object.values(this.feet))foot.p.y=floorY+aH;
      if (this.step) {
        const st = this.step; st.t += dt / st.dur; const f = this.feet[st.sd];
        const k = Math.min(1, st.t), s = k * k * (3 - 2 * k);
        f.p.copy(st.from).lerp(st.to, s); f.p.y = floorY + aH + Math.sin(Math.PI * k) * 0.09 * legLen; f.yaw = st.y0 + angDiff(st.y1, st.y0) * s;
        if (k >= 1) { f.p.y = floorY + aH; this.step = null; }
      } else {
        let worst = null, wv = 0;
        for (const sd of ['L', 'R']) {
          const f = this.feet[sd], n = natural(sd), d = Math.hypot(n.x - f.p.x, n.z - f.p.z) / legLen + Math.abs(angDiff(this.yaw, f.yaw)) / 0.9;
          if (d > wv) { wv = d; worst = sd; }
        }
        if (wv > 0.28) {
          const f = this.feet[worst], v = this.vel || new V();
          const to = natural(worst).addScaledVector(new V(v.x, 0, v.z), 0.18);
          this.step = { sd: worst, t: 0, dur: clamp(0.32 - v.length() * 0.05, 0.2, 0.32), from: f.p.clone(), to, y0: f.yaw, y1: this.yaw };
        }
      }
      for (const sd of ['L', 'R']) {
        const f = this.feet[sd], hp = sd === 'L' ? hipL : hipR;
        const ff = new V(Math.sin(f.yaw), 0, Math.cos(f.yaw));
        const pole = ff.clone().add(bf).normalize();
        const r = ik2(hp, f.p, this.len.thigh * ws, this.len.shin * ws, pole);
        S['thigh_' + sd] = { dir: this.spec(r.d1) }; S['shin_' + sd] = { dir: this.spec(r.d2) };
        const lift = this.step && this.step.sd === sd ? Math.sin(Math.PI * Math.min(1, this.step.t)) * 0.35 : 0;
        // Keep the complete bind orientation, including hoof pitch and toe-out.
        const yawDelta=angDiff(f.yaw,this.yaw);
        const footQ=new Q().setFromAxisAngle(P.basis.up,yawDelta+(fit.toe||0)*Math.PI/180*(sd==='L'?1:-1));
        footQ.multiply(new Q().setFromAxisAngle(P.basis.left,lift*.27-(fit.pitch||0)*Math.PI/180));
        S['foot_'+sd]={xrRotation:footQ};
      }
      // hips velocity for step prediction
      if (this.lastHips) { const v = hips.clone().sub(this.lastHips).divideScalar(Math.max(dt, 1e-3)); v.y=0; this.vel = (this.vel || new V()).lerp(v, 0.2); }
      this.lastHips = hips.clone();
    }
    P.drive(S);
    // ---- fingers
    for (const sd of ['L', 'R']) {
      const h = inp.hands && inp.hands[sd]; if (!h) continue;
      for (const [f, items] of Object.entries(this.fingers[sd])) {
        let dirs = null;
        if (h.joints) {
          const names = XR_FINGER[f].slice(-items.length-1), pts = names.map(n => h.joints[n]); if (pts.some(p => !p)) continue;
          const seg = []; for (let i = 0; i < pts.length - 1; i++) seg.push(pts[i + 1].clone().sub(pts[i]).normalize());
          dirs = seg.slice(-items.length);
        } else if (h.curl && h.dir) {
          const c = f === 'index' ? h.curl.trigger : f === 'thumb' ? Math.max(h.curl.grip, h.curl.trigger) * 0.6 : h.curl.grip;
          const palm = h.palm || new V(0, -1, 0), axis = new V().crossVectors(h.dir, palm).normalize();
          dirs = items.map((it, i) => { const ang = c * (f === 'thumb' ? 0.5 : 1.35) * (i + 1) / items.length * 1.2; return h.dir.clone().applyAxisAngle(axis, ang); });
          if (f === 'thumb') dirs = null;
        }
        if (!dirs) continue;
        items.forEach((it, i) => {
          const b=it.b,t=dirs[Math.min(i,dirs.length-1)];if(!t||!Number.isFinite(t.lengthSq())||t.lengthSq()<.5)return;
          b.updateWorldMatrix(true, false);
          const wq = b.getWorldQuaternion(new Q()), cur = it.local.clone().applyQuaternion(wq);
          const swing=new Q().setFromUnitVectors(cur.normalize(),t);
          const limit=f==='thumb'?1.65:1.85;
          if(swing.angleTo(new Q())>limit)swing.rotateTowards(new Q(),swing.angleTo(new Q())-limit);
          const nq=swing.multiply(wq);
          const pq = b.parent.getWorldQuaternion(new Q()).invert();
          b.quaternion.copy(pq.multiply(nq)).normalize();b.updateMatrix();b.updateMatrixWorld(true);
        });
      }
    }
  }
}

/** WebXR session handling for Quest: reads headset, hands/controllers; locomotion; mirror. */
export const mirrorQuality=q=>q==='low'?'low':'high';
export function mirrorSize(q,hand=false){return mirrorQuality(q)==='high'?(hand?[1024,1024]:[1280,2112]):(hand?[512,512]:[640,1056])}
export class VRSession {
  constructor(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera; this.session = null; this.solver = null;
    this.move = new M(); this.mirror = null; this.eyeY = null; this.calT = 0; this.snapCool = 0;
  }
  static async supported() { try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr')); } catch (e) { return false; } }
  async start(opts, hooks) {
    this.opts = opts; this.hooks = hooks;
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures:['local-floor'], optionalFeatures: ['hand-tracking','tracked-sources'] });
    this.session = session;
    session.addEventListener('end', () => this.cleanup(),{once:true});
    this.renderer.xr.setFramebufferScaleFactor(0.9);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    await this.renderer.xr.setSession(session);
    this.base = this.renderer.xr.getReferenceSpace();
    this.move.identity(); this.eyeY = null; this.calT = 0; this.heightSamples=[];
    this.near0 = this.camera.near; this.camera.near = opts.hideHead ? 0.11 : 0.02;this.camera.updateProjectionMatrix();

    return session;
  }
  setMirror(on, dist) {
    if (this.mirror) { this.scene.remove(this.mirror); this.mirror.dispose(); this.mirror = null; }
    if (!on) return;
    const [w,h]=mirrorSize(this.opts?.mirrorQuality);
    const m = new Reflector(new THREE.PlaneGeometry(1.4, 2.3), { textureWidth:w, textureHeight:h,multisample:0, color: 0xc8ccd4, clipBias: 0.003 });
    m.position.set(0, 1.15, -dist); this.scene.add(m); this.mirror = m;
  }
  setMirrorQuality(q){q=mirrorQuality(q);if(this.opts)this.opts.mirrorQuality=q;const [w,h]=mirrorSize(q);this.mirror?.getRenderTarget().setSize(w,h);return q}
  placeMirror(headPos, yaw, dist) { if (!this.mirror) return; this.mirror.position.set(headPos.x - Math.sin(yaw) * dist, 1.15, headPos.z - Math.cos(yaw) * dist); this.mirror.rotation.set(0, yaw, 0); }
  applyMove() {
    const inv = this.move.clone().invert(), p = new V(), q = new Q(); inv.decompose(p, q, new V());
    this.renderer.xr.setReferenceSpace(this.base.getOffsetReferenceSpace(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w })));
  }
  /** read the XR frame into the solver's input */
  read(frame) {
    const ref = this.renderer.xr.getReferenceSpace(); const vp = frame.getViewerPose(ref); if (!vp) return null;
    const t = vp.transform, inp = { head: { pos: new V(t.position.x, t.position.y, t.position.z), quat: new Q(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w) }, hands: {}, floorY: 0, pads: {} };
    const sources=new Set([...frame.session.inputSources,...(frame.session.trackedSources||[])]);
    for (const src of sources) {
      const sd = src.handedness === 'left' ? 'L' : src.handedness === 'right' ? 'R' : null; if (!sd) continue;
      // Read sticks even if Quest also supplies optical joints or has lost the grip pose.
      const gp=src.gamepad,btn=i=>gp?.buttons?.[i]?.value||0;
      if(gp?.axes?.length>=2&&!src.hand){
        const i=gp.axes.length>=4?2:0;
        const pad={x:gp.axes[i]||0,y:gp.axes[i+1]||0,a:btn(4)>.5,b:btn(5)>.5,grip:btn(1),resetHeight:btn(3)>.5};
        if(!inp.pads[sd]||Math.hypot(pad.x,pad.y)>Math.hypot(inp.pads[sd].x,inp.pads[sd].y))inp.pads[sd]=pad;
      }
      if (src.hand) {
        const J = {};
        for (const n of XR_JOINTS) { const s = src.hand.get(n); const p = s && frame.getJointPose(s, ref); if (!p) continue; const q = p.transform.position; J[n] = new V(q.x, q.y, q.z); }
        if(!J.wrist||!J['middle-finger-phalanx-proximal']||!J['index-finger-phalanx-proximal']||!J['pinky-finger-phalanx-proximal'])continue;
        alignExtendedTips(J);
        const w = J.wrist, mid = J['middle-finger-phalanx-proximal'], a = J['index-finger-phalanx-proximal'].clone().sub(w), b = J['pinky-finger-phalanx-proximal'].clone().sub(w);
        const palm = (sd === 'R' ? new V().crossVectors(a, b) : new V().crossVectors(b, a)).normalize();
        inp.hands[sd] = { wrist: w, dir: mid.clone().sub(w).normalize(), palm, across:a.clone().sub(b).normalize(), joints: J };
      } else if (src.gripSpace && !inp.hands[sd]?.joints) {
        const p = frame.getPose(src.gripSpace, ref); if (!p) continue;
        const q = new Q(p.transform.orientation.x, p.transform.orientation.y, p.transform.orientation.z, p.transform.orientation.w);
        const pos = new V(p.transform.position.x, p.transform.position.y, p.transform.position.z);
        const dir = new V(0, 0, -1).applyQuaternion(q), palm = new V(sd === 'R' ? -1 : 1, 0, 0).applyQuaternion(q);

        inp.hands[sd] = { wrist: pos.clone().addScaledVector(dir, -0.07), dir, palm, curl: { trigger: btn(0), grip: btn(1) } };

      }
    }
    return inp;
  }
  frame(frame, dt, solver) {
    const inp = this.input = this.read(frame); if (!inp) return;
    const o = this.opts;
    // Viewer and joints already include the offset from the previous XR frame.
    const elevation=this.move.elements[13];
    inp.floorY=elevation;
    // Wear mode averages standing eye height; external viewing needs no fit delay.
    if(this.eyeY==null){
      this.calT+=dt;(this.heightSamples??=[]).push(inp.head.pos.y-elevation);
      if(!o.view&&this.calT<1.5)return;
      const sorted=this.heightSamples.filter(Number.isFinite).sort((a,b)=>a-b),mid=sorted[Math.floor(sorted.length/2)]??1.65;
      this.eyeY=clamp(mid,.8,2.2);solver.fit(this.eyeY,o.size);
      const hf=new V(0,0,-1).applyQuaternion(inp.head.quat);this.placeMirror(inp.head.pos,yawOf(new V(-hf.x,0,-hf.z)),o.mirrorDist);
    }
    // locomotion: left stick moves where you look, right stick snap-turns
    const L = inp.pads.L, R = inp.pads.R;
    if (o.move && L && Math.hypot(L.x, L.y) > 0.2) {
      const hf = new V(0, 0, -1).applyQuaternion(inp.head.quat); hf.y = 0; hf.normalize(); const hr = new V(-hf.z, 0, hf.x);
      const mag=Math.hypot(L.x,L.y),speed=(Math.min(1,mag)-.2)/.8;
      const d = hf.multiplyScalar(-L.y).addScaledVector(hr,L.x).multiplyScalar(1.6*speed*dt/mag);
      this.limitMove?.(inp.head.pos,d);
      this.move.premultiply(new M().makeTranslation(d.x, 0, d.z)); this.applyMove();
    }
    // Keep vertical travel separate from horizontal snap turns.
    const rising=R&&Math.abs(R.y)>.14&&Math.abs(R.y)>Math.abs(R.x);
    if(R?.resetHeight){
      if(elevation!==0){this.move.elements[13]=0;this.applyMove()}
    }else if(o.move&&rising){
      const tilt=Math.min(1,(Math.abs(R.y)-.14)/.86);
      const speed=-Math.sign(R.y)*tilt*(.48+1.52*tilt);
      const dy=speed*dt;
      const step=dy<0?Math.max(dy,Math.min(0,.15-inp.head.pos.y)):dy;
      if(step){this.move.elements[13]+=step;this.applyMove()}
    }
    if(!R||Math.abs(R.x)<0.35)this.latched=false; this.snapCool -= dt;
    if (o.move && R && !rising && !R.resetHeight && Math.abs(R.x) > 0.7 && !this.latched && this.snapCool <= 0) {
      const a = -Math.sign(R.x) * Math.PI / 6, h = inp.head.pos;
      this.move.premultiply(new M().makeTranslation(-h.x, 0, -h.z)).premultiply(new M().makeRotationY(a)).premultiply(new M().makeTranslation(h.x, 0, h.z));
      this.applyMove(); this.latched=true; this.snapCool = 0.35;
    }
    const pressed = k => (L && L[k]) || (R && R[k]);
    if (pressed('a') && !this.aDown && this.mirror) { const hf = new V(0, 0, -1).applyQuaternion(inp.head.quat); this.placeMirror(inp.head.pos, yawOf(new V(-hf.x, 0, -hf.z)), o.mirrorDist); }
    if (!o.view && R?.b && !this.bDown) { this.eyeY = null; this.calT = 0; this.heightSamples=[]; solver.resetTracking?.(); solver.yaw=null; }
    this.aDown = pressed('a'); this.bDown = R?.b;
    solver.drive(inp, dt);
  }
  cleanup() {
    this.setMirror(false);
    this.camera.near = this.near0 || this.camera.near;this.camera.updateProjectionMatrix();
    this.session = null;
    if (this.hooks && this.hooks.onEnd) this.hooks.onEnd();
  }
  end() { if (this.session) this.session.end(); }
}


