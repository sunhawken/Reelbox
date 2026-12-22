// XP32 animation bindings are resolved by bone name, not by target index.
import * as THREE from 'three';
import {XP32_ANIMATION_REFERENCE} from './xp32-animation-reference.js';
const V=THREE.Vector3,Q=THREE.Quaternion,M=THREE.Matrix4;
const clean=n=>String(n).toLowerCase().replace(/[^a-z0-9]/g,'');
const qOf=m=>{const q=new Q();m.decompose(new V(),q,new V());return q};
function world(bones,pose){
 const out=[];
 for(let i=0;i<bones.length;i++){
  const b=bones[i],p=pose[i]||b,parent=out[b.parent],q=new Q().fromArray(p.rotation).normalize(),v=new V().fromArray(p.position),s=new V().fromArray(p.scale);
  if(parent){v.multiply(parent.s).applyQuaternion(parent.q).add(parent.v);q.premultiply(parent.q);s.multiply(parent.s)}
  out.push({q,v,s});
 }
 return out;
}
// A Ranni skeleton contains several deformation chains and attachments
// that are not simple children of the mapped Havok joints. Drive every
// assigned bone using the same rigid segment solver as procedural poses.
// The clip carries compact segment keys, not per-vertex data or scale tracks.
function ranniSegmentClip(anim,P,name,bones,rest,idx,align,unalign,ratio){
 const names=new Map([['pelvis','NPC Pelvis'],['spine','NPC Spine'],['chest','NPC Spine2'],['neck','NPC Neck'],['head','NPC Head']]);
 for(const s of ['L','R'])for(const [part,source] of [['upperArm','UpperArm'],['forearm','Forearm'],['hand','Hand'],['thigh','Thigh'],['shin','Calf'],['foot','Foot']])names.set(part+'_'+s,'NPC '+s+' '+source);
 const segments=[...P.segs.keys()],count=Math.max(2,Math.min(1801,anim.frames)),rot=new Float32Array(count*segments.length*4),offset=new Float32Array(count*3);
 const byName=new Map((P.primary?.bones||P.bones).map(b=>[clean(b.userData?.name||b.name),b]));
 const digits=[];
 for(const side of ['L','R'])for(let a=0;a<5;a++)for(let b=0;b<3;b++){
  const target=byName.get(clean('DEF-'+['thumb','f_index','f_middle','f_ring','f_pinky'][a]+'.0'+(b+1)+'.'+side)),i=idx('NPC '+side+' Finger'+a+b);
  if(!target||i===undefined||!P.rest.has(target))continue;
  const q=qOf(P.rest.get(target)).invert().multiply(align).multiply(rest[i].q);
  digits.push({target,i,q,base:new Q().fromArray(bones[i].rotation),values:new Float32Array(count*4)});
 }
 const hi=idx('NPC Pelvis'),origin=new V();
 for(let f=0;f<count;f++){
  const sample=anim.sample((anim.frames-1)*f/(count-1)),pose=[];anim.indices.forEach((i,t)=>{if(i<bones.length)pose[i]=sample[t]});const current=world(bones,pose),R=new Map();
  for(const [j,part] of segments.entries()){
   const i=idx(names.get(part)),parent=P.segs.get(part).parent;
   let q=i===undefined?(R.get(parent)||new Q()).clone():align.clone().multiply(current[i].q).multiply(rest[i].q.clone().invert()).multiply(unalign).normalize();
   if(![q.x,q.y,q.z,q.w].every(Number.isFinite))q.identity();
   if(f){const prev=new Q().fromArray(rot,((f-1)*segments.length+j)*4);if(prev.dot(q)<0)q.set(-q.x,-q.y,-q.z,-q.w)}
   q.toArray(rot,(f*segments.length+j)*4);R.set(part,q);
  }
  for(const d of digits){
   const src=new Q().fromArray((pose[d.i]||bones[d.i]).rotation).normalize(),q=d.q.clone().multiply(d.base.clone().invert().multiply(src)).multiply(d.q.clone().invert()).normalize();
   if(f&&new Q().fromArray(d.values,(f-1)*4).dot(q)<0)q.set(-q.x,-q.y,-q.z,-q.w);
   q.toArray(d.values,f*4);
  }
  const d=current[hi].v.clone().sub(rest[hi].v).applyQuaternion(align).multiplyScalar(ratio);
  if(!f)origin.copy(d);d.sub(origin);
  // Only a bounded whole-rig offset is allowed. Never translate one
  // imported bone in isolation, even if an HKX contains extreme motion.
  d.clampLength(0,P.H*.30);d.toArray(offset,f*3);
 }
 const clip=new THREE.AnimationClip(name,anim.duration,[]);
 clip.userData={xp32:true,xp32Rigid:{segments,count,rot,offset,digits}};return clip;
}
export function applyXP32Pose(P,clip,time,inplace=false){
 const data=clip?.userData?.xp32Rigid;if(!data||!P?.ok||!P.applyRot)return false;
 const {segments,count,rot,offset,digits}=data,f=Math.max(0,Math.min(count-1,time/clip.duration*(count-1))),a=Math.floor(f),b=Math.min(count-1,a+1),t=f-a,R=new Map();
 for(let j=0;j<segments.length;j++)R.set(segments[j],new Q().fromArray(rot,(a*segments.length+j)*4).slerp(new Q().fromArray(rot,(b*segments.length+j)*4),t).normalize());
 const off=new V().fromArray(offset,a*3).lerp(new V().fromArray(offset,b*3),t);
 if(inplace){const height=off.dot(P.basis.up);off.copy(P.basis.up).multiplyScalar(height)}
 P.model.updateMatrixWorld(true);P.applyRot(R,off);
 for(const d of digits)d.target.quaternion.multiply(new Q().fromArray(d.values,a*4).slerp(new Q().fromArray(d.values,b*4),t)).normalize();
 P.model.updateMatrixWorld(true);return true;
}
// Some XP32/OAR packs append 30 auxiliary tracks to the standard reference.
// Verify the shared skeleton order from stable bone offsets before ignoring
// non-retargetable suffix tracks; never truncate an arbitrary skeleton.
export function compatibleXP32Binding(anim,ref=XP32_ANIMATION_REFERENCE){
 if(!anim.indices.some(i=>i>=ref.bones.length))return true;
 if(ref!==XP32_ANIMATION_REFERENCE||anim.name!==ref.name||anim.tracks!==156||
    anim.indices.length!==156||!anim.indices.every((i,j)=>i===j))return false;
 const landmarks=[6,9,12,13,15,18,21,24,28,31,37,44,45,46,50,51,52,53,55,56,57,59,60,61,62,63,64,65,99,102];
 const sample=anim.sample(0);
 return landmarks.every(i=>{const p=sample[i]?.position,r=ref.bones[i].position;return p?.length===3&&Math.hypot(...p.map((v,j)=>v-r[j]))<.6});
}
export function retargetXP32Hkx(anim,P,name,ref=XP32_ANIMATION_REFERENCE){
 if(!P?.ok)throw Error('Open a recognized rigged model first');
 if(anim.blendHint!==0)throw Error('Additive HKX requires its original base animation');
 if(!compatibleXP32Binding(anim,ref))throw Error('Animation uses an incompatible skeleton binding');
 const bones=ref.bones,rest=world(bones,[]),source=new Map(bones.map((b,i)=>[b.name.split(' [')[0],i])),idx=n=>source.get(n);
 const targets=P.primary?.bones||P.bones,byName=new Map(targets.map(b=>[clean(b.userData?.name||b.name),b])),byActual=new Map(targets.map(b=>[b.name,b]));
 const map=new Map(),used=new Set(),add=(n,b)=>{const i=idx(n);if(i!==undefined&&b&&P.rest.has(b)&&!used.has(b)){map.set(b,i);used.add(b)}};
 const joint=(n,k)=>add(n,byActual.get(P.found[k]));
 for(const [n,k] of [['NPC Pelvis','hips'],['NPC Spine','spine'],['NPC Spine2','chest'],['NPC Neck','neck'],['NPC Head','head']])joint(n,k);
 if(P.ranni)add('NPC Spine1',byName.get('defspine003'));
 for(const s of ['L','R']){
  for(const [n,k] of [['UpperArm','shoulder'],['Forearm','elbow'],['Hand','wrist'],['Thigh','hip'],['Calf','knee'],['Foot','ankle'],['Toe0','toe']])joint('NPC '+s+' '+n,k+'_'+s);
  add('NPC '+s+' Clavicle',byName.get(clean('DEF-shoulder.'+s)));
  for(let a=0;a<5;a++)for(let b=0;b<3;b++)add('NPC '+s+' Finger'+a+b,byName.get(clean('DEF-'+['thumb','f_index','f_middle','f_ring','f_pinky'][a]+'.0'+(b+1)+'.'+s)));
 }
 if(map.size<15)throw Error('Not enough matching body bones');
 const at=n=>rest[idx(n)].v;
 const left=at('NPC L UpperArm').clone().sub(at('NPC R UpperArm')).normalize(),up=at('NPC Neck').clone().sub(at('NPC Pelvis')).projectOnPlane(left).normalize(),front=new V().crossVectors(left,up).normalize();
 const align=qOf(new M().makeBasis(P.basis.left,P.basis.up,P.basis.fwd).multiply(new M().makeBasis(left,up,front).invert())),unalign=align.clone().invert();
 const hip=byActual.get(P.found.hips),hi=idx('NPC Pelvis'),sourceHeight=at('NPC Head').distanceTo(at('NPC L Foot')),ratio=P.H/Math.max(sourceHeight,1e-6)*.88;
 if(P.ranni&&P.segs&&P.assign&&typeof P.applyRot==='function')return ranniSegmentClip(anim,P,name,bones,rest,idx,align,unalign,ratio);
 const needed=new Set();for(const b of map.keys())for(let p=b;p&&P.rest.has(p);p=p.parent)needed.add(p);
 const order=P.bones.filter(b=>needed.has(b)),restQ=new Map(order.map(b=>[b,qOf(P.rest.get(b))])),modelInv=P.toModel||P.model.matrixWorld.clone().invert();
 const external=new Map(),local=new Map();
 for(const b of order){let p=restQ.get(b.parent);if(!p){if(!external.has(b.parent))external.set(b.parent,b.parent?qOf(new M().multiplyMatrices(modelInv,b.parent.matrixWorld)):new Q());p=external.get(b.parent)}local.set(b,p.clone().invert().multiply(restQ.get(b)))}
 const parentMatrix=hip.parent&&P.rest.get(hip.parent)||new M().multiplyMatrices(modelInv,hip.parent.matrixWorld),parentInverse=parentMatrix.clone().invert(),hipRest=new V().setFromMatrixPosition(P.rest.get(hip)).applyMatrix4(parentInverse);
 const count=Math.max(2,Math.min(1801,anim.frames)),times=new Float32Array(count),values=new Map([...map].map(([b])=>[b,new Float32Array(count*4)])),pos=new Float32Array(count*3),rootMotion=new Float32Array(count*3);
 const previous=new Map(),first=new V();
 for(let f=0;f<count;f++){
  times[f]=anim.duration*f/(count-1);const sample=anim.sample((anim.frames-1)*f/(count-1)),pose=[];anim.indices.forEach((i,t)=>{if(i<bones.length)pose[i]=sample[t]});const current=world(bones,pose),desired=new Map();
  for(const b of order){const parent=desired.get(b.parent)||external.get(b.parent)||restQ.get(b.parent)||new Q();let q;
   if(map.has(b)){const i=map.get(b),delta=current[i].q.clone().multiply(rest[i].q.clone().invert());q=align.clone().multiply(delta).multiply(unalign).multiply(restQ.get(b)).normalize();const l=parent.clone().invert().multiply(q).normalize(),old=previous.get(b);if(old&&old.dot(l)<0)l.set(-l.x,-l.y,-l.z,-l.w);l.toArray(values.get(b),f*4);previous.set(b,l)}
   else q=parent.clone().multiply(local.get(b));desired.set(b,q);
  }
  const delta=current[hi].v.clone().sub(rest[hi].v).applyQuaternion(align).multiplyScalar(ratio);
  const origin=new V().applyMatrix4(parentInverse),localDelta=delta.clone().applyMatrix4(parentInverse).sub(origin);hipRest.clone().add(localDelta).toArray(pos,f*3);
  if(!f)first.copy(delta);
  delta.sub(first).projectOnPlane(P.basis.up).applyMatrix4(parentInverse).sub(origin).toArray(rootMotion,f*3);
 }
 const tracks=[...values].map(([b,v])=>new THREE.QuaternionKeyframeTrack(b.uuid+'.quaternion',times,v));
 const rootTrack=hip.uuid+'.position';tracks.push(new THREE.VectorKeyframeTrack(rootTrack,times,pos));
 const clip=new THREE.AnimationClip(name,anim.duration,tracks);clip.userData={ranniRootMotion:{[rootTrack]:rootMotion},xp32:true};return clip;
}
