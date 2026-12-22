// Direct eye and lower-jaw motion on the actual non-driver Ranni bones.
// The separate expression layer handles eyelids and any authored jaw morph.
import * as THREE from 'three';
import {ranniName} from './ranni-rig.js';
const V=THREE.Vector3,Q=THREE.Quaternion;
export class RanniLiveFaceRig{
 constructor(P,profile){
  this.P=P;this.profile=profile;this.saved=[];
  this.head=P.bones.find(b=>b.name===P.found.head);
  this.rest=new Q();P.rest.get(this.head)?.decompose(new V(),this.rest,new V());
  this.eyes={L:P.bones.find(b=>/^eye[._ ]l$/i.test(ranniName(b))),R:P.bones.find(b=>/^eye[._ ]r$/i.test(ranniName(b)))};
  this.jaw=P.bones.find(b=>/^lowerjaw$/i.test(ranniName(b)));
 }
 restore(){for(const {b,before,after} of this.saved)if(b.quaternion.equals(after)){b.quaternion.copy(before);b.updateMatrix()}this.saved=[]}
 apply(s){
  this.restore();if(!s||!this.head)return;const P=this.P;
  P.model.updateMatrixWorld(true);
  const frame=this.head.getWorldQuaternion(new Q()).multiply(this.rest.clone().invert()),left=P.basis.left.clone().applyQuaternion(frame),up=P.basis.up.clone().applyQuaternion(frame);
  const bend=(b,yaw,pitch)=>{if(!b||!Number.isFinite(yaw+pitch))return;
   const par=b.parent.getWorldQuaternion(new Q()).invert(),l=left.clone().applyQuaternion(par),u=up.clone().applyQuaternion(par),before=b.quaternion.clone();
   b.quaternion.premultiply(new Q().setFromAxisAngle(l,pitch)).premultiply(new Q().setFromAxisAngle(u,yaw)).normalize();
   b.updateMatrix();this.saved.push({b,before,after:b.quaternion.clone()});
  };
  for(const sd of ['L','R']){const g=s['gaze'+sd]||[0,0];bend(this.eyes[sd],g[0]*.40,-g[1]*.30)}
  if(!this.profile?.morphs?.has('Ranni Jaw Open'))bend(this.jaw,0,s.jaw*.40);
  P.model.updateMatrixWorld(true);
 }
}
