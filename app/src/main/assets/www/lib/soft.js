// Soft tissue for glutes and thighs, rig-agnostic (works with or without "soft" bones).
// A skinned-vertex deformer injected into the model's materials:
//  - thigh + glute jiggle: per-region damped springs driven by bone acceleration
//  - surface ripple: a travelling wave from each glute cheek down the rear thigh (RIPPLE-style)
//  - impact vibrations: a fast decaying quiver of thighs and glutes (thigh-compressor style)
//  - compression: flattening + outward spread against the floor, and a lower-glute bulge when the hip flexes
// Ripples fire on footfalls / landings automatically, or on demand (ripple(side, amp)).
import * as THREE from 'three';
import {calibrateRanniSoft} from './ranni-soft.js';
import {RanniSoftMesh} from './ranni-soft-mesh.js';
import {MotionFrame,newMotionState,resetMotion,spring3D} from './motion-3d.js';
const V = THREE.Vector3, M = THREE.Matrix4;
// Stable, height-normalized contact detector. A planted foot can stay on
// the floor for many frames; only trigger when its preceding descent ends.
export function footfallSample(f,y,dt,H,floor,sens=1){
  if(!Number.isFinite(y)||!(H>0)||!(dt>0))return 0;
  const prev=f.last,was=f.velocity||0;
  const v=prev==null?0:(y-prev)/dt,near=y-floor<.075*H;
  const valid=prev!=null&&Math.abs(y-prev)<.09*H;
  const threshold=.035*H/Math.max(.2,sens);
  const hit=valid&&near&&was < -threshold&&v-was>threshold&&v>was*.35;
  f.last=y;f.velocity=valid?v:0;f.ready=valid;
  return hit?Math.min(1.4,Math.max(.25,(v-was)/(.2*H))):0;
}
// Wider, smoother wavefront avoids sub-frame aliasing and vanishing
// high-frequency displacements on guarded, densely triangulated surfaces.
export function surfaceWave(distance,weight,age,amp,speed,reach){
  if(!(weight>0&&amp>0&&speed>0&&reach>0)||age<0)return 0;
  const lambda=.058,behind=.33*speed*age-distance;
  if(behind<=0)return 0;
  const envelope=sstep(0,lambda*.42,behind)*Math.exp(-behind/(3.2*lambda))
     *Math.exp(-age*.9/Math.max(.3,speed))*(1-sstep(reach*.65,reach,distance));
  return weight*amp*.007*envelope*Math.sin(2*Math.PI*behind/lambda);
}
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const VERT_HEAD = `
attribute vec2 aSoftG; attribute vec2 aSoftT; attribute vec2 aSoftR;
uniform vec3 uSoftOff[4]; uniform vec4 uRipL; uniform vec4 uRipR; uniform vec4 uSoftP; uniform vec4 uSoftQ;
uniform vec3 uFloor; uniform vec3 uCenL; uniform vec3 uCenR; uniform float uH; uniform float uSoftShade;
varying float vSoftH;`;
const VERT_BODY = `
vSoftH = 0.0;
{
  float wAll = aSoftG.x + aSoftG.y + aSoftT.x + aSoftT.y;
  if (wAll > 0.0005 || aSoftR.y > 0.0005) {
    vec4 sw = modelMatrix * vec4(transformed, 1.0);
    vec3 sn = normalize(mat3(modelMatrix) * objectNormal);
    bool L = (aSoftG.x + aSoftT.x) >= (aSoftG.y + aSoftT.y);
    vec4 R = L ? uRipL : uRipR;
    vec3 d = uSoftOff[0] * aSoftG.x + uSoftOff[1] * aSoftG.y + uSoftOff[2] * aSoftT.x + uSoftOff[3] * aSoftT.y;
    float h = 0.0, dh = 0.0;
    if (aSoftR.y > 0.0005) {
      float dd = aSoftR.x * uH, lam = uSoftP.x * uH, front = uSoftP.y * uH * R.x, behind = front - dd;
      float reach = uSoftQ.x * uH;
      float m = aSoftR.y * (1.0 - smoothstep(reach * 0.6, reach, dd));
      if (R.y > 0.0 && behind > 0.0) {
        float k = 6.2831853 / lam, A = R.y * exp(-R.x * uSoftP.z) * smoothstep(0.0, lam * 0.6, behind) * exp(-behind / (2.6 * lam)) * m * uH * 0.0042;
        h += A * sin(k * behind);
        dh = -A * k * cos(k * behind);   // slope along the outward surface direction
      }
      float cz = (aSoftR.x - uSoftP.w) / 0.035;
      h += R.w * aSoftR.y * exp(-cz * cz) * uH * 0.011;
    }
    h += R.z * min(wAll, 1.0) * uH * 0.0022;
    sw.xyz += d + sn * h;
    if (uFloor.z > 0.0 && wAll > 0.0005) {
      float lim = uFloor.x + uFloor.y * uH, pen = lim - sw.y;
      if (pen > 0.0) {
        float k = uFloor.z * min(wAll * 2.5, 1.0);
        sw.y += pen * k * 0.92;
        vec3 c = L ? uCenL : uCenR; vec2 dir = sw.xz - c.xz; float l = length(dir);
        if (l > 1e-5) sw.xz += dir / l * pen * k * 0.55;
        h += pen * k * 0.5;
      }
    }
    transformed = inverse(mat3(modelMatrix)) * (sw.xyz - modelMatrix[3].xyz);
    vSoftH = h;
    #ifndef FLAT_SHADED
    if (dh != 0.0 && uSoftShade > 0.0) {
      vec3 c = L ? uCenL : uCenR; vec3 u = sw.xyz - c; u -= sn * dot(u, sn);
      if (dot(u, u) > 1e-10) {
        vec3 nn = normalize(sn - normalize(u) * clamp(dh * uSoftShade, -0.8, 0.8));
        vNormal = normalize((viewMatrix * vec4(nn, 0.0)).xyz);
      }
    }
    #endif
  }
}`;
export class Soft {
  constructor(model, poser) {
    this.model = model; this.ok = false; this.patched = new WeakSet();
    if (!poser || !poser.ok) { this.reason = 'Needs a rig with legs.'; return; }
    const J = poser.J, H = poser.H, B = poser.basis;
    if (!J.hip_L || !J.hip_R || !J.knee_L || !J.knee_R || !J.hips) { this.reason = 'Couldn’t find the hips and knees in this rig.'; return; }
    this.H = H;this.motionFrame=new MotionFrame(model,poser,'hips');this.kickDir=new V();
    const fwd = B.fwd, left = B.left, back = fwd.clone().negate();
    const bone = n => n && poser.bones.find(b => b.name === n);
    const hipsB = bone(poser.found.hips);
    const segOf = new Map(); for (const [b, s] of poser.assign) segOf.set(b, s.name);
    model.updateMatrixWorld(true);
    const toM = new M().copy(model.matrixWorld).invert();
    const sides = ['L', 'R'];
    // ---- per-side geometry: glute apex (cheek's rearmost point) & crease distance
    let S = {};
    this.ranni=!!poser.ranni;
    const calibrated=this.ranni?calibrateRanniSoft(poser):null;
    if(this.ranni&&!calibrated){this.reason='Ranni body calibration failed; effects disabled to protect accessories.';return;}
    if(calibrated){S=calibrated.hips;this.attrs=calibrated.attrs;this.count=calibrated.count;this.calibration=calibrated;}
    else {
    for (const s of sides) {
      const hip = J['hip_' + s], knee = J['knee_' + s], ax = knee.clone().sub(hip);
      S[s] = { hip, knee, ax, len2: ax.lengthSq(), apex: null, best: -1e9, thighB: bone(poser.found['hip_' + s]), crease: [] };
    }
    const meshes = poser.meshes.filter(m => m.geometry && m.geometry.attributes.position && m.geometry.attributes.skinIndex);
    const p = new V(), rv = new V(), mm = new M();
    const each = (fn) => {
      for (const m of meshes) {
        const g = m.geometry, P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, bones = m.skeleton.bones;
        mm.multiplyMatrices(toM, m.matrixWorld);
        for (let i = 0; i < P.count; i++) {
          p.fromBufferAttribute(P, i).applyMatrix4(mm);
          const gate = { pelvis: 0, thigh_L: 0, thigh_R: 0 };
          for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (w <= 0) continue; const sn = segOf.get(bones[SI.getComponent(i, k)]); if (sn in gate) gate[sn] += w; }
          fn(m, i, p, gate);
        }
      }
    };
    // pass 1: find apex per side
    each((m, i, p, gate) => {
      const s = p.clone().sub(J.hips).dot(left) >= 0 ? 'L' : 'R', q = S[s];
      if (gate.pelvis + gate['thigh_' + s] < 0.5) return;
      const rel = p.clone().sub(q.hip);
      if (rel.y > 0.04 * H || rel.y < -0.1 * H || Math.abs(rel.dot(left)) > 0.06 * H) return;
      const b = rel.dot(back); if (b > q.best) { q.best = b; q.apex = p.clone(); }
    });
    for (const s of sides) if (!S[s].apex) S[s].apex = S[s].hip.clone().addScaledVector(back, 0.06 * H).add(new V(0, -0.03 * H, 0));
    // pass 2: weights
    this.attrs = [];
    const sig = 0.065 * H;
    for (const m of meshes) {
      const n = m.geometry.attributes.position.count;
      this.attrs.push({ m, G: new Float32Array(n * 2), T: new Float32Array(n * 2), R: new Float32Array(n * 2) });
    }
    let ai = -1, curM = null, cnt = 0;
    each((m, i, p, gate) => {
      if (m !== curM) { curM = m; ai++; }
      const A = this.attrs[ai];
      const s = p.clone().sub(J.hips).dot(left) >= 0 ? 'L' : 'R', q = S[s], o = s === 'L' ? 0 : 1;
      const g = gate.pelvis + gate['thigh_' + s]; if (g < 0.2) return;
      const t = p.clone().sub(q.hip).dot(q.ax) / q.len2;
      rv.copy(p).sub(q.hip).addScaledVector(q.ax, -t); const r = rv.length(); if (r > 1e-9) rv.divideScalar(r);
      const bk = rv.dot(back), inner = rv.dot(s === 'L' ? left.clone().negate() : left);
      // thigh
      const gT = gate['thigh_' + s] + 0.4 * gate.pelvis;
      let wT = Math.min(1, gT) * sstep(0.0, 0.16, t) * (1 - sstep(0.5, 0.97, t)) * (0.42 + 0.38 * Math.max(bk, 0) + 0.25 * Math.max(inner, 0));
      if (r > 0.13 * H) wT = 0;
      // glute
      const dA = p.distanceTo(q.apex), rear = p.clone().sub(q.hip).dot(back);
      let wG = Math.min(1, g) * Math.exp(-dA * dA / (2 * sig * sig)) * sstep(-0.005 * H, 0.03 * H, rear);
      if (p.y > q.hip.y + 0.07 * H) wG *= 0.3;
      // ripple mask: cheek + rear thigh
      const rear01 = Math.max(sstep(-0.01 * H, 0.03 * H, rear) * (t < 0.12 ? 1 : 0), t >= 0.0 ? sstep(-0.15, 0.45, bk) * (1 - sstep(0.55, 0.9, t)) : 0);
      const wR = Math.min(1, g) * rear01 * (p.y < q.hip.y + 0.06 * H ? 1 : 0);
      A.G[i * 2 + o] = Math.min(1, wG); A.T[i * 2 + o] = Math.min(1, wT);
      A.R[i * 2] = dA / H; A.R[i * 2 + 1] = wR;
      if (wR > 0.5 && t > 0.12 && t < 0.2 && bk > 0.7) q.crease.push(dA / H);
      if (wG > 0.05 || wT > 0.05) cnt++;
    });
    if (!cnt) { this.reason = 'Couldn’t find the hip and thigh skin.'; return; }
    this.count=cnt;
    }
    for(const s of sides)S[s].thighB=bone(poser.found['hip_'+s]);
    for (const A of this.attrs) {
      const g = A.m.geometry;
      g.setAttribute('aSoftG', new THREE.BufferAttribute(A.G, 2));
      g.setAttribute('aSoftT', new THREE.BufferAttribute(A.T, 2));
      g.setAttribute('aSoftR', new THREE.BufferAttribute(A.R, 2));
      if(this.ranni)g.setAttribute('aSoftSide',new THREE.BufferAttribute(A.side,1));
    }
    const cr = [...S.L.crease, ...S.R.crease].sort((a, b) => a - b);
    this.creaseD = cr.length ? cr[cr.length >> 1] : 0.09;

    // ---- springs: glute L, glute R, thigh L, thigh R
    const rest = b => poser.rest.get(b);
    const anchor = (b, pm) => b && rest(b) ? { b, local: pm.clone().applyMatrix4(new M().copy(rest(b)).invert()) } : null;
    this.reg = [];
    for (const [k, s] of [['glute', 'L'], ['glute', 'R'], ['thigh', 'L'], ['thigh', 'R']]) {
      const q = S[s];
      const a = k === 'glute' ? (calibrated?{sample:q.samples}:anchor(hipsB, q.apex) || anchor(q.thighB, q.apex)) : anchor(q.thighB, q.hip.clone().addScaledVector(q.ax, 0.4));
      this.reg.push({ k, s, a, ...newMotionState() });
    }
    this.hipDir = {};
    for (const s of sides) { const kb = bone(poser.found['knee_' + s]); this.hipDir[s] = { hb: S[s].thighB, kb }; }
    this.pelvis = hipsB; this.down = hipsB && rest(hipsB) ? new V(0, -1, 0).transformDirection(new M().copy(rest(hipsB)).invert()) : null;
    this.apex = { L: S.L.apex, R: S.R.apex };
    this.apexA = calibrated?{L:{sample:S.L.samples},R:{sample:S.R.samples}}:{ L: anchor(hipsB, S.L.apex), R: anchor(hipsB, S.R.apex) };
    this.feet=Object.fromEntries(sides.map(s=>{
      const b=bone(poser.found['ankle_'+s]),r=b&&rest(b),points=poser.footSamples?.points?.[s]||[];
      // Support samples in foot-bone space; avoid judging contact at the ankle.
      const inv=r&&new M().copy(r).invert(),local=inv?points.map(p=>p.clone().applyMatrix4(inv)):[];
      return [s,{b,local,last:null,velocity:0,ready:false}];
    }));
    this.rip = { L: { age: 9, amp: 0, vib: 0, vage: 9, cool: 0, ay: 0 }, R: { age: 9, amp: 0, vib: 0, vage: 9, cool: 0, ay: 0 } };
    this.U = {
      uSoftOff: { value: [new V(), new V(), new V(), new V()] }, uRipL: { value: new THREE.Vector4() }, uRipR: { value: new THREE.Vector4() },
      uSoftP: { value: new THREE.Vector4(0.026, 0.33, 1.6, this.creaseD) }, uSoftQ: { value: new THREE.Vector4(0.2, 0, 0, 0) },
      uFloor: { value: new V(0, 0.004, 0) }, uCenL: { value: new V() }, uCenR: { value: new V() }, uH: { value: 1 }, uSoftShade: { value: 1.5 },
    };
    this.ok = true;
    if(this.ranni)this.rebuildCPU();
    else this.patch();
  }
  rebuildCPU(){this.cpu?.restore();this.cpu=new RanniSoftMesh(this.attrs,{updateNormals:true});}
  inject(sh) {
    if (!sh.vertexShader.includes('#include <skinning_vertex>') || !sh.vertexShader.includes('objectNormal') && !sh.vertexShader.includes('beginnormal_vertex')) return;
    Object.assign(sh.uniforms, this.U);
    let body = sh.vertexShader.includes('#include <normal_vertex>') ? VERT_BODY : VERT_BODY.replace(/#ifndef FLAT_SHADED[\s\S]*?#endif/, '');
    const head=VERT_HEAD+(this.ranni?'\nattribute float aSoftSide;':'');
    if(this.ranni)body=body.replace('bool L = (aSoftG.x + aSoftT.x) >= (aSoftG.y + aSoftT.y);','bool L = aSoftSide > 0.5;');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + head).replace('#include <skinning_vertex>', '#include <skinning_vertex>' + body);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSoftH;');
  }
  /** (Re)attach the deformer to whatever materials the meshes use now (skin looks swap materials). */
  patch() {
    if (!this.ok||this.cpu) return;
    for (const A of this.attrs) {
      const list = Array.isArray(A.m.material) ? A.m.material : [A.m.material];
      for (const mat of list) {
        if (!mat || this.patched.has(mat)) continue;
        this.patched.add(mat);
        const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey, self = this;
        const base = THREE.Material.prototype.onBeforeCompile, baseKey = THREE.Material.prototype.customProgramCacheKey;
        mat.onBeforeCompile = function (sh, r) { if (prev && prev !== base) prev.call(this, sh, r); self.inject(sh); };
        mat.customProgramCacheKey = function () { return (key && key !== baseKey ? key.call(this) : '') + (self.ranni?'|ranni-soft-v2':'|soft'); };
        mat.needsUpdate = true;
      }
    }
  }
  ripple(side = 'both', amp = 1) {
    if (!this.ok) return;
    for (const s of side === 'both' ? ['L', 'R'] : [side]) { const r = this.rip[s]; r.age = 0; r.amp = Math.min(1.6, amp); r.vage = 0; r.vib = Math.min(1.3, amp); r.cool = .45; }
  }
  reset() {
    if (!this.ok) return;
    this.cpu?.restore();
    for (const r of this.reg) resetMotion(r);
    for (const v of this.U.uSoftOff.value) v.set(0, 0, 0);
    this.U.uRipL.value.set(0, 0, 0, 0); this.U.uRipR.value.set(0, 0, 0, 0); this.U.uFloor.value.z = 0;
    for (const s of ['L', 'R']) {Object.assign(this.rip[s], { age: 9, amp: 0, vib: 0, vage: 9 });if(this.ranni){Object.assign(this.rip[s],{cool:0,ay:0});if(this.feet?.[s])Object.assign(this.feet[s],{last:null,velocity:0,ready:false});}}
  }
  anchorPoint(a,out){return a.sample?this.calibration.samplePoint(a.sample,out):out.copy(a.local).applyMatrix4(a.b.matrixWorld)}
  // CPU equivalent of the GPU surface displacement for attached particles.
  // The face normal approximates the smoothed normal used by the shader.
  deformSurfacePoint(mesh,i,p,n){
    if(!this.ranni||!this.ok)return p;
    const a=mesh.geometry.attributes,U=this.U,G=a.aSoftG,T=a.aSoftT,R=a.aSoftR,S=a.aSoftSide;
    if(!G||!T||!R||!S)return p;
    const gL=G.getX(i),gR=G.getY(i),tL=T.getX(i),tR=T.getY(i),weight=gL+gR+tL+tR,rw=R.getY(i);
    if(weight<=.0005&&rw<=.0005)return p;
    const H=U.uH.value,P=U.uSoftP.value,Q=U.uSoftQ.value,r=S.getX(i)>.5?U.uRipL.value:U.uRipR.value,off=U.uSoftOff.value;
    let h=0;
    if(rw>.0005){
      h+=H*surfaceWave(R.getX(i),rw,r.x,r.y,P.y/.33,Q.x);
      h+=r.w*rw*Math.exp(-Math.pow((R.getX(i)-P.w)/.035,2))*H*.011;
    }
    h+=r.z*Math.min(weight,1)*H*.0033;
    p.addScaledVector(off[0],gL).addScaledVector(off[1],gR).addScaledVector(off[2],tL).addScaledVector(off[3],tR).addScaledVector(n,h);
    const floor=U.uFloor.value,pen=floor.x+floor.y*H-p.y;
    if(floor.z>0&&weight>.0005&&pen>0){
      const k=floor.z*Math.min(weight*2.5,1),c=S.getX(i)>.5?U.uCenL.value:U.uCenR.value,dx=p.x-c.x,dz=p.z-c.z,l=Math.hypot(dx,dz);
      p.y+=pen*k*.92;if(l>1e-5){p.x+=dx/l*pen*k*.55;p.z+=dz/l*pen*k*.55}
    }
    return p;
  }
  kick(side='both',amount=1,direction='up'){
    if(!this.ok)return;
    this.model.updateMatrixWorld(true);this.motionFrame.update();
    const H=this.H*this.model.matrixWorld.getMaxScaleOnAxis(),d=this.motionFrame.direction(direction,this.kickDir);
    for(const r of this.reg)if(side==='both'||side===r.s)r.v.addScaledVector(d,H*(r.k==='glute'?.24:.12)*Math.min(1.5,amount));
  }
  step(dt, cfg) {
    if (!this.ok) return;
    this.cpu?.restore();
    this.patch();
    if (!cfg.on) { this.reset(); return; }
    if(this.ranni&&dt>.5)this.reset();
    dt = Math.max(1 / 240, Math.min(dt, this.ranni?.1:1 / 20));
    const ws = this.model.matrixWorld.getMaxScaleOnAxis(), Hw = this.H * ws, U = this.U, ex = cfg.exag || 1;
    U.uH.value = Hw;
    const tmp = new V();this.motionFrame.update();
    // Four independent, fully three-dimensional damped springs. The world
    // anchor acceleration includes moving, turning and animated limb motion.
    this.reg.forEach((r,i)=>{
      if(!r.a)return;
      const point=this.anchorPoint(r.a,tmp),isG=r.k==='glute';
      const frequency=(isG?2.6:3.6)*(1.6-cfg.soft)*(this.ranni&&isG?Math.max(.4,Math.min(2,cfg.gluteSpeed??1)):1);
      spring3D(r,point,dt,Hw,this.motionFrame,cfg,{
        frequency,damping:.09+(1-cfg.bounce)*.48,response:this.ranni?.52:.24,
        cap:isG?.023:.014,amount:(isG?cfg.glute:cfg.thigh)*ex,maxGain:1.75
      },U.uSoftOff.value[i]);
    });
    // impacts → ripple + vibration, per side, from the thigh anchor's upward acceleration spike
    const thr = 10 * Hw / Math.max(0.2, cfg.sens);
    for (const [s, ti] of [['L', 2], ['R', 3]]) {
      const R = this.rip[s], r = this.reg[ti];
      R.cool -= dt;
      const ay = r.acc.y;
      let impact=ay>thr&&ay>R.ay,impactAmp=Math.min(1.4,Math.max(.18,.3+(ay-thr)/(thr*4)));
      if(this.ranni){
        const f=this.feet[s],y=f.local.length&&f.b?Math.min(...f.local.map(p=>tmp.copy(p).applyMatrix4(f.b.matrixWorld).y)):f.b?tmp.setFromMatrixPosition(f.b.matrixWorld).y:NaN;
        const floor=(cfg.floorY||0)+(f.local.length?0:.075*Hw);
        impactAmp=footfallSample(f,y,dt,Hw,floor,cfg.sens);
        impact=impactAmp>0;
      }
      if (impact && R.cool <= 0) { const amp = this.ranni?impactAmp:Math.min(1.4, 0.3 + (ay - thr) / (thr * 4)); if (R.age > 0.25 || amp > R.amp * Math.exp(-R.age * 1.6)) { R.age = 0; R.amp = amp; R.vage = 0; R.vib = amp; } R.cool = 0.28; }
      R.ay = ay;
      R.age += dt; R.vage += dt;
      const vib = R.vage < 2 ? R.vib * Math.exp(-R.vage * (9 - 5 * cfg.soft)) * Math.sin(2 * Math.PI * (11 + 8 * (1 - cfg.soft)) * R.vage) : 0;
      // hip flexion → lower glute compression bulge
      let flex = 0;
      const hd = this.hipDir[s];
      if (this.pelvis && this.down && hd.hb && hd.kb) {
        const down = this.down.clone().transformDirection(this.pelvis.matrixWorld);
        const td = new V().setFromMatrixPosition(hd.kb.matrixWorld).sub(new V().setFromMatrixPosition(hd.hb.matrixWorld)).normalize();
        const ang = Math.acos(Math.max(-1, Math.min(1, down.dot(td))));
        flex = sstep(0.45, 1.6, ang);
      }
      const u = s === 'L' ? U.uRipL.value : U.uRipR.value;
      u.set(R.age, R.age < 6 ? R.amp * cfg.ripple * ex : 0, vib * cfg.vib * ex, flex * cfg.compress * ex * 0.8);
      const A = this.apexA[s]; if (A)this.anchorPoint(A,s==='L'?U.uCenL.value:U.uCenR.value);
    }
    U.uSoftP.value.set(0.026, 0.33 * cfg.speed / 0.65 * 0.65, 1.6 / Math.max(0.3, cfg.speed), this.creaseD);
    U.uSoftQ.value.x = (cfg.reach / 100) / 1.7 + 0.09;
    U.uFloor.value.set(cfg.floorY || 0, 0.004, cfg.compress > 0 ? Math.min(1, cfg.compress) : 0);
    U.uSoftShade.value = cfg.shade * ex;
    this.cpu?.apply(this,{normalGain:Math.max(0,Math.min(4,cfg.shade*ex)),normals:U.uRipL.value.y>0||U.uRipR.value.y>0});
  }
}
