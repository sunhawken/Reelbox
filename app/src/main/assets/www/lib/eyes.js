// Eye life: blinking (eyelid bones), saccades / look-around and look-at-camera (eye bones).
// Layers on top of animation, poses and physics using the same restore/capture scheme as jiggle.
import * as THREE from 'three';

const V = THREE.Vector3, Q = THREE.Quaternion;
const side = n => { const s = n.toLowerCase(); return /(^|[^a-z])(l|left)([^a-z]|$)|left|[._]l$|_l_/.test(s) ? 'L' : /(^|[^a-z])(r|right)([^a-z]|$)|right|[._]r$|_r_/.test(s) ? 'R' : ''; };
const SKIP = /ref|track|target|offset|aim|_end$|end$|nub$|socket|ik|mch[._-]|wgt|base/i;
const EYE = /(^|[^a-z])(c_)?(eye|eyeball)([^a-z]|$)|lefteye|righteye|eye_?ball|^eye[._]/i;
const TOP = /(eye)?lid.*(top|up|upper)|(top|up|upper).*lid/i;
const BOT = /(eye)?lid.*(bot|low|lower|down)|(bot|low|lower|down).*lid/i;

let seed = 1234; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export class Eyes {
  constructor(model, basis) {
    this.model = model; model.updateMatrixWorld(true);
    const bones = []; model.traverse(o => { if (o.isBone) bones.push(o); });
    const uniq = [...new Set(bones)];
    this.left = basis ? basis.left.clone() : new V(1, 0, 0); this.up = new V(0, 1, 0);
    this.eyes = []; this.top = []; this.bot = [];
    for (const b of uniq) {
      const n = b.name, sd = side(n); if (!sd) continue;
      if (EYE.test(n) && !/lid|brow|lash/i.test(n) && !SKIP.test(n)) this.eyes.push({ b, sd });
    }
    // per side keep one eye bone (shortest name wins: c_eye.l over c_eye_something.l)
    const pick = l => ['L', 'R'].map(s => l.filter(x => x.sd === s).sort((a, b) => a.b.name.length - b.b.name.length)[0]).filter(Boolean);
    this.eyes = pick(this.eyes);
    const lids = (re) => {
      const set = uniq.filter(b => re.test(b.name) && side(b.name) && !/ref|track|wgt/i.test(b.name));
      const S = new Set(set);
      return set.filter(b => !(b.parent && S.has(b.parent))).map(b => ({ b, sd: side(b.name) }));   // top-most lid bones only
    };
    this.top = lids(TOP); this.bot = lids(BOT);
    this.all = [...this.eyes, ...this.top, ...this.bot];
    const mq = model.getWorldQuaternion(new Q());
    this.leftW = this.left.clone().applyQuaternion(mq).normalize(); this.upW = this.up.clone().applyQuaternion(mq).normalize();
    for (const it of this.all) { it.base = it.b.quaternion.clone(); it.wrote = null; it.pRest = it.b.parent.getWorldQuaternion(new Q()); }
    this.t = 0; this.nextBlink = 1.5; this.blinkT = -1; this.double = false;
    this.look = new V(); this.lookTarget = new V(); this.nextSacc = 0.6;
  }
  get ok() { return this.all.length > 0; }
  get summary() { return `${this.eyes.length} eye${this.eyes.length === 1 ? '' : 's'}, ${this.top.length + this.bot.length} eyelid control${this.top.length + this.bot.length === 1 ? '' : 's'}`; }
  restore() { for (const it of this.all) if (it.wrote && it.b.quaternion.equals(it.wrote)) it.b.quaternion.copy(it.base); }
  capture() { for (const it of this.all) it.base.copy(it.b.quaternion); }
  reset() { for (const it of this.all) { if (it.wrote && it.b.quaternion.equals(it.wrote)) it.b.quaternion.copy(it.base); it.wrote = null; } }
  blinkNow() { this.blinkT = 0; }
  axes(it) {   // head-following left/up/forward axes for this bone
    const d = it.b.parent.getWorldQuaternion(new Q()).multiply(it.pRest.clone().invert());
    const left = this.leftW.clone().applyQuaternion(d), up = this.upW.clone().applyQuaternion(d);
    return { left, up, fwd: new V().crossVectors(left, up) };
  }
  rotWorld(it, axis, ang) {   // rotate a bone about a world axis through its own head
    const b = it.b, wq = b.getWorldQuaternion(new Q()), pq = b.parent.getWorldQuaternion(new Q());
    const q = new Q().setFromAxisAngle(axis, ang).multiply(wq);
    b.quaternion.copy(pq.invert().multiply(q)); it.wrote = b.quaternion.clone(); b.updateMatrixWorld(true);
  }
  step(dt, cfg, camera) {
    if (!this.ok) return;
    this.t += dt;
    // blink scheduler
    if (cfg.blink && this.blinkT < 0 && this.t >= this.nextBlink) { this.blinkT = 0; this.double = rnd() < 0.15; }
    let close = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt; const d = 0.17, x = this.blinkT / d;
      close = x < 0.35 ? x / 0.35 : x < 1 ? 1 - (x - 0.35) / 0.65 : 0; close = Math.max(0, Math.min(1, close)); close = close * close * (3 - 2 * close);
      if (x >= 1) { if (this.double) { this.double = false; this.blinkT = 0; } else { this.blinkT = -1; this.nextBlink = this.t + (1.2 + rnd() * 4.5) / Math.max(0.2, cfg.rate); } }
    }
    // gaze: saccades or look at camera
    this.model.updateMatrixWorld(true);
    const head = this.eyes[0] ? this.eyes[0].b : null;
    if (cfg.camera && camera && head) {
      const hw = new V().setFromMatrixPosition(head.matrixWorld), to = camera.position.clone().sub(hw).normalize();
      const { left, up, fwd } = this.axes(this.eyes[0]);
      const yaw = Math.atan2(to.dot(left), to.dot(fwd)), pitch = Math.asin(Math.max(-1, Math.min(1, to.dot(up))));
      this.lookTarget.set(Math.max(-0.45, Math.min(0.45, yaw)), Math.max(-0.3, Math.min(0.3, pitch)), 0);
    } else if (cfg.look > 0) {
      if (this.t >= this.nextSacc) {
        const a = cfg.look;
        this.lookTarget.set((rnd() - 0.5) * 0.55 * a, (rnd() - 0.5) * 0.28 * a, 0);
        if (rnd() < 0.35) this.lookTarget.set(0, 0, 0);
        this.nextSacc = this.t + 0.5 + rnd() * 2.2;
      }
    } else this.lookTarget.set(0, 0, 0);
    this.look.lerp(this.lookTarget, 1 - Math.exp(-dt * 28));                     // saccades are fast
    const jit = cfg.look > 0 ? 0.004 : 0;
    const yaw = this.look.x + (rnd() - 0.5) * jit, pitch = this.look.y + (rnd() - 0.5) * jit;
    // apply: eyes
    for (const it of this.eyes) {
      const { left, up } = this.axes(it);
      this.rotWorld(it, up, yaw); this.rotWorld(it, left, -pitch);
    }
    // lids: blink + follow vertical gaze
    const depth = cfg.depth * Math.PI / 180;
    for (const it of this.top) { const { left } = this.axes(it); this.rotWorld(it, left, close * depth + Math.max(-0.12, -pitch * 0.5)); }
    for (const it of this.bot) { const { left } = this.axes(it); this.rotWorld(it, left, -close * depth * 0.35 + Math.min(0.05, -pitch * 0.2)); }
  }
}
