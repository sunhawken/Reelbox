// Procedural in-place showcase motions built from the character's own rest pose,
// so they suit plantigrade and digitigrade legs alike. Each returns a pose spec for phase t∈[0,1).
const D2R = Math.PI / 180, TAU = Math.PI * 2;
// rotate a body-frame direction: pitch (+ swings toward +z/forward), then yaw (+ turns toward +x/left), then roll (+ tilts top toward +x)
function rot(v, pitch = 0, yaw = 0, roll = 0) {
  let [x, y, z] = v, a = -pitch * D2R;
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  a = yaw * D2R; [x, z] = [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];
  a = -roll * D2R; [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  return [x, y, z].map(n => Math.round(n * 1000) / 1000);
}
const s = x => Math.sin(TAU * x), c = x => Math.cos(TAU * x), pos = x => Math.max(0, x);

function legs(rest, out, ph, amp) {
  for (const [side, off] of [['L', 0], ['R', 0.5]]) {
    const p = ph + off, sw = s(p);
    const hip = amp.hip * sw + amp.hipBias;
    const knee = amp.knee0 + amp.knee * Math.pow(pos(s(p + amp.kneePhase)), 1.6);
    const ank = amp.ank * s(p + 0.15);
    const cross = amp.cross ? (side === 'L' ? -1 : 1) * amp.cross : 0;
    if (rest['thigh_' + side]) out['thigh_' + side] = { dir: rot(rest['thigh_' + side], hip, cross, 0) };
    if (rest['shin_' + side]) out['shin_' + side] = { dir: rot(rest['shin_' + side], hip - knee, cross, 0) };
    if (rest['foot_' + side]) out['foot_' + side] = { dir: rot(rest['foot_' + side], hip - knee + ank, cross, 0) };
  }
}
function arms(rest, out, ph, amp) {
  for (const [side, off] of [['L', 0.5], ['R', 0]]) {
    const sw = amp.arm * s(ph + off), bend = amp.elbow0 + amp.elbow * pos(s(ph + off + 0.1));
    const lift = amp.armLift || 0, sgn = side === 'L' ? 1 : -1;
    if (rest['upperArm_' + side]) out['upperArm_' + side] = { dir: rot(rest['upperArm_' + side], sw, 0, -sgn * lift) };
    if (rest['forearm_' + side]) out['forearm_' + side] = { dir: rot(rest['forearm_' + side], sw + bend, 0, -sgn * lift) };
  }
}
function torso(rest, out, o) {
  const P = rest.pelvis || [0, 1, 0], Ch = rest.chest || [0, 1, 0], Sp = rest.spine, Hd = rest.head || [0, 1, 0];
  out.pelvis = { dir: rot(P, o.lean || 0, o.pyaw || 0, o.proll || 0), face: rot([0, 0, 1], 0, o.pyaw || 0, 0) };
  if (Sp) out.spine = { dir: rot(Sp, (o.lean || 0) * 1.1, (o.pyaw || 0) * 0.3, (o.proll || 0) * 0.3) };
  out.chest = { dir: rot(Ch, (o.lean || 0) * 1.2 + (o.breath || 0), o.cyaw || 0, o.croll || 0), face: rot([0, 0, 1], 0, o.cyaw || 0, 0) };
  // head and neck ride rigidly on the chest: no separate head motion, so the face never deforms
}

export const MOTIONS = {
  walk: { name: 'Walk', period: 1.1, lift: t => 0.014 * Math.abs(s(2 * t + 0.12)), gen(rest, t) {
    const o = {}; legs(rest, o, t, { hip: 24, hipBias: 2, knee0: 4, knee: 48, kneePhase: 0.33, ank: 10 });
    arms(rest, o, t, { arm: 20, elbow0: 8, elbow: 14 });
    torso(rest, o, { lean: 3, pyaw: 7 * s(t), proll: 4 * c(2 * t), cyaw: -6 * s(t), croll: -2 * c(2 * t), nod: 1.5 * s(2 * t) });
    return o; } },
  run: { name: 'Run', period: 0.68, lift: t => 0.035 * Math.pow(pos(s(2 * t + 0.1)), 2), gen(rest, t) {
    const o = {}; legs(rest, o, t, { hip: 42, hipBias: 10, knee0: 18, knee: 85, kneePhase: 0.3, ank: 18 });
    arms(rest, o, t, { arm: 38, elbow0: 75, elbow: 15, armLift: -6 });
    torso(rest, o, { lean: 12, pyaw: 9 * s(t), proll: 3 * c(2 * t), cyaw: -11 * s(t), nod: 3 * s(2 * t) });
    return o; } },
  catwalk: { name: 'Catwalk', period: 1.2, lift: t => 0.016 * Math.abs(s(2 * t + 0.12)), gen(rest, t) {
    const o = {}; legs(rest, o, t, { hip: 22, hipBias: 1, knee0: 3, knee: 40, kneePhase: 0.33, ank: 12, cross: 9 });
    arms(rest, o, t, { arm: 12, elbow0: 10, elbow: 8 });
    torso(rest, o, { lean: -2, pyaw: 12 * s(t), proll: 8 * c(2 * t), cyaw: -9 * s(t), croll: -4 * c(2 * t), tilt: 2 * s(t) });
    return o; } },
  jog: { name: 'Jog in place', period: 0.75, lift: t => 0.02 * Math.pow(pos(s(2 * t)), 2), gen(rest, t) {
    const o = {}; legs(rest, o, t, { hip: 26, hipBias: 16, knee0: 25, knee: 70, kneePhase: 0.25, ank: 10 });
    arms(rest, o, t, { arm: 26, elbow0: 80, elbow: 10, armLift: -5 });
    torso(rest, o, { lean: 5, pyaw: 5 * s(t), cyaw: -7 * s(t), nod: 2 * s(2 * t) });
    return o; } },
  idle: { name: 'Idle sway', period: 4, lift: t => 0.004 * s(3 * t), gen(rest, t) {
    const o = {}; const w = s(t);
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      const bend = 4 + 6 * pos(-sg * w);
      if (rest['thigh_' + side]) o['thigh_' + side] = { dir: rot(rest['thigh_' + side], bend * 0.4, 0, -w * 3) };
      if (rest['shin_' + side]) o['shin_' + side] = { dir: rot(rest['shin_' + side], -bend * 0.6, 0, -w * 3) };
    }
    arms(rest, o, t, { arm: 3, elbow0: 10, elbow: 3 });
    torso(rest, o, { proll: 5 * w, croll: -4 * w, breath: 2 * s(3 * t), tilt: 3 * s(t + 0.2), look: 8 * s(t * 0.5 + 0.3) });
    return o; } },
  jump: { name: 'Jump', period: 1.4, lift: t => { const a = (t - 0.35) / 0.4; return a > 0 && a < 1 ? 0.22 * Math.sin(Math.PI * a) : 0; }, gen(rest, t) {
    const o = {}; const crouch = t < 0.35 ? Math.sin(Math.PI * t / 0.35) : t > 0.75 ? Math.sin(Math.PI * (t - 0.75) / 0.25) : 0;
    const air = t > 0.35 && t < 0.75 ? Math.sin(Math.PI * (t - 0.35) / 0.4) : 0;
    for (const side of ['L', 'R']) {
      const hip = 45 * crouch + 25 * air, knee = 85 * crouch + 50 * air;
      if (rest['thigh_' + side]) o['thigh_' + side] = { dir: rot(rest['thigh_' + side], hip) };
      if (rest['shin_' + side]) o['shin_' + side] = { dir: rot(rest['shin_' + side], hip - knee) };
      if (rest['foot_' + side]) o['foot_' + side] = { dir: rot(rest['foot_' + side], hip - knee + 20 * crouch - 20 * air) };
    }
    const armUp = -40 * crouch + 150 * air;
    for (const side of ['L', 'R']) {
      if (rest['upperArm_' + side]) o['upperArm_' + side] = { dir: rot(rest['upperArm_' + side], armUp) };
      if (rest['forearm_' + side]) o['forearm_' + side] = { dir: rot(rest['forearm_' + side], armUp + 15) };
    }
    torso(rest, o, { lean: 25 * crouch - 6 * air, nod: -10 * air });
    return o; } },
  dance: { name: 'Bounce dance', period: 0.9, lift: t => 0.015 * pos(s(2 * t)), gen(rest, t) {
    const o = {}; const b = 0.5 - 0.5 * c(2 * t);
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      const hip = 18 * b + 4 * sg * s(t), knee = 34 * b;
      if (rest['thigh_' + side]) o['thigh_' + side] = { dir: rot(rest['thigh_' + side], hip, sg * 8, 0) };
      if (rest['shin_' + side]) o['shin_' + side] = { dir: rot(rest['shin_' + side], hip - knee, sg * 8, 0) };
    }
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      const up = 60 + 50 * (0.5 + 0.5 * s(t + (sg > 0 ? 0 : 0.5)));
      if (rest['upperArm_' + side]) o['upperArm_' + side] = { dir: rot(rest['upperArm_' + side], up * 0.5, 0, -sg * up * 0.6) };
      if (rest['forearm_' + side]) o['forearm_' + side] = { dir: rot(rest['forearm_' + side], up * 0.8, 0, -sg * up * 0.9) };
    }
    torso(rest, o, { lean: 6 * b, proll: 7 * s(t), croll: -5 * s(t), pyaw: 6 * s(t), tilt: 4 * s(t + 0.25), nod: 5 * b });
    return o; } },
};

// Ranni keeps the different attachment height and length of each of her
// four arms. These curves only run for the Ranni rig.
const RANNI_GAIT={
  walk:{arm:17,elbow:13,lower:10,lowerBend:10},
  run:{arm:30,elbow:48,lower:16,lowerBend:32},
  jog:{arm:22,elbow:42,lower:12,lowerBend:27},
  catwalk:{arm:10,elbow:12,lower:6,lowerBend:6},
  idle:{arm:2,elbow:4,lower:1.5,lowerBend:3},
  jump:{arm:0,elbow:0,lower:0,lowerBend:0},
  dance:{arm:0,elbow:0,lower:0,lowerBend:0},
};
export const RANNI_MOTIONS=Object.fromEntries(Object.entries(MOTIONS).map(([key,base])=>[key,{
  ...base,gen(rest,t){
    // Reuse generic cyclic lower-body timing; use Ranni's actual proportions
    // and a separate shoulder/elbow/hand trajectory for her second arm pair.
    const out=base.gen(rest,t),g=RANNI_GAIT[key];
    // Use lower leg travel tuned for the source's high-heel rest angle and
    // relatively long shins. Preserve the foot's own authored pitch.
    const gait={
      walk:{hip:21,hipBias:2,knee0:4,knee:36,kneePhase:.33,ank:5},
      run:{hip:35,hipBias:8,knee0:15,knee:66,kneePhase:.3,ank:9},
      jog:{hip:24,hipBias:10,knee0:16,knee:53,kneePhase:.28,ank:6},
      catwalk:{hip:19,hipBias:1,knee0:3,knee:31,kneePhase:.34,ank:4,cross:4},
    }[key];
    if(gait)legs(rest,out,t,gait);
    if(key==='jump'||key==='dance'||key==='idle'){
      for(const side of ['L','R']){
        const foot='foot_'+side;
        // Foot orientation is kept close to the saved high-heel stance,
        // instead of inheriting a barefoot generic animation.
        if(rest[foot]&&out[foot])out[foot]={dir:rot(rest[foot],key==='jump'?-10*Math.sin(TAU*t):0)};
        if(rest[foot]&&!out[foot])out[foot]={dir:rest[foot]};
      }
    }
    for(const [side,sign,phase] of [['L',1,t+.5],['R',-1,t]]){
      let pitch=g.arm*s(phase),elbow=g.elbow*(.65+.35*pos(s(phase+.1)));
      let lowerPitch=g.lower*s(phase+.04),lowerElbow=g.lowerBend*(.65+.35*pos(s(phase+.13))),spread=3,lowerSpread=-3;
      if(key==='jump'){
        const crouch=t<.35?Math.sin(Math.PI*t/.35):t>.75?Math.sin(Math.PI*(t-.75)/.25):0;
        const air=t>.35&&t<.75?Math.sin(Math.PI*(t-.35)/.4):0;
        pitch=-25*crouch+95*air;elbow=15+12*crouch;spread=14*air;
        lowerPitch=-12*crouch+40*air;lowerElbow=10+18*crouch;lowerSpread=-5;
      }else if(key==='dance'){
        pitch=18+32*s(phase);elbow=18+15*pos(s(phase+.15));spread=24+12*s(phase);
        lowerPitch=8+13*s(phase+.15);lowerElbow=10+12*pos(s(phase));lowerSpread=-4;
      }
      for(const [prefix,p,e,r] of [['',pitch,elbow,spread],['2',lowerPitch,lowerElbow,lowerSpread]]){
        const upper='upperArm'+prefix+'_'+side,fore='forearm'+prefix+'_'+side,hand='hand'+prefix+'_'+side;
        if(rest[upper])out[upper]={dir:rot(rest[upper],p,0,-sign*r)};
        if(rest[fore])out[fore]={dir:rot(rest[fore],p+e,0,-sign*r)};
        if(rest[hand])out[hand]={dir:rot(rest[hand],p+e,0,-sign*r)};
      }
    }
    // Keep the head and both hair/ghost rigs carried by the torso; avoid
    // introducing a second root bob that would break foot contact.
    return out;
  }
}]));

// Thirty seconds, 24 ordinary gait cycles. Reference-inspired staging is
// independent of the motion generator and never changes the source rig.
RANNI_MOTIONS.moonlit={name:'Moonlit arrival · cinematic',period:30,
 lift:t=>RANNI_MOTIONS.walk.lift((t*24)%1),
 gen(rest,t){return RANNI_MOTIONS.walk.gen(rest,(t*24)%1)}};
