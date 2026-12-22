// Rig-agnostic posing: finds body joints by bone names, poses a simple proxy skeleton
// (pelvis, spine, chest, neck, head, arms, legs) with forward kinematics, and moves every
// real bone rigidly with the body part it belongs to. Works with hierarchical rigs (Mixamo,
// Rigify, UE) and constraint-driven ones (Auto-Rig Pro), because bone world transforms are
// written directly.
import * as THREE from 'three';
import {isRanniModel,ranniPrimary,ranniJoints,ranniAssignments,ranniBodyHeight,ranniFootSamples} from './ranni-rig.js';

const V = THREE.Vector3, Q = THREE.Quaternion, M = THREE.Matrix4;

export const PARTS = ['pelvis', 'spine', 'chest', 'neck', 'head',
  'upperArm_L', 'forearm_L', 'hand_L', 'upperArm_R', 'forearm_R', 'hand_R',
  'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];

export function sideOf(n) {
  // GLTFLoader removes dots from node names for animation binding. Accept a
  // trailing uppercase side (e.g. DEF-upper_armL001) as well.
  const sanitized=String(n).match(/[a-z0-9_]([LR])(?:\d{3})?$/);
  if(sanitized)return sanitized[1];
  const s = n.toLowerCase().replace(/^mixamorig\d*[:_]?/, '');
  if (/^left|left$|[._\- ]left|left[._\- ]/.test(s)) return 'L';
  if (/^right|right$|[._\- ]right|right[._\- ]/.test(s)) return 'R';
  if (/[._\-]l(\.\d+)?$|^l[._\-]|[._\-]l[._\-]/.test(s)) return 'L';
  if (/[._\-]r(\.\d+)?$|^r[._\-]|[._\-]r[._\-]/.test(s)) return 'R';
  return '';
}
function core(n) {
  // Preserve original Blender dotted names when available; normalize the
  // sanitized version too without renaming the live animation targets.
  n=String(n).replace(/(?<=[a-z0-9_])([LR])(\d{3})?$/,'.$1$2').replace(/\.([LR])(\d{3})$/,'.$1.$2');
  let s = n.toLowerCase().replace(/^mixamorig\d*[:_]?/, '').replace(/^(def|deform|bip\d*)[-_ ]/, '');
  s = s.replace(/(\.\d{3})+$/, '');
  s = s.replace(/^(left|right)/, '').replace(/(left|right)$/, '');
  s = s.replace(/[._\-](l|r|x|left|right)$/, '').replace(/^(l|r)[._\-]/, '').replace(/[._\-](l|r)[._\-]/, '_');
  return s.replace(/[\s]+/g, '_');
}
const LIMB = {
  shoulder: ['arm_twist', 'upperarm', 'upper_arm', 'uparm', 'arm', 'arm_stretch', 'bicep'],
  elbow: ['forearm', 'lowerarm', 'lower_arm', 'forearm_stretch', 'elbow', 'forearm_twist'],
  wrist: ['hand', 'wrist'],
  hip: ['thigh_twist', 'thigh', 'upleg', 'upperleg', 'upper_leg', 'thigh_stretch'],
  knee: ['leg_stretch', 'shin', 'calf', 'lowerleg', 'lower_leg', 'leg', 'knee', 'leg_twist'],
  ankle: ['foot', 'ankle'],
  toe: ['toes_01', 'toe', 'toebase', 'toes', 'ball'],
};

export class Poser {
  constructor(model) {
    this.model = model;
    this.ok = false;
    this.active = false;
    model.updateMatrixWorld(true);
    const skels = new Set();
    model.traverse(o => { if (o.isSkinnedMesh && o.skeleton) skels.add(o.skeleton); });
    this.skeletons = [...skels];
    if (!this.skeletons.length) { this.reason = 'This model has no skeleton, so it can’t be posed.'; return; }
    this.meshes = [];
    model.traverse(o => { if (o.isSkinnedMesh && o.skeleton) this.meshes.push(o); });
    // all bones, parents before children
    const set = new Set();
    for (const s of this.skeletons) for (const b of s.bones) set.add(b);
    const order = [], visited = new Set();
    const visit = b => { if (!set.has(b) || visited.has(b)) return; visited.add(b); if (b.parent && b.parent.isBone) visit(b.parent); order.push(b); };
    set.forEach(visit);
    this.bones = order;
    this.bindPose();
    const inv = new M().copy(model.matrixWorld).invert();
    this.toModel = inv;
    this.rest = new Map();    // bone -> rest matrix in model space
    for (const b of order) this.rest.set(b, new M().multiplyMatrices(inv, b.matrixWorld));
    const headOf = b => new V().setFromMatrixPosition(this.rest.get(b));
    // Store armature transforms in bind-model coordinates. A live world
    // matrix combined with the old inverse would resize the bind fingertips.
    const armRest=new Map();
    for(const b of order){let arm=b;while(arm.parent?.isBone)arm=arm.parent;const g=arm.parent;if(g&&!armRest.has(g))armRest.set(g,new M().multiplyMatrices(inv,g.matrixWorld));}
    const tailOf = b => {
      if (b.userData.tail && b.parent) { // .blend: tail stored in armature space
        let arm = b; while (arm.parent && arm.parent.isBone) arm = arm.parent;
        const g = arm.parent; return b.userData.tail.clone().applyMatrix4(armRest.get(g)||new M().multiplyMatrices(inv,g.matrixWorld));
      }
      const h = headOf(b);
      const cs = b.children.filter(x => x.isBone && x.name !== b.name && this.rest.has(x)).map(headOf)
        .filter(p => p.distanceTo(h) > 1e-6 && (!this.H || p.distanceTo(h) < 0.6 * this.H));
      return cs.length ? cs[0] : null;
    };
    this.headOf = headOf; this.tailOf = tailOf;

    // ---- find joints ----
    const box = new THREE.Box3();
    model.traverse(o => {
      if (o.isSkinnedMesh) { o.computeBoundingBox(); box.union(o.boundingBox.clone().applyMatrix4(new M().multiplyMatrices(inv, o.matrixWorld))); }
      else if (o.isMesh) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(new M().multiplyMatrices(inv, o.matrixWorld))); }
    });
    this.restBox = box;
    const H = Math.max(box.max.y - box.min.y, 1e-3), y0 = box.min.y;
    this.H = H;
    const big = box.clone().expandByScalar(0.25 * H);
    this.ranni=isRanniModel(model);
    this.primary=this.ranni?ranniPrimary(this.meshes,this.skeletons):null;
    const primary=this.primary?new Set(this.primary.bones):null;
    const info = order.filter(b => !b.userData.static && (!primary || primary.has(b))).map(b => ({ b, name: b.name, side: sideOf(b.userData.name||b.name), core: core(b.userData.name||b.name), p: headOf(b) })).filter(x => big.containsPoint(x.p));
    const pick = (side, list, filt) => {
      for (const c of list) { const m = info.filter(x => x.side === side && x.core === c && (!filt || filt(x))); if (m.length) return m.find(x=>/^DEF-/i.test(x.b.userData.name||x.b.name))||m[0]; }
      return null;
    };
    const J = {}, found = {};
    const set1 = (k, x) => { if (x) { J[k] = x.p.clone(); found[k] = x.b.name; } };
    for (const s of ['L', 'R']) {
      set1('shoulder_' + s, pick(s, LIMB.shoulder));
      set1('elbow_' + s, pick(s, LIMB.elbow));
      set1('wrist_' + s, pick(s, LIMB.wrist));
      set1('hip_' + s, pick(s, LIMB.hip, x => x.p.y > y0 + 0.25 * H));
      set1('knee_' + s, pick(s, LIMB.knee, x => J['hip_' + s] ? x.p.y < J['hip_' + s].y : true));
      set1('ankle_' + s, pick(s, LIMB.ankle));
      set1('toe_' + s, pick(s, LIMB.toe));
    }
    const center = info.filter(x => !x.side);
    const hips = center.find(x => ['hips', 'pelvis', 'root', 'hip'].includes(x.core) && x.p.y > y0 + 0.3 * H)
      || center.filter(x => /^spine/.test(x.core)).sort((a, b) => a.p.y - b.p.y)[0];
    set1('hips', hips);
    const neck = center.filter(x => /^neck/.test(x.core)).sort((a, b) => a.p.y - b.p.y)[0];
    set1('neck', neck);
    const head = center.find(x => x.core === 'head') || center.find(x => /^head$|head_?0?1$/.test(x.core));
    set1('head', head);
    if (head) {
      const t = tailOf(head.b);
      const top = center.find(x => /headtop|head_end|head_top/.test(x.core));
      J.headTop = top ? top.p.clone() : t && t.distanceTo(J.head) > 0.02 * H ? t : J.head.clone().add(new V(0, 0.09 * H, 0));
    }
    // hand / foot ends
    for (const s of ['L', 'R']) {
      if (J['wrist_' + s] && J['elbow_' + s]) {
        const fing = info.filter(x => x.side === s && /middle|index/.test(x.core));
        let far = null, d = 0;
        for (const f of fing) { const q = tailOf(f.b) || f.p; const dd = q.distanceTo(J['wrist_' + s]); if (dd > d && dd < 0.15 * H) { d = dd; far = q; } }
        J['handEnd_' + s] = far || J['wrist_' + s].clone().add(J['wrist_' + s].clone().sub(J['elbow_' + s]).multiplyScalar(0.45));
        const idx = info.find(x => x.side === s && /^(c_)?index(1|_?0?1)(_base)?$|^index$|hand_?index_?1|handindex1/.test(x.core));
        const pky = info.find(x => x.side === s && /^(c_)?(pinky|pinki|little)(1|_?0?1)(_base)?$|^pinky$|hand_?pinky_?1|handpinky1/.test(x.core));
        if (idx && pky) this['thumbSide_' + s] = idx.p.clone().sub(pky.p);
      }
      if (J['ankle_' + s]) {
        const toe = info.find(x => x.side === s && x.b.name === found['toe_' + s]);
        let end = toe ? tailOf(toe.b) : null;
        if (!end && J['toe_' + s]) end = J['toe_' + s].clone().add(J['toe_' + s].clone().sub(J['ankle_' + s]).multiplyScalar(0.4));
        J['toeEnd_' + s] = end || J['ankle_' + s].clone().add(new V(0, -0.02 * H, 0.08 * H));
      }
    }
    // spine joints: pick real bones near 1/3 and 3/4 between hips and neck, else interpolate
    if (J.hips && J.neck) {
      const sp = center.filter(x => /^(spine|chest|upperchest|spine_?\d+)/.test(x.core) && x.p.y > J.hips.y + 0.01 * H && x.p.y < J.neck.y - 0.01 * H);
      const near = f => { const tgt = J.hips.clone().lerp(J.neck, f); let best = null, bd = 1e9; for (const x of sp) { const d = x.p.distanceTo(tgt); if (d < bd) { bd = d; best = x; } } return best && bd < 0.12 * H ? best.p.clone() : tgt; };
      J.spine = near(0.3); J.chest = near(0.7);
    }
    if(this.ranni)ranniJoints(J,found,this.primary,headOf,tailOf);
    this.J = J; this.found = found;
    if(this.ranni)this.H=ranniBodyHeight(this,this.primary);
    // character frame
    const up = new V(0, 1, 0);
    let left = J.shoulder_L && J.shoulder_R ? J.shoulder_L.clone().sub(J.shoulder_R) : J.hip_L && J.hip_R ? J.hip_L.clone().sub(J.hip_R) : new V(1, 0, 0);
    left.y = 0; if (left.lengthSq() < 1e-8) left.set(1, 0, 0); left.normalize();
    this.basis = { left, up, fwd: new V().crossVectors(left, up).normalize() };

    // ---- segments ----
    const seg = (name, a, b, parent) => (J[a] && J[b] && J[a].distanceTo(J[b]) > 1e-4 * H) ? { name, a: J[a], b: J[b], parent } : null;
    const S = [
      seg('pelvis', 'hips', 'spine', null), seg('spine', 'spine', 'chest', 'pelvis'), seg('chest', 'chest', 'neck', 'spine'),
      seg('neck', 'neck', 'head', 'chest'), seg('head', 'head', 'headTop', 'neck'),
    ];
    for (const s of ['L', 'R']) S.push(
      seg('upperArm_' + s, 'shoulder_' + s, 'elbow_' + s, 'chest'), seg('forearm_' + s, 'elbow_' + s, 'wrist_' + s, 'upperArm_' + s), seg('hand_' + s, 'wrist_' + s, 'handEnd_' + s, 'forearm_' + s),
      seg('thigh_' + s, 'hip_' + s, 'knee_' + s, 'pelvis'), seg('shin_' + s, 'knee_' + s, 'ankle_' + s, 'thigh_' + s), seg('foot_' + s, 'ankle_' + s, 'toeEnd_' + s, 'shin_' + s));
    if(this.ranni)for(const s of ['L','R'])S.push(
      seg('upperArm2_'+s,'shoulder2_'+s,'elbow2_'+s,'spine'),
      seg('forearm2_'+s,'elbow2_'+s,'wrist2_'+s,'upperArm2_'+s),
      seg('hand2_'+s,'wrist2_'+s,'handEnd2_'+s,'forearm2_'+s));
    this.segs = new Map(S.filter(Boolean).map(s => [s.name, s]));
    // a part whose parent is missing hangs off the nearest existing ancestor
    const fixParent = s => { let p = s.parent; const chain = { spine: 'pelvis', chest: 'spine', neck: 'chest', head: 'neck' }; while (p && !this.segs.has(p)) p = chain[p] || (p.startsWith('upperArm') ? 'chest' : p.startsWith('forearm') ? 'upperArm' + p.slice(7) : p.startsWith('hand') ? 'forearm' + p.slice(4) : p.startsWith('thigh') ? 'pelvis' : p.startsWith('shin') ? 'thigh' + p.slice(4) : p.startsWith('foot') ? 'shin' + p.slice(4) : null); s.parent = p; };
    this.segs.forEach(fixParent);
    const need = ['pelvis', 'upperArm_L', 'upperArm_R', 'forearm_L', 'forearm_R', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R'];
    const missing = need.filter(n => !this.segs.has(n));
    this.count = this.segs.size;
    if (missing.length > 3) { this.reason = 'Couldn’t recognise this skeleton’s arms and legs (' + missing.join(', ') + ').'; return; }
    for (const s of this.segs.values()) {
      s.len = s.a.distanceTo(s.b); s.restDir = s.b.clone().sub(s.a).normalize();
      s.rad = /pelvis|spine|chest/.test(s.name) ? 0.11 * H : s.name === 'head' ? 0.08 * H : /thigh/.test(s.name) ? 0.06 * H : 0.04 * H;
    }
    // ---- assign bones to parts ----
    const segList = [...this.segs.values()];
    const dist = (p, s) => { const ab = s.b.clone().sub(s.a); const t = Math.max(0, Math.min(1, p.clone().sub(s.a).dot(ab) / ab.lengthSq())); return p.distanceTo(s.a.clone().addScaledVector(ab, t)); };
    this.assign = new Map();
    for (const b of order) {
      if (b.userData.static) continue;
      const h = headOf(b), t = tailOf(b), p = t ? h.clone().lerp(t, 0.5) : h;
      let best = null, bd = 1e9;
      for (const s of segList) { const d = dist(p, s) / s.rad; if (d < bd) { bd = d; best = s; } }
      this.assign.set(b, best);
    }
    // Keep the spline and its controls on the pelvis even when the nearest
    // segment to the tip happens to be a thigh.
    if(model.character?.name==='REINETTE'&&this.segs.has('pelvis')){
      const anchor=order.find(b=>b.name==='c_spline_root.x');
      if(anchor)anchor.traverse(b=>{if(b.isBone)this.assign.set(b,this.segs.get('pelvis'))});
    }
    // everything under the head bone (jaw, mouth, lips, eyes, brows, ears…) moves with the head
    const headB = found.head && order.find(b => b.name === found.head), headSeg = this.segs.get('head') || this.segs.get('neck');
    if (headB && headSeg) for (const b of order) { let p = b.parent; while (p && p.isBone && p !== headB) p = p.parent; if (p === headB) this.assign.set(b, headSeg); }
    if (headB && this.segs.get('head')) this.assign.set(headB, this.segs.get('head'));
    if(this.ranni){ranniAssignments(this,this.primary);this.footSamples=ranniFootSamples(this);}
    // hinge planes: elbows bend toward the front of the upper arm, knees toward the back of the thigh
    this.hinge = new Map();
    for (const sd of ['L', 'R']) for (const [up, lo, def] of [['upperArm_', 'forearm_', this.basis.fwd], ['thigh_', 'shin_', this.basis.fwd.clone().negate()],...(this.ranni?[['upperArm2_', 'forearm2_', this.basis.fwd]]:[])]) {
      const U = this.segs.get(up + sd), L = this.segs.get(lo + sd); if (!U || !L) continue;
      const e = L.restDir.clone().addScaledVector(U.restDir, -L.restDir.dot(U.restDir));
      if (e.lengthSq() < 0.01) e.copy(def).addScaledVector(U.restDir, -def.dot(U.restDir));
      this.hinge.set(lo + sd, { up: up + sd, e: e.normalize() });
    }
    this.R = new Map(); this.target = null;
    this.offset = new V(); this.ground = true;
    this.ok = true;
  }

  describeRest() {
    const out = {}, B = this.basis;
    for (const [n, s] of this.segs) {
      const d = s.restDir;
      out[n] = [d.dot(B.left), d.dot(B.up), d.dot(B.fwd)].map(v => this.ranni?v:Math.round(v * 100) / 100);
    }
    return out;
  }
  toModelDir(a) {
    if (!Array.isArray(a) || a.length < 3) return null;
    const B = this.basis, v = new V().addScaledVector(B.left, +a[0] || 0).addScaledVector(B.up, +a[1] || 0).addScaledVector(B.fwd, +a[2] || 0);
    return v.lengthSq() > 1e-8 ? v.normalize() : null;
  }
  restFront(s) {
    const B = this.basis;
    if (s.name.startsWith('hand_')) { const t = this['thumbSide_' + s.name.slice(-1)]; if (t) return t.clone(); }
    return Math.abs(s.restDir.dot(B.fwd)) > 0.7 ? B.up.clone() : B.fwd.clone();
  }

  /** Solve rotations (model space) for a pose spec. */
  solve(spec) {
    const R = new Map(), B = this.basis;
    const order = ['pelvis', 'spine', 'chest', 'neck', 'head', 'upperArm_L', 'forearm_L', 'hand_L', 'upperArm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
    if(this.ranni)order.push('upperArm2_L','forearm2_L','hand2_L','upperArm2_R','forearm2_R','hand2_R');
    for (const n of order) {
      const s = this.segs.get(n); if (!s) continue;
      const pr = s.parent ? R.get(s.parent) || new Q() : new Q();
      let q = pr.clone();
      const p = spec && spec[n];
      let t = p && this.toModelDir(p.dir);
      if(spec?.xrIK && p?.xrRotation?.isQuaternion){R.set(n,p.xrRotation);continue}
      const hg = t && !spec?.xrIK && this.hinge.get(n);
      if (hg && this.segs.get(hg.up)) {          // keep elbows/knees anatomical
        const uq = R.get(hg.up) || new Q(), u = this.segs.get(hg.up).restDir.clone().applyQuaternion(uq), e = hg.e.clone().applyQuaternion(uq);
        const sd = new V().crossVectors(u, e).normalize();
        let a = t.dot(u), b = t.dot(e), c = t.dot(sd);
        if (b < 0) b = 0;                                         // no bending the wrong way
        const inPlane = Math.hypot(a, b), maxSide = Math.tan(15 * Math.PI / 180) * inPlane;
        if (Math.abs(c) > maxSide) c = Math.sign(c) * maxSide;     // only a little sideways give
        t = new V().addScaledVector(u, a).addScaledVector(e, b).addScaledVector(sd, c);
        if (t.lengthSq() < 1e-8) t = u.clone(); t.normalize();
      }
      if (t) {
        const cur = s.restDir.clone().applyQuaternion(pr);
        q = new Q().setFromUnitVectors(cur, t).multiply(pr);
        let face = p.face && this.toModelDir(p.face);
        const side = n.endsWith('_L') ? 1 : -1;
        if (!face && p.palm && n.startsWith('hand_')) { const palm = this.toModelDir(p.palm); if (palm) face = new V().crossVectors(palm, t).multiplyScalar(side).normalize(); }
        if (face) {
          const f0 = this.restFront(s).applyQuaternion(q);
          const a = f0.clone().addScaledVector(t, -f0.dot(t)), b = face.clone().addScaledVector(t, -face.dot(t));
          if (a.lengthSq() > 1e-6 && b.lengthSq() > 1e-6) {
            a.normalize(); b.normalize();
            const ang = Math.atan2(new V().crossVectors(a, b).dot(t), a.dot(b));
            q = new Q().setFromAxisAngle(t, ang).multiply(q);
          }
        }
      }
      if(this.ranni&&!p&&/^(upperArm|forearm|hand)2_/.test(n)){
        const other=n.replace('2_','_'),src=this.segs.get(other);
        if(src){
          const parent=src.parent?R.get(src.parent)||new Q():new Q();
          const delta=parent.clone().invert().multiply(R.get(other)||parent);
          // Offset is relative to this chain's own rest pose; never shift the lower shoulder.
          q=pr.clone().multiply(new Q().slerp(delta,.72));
        }
      }
      R.set(n, q);
    }
    const off = spec && Array.isArray(spec.offset) ? this.toModelDir([1, 0, 0]) && new V().addScaledVector(B.left, +spec.offset[0] || 0).addScaledVector(B.up, +spec.offset[1] || 0).addScaledVector(B.fwd, +spec.offset[2] || 0).multiplyScalar(this.H) : new V();
    return { R, offset: off, ground: !spec || spec.ground !== false };
  }

  /** Write bone transforms for rotations R (Map part->Quaternion in model space). */
  applyRot(R, offset) {
    const D = new Map(), start = new Map();
    for (const [n, s] of this.segs) {
      let st;
      if (!s.parent) st = s.a.clone().add(offset);
      else { const pd = D.get(s.parent); st = s.a.clone().applyMatrix4(pd); }
      const q = R.get(n) || new Q();
      const m = new M().makeTranslation(st.x, st.y, st.z).multiply(new M().makeRotationFromQuaternion(q)).multiply(new M().makeTranslation(-s.a.x, -s.a.y, -s.a.z));
      D.set(n, m); start.set(n, st);
    }
    const mw = this.model.matrixWorld, W = new M(), inv = new M();
    for (const b of this.bones) {
      const s = this.assign.get(b);
      if (s) W.multiplyMatrices(mw, D.get(s.name)).multiply(this.rest.get(b));
      else W.multiplyMatrices(mw, this.rest.get(b));
      b.matrixWorld.copy(W);
      inv.copy(b.parent.matrixWorld).invert();
      b.matrix.multiplyMatrices(inv, W);
      b.matrix.decompose(b.position, b.quaternion, b.scale);
    }
  }

  groundOffset() {
    const box = new THREE.Box3(), inv = this.toModel;
    this.model.traverse(o => {
      if (o.isSkinnedMesh) { o.computeBoundingBox(); box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv)); }
      else if (o.isMesh) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv)); }
    });
    return this.restBox.min.y - box.min.y;
  }

  /** Cheap ground lift from joint positions (no mesh skinning) — used for per-frame motions. */
  groundLift(R, offset) {
    if (this.restLow == null) { let m = Infinity; for (const s of this.segs.values()) if(!this.ranni||s.name.startsWith('foot_'))m = Math.min(m, s.a.y, s.b.y); this.restLow = m; }
    const D = new Map(); let low = Infinity;
    for (const [n, s] of this.segs) {
      let st; if (!s.parent) st = s.a.clone().add(offset); else st = s.a.clone().applyMatrix4(D.get(s.parent));
      const m = new M().makeTranslation(st.x, st.y, st.z).multiply(new M().makeRotationFromQuaternion(R.get(n) || new Q())).multiply(new M().makeTranslation(-s.a.x, -s.a.y, -s.a.z));
      D.set(n, m); if(!this.ranni||n.startsWith('foot_'))low = Math.min(low, st.y, s.b.clone().applyMatrix4(m).y);
    }
    if(this.footSamples){
      let sole=Infinity;for(const side of ['L','R']){const d=D.get('foot_'+side);if(d)for(const p of this.footSamples.points[side])sole=Math.min(sole,p.clone().applyMatrix4(d).y);}
      if(Number.isFinite(sole))return this.footSamples.low-sole;
    }
    return this.restLow - low;
  }
  /** Drive the rig from a spec every frame (procedural or keyframed motions). */
  drive(spec, extraLift = 0) {
    if (!this.ok) return;
    const g = this.solve(spec);
    if (g.ground) g.offset.y += this.groundLift(g.R, g.offset);
    g.offset.y += extraLift * this.H;
    this.model.updateMatrixWorld(true);
    this.applyRot(g.R, g.offset);
    this.cur = { R: g.R, offset: g.offset }; this.anim = null; this.active = true; this.spec = spec;
  }
  /** Interpolated spec-free drive from precomputed keyframe rotations. */
  driveKeys(keys, t) {
    if (!this.ok || !keys.length) return;
    const dur = keys.dur, tt = ((t % dur) + dur) % dur;
    let i = 0; while (i < keys.length - 1 && keys[i + 1].t <= tt) i++;
    const a = keys[i], b = keys[(i + 1) % keys.length], span = (b.t > a.t ? b.t : b.t + dur) - a.t;
    let k = span > 0 ? (tt - a.t) / span : 0; k = k * k * (3 - 2 * k);
    const R = new Map();
    for (const n of this.segs.keys()) R.set(n, (a.R.get(n) || new Q()).clone().slerp(b.R.get(n) || new Q(), k));
    const off = a.offset.clone().lerp(b.offset, k);
    if (a.ground !== false) off.y += this.groundLift(R, off);
    this.model.updateMatrixWorld(true);
    this.applyRot(R, off);
    this.cur = { R, offset: off }; this.anim = null; this.active = true;
  }
  compileKeys(list, dur, rigidHead = true) {
    const keys = list.map(k => { const pose = { ...(k.pose || {}) }; if (rigidHead) { delete pose.head; delete pose.neck; } const g = this.solve(pose); return { t: +k.t || 0, R: g.R, offset: g.offset, ground: g.ground }; }).sort((x, y) => x.t - y.t);
    keys.dur = dur || Math.max(0.1, (keys[keys.length - 1].t || 1) * 1.0001);
    return keys;
  }
  /** Start (or jump) to a pose. Call update(dt) every frame while animating. */
  setPose(spec, seconds = 0.6) {
    if (!this.ok) return false;
    const goal = this.solve(spec);
    this.model.updateMatrixWorld(true);
    if (goal.ground) {                       // keep the lowest point on the floor
      this.applyRot(goal.R, goal.offset);
      goal.offset.y += this.groundOffset();
    }
    const from = this.cur || { R: new Map(), offset: new V() };
    this.anim = { from, goal, t: 0, dur: Math.max(0.001, seconds) };
    this.active = true; this.spec = spec;
    this.update(seconds <= 0 ? 1 : 0);
    return true;
  }
  update(dt) {
    if (!this.anim) return false;
    const a = this.anim; a.t = Math.min(1, a.t + dt / a.dur);
    const k = a.t * a.t * (3 - 2 * a.t);
    const R = new Map();
    for (const n of this.segs.keys()) R.set(n, (a.from.R.get(n) || new Q()).clone().slerp(a.goal.R.get(n) || new Q(), k));
    const off = a.from.offset.clone().lerp(a.goal.offset, k);
    this.model.updateMatrixWorld(true);
    this.applyRot(R, off);
    this.cur = { R, offset: off };
    if (a.t >= 1) this.anim = null;
    return true;
  }
  /** Re-apply the held pose (after something else touched the bones). */
  hold() { if (this.active && this.cur && !this.anim) { this.model.updateMatrixWorld(true); this.applyRot(this.cur.R, this.cur.offset); } }
  reset() {
    if (!this.ok) return;
    this.active = false; this.anim = null; this.cur = null; this.spec = null;
    this.bindPose();
  }
  /** Put every bone back in its bind (rest) pose, respecting transforms above the skeleton. */
  bindPose() {
    this.model.updateMatrixWorld(true);
    const target = new Map(), tmp = new M();
    for (const m of this.meshes) {
      const sk = m.skeleton;
      for (let i = 0; i < sk.bones.length; i++) {
        const b = sk.bones[i]; if (!b || target.has(b)) continue;
        target.set(b, new M().multiplyMatrices(m.matrixWorld, new M().copy(m.bindMatrix).invert()).multiply(tmp.copy(sk.boneInverses[i]).invert()));
      }
    }
    const inv = new M();
    for (const b of this.bones) {
      const W = target.get(b) || new M().multiplyMatrices(b.parent.matrixWorld, b.matrix);
      b.matrixWorld.copy(W);
      b.matrix.multiplyMatrices(inv.copy(b.parent.matrixWorld).invert(), W);
      b.matrix.decompose(b.position, b.quaternion, b.scale);
    }
  }
}
