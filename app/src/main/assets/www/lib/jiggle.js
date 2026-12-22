// Spring-bone secondary motion ("jiggle physics") for any skinned rig.
// Each soft bone's tail is a damped Verlet point that chases where the animation/pose puts it;
// the bone is then rotated to aim at the point. Works on top of the mixer and the Poser.
import * as THREE from 'three';
import {isRanniBody,isRanniModel,ranniName} from './ranni-rig.js';
import {MotionFrame,newMotionState,resetMotion,spring3D} from './motion-3d.js';

// Exact named secondary deform chains; never select controller twins or
// unrelated pelvis/hip bones based on a loose substring.
export const isNylChain=name=>/^(?:def)?(?:nyl(?:root|base|shaft(?:0*[1-5])?|rod|balls(?:0*[12])?|foreskin(?:0*[1-5])?)|nyforeskin(?:0*[1-5])?)$/.test(String(name||'').toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^(def)(?=ny)/,''));
export const JIGGLE_GROUPS = {
  nyl: {name:'NYL chains',re:/^(?:DEF[-_. ])?NYL?(?:Root|Base|Shaft(?:[ ._-]*[1-5])?|Foreskin(?:[ ._-]*[1-5])?|Rod|Balls(?:[ ._-]*[12])?)$/i,stiff:.42,len:1,max:.40},
  dicc: {name:'DICC_FK',re:/^DICC_FK[.]00[1-6]$/},
  chest: { name: 'Chest', re: /breast|boob|bust|(^|[^a-z])(bob|tit)s?([^a-z]|$)|pec_?soft/i, stiff: 0.85, len: 1, max: 0.6 },
  glutes: { name: 'Glutes', re: /glute|butt|buttock|booty|(^|[^a-z])ass([^a-z]|_|$)|hip_?fat/i, stiff: 0.6, len: 1, boost: 1.6, max: 0.5 },
  belly: { name: 'Belly', re: /belly|tummy|stomach_?soft|paunch/i, stiff: 1, len: 1, max: 0.35 },
  hair: { name: 'Hair', re: /hair|pony|braid|(^|[^a-z])bangs?([^a-z]|$)/i, stiff: 0.6, len: 1, max: 1.1 },
  tail: { name: 'Tail', re: /tail/i, stiff: 0.7, len: 1, max: 1.1 },
  ears: { name: 'Ears', re: /(^|[^a-z])(c_)?ears?([^a-z]|_|\d|$)/i, stiff: 1.5, len: 1, max: 0.6 },
};
const SKIP = /(_ref|[._-]ik|[._-]fk|(^|[^a-z])(mch|cnt|ctrl|ctl|wgt|org)[._-]|master|_end$|end$|nub$|pole|target)/i;

const V = THREE.Vector3, Q = THREE.Quaternion, M = THREE.Matrix4;
const _h = new V(), _t = new V(), _d = new V(), _q = new Q(), _q2 = new Q(), _s = new V(), _p = new V(), _m = new M();

export class Jiggle {
  constructor(model,poser=null) {
    this.model = model;
    this.ranni=isRanniModel(model);
    model.updateMatrixWorld(true);this.motionFrame=new MotionFrame(model,poser,'chest');this.chainFrame=new MotionFrame(model,poser,'hips');this.chainOffset=new V();this.chainDirection=new V();this.pecOffset=new V();this.pecLocal=new V();this.pecInverse=new THREE.Matrix3();this.kickDir=new V();
    const meshes = [];
    model.traverse(o => { if (o.isSkinnedMesh && o.skeleton) meshes.push(o); });
    // bind-pose world matrix of every bone, and which bones actually deform vertices
    const bindW = new Map(), used = new Set();
    for (const m of meshes) {
      const sk = m.skeleton;
      sk.bones.forEach((b, i) => {
        if (b && !bindW.has(b)) bindW.set(b, new M().multiplyMatrices(m.matrixWorld, new M().copy(m.bindMatrix).invert()).multiply(new M().copy(sk.boneInverses[i]).invert()));
      });
      const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      if (si && sw) for (let k = 0; k < si.count; k++) for (let j = 0; j < 4; j++) if (sw.getComponent(k, j) > 0.01) used.add(sk.bones[si.getComponent(k, j)]);
    }
    const all = [...bindW.keys()];
    const deforms = b => { if (used.has(b)) return true; for (const c of b.children) if (c.isBone && deforms(c)) return true; return false; };
    const order = []; const seen = new Set();
    const visit = b => { if (seen.has(b)) return; seen.add(b); if (b.parent && b.parent.isBone && bindW.has(b.parent)) visit(b.parent); order.push(b); };
    all.forEach(visit);
    const box = new THREE.Box3().setFromObject(this.ranni?meshes.find(isRanniBody)||model:model); this.H = Math.max(1e-3, box.max.y - box.min.y);
    this.items = []; this.counts = {};
    for (const b of order) {
      if (SKIP.test(b.name) || !deforms(b)) continue;
      const nyl=this.ranni&&isNylChain(ranniName(b));
      const pectoral = this.ranni && /^(?:DEF[-_.])?pectoral[._-]?[lr]$/i.test(ranniName(b)) && used.has(b);
      let g = pectoral ? 'chest' : nyl ? 'nyl' : null;
      if (!g) for (const [k, G] of Object.entries(JIGGLE_GROUPS)) if (G.re.test(b.name)) { g = k; break; }
      if (!g||g==='nyl'&&!nyl) continue;
      // Only the actual weighted pectoral pair, hair and ear bones use this solver.
      // Unweighted driver twins and generic chest/spine controls are excluded.
      if(this.ranni&&!(nyl||pectoral||g==='hair'&&/^hair (left|right|middle)/i.test(ranniName(b))||g==='ears'&&/^ear[._]?[lr]$/i.test(ranniName(b))))continue;
      const W0 = bindW.get(b), inv = new M().copy(W0).invert();
      let tail = null;
      if (b.userData.tail) { // .blend: tail stored in armature space
        let a = b; while (a.parent && a.parent.isBone) a = a.parent;
        tail = b.userData.tail.clone().applyMatrix4(a.parent.matrixWorld);
      } else {
        const c = b.children.find(x => x.isBone && bindW.has(x));
        if (c) tail = new V().setFromMatrixPosition(bindW.get(c));
      }
      let local = tail ? tail.applyMatrix4(inv) : null;
      if (!local || local.lengthSq() < 1e-12) local = new V(0, 0.03 * this.H / W0.getMaxScaleOnAxis(), 0);
      const depth = (() => { let n = 0, p = b.parent; while (p && p.isBone && (nyl?isNylChain(ranniName(p)):JIGGLE_GROUPS[g].re.test(p.name))) { n++; p = p.parent; } return n; })();
      this.items.push({ b, g, pectoral, nyl, chainMotion:nyl?newMotionState():null,chainPoint:nyl?new V():null, translation:pectoral?newMotionState():null,basePosition:b.position.clone(),wrotePosition:null, axis: local.clone().normalize(), len: local.length(), depth, base: b.quaternion.clone(), wrote: null, p: new V(), pp: new V(), init: false });
      this.counts[g] = (this.counts[g] || 0) + 1;
    }
    if(model.character?.name==='REINETTE'){
      const named=new Map(all.map(b=>[b.name,b])),root=named.get('c_spline_root.x');
      const main=named.get('ANAL_MAIN');
      const ring=['ANAL_BACK.001','ANAL_FRONT.001','ANAL.L.001','ANAL.R.001'].map(n=>named.get(n));
      if(main&&ring.every(b=>b&&b.parent===main&&used.has(b)))this.pulse=new RingPulse(main,ring,bindW);
      const urethra=named.get('URETHRA_MAIN');
      const rim=['URETHRA_BACK.001','URETHRA_FRONT.001','URETHRA.L.001','URETHRA.R.001'].map(n=>named.get(n));
      if(urethra&&rim.every(b=>b&&b.parent===urethra&&used.has(b)))this.urethraPulse=new RingPulse(urethra,rim,bindW);
      const links=Array.from({length:6},(_,i)=>[named.get('spline_0'+(i+1)+'.x'),named.get('DICC_FK.00'+(i+1))]);
      if(root&&links.every(([s,f],i)=>s&&f&&s.parent===(i?links[i-1][0]:root)&&f.parent===(i?links[i-1][1]:root)&&deforms(s))){
        this.fk=new FKFlex(root,links);this.counts.dicc=links.length;
      }
    }

  }
  get count() { return this.items.length+(this.counts.dicc||0); }
  // XP32 reference axes are target bind-local and never change bone pivots.
  setReferenceAxes(axes){
    this.reset();
    let count=0;for(const it of this.items)if(it.pectoral&&axes.has(it.b)){it.axis.copy(axes.get(it.b)).normalize();count++}
    return count;
  }
  /** Undo last frame's jiggle (unless something else has written the bone since). */
  restore() { this.pulse?.restore(); this.urethraPulse?.restore(); this.fk?.restore(); for (const it of this.items) {if(it.wrote&&it.b.quaternion.equals(it.wrote))it.b.quaternion.copy(it.base);if(it.wrotePosition&&it.b.position.equals(it.wrotePosition))it.b.position.copy(it.basePosition);it.wrotePosition=null;} }
  /** Remember the animated/posed rotation for this frame. */
  capture() { this.fk?.capture(); for (const it of this.items) {it.base.copy(it.b.quaternion);it.basePosition.copy(it.b.position);} }
  reset() { this.restore();this.pulse?.reset(); this.urethraPulse?.reset(); this.fk?.reset(); for (const it of this.items) { it.wrote=null;it.init=false;if(it.translation)resetMotion(it.translation);if(it.chainMotion)resetMotion(it.chainMotion); } }
  kickDirectional(direction='up',amount=1){this.model.updateMatrixWorld(true);this.motionFrame.update();const d=this.motionFrame.direction(direction,this.kickDir);this.chainFrame.update();const chainDir=this.chainFrame.direction(direction,this.chainDirection);for(const it of this.items){if(it.translation)it.translation.v.addScaledVector(d,this.H*.085*Math.min(1.5,amount));if(it.chainMotion)it.chainMotion.v.addScaledVector(chainDir,this.H*.14*Math.min(1.5,amount))}}
  kick(amount = 1) {
    this.kickDirectional('up',amount);this.fk?.kick(amount);
    for (const it of this.items) { const s = this.H * 0.012 * amount * (0.6 + Math.random() * 0.8); it.pp.y += s; it.pp.x += (Math.random() - 0.5) * s * 0.6; }
  }
  step(dt, cfg) {
    this.model.updateMatrixWorld(true);this.motionFrame.update();this.chainFrame.update();
    // Capture all animated targets before solving the parent chain.
    for(const it of this.items)if(it.chainMotion)it.chainPoint.setFromMatrixPosition(it.b.matrixWorld);
    this.fk?.step(dt,cfg);
    this.pulse?.step(dt,cfg); this.urethraPulse?.step(dt,cfg,cfg.urethraOn===true,true);
    const h=1/60;
    const soft = cfg.soft, bounce = cfg.bounce, g = cfg.weight * 9.8 * this.H / 1.7;
    for (const it of this.items) {
      const b = it.b;
      if (!cfg.groups[it.g]||cfg[it.g+'Strength']===0||cfg.amount===0) { if (it.wrote) { b.quaternion.copy(it.base); it.wrote = null; }if(it.wrotePosition&&b.position.equals(it.wrotePosition))b.position.copy(it.basePosition);it.wrotePosition=null;if(it.translation)resetMotion(it.translation);if(it.chainMotion)resetMotion(it.chainMotion);b.updateMatrixWorld(true);it.init = false; continue; }
      const G = JIGGLE_GROUPS[it.g];
      // Keep independent fixed-step clocks, including fractional steps above 60 Hz.
      if(!it.init)it.acc=0;
      it.acc=Math.min(.2,it.acc+Math.max(0,Math.min(dt,.1))*(cfg[it.g+'Speed']??1));
      const n=Math.floor(it.acc/h);it.acc-=n*h;
      b.matrixWorld.decompose(_h, _q, _s);
      let len = it.len * _s.y;
      if(this.ranni){
        _t.copy(it.axis).multiplyScalar(it.len).applyMatrix4(b.matrixWorld);len=_t.distanceTo(_h);
        // A slow mobile frame is not a teleport. Keep integrating the
        // spring at fixed substeps, reset only after a true interruption
        // or a large change in its animated target.
        if(it.init&&(dt>.35||_t.distanceTo(it.p)>.20*this.H)){it.init=false;it.acc=0;}
      }
      else _t.copy(it.axis).applyQuaternion(_q).multiplyScalar(len).add(_h);           // where the animation puts the tail
      if (!it.init) { it.p.copy(_t); it.pp.copy(_t); it.init = true; }
      const k = Math.min(0.6, (0.006 + Math.pow(1 - soft, 2) * 0.11) * G.stiff * (1 + it.depth * 0.25));
      const damp = 0.025 + (1 - bounce) * 0.22;
      for (let s = 0; s < n; s++) {
        _p.copy(it.p);
        it.p.addScaledVector(_d.subVectors(it.p, it.pp), 1 - damp);
        it.p.addScaledVector(_d.subVectors(_t, it.p), k);
        it.p.y -= g * h * h * 0.15;
        it.pp.copy(_p);
        _d.subVectors(it.p, _h); const dl = _d.length();
        if (dl > 1e-9) it.p.copy(_h).addScaledVector(_d, len / dl);
      }
      // aim the bone at the simulated tail, limited to a sane angle
      const a = _d.subVectors(_t, _h).normalize(), c = new V().subVectors(it.p, _h).normalize();
      if(it.chainMotion){
        const cap=Math.max(.00015,Math.min(.012,len/this.H*.32));
        spring3D(it.chainMotion,it.chainPoint,dt,this.H,this.chainFrame,cfg,{frequency:2.1*(1.45-soft)*(cfg.nylSpeed??1),damping:.18+(1-bounce)*.60,response:.48,cap,amount:1,maxGain:1},this.chainOffset);
        // Apply lateral deflection as an angle, not a positional offset:
        // chained joints stay connected and their authored lengths never grow.
        c.multiplyScalar(len).add(this.chainOffset).normalize();
      }
      _q2.setFromUnitVectors(a, c);
      let ang = 2 * Math.acos(Math.min(1, Math.abs(_q2.w)));
      const amt = (cfg.amount != null ? cfg.amount : 1.2) * (cfg[it.g+'Strength']??1) * (G.boost || 1), maxA = it.pectoral ? 0.18 : (G.max || 0.8);
      if (ang > 1e-5 && amt !== 1) { const target = ang * amt; _q2.slerp(new Q(), 0); const axis = new V(_q2.x, _q2.y, _q2.z).normalize(); _q2.setFromAxisAngle(axis, target); ang = target; }
      it.dev = ang;
      if (ang > 1e-5) { const lim = maxA * Math.tanh(ang / maxA); if (lim < ang) { const ax = new V(_q2.x, _q2.y, _q2.z).normalize(); _q2.setFromAxisAngle(ax, lim); it.dev = lim; } }
      const pw = b.parent.getWorldQuaternion(new Q());
      _q.premultiply(_q2);
      b.quaternion.copy(pw.invert().multiply(_q));
      if(it.translation){
        // Preserve the XP32-aligned rotation spring while adding bounded
        // translation in every direction, expressed in the animated parent frame.
        spring3D(it.translation,_h,dt,this.H,this.motionFrame,cfg,{frequency:3.3*(1.6-soft)*(cfg.chestSpeed??1),damping:.13+(1-bounce)*.5,response:.35,cap:.006,amount:amt,maxGain:1},this.pecOffset);
        this.pecInverse.setFromMatrix4(b.parent.matrixWorld).invert();this.pecLocal.copy(this.pecOffset).applyMatrix3(this.pecInverse);
        b.position.copy(it.basePosition).add(this.pecLocal);it.wrotePosition??=new V();it.wrotePosition.copy(b.position);
      }
      it.wrote = b.quaternion.clone();
      b.updateMatrixWorld(true);
    }
  }
}

// REINETTE stores parallel control and deform chains. Blender constraints are
// absent at runtime, so apply the same parent-local bend to both branches.
class FKFlex {
  constructor(root,pairs){
    this.root=root;
    this.links=pairs.map(([spline,fk])=>({
      bones:[spline,fk].map(b=>({b,base:b.quaternion.clone(),written:null})),
      bend:new V(),speed:new V(),prev:new V(),velocity:new V()
    }));
    this.reset();
  }
  restore(){
    for(const link of this.links)for(const t of link.bones){
      if(t.written&&t.b.quaternion.equals(t.written))t.b.quaternion.copy(t.base);
      t.written=null;
    }
  }
  capture(){for(const l of this.links)for(const t of l.bones)t.base.copy(t.b.quaternion)}
  reset(){
    this.restore();this.ready=false;
    for(const l of this.links){l.bend.setScalar(0);l.speed.setScalar(0);l.velocity.setScalar(0)}
  }
  kick(amount){if(this.ready)for(const l of this.links)l.speed.x-=amount*1.6}
  step(dt,cfg){
    const flex=Math.min(1,Math.max(0,cfg.fkFlex??.7));
    if(!cfg.groups.dicc||cfg.diccStrength===0||!flex||!cfg.amount||!(dt>0)){this.reset();return}
    const scale=this.root.matrixWorld.getMaxScaleOnAxis();
    if(!(scale>0))return;
    const pos=new V().setFromMatrixPosition(this.root.matrixWorld);
    if(dt>.1||(this.ready&&pos.distanceTo(this.last)>.35*scale))this.reset();
    this.last=pos;
    const span=Math.min(.05,Math.max(.001,dt)),steps=Math.ceil(span*120),h=span/steps;
    const gravity=new V(0,-(cfg.fkSag??cfg.weight)*9.81,0);
    // Measure acceleration before applying any bends, to avoid feeding simulated
    // motion back into the next link's target.
    for(const [i,l] of this.links.entries()){
      const b=l.bones[0].b;
      const point=new V().setFromMatrixPosition(b.matrixWorld);
      const v=this.ready?point.clone().sub(l.prev).multiplyScalar(1/(span*scale)):new V();
      const alpha=1-Math.exp(-25*span);
      const accel=v.clone().sub(l.velocity).multiplyScalar(alpha/span).clampLength(0,20);
      l.velocity.lerp(v,alpha);l.prev.copy(point);
      const force=gravity.clone().addScaledVector(accel,-.8).applyQuaternion(b.parent.getWorldQuaternion(new Q()).invert());
      const axis=new V(0,1,0).applyQuaternion(l.bones[0].base);
      const omega=(24-10*flex-i*1.05)*(1.1-.25*cfg.soft)*(cfg.diccSpeed??1);
      const damping=2*omega*(cfg.fkDamping==null?.95-.45*cfg.bounce:.4+.7*cfg.fkDamping);
      const target=axis.cross(force).multiplyScalar(flex*(.045+i*.007)*cfg.amount*(cfg.diccStrength??1)).clampLength(0,.17+i*.018);
      for(let j=0;j<steps;j++){
        l.speed.addScaledVector(target.clone().sub(l.bend),omega*omega*h).multiplyScalar(Math.exp(-damping*h));
        l.bend.addScaledVector(l.speed,h).clampLength(0,.21+i*.02);
      }
    }
    this.ready=true;
    for(const l of this.links){
      const a=l.bend.length(),q=a>1e-8?new Q().setFromAxisAngle(l.bend.clone().divideScalar(a),a):new Q();
      for(const t of l.bones){
        t.b.quaternion.copy(t.base).premultiply(q).normalize();
        t.written=t.b.quaternion.clone();
      }
    }
    this.root.updateMatrixWorld(true);
  }
}

// Each ring parent has no skin weights. Move only its four weighted children along
// their bind-pose radii. Keep the current pose and bone scales intact.
class RingPulse {
  constructor(main,ring,bindW){
    this.main=main;
    const inverse=bindW.get(main).clone().invert();
    this.links=ring.map(b=>({b,radius:new V().setFromMatrixPosition(bindW.get(b)).applyMatrix4(inverse),
      base:new V(),written:new V(),active:false}));
    this.phase=0;
  }
  restore(){
    for(const t of this.links)if(t.active){
      if(t.b.position.equals(t.written))t.b.position.copy(t.base);
      t.active=false;
    }
  }
  reset(){this.restore();this.phase=0;this.main.updateMatrixWorld(true)}
  step(dt,cfg,enabled=cfg.pulseOn,urethra=false){
    this.restore();
    const strength=Math.min(1,Math.max(0,(urethra?cfg.urethraStrength:cfg.pulseStrength)??.4));
    if(!enabled||!strength){this.phase=0;return}
    const bpm=Math.min(150,Math.max(15,(urethra?cfg.urethraRate:cfg.pulseRate)??60));
    if(!Number.isFinite(dt+strength+bpm))return;
    this.phase=(this.phase+Math.max(0,dt)*bpm/60)%1;
    const offset=.28*strength*Math.sin(Math.PI*this.phase)**2;
    for(const t of this.links){
      t.base.copy(t.b.position);
      t.b.position.addScaledVector(t.radius,offset);
      t.written.copy(t.b.position);t.active=true;
    }
    this.main.updateMatrixWorld(true);
  }
}
