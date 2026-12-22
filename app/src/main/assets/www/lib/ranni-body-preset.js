// Optional silhouette preset. Model-space, bind-pose morph; no changes to
// skin indices, skeleton, existing shape keys or source topology.
import * as THREE from 'three';
import {isRanniBody,isRanniStocking,primaryPart,ranniName} from './ranni-rig.js';
const V=THREE.Vector3,M=THREE.Matrix4;
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
const bell=(x,c,r)=>{const t=clamp(1-Math.abs(x-c)/r);return t*t*(3-2*t)};
export const CURVY_PRESET='Reelbox Curvy Silhouette';
export const SLIM_PRESET='Reelbox Slim Silhouette';
export function silhouetteFrame(P){
 const J=P?.J,B=P?.basis,H=P?.H;
 if(!(H>0)||!B||!J?.hip_L||!J?.hip_R||!J?.knee_L||!J?.knee_R||!J?.chest)return null;
 const center=J.hip_L.clone().lerp(J.hip_R,.5),width=J.hip_L.distanceTo(J.hip_R);
 if(width<1e-5)return null;
 const torso=J.chest.clone().sub(center).dot(B.up);
 if(torso<.04*H)return null;
 const legs={};
 for(const s of ['L','R']){
  const hip=J['hip_'+s],axis=J['knee_'+s].clone().sub(hip),length2=axis.lengthSq();
  if(length2<1e-10)return null;
  legs[s]={hip,axis,length2};
 }
 return {center,width,torso,H,B,legs,chest:J.chest.clone()};
}
export function silhouetteOffset(F,p,gate,out){
 const {center,width,torso,B,legs}=F;
 const x=(p.x-center.x)*B.left.x+(p.y-center.y)*B.left.y+(p.z-center.z)*B.left.z;
 const y=(p.x-center.x)*B.up.x+(p.y-center.y)*B.up.y+(p.z-center.z)*B.up.z;
 const s=x>=0?'L':'R',leg=legs[s],side=s==='L'?1:-1;
 // Localized waist taper and hip width. Fade at the centerline and chest
 // so the center seam and upper-body/arm silhouette do not move.
 const lat=smooth(.20*width,.65*width,Math.abs(x));
 const hip=bell(y,0,.55*torso),waist=bell(y,.46*torso,.35*torso);
 const hipGate=clamp(gate.torso+gate[s]);
 out.copy(B.left).multiplyScalar(x*lat*hipGate*(.11*hip-.10*waist));
 // Radial widening about each upper-leg centerline, tapering to zero
 // before the knee, with a smooth join through the outer hip.
 const dx=p.x-leg.hip.x,dy=p.y-leg.hip.y,dz=p.z-leg.hip.z;
 const t=(dx*leg.axis.x+dy*leg.axis.y+dz*leg.axis.z)/leg.length2;
 const radial=bell(t,.40,.40)*gate[s];
 const outer=side*x>width*.5?1:smooth(.15*width,.5*width,Math.abs(x));
 const f=.14*radial*outer;
 out.x+=(dx-leg.axis.x*t)*f;out.y+=(dy-leg.axis.y*t)*f;out.z+=(dz-leg.axis.z*t)*f;
 return out;
}
// A second optional silhouette: taper the torso and upper legs relative to
// their existing joint centerlines. Keep head, arms and joints anchored.
export function slimSilhouetteOffset(F,p,gate,out){
 const {center,width,torso,B,legs,chest}=F,rel=new V().copy(p).sub(center);
 const x=rel.dot(B.left),y=rel.dot(B.up),s=x>=0?'L':'R',leg=legs[s];
 const sideGate=clamp((gate.torso||0)+(gate[s]||0)),upperGate=clamp((gate.torso||0)+(gate.chest||0));
 const hip=bell(y,0,.65*torso),waist=bell(y,.45*torso,.48*torso);
 const upper=smooth(.35,.62,y/torso)*(1-smooth(.97,1.32,y/torso)),lat=smooth(.10*width,.55*width,Math.abs(x));
 const widthFactor=Math.max(.27*hip*sideGate,.32*waist*upperGate,.27*upper*upperGate);
 out.copy(B.left).multiplyScalar(-x*widthFactor*lat);
 // Contract torso depth around the existing skeletal axis. Blend away
 // from the upper torso toward neck, pelvis and shoulder attachments.
 const chestDepth=new V().copy(p).sub(chest).dot(B.fwd);
 const depthFactor=chestDepth>0?.67:.15;
 const depthMix=Math.max(upper*upperGate*depthFactor,.22*waist*upperGate,.18*hip*sideGate);
 out.addScaledVector(B.fwd,-chestDepth*depthMix);
 const dx=p.x-leg.hip.x,dy=p.y-leg.hip.y,dz=p.z-leg.hip.z;
 const t=(dx*leg.axis.x+dy*leg.axis.y+dz*leg.axis.z)/leg.length2;
 const radial=bell(t,.40,.43)*(gate[s]||0);
 const f=-.36*radial;
 out.x+=(dx-leg.axis.x*t)*f;out.y+=(dy-leg.axis.y*t)*f;out.z+=(dz-leg.axis.z*t)*f;
 return out;
}
export function installSilhouettePreset(P){
 const F=silhouetteFrame(P);if(!F)return [];
 const targets=[],p=new V(),d=new V(),local=new V();
 for(const mesh of P.meshes){
  if(!isRanniBody(mesh)&&!isRanniStocking(mesh))continue;
  const g=mesh.geometry,{position:pos,skinIndex:si,skinWeight:sw}=g.attributes;
  if(!pos||!si||!sw||!mesh.skeleton)continue;
  const existing=g.morphAttributes.position||[];
  if(existing.some(a=>a.name===CURVY_PRESET||a.name===SLIM_PRESET))continue;
  // Shared geometry may also be used by a rigid accessory or an instance.
  // Avoid changing the target layout of another mesh.
  if(P.meshes.some(other=>other!==mesh&&other.geometry===g))continue;
  // Native Blender and glTF importers both use relative position deltas.
  // Do not reinterpret unrelated, absolute-coordinate morphs.
  if(existing.length&&!g.morphTargetsRelative)continue;
  const parts=mesh.skeleton.bones.map(b=>/^(?:DEF[-_.])?pectoral[._-]?[lr]$/i.test(ranniName(b))?'chest':primaryPart(ranniName(b))||P.assign?.get(b)?.name);
  const matrix=new M().multiplyMatrices(P.toModel,mesh.matrixWorld);
  const inv=new THREE.Matrix3().setFromMatrix4(matrix).invert();
  if(Math.abs(inv.determinant())<1e-12)continue;
  const values=new Float32Array(pos.count*3),slimValues=new Float32Array(pos.count*3);
  let changed=0;
  for(let i=0;i<pos.count;i++){
   const gate={torso:0,chest:0,L:0,R:0};
   for(let k=0;k<4;k++){
    const w=sw.getComponent(i,k),n=parts[si.getComponent(i,k)];
    if(w<=0)continue;
    if(n==='pelvis'||n==='spine')gate.torso+=w;
    else if(n==='chest')gate.chest+=w;
    else if(n==='thigh_L')gate.L+=w;
    else if(n==='thigh_R')gate.R+=w;
   }
   if(gate.torso+gate.chest+gate.L+gate.R<.01)continue;
   p.fromBufferAttribute(pos,i).applyMatrix4(matrix);
   silhouetteOffset(F,p,gate,d);
   if(d.lengthSq()>1e-16){local.copy(d).applyMatrix3(inv).toArray(values,3*i);changed++}
   slimSilhouetteOffset(F,p,gate,d);
   if(d.lengthSq()>1e-16){local.copy(d).applyMatrix3(inv).toArray(slimValues,3*i);changed++}
  }
  if(!changed)continue;
  const prev={...mesh.morphTargetDictionary},weights=[...(mesh.morphTargetInfluences||[])];
  const attr=new THREE.BufferAttribute(values,3);attr.name=CURVY_PRESET;
  const slim=new THREE.BufferAttribute(slimValues,3);slim.name=SLIM_PRESET;
  g.morphTargetsRelative=true;
  g.morphAttributes.position=[...existing,attr,slim];
  // Keep existing optional morph channels aligned; no normal channel is
  // added to position-only sources (avoids doubling mobile morph storage).
  for(const [key,attrs] of Object.entries(g.morphAttributes)){
   if(key==='position'||!attrs.length)continue;
   const item=attrs[0],zero=new THREE.BufferAttribute(new Float32Array(item.count*item.itemSize),item.itemSize);
   zero.name=CURVY_PRESET;const z2=zero.clone();z2.name=SLIM_PRESET;g.morphAttributes[key]=[...attrs,zero,z2];
  }
  mesh.updateMorphTargets();
  for(const [name,i] of Object.entries(prev)){const next=mesh.morphTargetDictionary[name];if(next!==undefined)mesh.morphTargetInfluences[next]=weights[i]||0}
  targets.push({mesh,index:mesh.morphTargetDictionary[CURVY_PRESET],slimIndex:mesh.morphTargetDictionary[SLIM_PRESET]});
 }
 return targets;
}
export function applySilhouettePreset(targets,preset){
 for(const t of targets){t.mesh.morphTargetInfluences[t.index]=preset==='curvy'?1:0;
  t.mesh.morphTargetInfluences[t.slimIndex]=preset==='slim'?1:0;}
}
