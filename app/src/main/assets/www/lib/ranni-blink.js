// The source's EyeBlink morphs are corrective deltas, not a complete blink.
// Its actual upper/lower eyelid bones pivot about the two eyeballs. Rotate
// those deform bones additively in their local frames and restore before
// the animator runs, so gestures, facial morphs and imported clips coexist.
import * as THREE from 'three';
const key=n=>String(n||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const Q=THREE.Quaternion,V=THREE.Vector3;
export class RanniBlinkRig{
 constructor(model){
  this.rows=[];this.sides=new Set();if(!model)return;
  model.updateMatrixWorld(true);
  const bones=[];model.traverse(b=>{if(b.isBone)bones.push(b)});
  const k=b=>key(b.userData?.name||b.name),l=bones.find(b=>k(b)==='eyel'),r=bones.find(b=>k(b)==='eyer');
  if(!l||!r)return;
  const axis=l.getWorldPosition(new V()).sub(r.getWorldPosition(new V())).normalize();
  if(axis.lengthSq()<.9)return;
  for(const b of bones){
   const m=k(b).match(/^eyelid(upper|lower)(inner|outer)?([lr])$/);if(!m)continue;
   const [,lid,part,side]=m;
   // Central upper lid does most of the close; inner/outer corners
   // travel less. Lower lid rises slightly, keeping the contact natural.
   const theta=(lid==='upper'?.43:-.14)*(part==='inner'?.67:part==='outer'?.80:1);
   const local=axis.clone().applyQuaternion(b.getWorldQuaternion(new Q()).invert()).normalize();
   this.rows.push({b,side:side.toUpperCase(),theta,axis:local,base:new Q(),after:new Q(),delta:new Q(),used:false});this.sides.add(side.toUpperCase());
  }
 }
 restore(){
  for(const r of this.rows)if(r.used){if(r.b.quaternion.equals(r.after)){r.b.quaternion.copy(r.base);r.b.updateMatrix()}r.used=false}
 }
 apply(left,right){
  this.restore();
  for(const r of this.rows){
   const w=r.side==='L'?left:right;if(w<=0)continue;
   r.base.copy(r.b.quaternion);r.b.quaternion.multiply(r.delta.setFromAxisAngle(r.axis,r.theta*w));r.after.copy(r.b.quaternion);r.b.updateMatrix();r.used=true;
  }
 }
}
