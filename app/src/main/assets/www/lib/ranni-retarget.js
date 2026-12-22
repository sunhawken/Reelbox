// Retarget an imported humanoid animation onto the actual Ranni deformation
// rig. FBX/Mixamo, glTF and matching four-arm rigs are sampled in their own
// anatomical basis, then baked to UUID-bound tracks on Ranni only.
import * as THREE from 'three';
import {clipArmCoverage,armBoneSide} from './ranni-arm-intents.js';
import {boneKey,ranniName,isRanniModel,findRanniBone,ranniBoneMap} from './ranni-rig.js';
const V=THREE.Vector3,Q=THREE.Quaternion,M=THREE.Matrix4;
const standard={
 hips:['hips','pelvis','defspine','root'],spine:['spine','spine01','defspine002'],chest:['spine2','spine02','chest','upperchest','defspine004','spine1'],
 neck:['neck','neck01','defspine005'],head:['head','defspine007'],headTop:['headtopend','headtop','headend'],
};
function makeSourceRig(source){
  const map=new Map(),candidates=[];
  source.traverse(o=>{if(o.name||o.userData?.name)candidates.push(o)});
  for(const o of candidates){
    const n=String(ranniName(o)).replace(/^.*[|:]/,'').replace(/^mixamorig\d*/i,'');
    const k=boneKey(n);if(!map.has(k)||o.isBone)map.set(k,o);
  }
  const get=names=>names.map(n=>map.get(boneKey(n))).find(Boolean);
  const B={};for(const [k,aliases] of Object.entries(standard))B[k]=get(aliases);
  for(const s of ['L','R']){
    const word=s==='L'?'left':'right',lower=s.toLowerCase();
    for(const [slot,aliases] of Object.entries({
      shoulder:[word+'arm',word+'upperarm','upperarm'+lower,'upper_arm_'+lower,'defupperarm'+lower],
      elbow:[word+'forearm',word+'lowerarm','lowerarm'+lower,'forearm'+lower,'defforearm'+lower],
      wrist:[word+'hand','hand'+lower,'defhand'+lower],
      hip:[word+'upleg',word+'thigh','thigh'+lower,'upperleg'+lower,'defthigh'+lower],
      knee:[word+'leg',word+'shin','calf'+lower,'shin'+lower,'defshin'+lower],
      ankle:[word+'foot','foot'+lower,'deffoot'+lower],
      toe:[word+'toebase',word+'toe','ball'+lower,'toe'+lower,'deftoe'+lower],
      finger:[word+'handmiddle3',word+'middle3','middle03'+lower,'deffmiddle03'+lower],
      shoulder2:['defupperarm'+lower+'002'],elbow2:['defforearm'+lower+'002'],wrist2:['defhand'+lower+'001'],finger2:['deffmiddle03'+lower+'001'],
    }))B[slot+'_'+s]=get(aliases);
  }
  if(!B.hips||!B.shoulder_L||!B.shoulder_R||!B.elbow_L||!B.elbow_R||!B.hip_L||!B.hip_R||!B.knee_L||!B.knee_R)throw Error('no compatible humanoid skeleton');
  source.updateMatrixWorld(true);
  const point=b=>b?.getWorldPosition(new V()),rest=Object.fromEntries(Object.entries(B).filter(([,b])=>b).map(([k,b])=>[k,point(b)]));
  const left=rest.shoulder_L.clone().sub(rest.shoulder_R).normalize(),up=(rest.head||rest.chest||rest.shoulder_L.clone().lerp(rest.shoulder_R,.5)).clone().sub(rest.hips);
  up.addScaledVector(left,-up.dot(left)).normalize();const fwd=left.clone().cross(up).normalize();
  if(up.lengthSq()<.5||fwd.lengthSq()<.5)throw Error('invalid source body frame');
  const coord=v=>[v.dot(left),v.dot(up),v.dot(fwd)];
  const floor=points=>Math.min(...['ankle_L','ankle_R','toe_L','toe_R'].map(k=>points[k]?.dot(up)??Infinity));
  const low=floor(rest),height=Math.max(.001,(rest.head||rest.shoulder_L).dot(up)-low);
  if(!Number.isFinite(height))throw Error('source has no foot landmarks');
  const scale=height;
  const pairs=[['pelvis','hips','spine'],['spine','spine','chest'],['chest','chest','neck'],['neck','neck','head'],['head','head','headTop']];
  for(const s of ['L','R'])pairs.push(['upperArm_'+s,'shoulder_'+s,'elbow_'+s],['forearm_'+s,'elbow_'+s,'wrist_'+s],['hand_'+s,'wrist_'+s,'finger_'+s],['thigh_'+s,'hip_'+s,'knee_'+s],['shin_'+s,'knee_'+s,'ankle_'+s],['foot_'+s,'ankle_'+s,'toe_'+s],['upperArm2_'+s,'shoulder2_'+s,'elbow2_'+s],['forearm2_'+s,'elbow2_'+s,'wrist2_'+s],['hand2_'+s,'wrist2_'+s,'finger2_'+s]);
  const fallback=[];
  for(const [s,bone,from] of [['L','wrist_L','elbow_L'],['R','wrist_R','elbow_R'],['L','wrist2_L','elbow2_L'],['R','wrist2_R','elbow2_R']]){
    const lower=bone.includes('2_'),end=(lower?'finger2_':'finger_')+s;
    if(B[bone]&&!B[end]&&B[from])fallback.push({bone,end,local:rest[bone].clone().sub(rest[from]).normalize().applyQuaternion(B[bone].getWorldQuaternion(new Q()).invert())});
  }
  return {frame(){
    source.updateMatrixWorld(true);
    const pos=Object.fromEntries(Object.entries(B).filter(([,b])=>b).map(([k,b])=>[k,point(b)]));
    for(const a of fallback)pos[a.end]=pos[a.bone].clone().add(a.local.clone().applyQuaternion(B[a.bone].getWorldQuaternion(new Q())));
    const spec={ground:true};
    for(const [part,a,b] of pairs)if(pos[a]&&pos[b]){const v=pos[b].clone().sub(pos[a]);if(v.lengthSq()>1e-10)spec[part]={dir:coord(v.normalize())}}
    for(const [part,a,b] of [['pelvis','hip_L','hip_R'],['chest','shoulder_L','shoulder_R']]){
      if(spec[part]&&pos[a]&&pos[b]){
        const x=pos[a].clone().sub(pos[b]).normalize(),y=left.clone().multiplyScalar(spec[part].dir[0]).addScaledVector(up,spec[part].dir[1]).addScaledVector(fwd,spec[part].dir[2]);
        const face=x.cross(y).normalize();if(face.lengthSq()>.1)spec[part].face=coord(face);
      }
    }
    const off=pos.hips.clone().sub(rest.hips),c=coord(off);
    spec.offset=[c[0]/scale,0,c[2]/scale];
    return {spec,lift:Math.max(0,(floor(pos)-low)/scale)};
  }};
}
export async function retargetRanniClip(source,poser,clip){
  if(!poser?.ok||!poser.ranni)throw Error('Ranni rig unavailable');
  if(!(clip.duration>0)||!clip.tracks.length)throw Error('empty animation');
  const rig=makeSourceRig(source),mix=new THREE.AnimationMixer(source);
  const names=new Map();source.traverse(b=>{const side=armBoneSide(ranniName(b));if(side){names.set(b.uuid,side);names.set(b.name,side)}});
  const ranniArmCoverage=clipArmCoverage(clip,names);
  const action=mix.clipAction(clip).setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();
  // Only bones at deformation-segment boundaries need animation tracks:
  // all other local transforms remain the authored rest transform.
  const edges=poser.bones.filter(b=>!b.parent?.isBone||poser.assign.get(b)!==poser.assign.get(b.parent));
  const frames=Math.max(2,Math.min(1201,Math.ceil(clip.duration*30)+1)),times=new Float32Array(frames);
  const rows=edges.map(b=>({b,pos:new Float32Array(frames*3),rot:new Float32Array(frames*4),scale:new Float32Array(frames*3),root:!b.parent?.isBone,rootMotion:!b.parent?.isBone?new Float32Array(frames*3):null}));
  const snapshot=poser.bones.map(b=>[b,b.position.clone(),b.quaternion.clone(),b.scale.clone()]);
  try{
    for(let i=0;i<frames;i++){
      const t=i*clip.duration/(frames-1);times[i]=t;mix.setTime(Math.min(t,clip.duration-1e-7));
      const {spec,lift}=rig.frame(),g=poser.solve(spec);
      const horizontal=g.offset.clone();
      g.offset.y+=poser.groundLift(g.R,g.offset)+lift*poser.H;
      poser.model.updateMatrixWorld(true);poser.applyRot(g.R,g.offset);
      for(const r of rows){
        const {b}=r;b.position.toArray(r.pos,i*3);b.quaternion.toArray(r.rot,i*4);b.scale.toArray(r.scale,i*3);
        if(i&&r.rot[i*4]*r.rot[(i-1)*4]+r.rot[i*4+1]*r.rot[(i-1)*4+1]+r.rot[i*4+2]*r.rot[(i-1)*4+2]+r.rot[i*4+3]*r.rot[(i-1)*4+3]<0)for(let j=0;j<4;j++)r.rot[i*4+j]*=-1;
        if(r.root){
          const local=new M().copy(b.parent.matrixWorld).invert().multiply(poser.model.matrixWorld);
          const a=horizontal.clone().applyMatrix4(local).sub(new V().setFromMatrixPosition(local));a.toArray(r.rootMotion,i*3);
        }
      }
    }
  }finally{
    for(const [b,p,q,s] of snapshot){b.position.copy(p);b.quaternion.copy(q);b.scale.copy(s)}poser.model.updateMatrixWorld(true);
    mix.stopAllAction();mix.uncacheRoot(source);
  }
  const tracks=[],rootMotion={};
  for(const r of rows){
    const p=r.b.uuid+'.position',q=r.b.uuid+'.quaternion',s=r.b.uuid+'.scale';
    tracks.push(new THREE.VectorKeyframeTrack(p,times,r.pos),new THREE.QuaternionKeyframeTrack(q,times,r.rot),new THREE.VectorKeyframeTrack(s,times,r.scale));
    if(r.root)rootMotion[p]=r.rootMotion;
  }
  const out=new THREE.AnimationClip(clip.name,clip.duration,tracks);
  // Keep sample times for root translation removal. All clips retain their
  // original duration, even if very long clips hit the mobile sample cap.
  out.userData={ranniRootTracks:Object.keys(rootMotion),ranniRootMotion:rootMotion,ranniArmCoverage};
  return out;
}
