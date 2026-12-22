// Sample actual Ranni trunk skin, not costume bounds or the ghost. The
// chosen targets are upper-torso and outer-hip contact points. The hand
// approaches just outside the skin; contact pressure is measured separately.
import * as THREE from 'three';
import {isRanniBody} from './ranni-rig.js';
const V=THREE.Vector3,M=THREE.Matrix4;
export function calibrateHandContacts(P){
 const B=P.basis,H=P.H,targets={};
 for(const side of ['L','R']){
  const sign=side==='L'?1:-1,out=B.left.clone().multiplyScalar(sign);
  const shoulder=P.J['shoulder_'+side],hip=P.J['hip_'+side];
  if(!shoulder||!hip)continue;
  const chest=P.J.chest||shoulder;
  const collar=chest.clone().lerp(shoulder,.38).addScaledVector(B.up,H*.022).addScaledVector(B.fwd,H*.075);
  const outer=hip.clone().addScaledVector(out,H*.054).addScaledVector(B.up,H*.036).addScaledVector(B.fwd,H*.012);
  targets[side]={torso:{goal:collar,normal:B.fwd.clone().addScaledVector(out,.33).normalize(),samples:[]},hip:{goal:outer,normal:out.clone().addScaledVector(B.fwd,.17).normalize(),samples:[]}};
 }
 const v=new V(),mm=new M();
 for(const mesh of P.meshes.filter(isRanniBody)){
  const {position,skinIndex:si,skinWeight:sw}=mesh.geometry.attributes;
  if(!si||!sw)continue;
  mm.multiplyMatrices(P.toModel,mesh.matrixWorld);
  const groups=mesh.skeleton.bones.map(b=>P.assign.get(b)?.name||'');
  for(let i=0;i<position.count;i++){
   let gate=0;
   for(let j=0;j<4;j++)if(/^(pelvis|spine|chest|thigh_)/.test(groups[si.getComponent(i,j)]))gate+=sw.getComponent(i,j);
   if(gate<.68)continue;
   v.fromBufferAttribute(position,i).applyMatrix4(mm);
   for(const pair of Object.values(targets))for(const a of Object.values(pair)){
    const d=v.distanceToSquared(a.goal);
    if(a.samples.length>=6&&d>=a.samples.at(-1).d)continue;
    // Deduplicate UV/triangle corners at the same point.
    if(a.samples.some(s=>s.p.distanceToSquared(v)<1e-10))continue;
    a.samples.push({mesh,i,d,p:v.clone()});a.samples.sort((a,b)=>a.d-b.d);if(a.samples.length>6)a.samples.pop();
   }
  }
 }
 return targets;
}
export function handContactTarget(anchor,rot,up,H){
 if(!anchor?.samples.length)return null;
 const point=new V(),v=new V();let n=0;
 for(const {mesh,i} of anchor.samples){if(!mesh.visible)continue;point.add(mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld));n++}
 if(!n)return null;
 point.divideScalar(n);
 const normal=anchor.normal.clone().applyQuaternion(rot).normalize();
 const tangent=up.clone().negate().projectOnPlane(normal).normalize();
 return {point,normal,tangent,wrist:point.clone().addScaledVector(normal,H*.015).addScaledVector(tangent,-H*.036)};
}
