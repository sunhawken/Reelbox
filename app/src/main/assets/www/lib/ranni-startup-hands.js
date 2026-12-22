import * as THREE from 'three';
const V=THREE.Vector3,Q=THREE.Quaternion;
const key=b=>String(b?.userData?.name||b?.name||'').toLowerCase().replace(/[^a-z0-9]/g,'');
// Add a loose fist to the upper hands only. Axes are calibrated from the
// source's index/pinky separation and phalanx directions, not Euler guesses.
export class RanniStartupHands{
 constructor(P){
  this.rows=[];
  if(!P?.ranni||!P.ok)return;
  const map=new Map(P.bones.map(b=>[key(b),b]));
  for(const side of ['L','R']){
   const s=side.toLowerCase(),sign=side==='L'?1:-1,at=n=>map.get('deff'+n+'01'+s);
   const index=at('index'),middle=at('middle'),pinky=at('pinky');
   const wrist=P.bones.find(b=>b.name===P.found['wrist_'+side]);
   if(!index||!middle||!pinky||!wrist)continue;
   const forward=P.headOf(middle).sub(P.headOf(wrist)).normalize();
   const cross=P.headOf(index).sub(P.headOf(pinky)).projectOnPlane(forward).normalize();
   const palm=forward.clone().cross(cross).multiplyScalar(sign).normalize();
   if(palm.lengthSq()<.9)continue;
   for(const b of P.bones){
    const m=key(b).match(/^def(?:f(index|middle|ring|pinky)|(thumb))(0[123])([lr])$/);
    if(!m||m[4]!==s)continue;
    const p=P.headOf(b),tip=P.tailOf(b);
    // GLB terminal phalanges may have no explicit tail: continue the parent segment.
    const dir=(tip?tip.clone().sub(p):b.parent?.isBone?p.clone().sub(P.headOf(b.parent)):new V()).normalize();
    const axis=dir.clone().cross(palm).normalize();
    if(axis.lengthSq()<.9)continue;
    const q=new Q();P.rest.get(b).decompose(new V(),q,new V());
    axis.applyQuaternion(q.invert()).normalize();
    const j=Number(m[3])-1,angle=m[2]?[.34,.40,.23][j]:[.73,.95,.57][j];
    this.rows.push({b,axis,angle,before:new Q(),after:new Q(),delta:new Q(),used:false});
   }
  }
 }
 restore(){
  for(const r of this.rows)if(r.used){if(r.b.quaternion.equals(r.after)){r.b.quaternion.copy(r.before);r.b.updateMatrix()}r.used=false}
 }
 apply(amount=1){
  this.restore();if(amount<=0)return;
  for(const r of this.rows){
   r.before.copy(r.b.quaternion);r.b.quaternion.multiply(r.delta.setFromAxisAngle(r.axis,r.angle*Math.min(1,amount)));r.b.updateMatrix();r.after.copy(r.b.quaternion);r.used=true;
  }
 }
}
