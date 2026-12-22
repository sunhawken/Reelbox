// Independent secondary-arm layer for Ranni's actual lower deformation chains.
// Operates on the current pose, preserves limb lengths and never runs on Nano.
import * as THREE from 'three';
import {ARM_POSES,nextIntent,sampleIntent,proceduralGesture,clipArmCoverage} from './ranni-arm-intents.js';
export {ARM_POSES,clipArmCoverage,specArmCoverage} from './ranni-arm-intents.js';
import {calibrateHandContacts,handContactTarget} from './ranni-arm-contact.js';
import {measureTorso,torsoObstacles,ellipsoidGap} from './ranni-torso-clearance.js';
import {armCapsules,armCollision,segmentDistance,predictChain,ArmLearner,armContext,routeIsSafer} from './ranni-arm-learning.js';
const V=THREE.Vector3,Q=THREE.Quaternion,M=THREE.Matrix4;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const rad=d=>d*Math.PI/180;
// Conservative animation limits in radians, independent of model scale.
export const ARM_JOINT_LIMITS=Object.freeze({elbowMin:rad(5),elbowMax:rad(145),wristFlex:rad(55),wristDeviation:rad(25),wristTwist:rad(12),forearmRoll:rad(65)});
function perpendicular(axis,hint){const v=hint.clone().projectOnPlane(axis);if(v.lengthSq()<1e-8)v.set(Math.abs(axis.x)<.8?1:0,Math.abs(axis.x)<.8?0:1,0).projectOnPlane(axis);return v.normalize()}
export function limitElbowDirection(u,f,previousU=u,previousF=f,maxPlaneStep=Math.PI,fallback=new V(0,0,1)){
 const a=u.clone().normalize(),b=f.clone().normalize(),bend=clamp(a.angleTo(b),ARM_JOINT_LIMITS.elbowMin,ARM_JOINT_LIMITS.elbowMax);
 let prior=previousF.clone().projectOnPlane(previousU);
 if(prior.lengthSq()<1e-8)prior=perpendicular(previousU,fallback);
 prior.applyQuaternion(new Q().setFromUnitVectors(previousU,a));prior=perpendicular(a,prior);
 let plane=b.clone().projectOnPlane(a);
 if(plane.lengthSq()<1e-8)plane=prior.clone();else plane.normalize();
 const angle=Math.atan2(a.dot(new V().crossVectors(prior,plane)),clamp(prior.dot(plane),-1,1));
 prior.applyAxisAngle(a,clamp(angle,-maxPlaneStep,maxPlaneStep));
 return a.multiplyScalar(Math.cos(bend)).addScaledVector(prior,Math.sin(bend)).normalize();
}
function frame(dir,bend){const x=dir.clone().normalize(),y=perpendicular(x,bend),z=new V().crossVectors(x,y);return new Q().setFromRotationMatrix(new M().makeBasis(x,y,z))}
function limbFrames(u,f,fallback){const bend=perpendicular(u,f.clone().projectOnPlane(u).lengthSq()>1e-8?f:fallback),normal=new V().crossVectors(u,bend).normalize();return [frame(u,bend),frame(f,new V().crossVectors(normal,f))]}
function localHandAxes(direction,lateral){const forward=direction.clone().normalize(),across=perpendicular(forward,lateral),normal=new V().crossVectors(forward,across).normalize();return {forward,across,normal}}
// Decompose the relative rotation into a swing and axial twist. An
// elliptical swing envelope prevents large combined flex/deviation.
export function limitWristRotation(desired,neutral,axes){
 const {forward,across,normal}=axes,lim=ARM_JOINT_LIMITS;
 const rel=neutral.clone().invert().multiply(desired).normalize();
 if(rel.w<0)rel.set(-rel.x,-rel.y,-rel.z,-rel.w);
 const twistPart=rel.x*forward.x+rel.y*forward.y+rel.z*forward.z;
 let twist=2*Math.atan2(twistPart,rel.w);twist=Math.atan2(Math.sin(twist),Math.cos(twist));
 const twistQ=new Q().setFromAxisAngle(forward,twist);
 const swing=rel.clone().multiply(twistQ.clone().invert()).normalize();
 if(swing.w<0)swing.set(-swing.x,-swing.y,-swing.z,-swing.w);
 const v=new V(swing.x,swing.y,swing.z),angle=2*Math.atan2(v.length(),swing.w);
 if(v.lengthSq()>1e-12)v.setLength(angle);else v.set(0,0,0);
 let flex=v.dot(across),deviation=v.dot(normal);
 const ratio=Math.hypot(flex/lim.wristFlex,deviation/lim.wristDeviation);
 if(ratio>1){flex/=ratio;deviation/=ratio}
 const axis=across.clone().multiplyScalar(flex).addScaledVector(normal,deviation),len=axis.length();
 const result=len>1e-8?new Q().setFromAxisAngle(axis.divideScalar(len),len):new Q();
 return neutral.clone().multiply(result).multiply(new Q().setFromAxisAngle(forward,clamp(twist,-lim.wristTwist,lim.wristTwist))).normalize();
}
function bindRotation(P,b){const q=new Q();P.rest.get(b).decompose(new V(),q,new V());return q}
function handCollision(wrist,end,obstacles,H,clearance,contact){
 let penalty=0;const r=H*.019*clearance;
 for(const o of obstacles){
  if(o.arm){const gap=segmentDistance(wrist,end,o.a,o.b)-o.r-r;if(gap<0)penalty+=(gap/H)**2;continue}
  if(!o.strict)continue;
  for(const t of [0,.333,.667,1]){const gap=ellipsoidGap(wrist.clone().lerp(end,t),o,r);if(gap<0)penalty+=(gap/H)**2}
 }
 if(contact){const gap=end.clone().sub(contact.point).dot(contact.normal);if(gap< -r)penalty+=((gap+r)/H)**2}
 return penalty;
}
export const RANNI_ARM_DEFAULTS={on:true,amount:.85,speed:.55,reactivity:.42,floppiness:.35,coordination:.70,expressiveness:1,clearance:1,hold:4.6,mode:'independent',poseL:'auto',poseR:'auto'};
export function ranniArmSettings(v){const d=RANNI_ARM_DEFAULTS;return {on:typeof v?.on==='boolean'?v.on:d.on,amount:clamp(Number.isFinite(v?.amount)?v.amount:d.amount,0,1),speed:clamp(Number.isFinite(v?.speed)?v.speed:d.speed,.15,2),reactivity:clamp(Number.isFinite(v?.reactivity)?v.reactivity:d.reactivity,0,1),floppiness:clamp(Number.isFinite(v?.floppiness)?v.floppiness:d.floppiness,0,1),coordination:clamp(Number.isFinite(v?.coordination)?v.coordination:d.coordination,0,1),expressiveness:clamp(Number.isFinite(v?.expressiveness)?v.expressiveness:d.expressiveness,0,1.5),clearance:clamp(Number.isFinite(v?.clearance)?v.clearance:d.clearance,.6,2),hold:clamp(Number.isFinite(v?.hold)?v.hold:d.hold,2.5,10),mode:['adaptive','independent','animation'].includes(v?.mode)?v.mode:d.mode,poseL:['auto','animation',...Object.keys(ARM_POSES)].includes(v?.poseL)?v.poseL:'auto',poseR:['auto','animation',...Object.keys(ARM_POSES)].includes(v?.poseR)?v.poseR:'auto'}}
export function pointSegment(p,a,b){
 const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,dx=p.x-a.x,dy=p.y-a.y,dz=p.z-a.z;
 const t=clamp((dx*x+dy*y+dz*z)/Math.max(x*x+y*y+z*z,1e-12),0,1);return Math.hypot(dx-x*t,dy-y*t,dz-z*t);
}
// Exact two-bone reach with a pole vector; never stretches the limb.
export function solveArm(a,target,l1,l2,pole){
 const axis=target.clone().sub(a);
 if(axis.lengthSq()<1e-12)axis.copy(pole);
 const reach=angle=>Math.sqrt(l1*l1+l2*l2+2*l1*l2*Math.cos(angle));
 const d=clamp(axis.length(),Math.max(Math.abs(l1-l2)+1e-5,reach(ARM_JOINT_LIMITS.elbowMax)),reach(ARM_JOINT_LIMITS.elbowMin));axis.normalize();
 const along=(l1*l1+d*d-l2*l2)/(2*d),height=Math.sqrt(Math.max(0,l1*l1-along*along));
 const perp=pole.clone().addScaledVector(axis,-pole.dot(axis));
 if(perp.lengthSq()<1e-8){perp.set(0,0,1).addScaledVector(axis,-axis.z);if(perp.lengthSq()<1e-8)perp.set(0,1,0).addScaledVector(axis,-axis.y)}
 perp.normalize();
 return [a.clone(),a.clone().addScaledVector(axis,along).addScaledVector(perp,height),a.clone().addScaledVector(axis,d)];
}
// Two-stage direction filter in chest space. Bounded rotation prevents
// candidate changes (or sudden primary arm motion) snapping either joint.
export function dampArmDirection(current,goal,target,dt,speed){
 const a=1-Math.exp(-dt*(2.0+speed*2.3));
 const b=1-Math.exp(-dt*(2.5+speed*3.1));
 if(!current.lengthSq()||!target.lengthSq())return current.copy(goal).normalize();
 // Spherical interpolation stays on the unit sphere, including opposite directions.
 const soften=(from,to,f,maxAngle=Infinity)=>{
  const angle=from.angleTo(to);
  if(angle<1e-7)return from;
  const q=new Q().identity().slerp(new Q().setFromUnitVectors(from,to),Math.min(f,maxAngle/angle));
  return from.applyQuaternion(q).normalize();
 };
 soften(target,goal,a);
 return soften(current,target,b,dt*(.75+speed*1.05));
}
// Bounded underdamped angular follow-through; collision checks use its actual result.
export function floppyArmDirection(dir,goal,velocity,dt,amount){
 if(amount<=0||dt<=0){velocity.set(0,0,0);return dir}
 const h=Math.min(dt,.1),k=18-8*amount,c=8-5*amount,steps=Math.max(1,Math.ceil(h/(1/120)));
 for(let i=0;i<steps;i++){
  const error=goal.clone().sub(dir).projectOnPlane(dir);
  velocity.addScaledVector(error,k*h/steps).multiplyScalar(Math.exp(-c*h/steps));
  velocity.projectOnPlane(dir);if(velocity.length()>1.8)velocity.setLength(1.8);
  dir.addScaledVector(velocity,h/steps).normalize();
 }
 return dir;
}
function collision(chain,obstacles,H,clearance,contact=null){
 const arms=armCollision(chain,obstacles.filter(o=>o.arm),H,clearance);
 let {penalty,closest}=arms;
 obstacles=obstacles.filter(o=>!o.arm);
 for(let j=0;j<2;j++)for(let i=0;i<=5;i++){
  // Both lower shoulders are attached to the torso; don't count the joint itself.
  const t=j===0?.27+.73*i/5:i/5,p=chain[j].clone().lerp(chain[j+1],t);
  for(const o of obstacles){
   if(o.body&&j===0&&i<2)continue;
   let gap=o.strict?ellipsoidGap(p,o,H*.021*clearance):pointSegment(p,o.a,o.b)-(o.r+H*.021*clearance);
   // The broad torso/hip capsules are only conservative proxies. On the
   // chosen contact patch, use its actual measured surface plane for the
   // distal forearm. The hand must remain outside this plane; all other
   // obstacles (especially the primary arms) remain hard constraints.
   if(contact&&j===1&&i>=2&&o.body&&!o.strict&&o.kind!=='head'&&p.distanceTo(contact.point)<H*.145){
    const signed=p.clone().sub(contact.point).dot(contact.normal)-H*.012*clearance;
    gap=Math.max(gap,signed);
   }
   closest=Math.min(closest,gap);if(gap<0)penalty+=gap*gap/(H*H);
  }
 }
 const handDir=chain[2].clone().sub(chain[1]).normalize();
 for(const t of [0,.025,.05]){const p=chain[2].clone().addScaledVector(handDir,H*t);for(const o of obstacles)if(o.strict){const gap=ellipsoidGap(p,o,H*.019*clearance);closest=Math.min(closest,gap);if(gap<0)penalty+=gap*gap/(H*H)}}
 return {penalty,closest};
}
const pos=b=>b.getWorldPosition(new V());
function around(oldPivot,newPivot,delta){
 return new M().makeTranslation(newPivot.x,newPivot.y,newPivot.z).multiply(new M().makeRotationFromQuaternion(delta)).multiply(new M().makeTranslation(-oldPivot.x,-oldPivot.y,-oldPivot.z));
}
// Transport the last local bone orientation along the smoothed limb
// direction, then ease only the axial twist toward the new authored pose.
// This avoids a quaternion flip while keeping both bone endpoints exact.
function segmentTransform(b,oldPivot,newPivot,oldDir,newDir,previousDir,state,key,rot,inv,dt,speed){
 const original=b.getWorldQuaternion(new Q()),oldLocal=oldDir.clone().normalize().applyQuaternion(inv),
   targetLocal=newDir.clone().normalize().applyQuaternion(inv);
 const goal=new Q().setFromUnitVectors(oldLocal,targetLocal).multiply(original.clone().premultiply(inv));
 let q=state[key];
 if(!q)q=goal.clone();
 else{
  q.premultiply(new Q().setFromUnitVectors(previousDir,targetLocal));
  const rel=goal.clone().multiply(q.clone().invert()).normalize();
  let angle=2*Math.atan2(rel.x*targetLocal.x+rel.y*targetLocal.y+rel.z*targetLocal.z,rel.w);
  angle=Math.atan2(Math.sin(angle),Math.cos(angle));
  const step=clamp(angle*(1-Math.exp(-dt*4)), -dt*(1+speed),dt*(1+speed));
  q.premultiply(new Q().setFromAxisAngle(targetLocal,step)).normalize();
 }
 state[key]=q;
 return around(oldPivot,newPivot,q.clone().premultiply(rot).multiply(original.invert()));
}
export class RanniArms{
 constructor(P){
  this.P=P;this.model=P?.model;this.ok=false;this.stored=[];this.time=0;this.lastHip=null;this.velocity=new V();this.previous={};this.clearance={L:0,R:0};this.intents={};this.authorship={L:0,R:0};this.poseNames={L:'relaxed',R:'relaxed'};this.clipCache=new WeakMap();this.boneSides=new Map();this.learner={L:new ArmLearner(),R:new ArmLearner()};this.primaryHistory=null;this.motionContext=null;
  if(!P?.ranni||!P.ok)return;
  const find=k=>P.bones.find(b=>b.name===P.found[k]);
  this.chest=find('chest');this.hip=find('hips');this.head=find('head');
  this.chains={};
  for(const side of ['L','R']){
   const lower=['shoulder2_','elbow2_','wrist2_'].map(k=>find(k+side)),upper=['shoulder_','elbow_','wrist_'].map(k=>find(k+side));
   if([...lower,...upper].some(x=>!x))return;
   this.chains[side]={lower,upper};
  }
  if(!this.chest||!this.hip||!this.head)return;
  this.bones=P.bones.filter(b=>/^(upperArm|forearm|hand)2_[LR]$/.test(P.assign.get(b)?.name||''));
  for(const b of this.bones){const side=P.assign.get(b).name.at(-1);this.boneSides.set(b.uuid,side);this.boneSides.set(b.name,side)}
  this.legs={};for(const side of ['L','R'])this.legs[side]=['hip_','knee_','ankle_'].map(k=>find(k+side));
  this.boneDepth=new Map(this.bones.map(b=>{let n=0;for(let p=b.parent;p;p=p.parent)n++;return [b,n]}));
  this.bones.sort((a,b)=>this.boneDepth.get(a)-this.boneDepth.get(b));
  this.torsoBands=measureTorso(P);this.contactAnchors=calibrateHandContacts(P);this.contacts=[];this.handDirs={};this.fingerTips={};this.anatomy={};
  for(const side of ['L','R']){
   const [shoulder,elbow,wrist]=this.chains[side].lower;
   const handBones=this.bones.filter(b=>P.assign.get(b)?.name==='hand2_'+side);
   const tip=handBones.find(b=>/middle.*03/i.test(b.userData?.name||b.name));
   const point=b=>new V().setFromMatrixPosition(P.rest.get(b));
   const origin=point(wrist),u=point(elbow).sub(point(shoulder)).normalize(),f=origin.clone().sub(point(elbow)).normalize();
   const wristQ=bindRotation(P,wrist),upperQ=bindRotation(P,shoulder),foreQ=bindRotation(P,elbow);
   const handEnd=tip?point(tip):P.J?.['handEnd2_'+side]?.clone()||origin.clone().addScaledVector(f,P.H*.055);
   if(tip)this.fingerTips[side]=tip;
   const hand=handEnd.sub(origin),length=Math.max(P.H*.025,hand.length());
   const index=handBones.find(b=>/index.*01/i.test(b.userData?.name||b.name)),pinky=handBones.find(b=>/pinky.*01/i.test(b.userData?.name||b.name));
   const lateral=index&&pinky?point(index).sub(point(pinky)):P.basis.fwd.clone();
   const forward=(hand.lengthSq()>1e-8?hand.normalize():f.clone()).applyQuaternion(wristQ.clone().invert());
   const axes=localHandAxes(forward,lateral.applyQuaternion(wristQ.clone().invert()));
   this.handDirs[side]=axes.forward;
   const fallback=P.basis.fwd.clone(),[uf,ff]=limbFrames(u,f,fallback);
   this.anatomy[side]={axes,length,upper:uf.invert().multiply(upperQ),fore:ff.invert().multiply(foreQ),hand:foreQ.clone().invert().multiply(wristQ),fallback};
  }
  this.fingerState=new WeakMap();
  this.restChest=new Q();P.rest.get(this.chest).decompose(new V(),this.restChest,new V());this.restChest.invert();
  this.ok=this.bones.length>0;
 }
 restore(){
  for(const t of this.stored)if(t.b.position.equals(t.afterP)&&t.b.quaternion.equals(t.afterQ)&&t.b.scale.equals(t.afterS)){
   t.b.position.copy(t.p);t.b.quaternion.copy(t.q);t.b.scale.copy(t.s);t.b.updateMatrix();
  }
  if(this.stored.length)this.model.updateMatrixWorld(true);
  this.stored=[];
 }
 reset(){this.restore();this.previous={};this.intents={};this.fingerState=new WeakMap();this.authorship={L:0,R:0};this.lastHip=null;this.velocity.set(0,0,0);this.primaryHistory=null;this.motionContext=null;this.learner={L:new ArmLearner(),R:new ArmLearner()}}
 coverage(clip){if(!clip)return {L:0,R:0};if(!this.clipCache.has(clip))this.clipCache.set(clip,clipArmCoverage(clip,this.boneSides));return this.clipCache.get(clip)}
 step(dt,config,context={}){
  if(!this.ok)return;
  this.restore();this.contacts=[];
  const cfg=ranniArmSettings(config);
  if((!cfg.on||cfg.amount<=.001||cfg.mode==='animation')&&!Object.keys(this.previous).length)return;
  const P=this.P,H=P.H*this.model.matrixWorld.getMaxScaleOnAxis(),d=clamp(dt||0,0,.1);
  this.time+=d*(.65+cfg.speed*.65);
  this.model.updateMatrixWorld(true);
  const hip=pos(this.hip),chest=pos(this.chest),head=pos(this.head);
  if(this.lastHip&&d>0){
   const v=hip.clone().sub(this.lastHip).divideScalar(d);if(v.length()>.9*H)v.setLength(.9*H);
   this.velocity.lerp(v,1-Math.exp(-d*8));
  }
  this.lastHip=hip.clone();
  const rot=this.chest.getWorldQuaternion(new Q()).multiply(this.restChest),inv=rot.clone().invert();
  const up=P.basis.up.clone().applyQuaternion(rot).normalize(),left=P.basis.left.clone().applyQuaternion(rot).normalize(),front=P.basis.fwd.clone().applyQuaternion(rot).normalize();
  const body=[{a:hip,b:chest,r:H*.067,body:true,kind:'torso'},{a:chest,b:head,r:H*.053,body:true,kind:'torso'},{a:head,b:head,r:H*.065,body:true,kind:'head'},...torsoObstacles(this.torsoBands,hip,chest,up,left,front,this.model.matrixWorld.getMaxScaleOnAxis())];
  for(const side of ['L','R']){const leg=this.legs[side];if(leg.every(Boolean)){const [a,b,c]=leg.map(pos);body.push({a,b,r:H*.048,body:true},{a:b,b:c,r:H*.034,body:true})}}
  const current={},primary={};
  for(const side of ['L','R']){current[side]=this.chains[side].lower.map(pos);primary[side]=this.chains[side].upper.map(pos)}
  const clip=String(context.name||'');
   const previousPrimary=clip===this.motionContext&&dt>0&&dt<=.12?this.primaryHistory:null;
   const history=previousPrimary&&['L','R'].every(s=>primary[s].every((p,i)=>p.distanceTo(previousPrimary[s][i])<.18*H))?previousPrimary:null;
   const predicted=['L','R'].flatMap(s=>armCapsules(predictChain(primary[s],history?.[s],dt,.12,H),H));
   this.primaryHistory=primary;this.motionContext=clip;
   const final={},transforms=new Map(),contacts={};
  for(const side of ['L','R']){
   const sign=side==='L'?1:-1,out=left.clone().multiplyScalar(sign),a=current[side][0],old=current[side],main=primary[side],
     l1=a.distanceTo(old[1]),l2=old[1].distanceTo(old[2]);
   if(l1<H*.015||l2<H*.015){final[side]=old;continue}
   const obstacles=body.slice(),otherCapsules=[];
   for(const s of ['L','R']){
    const u=primary[s];
    obstacles.push(...armCapsules(u,H));
    if(s!==side){
     const oldOther=this.previous[s],aOther=current[s][0],eOther=oldOther?aOther.clone().addScaledVector(oldOther.u.clone().applyQuaternion(rot),aOther.distanceTo(current[s][1])):null;
     const q=final[s]||(eOther?[aOther,eOther,eOther.clone().addScaledVector(oldOther.f.clone().applyQuaternion(rot),current[s][1].distanceTo(current[s][2]))]:current[s].slice());
     if(q.length===3&&oldOther?.wrist){const other=this.anatomy[s];q.push(q[2].clone().addScaledVector(other.axes.forward.clone().applyQuaternion(oldOther.wrist).applyQuaternion(rot),other.length*this.model.matrixWorld.getMaxScaleOnAxis()))}
     otherCapsules.push(...armCapsules(q,H,true));obstacles.push(...otherCapsules);
    }
   }
   const armObstacles=obstacles.filter(o=>o.arm);
    const midObstacles=history?['L','R'].flatMap(s=>armCapsules(primary[s].map((p,i)=>p.clone().lerp(history[s][i],.5)),H)).concat(otherCapsules):armObstacles;
    const t=this.time+(side==='L'?0:2.17),gesture=main[2].clone().sub(main[0]),speed=this.velocity.dot(front)/H;
   const energy=Math.min(1,this.velocity.length()/Math.max(H,.001)*2+(context.activity||0));
   const choice=cfg['pose'+side],auth=context.authored?.[side]??0;
   this.authorship[side]+=(auth-this.authorship[side])*(1-Math.exp(-d*3.2));
   const key=armContext(primary,a,out,up,front,H,clip),learner=this.learner[side];
   const intent=this.intents[side]=nextIntent(this.intents[side],this.time,side,choice,cfg.hold,energy,clip,n=>learner.cost(key,'pose:'+n),cfg.coordination);
   const p=proceduralGesture(sampleIntent(intent,this.time),intent,this.time,side,energy,cfg.expressiveness);
   const follow=!cfg.on||cfg.mode==='animation'||choice==='animation'||cfg.amount<=.001;
   const weight=follow?0:cfg.amount*(cfg.mode==='adaptive'&&choice==='auto'?1-.72*this.authorship[side]:1);
   this.poseNames[side]=follow?'animation':intent.name;
   const aim=a.clone().addScaledVector(out,H*(p.w[0]+.006*Math.sin(t*1.13)))
     .addScaledVector(up,H*(p.w[1]+.006*Math.sin(t*.68+1.7)-cfg.reactivity*.026*clamp(gesture.dot(up)/H,-1,1)))
     .addScaledVector(front,H*(p.w[2]+.007*Math.sin(t*.91+1.1)-cfg.reactivity*.067*clamp(gesture.dot(front)/H+speed,-1,1)));
   const contact=weight>0&&p.contact?handContactTarget(this.contactAnchors[side]?.[p.contact],rot,up,H):null;
   const contactMix=contact?(p.contactMix??1):0;
   if(contact){aim.lerp(contact.wrist,contactMix);contacts[side]={...contact,kind:p.contact,weight:weight*contactMix}}
   const desired=old[2].clone().lerp(aim,weight);
   const oldAxis=old[2].clone().sub(a).normalize();
   const basePole=old[1].clone().sub(a).projectOnPlane(oldAxis);
   if(basePole.lengthSq()<1e-9)basePole.copy(out);basePole.normalize();
   let best=null,bestScore=Infinity,bestId=0,id=-1,escape=null,escapePenalty=Infinity,selectedLoss=0;
   const prev=this.previous[side];
   if(follow&&!prev){final[side]=old;continue}
   // Authored lower chains can be used exactly when requested. In the
   // active layer, vary both wrist and elbow pole to route around obstacles.
   const contactOptions=[[0,0,0,0],[0,0,0,.9],[0,0,0,-.9],[0,0,0,1.6],[0,0,0,-1.6],[.014,0,.018,.8],[.014,0,-.012,-.8],[.026,-.015,.015,0],[.05,-.035,.025,.45],[.10,-.14,-.08,-1.3],[.06,-.18,.08,1.3]];
   if(follow)best=old;
   else for(const [x,y,z,pf] of (contact&&contactMix>.3?contactOptions:[[0,0,0,0],[.035,0,0,0],[.075,-.025,.04,0],[.055,-.04,-.04,0],[.1,.035,-.03,0],[.03,-.06,.08,0],[.09,-.07,.06,0],[.105,-.015,-.09,0],[.04,-.08,-.09,0],[.12,-.08,.03,0],[.055,.03,.1,0],[.02,-.035,.06,.6],[.045,.015,-.025,-.65],[.07,-.08,-.03,.75],[.10,-.14,-.08,-1.3],[.05,-.19,.01,1.3],[.08,.025,.12,1.5],[.14,-.09,-.12,-1.5]])){
    id++;const goal=desired.clone().addScaledVector(out,H*x).addScaledVector(up,H*y).addScaledVector(front,H*z);
    const pole=basePole.clone().lerp(out.clone().multiplyScalar(p.pole[0]).addScaledVector(front,p.pole[2]+pf).addScaledVector(up,p.pole[1]).normalize(),weight).normalize();
    if(pole.lengthSq()<.01)pole.copy(out);
    const chain=solveArm(a,goal,l1,l2,pole),c=collision(chain,obstacles,H,cfg.clearance,contact);
    const forecast=armCollision(chain,predicted,H,cfg.clearance);
     if(c.penalty<escapePenalty){escapePenalty=c.penalty;escape=chain}
     const travel=prev?chain[2].clone().sub(a).applyQuaternion(inv).distanceToSquared(prev.u.clone().multiplyScalar(l1).addScaledVector(prev.f,l2))/(H*H):0;
    // Look ahead through a short eased transition, penalizing routes that
    // cross a primary arm even when the final target itself is clear.
    let path=0;
    if(prev){
     const u=chain[1].clone().sub(a).normalize(),f=chain[2].clone().sub(chain[1]).normalize(),pu=prev.u.clone().applyQuaternion(rot),pf=prev.f.clone().applyQuaternion(rot);
     for(const mix of [.3,.65]){
      const e=a.clone().addScaledVector(pu.clone().lerp(u,mix).normalize(),l1);
      const w=e.clone().addScaledVector(pf.clone().lerp(f,mix).normalize(),l2);
      path+=collision([a,e,w],obstacles,H,cfg.clearance,contact).penalty;
       path+=armCollision([a,e,w],predicted,H,cfg.clearance).penalty*.6;
     }
    }
    const loss=Math.min(1,c.penalty*180+forecast.penalty*80+path*65);
     const action=intent.name+':'+(contact&&contactMix>.3?'contact:':'free:')+id;
     const learned=learner.cost(key,action);
     learner.learn(key,action,loss);
     const score=(c.penalty>1e-9?2:0)+c.penalty*1400+forecast.penalty*340+path*420+learned*.10+chain[2].distanceToSquared(desired)/(H*H)*(contact?9:1)+travel*.28+(prev&&id!==prev.id?.006:0);
    if(score<bestScore){best=chain;bestScore=score;bestId=id;selectedLoss=loss}
   }
   if(!follow&&escapePenalty>1e-8){
    // Fallback search is only used in crowded configurations; favor clearance
    // before returning to gesture, not extra work on every frame.
    for(const [x,y,z] of [[.19,-.13,-.10],[.19,.04,-.07],[.12,.12,.10],[.18,-.22,.02],[.25,-.06,.04],[.11,-.18,-.17]]){
     const goal=a.clone().addScaledVector(out,H*x).addScaledVector(up,H*y).addScaledVector(front,H*z);
     const chain=solveArm(a,goal,l1,l2,out.clone().addScaledVector(front,.3)),c=collision(chain,obstacles,H,cfg.clearance,contact);
     if(c.penalty<escapePenalty){escape=chain;escapePenalty=c.penalty}
     const future=armCollision(chain,predicted,H,cfg.clearance);
     const score=(c.penalty>1e-9?2:0)+c.penalty*1400+future.penalty*340+.18;
     if(score<bestScore){best=chain;bestScore=score;bestId=90;selectedLoss=Math.min(1,c.penalty*180+future.penalty*80)}
    }
   }
   if(!best){final[side]=old;continue}
   const gu=best[1].clone().sub(best[0]).applyQuaternion(inv).normalize();
   const gf=best[2].clone().sub(best[1]).applyQuaternion(inv).normalize();
   let state=prev;
   if(!state){
    const u=old[1].clone().sub(old[0]).applyQuaternion(inv).normalize();
    const f=old[2].clone().sub(old[1]).applyQuaternion(inv).normalize();
    state={u,f,tu:u.clone(),tf:f.clone(),id:bestId};
   }
   state.id=bestId;
   const anatomy=this.anatomy[side];
   if(!follow&&!prev)state.f.copy(limitElbowDirection(state.u,state.f,state.u,state.f,Math.PI,anatomy.fallback));
   const beforeU=state.u.clone(),beforeF=state.f.clone();
   const bound=(u,f)=>follow?f:limitElbowDirection(u,f,beforeU,beforeF,d*(2+cfg.speed),anatomy.fallback);
   if(!follow&&cfg.floppiness>0){
    state.vu??=new V();state.vf??=new V();
    const strength=cfg.floppiness;
    // Blend conventional pursuit with spring lag and follow-through in all axes.
    const u=state.u.clone(),f=state.f.clone();
    dampArmDirection(state.u,gu,state.tu,d,cfg.speed);
    dampArmDirection(state.f,gf,state.tf,d,cfg.speed);
    state.u.lerp(floppyArmDirection(u,gu,state.vu,d,strength),strength).normalize();
    state.f.lerp(floppyArmDirection(f,gf,state.vf,d,strength),strength).normalize();
   }else{
    state.vu?.set(0,0,0);state.vf?.set(0,0,0);
    dampArmDirection(state.u,gu,state.tu,d,cfg.speed);
    dampArmDirection(state.f,gf,state.tf,d,cfg.speed);
   }
   const fromDirections=(u,f)=>{const e=a.clone().addScaledVector(u.clone().applyQuaternion(rot),l1);return [a.clone(),e,e.clone().addScaledVector(f.clone().applyQuaternion(rot),l2)]};
   state.f.copy(bound(state.u,state.f));
   best=fromDirections(state.u,state.f);
   // A smooth interpolant can still cross a body obstacle. Do not advance
   // an autonomous chain into a deeper intersection along that transition.
   if(!follow){
    const strict=obstacles.filter(o=>o.strict||o.arm),before=fromDirections(beforeU,beforeF),prior=collision(before,strict,H,cfg.clearance),after=collision(best,strict,H,cfg.clearance);
    const safe=c=>routeIsSafer(before,c,armObstacles,H,cfg.clearance,midObstacles)&&collision(c,strict,H,cfg.clearance).penalty<=prior.penalty+1e-8;
    if(after.penalty>prior.penalty+1e-8||!safe(best)){
     const nextU=state.u.clone(),nextF=state.f.clone();let chosen=false;
     for(const mix of [.5,.25,.125]){state.u.copy(beforeU).lerp(nextU,mix).normalize();state.f.copy(beforeF).lerp(nextF,mix).normalize();state.f.copy(bound(state.u,state.f));const c=fromDirections(state.u,state.f);if(safe(c)){best=c;chosen=true;break}}
     if(!chosen){state.u.copy(beforeU);state.f.copy(beforeF);best=before;state.vu?.set(0,0,0);state.vf?.set(0,0,0)}
      // A moving primary arm can leave the last valid pose obstructed.
      // Prefer a faster outward recovery only if the actual route improves.
      if(prior.penalty>1e-9&&escape){
       const eu=escape[1].clone().sub(a).applyQuaternion(inv).normalize(),ef=escape[2].clone().sub(escape[1]).applyQuaternion(inv).normalize();
       for(const m of [.25,.12]){
        const u=beforeU.clone().lerp(eu,m).normalize(),f=bound(u,beforeF.clone().lerp(ef,m).normalize()),c=fromDirections(u,f);
        if(safe(c)&&collision(c,strict,H,cfg.clearance).penalty<collision(best,strict,H,cfg.clearance).penalty-1e-9){state.u.copy(u);state.f.copy(f);best=c;break}
       }
      }
    }
   }
   state.release=follow?(state.release||0)+d:0;
   if(follow&&state.release>1.8&&state.u.angleTo(gu)<.035&&state.f.angleTo(gf)<.035){
     delete this.previous[side];final[side]=old;continue;
   }
   this.previous[side]=state;
   const resolved=collision(best,obstacles,H,cfg.clearance,contact);
    this.clearance[side]=resolved.closest;
    if(!follow)learner.learn(key,'pose:'+intent.name,Math.min(1,selectedLoss+resolved.penalty*200));
   final[side]=best;
   const [shoulder,elbow,wrist]=this.chains[side].lower;
   const wq=wrist.getWorldQuaternion(new Q());
   let t1,t2,neutral,desiredQ;
   if(follow){
    t1=segmentTransform(shoulder,old[0],best[0],old[1].clone().sub(old[0]),best[1].clone().sub(best[0]),beforeU,state,'upperQ',rot,inv,d,cfg.speed);
    t2=segmentTransform(elbow,old[1],best[1],old[2].clone().sub(old[1]),best[2].clone().sub(best[1]),beforeF,state,'foreQ',rot,inv,d,cfg.speed);
    desiredQ=new Q().setFromRotationMatrix(new M().extractRotation(t2)).multiply(wq.clone()).premultiply(inv);
   }else{
    // Both bone orientations share the elbow hinge plane; its sign is
    // transported from the previous frame, rather than swapping at extension.
    const [uf,ff]=limbFrames(state.u,state.f,anatomy.fallback);
    const {axes}=anatomy,rollTarget=clamp(sign*(p.palmRoll||0)*weight,-ARM_JOINT_LIMITS.forearmRoll,ARM_JOINT_LIMITS.forearmRoll);
    state.roll=(state.roll||0)+clamp(rollTarget-(state.roll||0),-d*1.5,d*1.5);
    state.upperQ=uf.multiply(anatomy.upper).normalize();
    state.foreQ=ff.multiply(anatomy.fore).premultiply(new Q().setFromAxisAngle(state.f,state.roll)).normalize();
    t1=around(old[0],best[0],state.upperQ.clone().premultiply(rot).multiply(shoulder.getWorldQuaternion(new Q()).invert()));
    t2=around(old[1],best[1],state.foreQ.clone().premultiply(rot).multiply(elbow.getWorldQuaternion(new Q()).invert()));
    neutral=state.foreQ.clone().multiply(anatomy.hand);
    // Calibrate zero flexion to the forearm direction even if the source
    // bind pose has a slightly bent hand.
    neutral.premultiply(new Q().setFromUnitVectors(axes.forward.clone().applyQuaternion(neutral),state.f));
    desiredQ=neutral.clone().multiply(new Q().setFromAxisAngle(axes.across,sign*p.wrist*weight)).multiply(new Q().setFromAxisAngle(axes.normal,(p.wristSide||0)*weight));
    if(contact){
     const dir=axes.forward.clone().applyQuaternion(desiredQ),tangent=contact.tangent.clone().applyQuaternion(inv);
     desiredQ.slerp(new Q().setFromUnitVectors(dir,tangent).multiply(desiredQ.clone()),Math.min(1,weight*contactMix));
    }
    desiredQ=limitWristRotation(desiredQ,neutral,axes);
   }
   if(!state.wrist)state.wrist=wq.clone().premultiply(inv);
   if(!state.wristGoal)state.wristGoal=state.wrist.clone();
   state.wristGoal.slerp(desiredQ,1-Math.exp(-d*(3+cfg.speed*2)));
   state.wrist.rotateTowards(state.wristGoal,d*(1.2+cfg.speed*1.5));
   if(neutral){
    const axes=anatomy.axes;
    state.wristGoal.copy(limitWristRotation(state.wristGoal,neutral,axes));
    state.wrist.copy(limitWristRotation(state.wrist,neutral,axes));
    const endpoint=q=>best[2].clone().addScaledVector(axes.forward.clone().applyQuaternion(q).applyQuaternion(rot),anatomy.length*this.model.matrixWorld.getMaxScaleOnAxis());
    const loss=q=>handCollision(best[2],endpoint(q),obstacles,H,cfg.clearance,contact);
    // The actual articulated hand, not only a straight forearm proxy,
    // is tested against other arms and the measured torso envelope.
    let candidate=state.wrist.clone(),penalty=loss(candidate);
    if(penalty>1e-9)for(const mix of [.25,.5,.75,1]){
     const q=state.wrist.clone().slerp(neutral,mix),cost=loss(q);
     if(cost<penalty-1e-9){candidate=q;penalty=cost}
    }
    state.wrist.copy(candidate);final[side]=[...best,endpoint(candidate)];
   }
   const finalQ=state.wrist.clone().premultiply(rot),delta=finalQ.multiply(wq.invert());
   const t3=around(old[2],best[2],delta);
   transforms.set('upperArm2_'+side,t1);transforms.set('forearm2_'+side,t2);transforms.set('hand2_'+side,t3);
  }
  const targets=[];
  for(const b of this.bones){const transform=transforms.get(P.assign.get(b).name);if(transform)targets.push({b,world:new M().multiplyMatrices(transform,b.matrixWorld),p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()})}
  for(const t of targets){
   const {b,world}=t;b.parent.updateWorldMatrix(true,false);
   b.matrix.multiplyMatrices(new M().copy(b.parent.matrixWorld).invert(),world);
   b.matrix.decompose(b.position,b.quaternion,b.scale);b.updateMatrix();b.matrixWorld.copy(world);
   t.afterP=b.position.clone();t.afterQ=b.quaternion.clone();t.afterS=b.scale.clone();
  }
  for(const t of targets){
   const b=t.b;if(!/^def[f_]?(?:f[_-]?)?(?:index|middle|ring|pinky|thumb)/i.test(b.userData?.name||b.name))continue;
   let q=this.fingerState.get(b);if(!q){q=b.quaternion.clone();this.fingerState.set(b,q)}
   q.rotateTowards(b.quaternion,d*(2.5+cfg.speed*1.5));b.quaternion.copy(q);b.updateMatrix();t.afterQ.copy(q);
  }
  this.stored=targets;this.model.updateMatrixWorld(true);
  for(const side of ['L','R']){
   const c=contacts[side],tip=this.fingerTips[side];if(!c||!tip)continue;
   const wrist=pos(this.chains[side].lower[2]),palm=wrist.lerp(pos(tip),.5),gap=palm.clone().sub(c.point);
   // Only contact in front of the surface, with the palm in range;
   // proximity alone must not indent a body part behind an arm.
   const lateral=gap.clone().projectOnPlane(c.normal).length(),height=gap.dot(c.normal);
   const pressure=height< -H*.012?0:c.weight*clamp(1-lateral/(H*.042),0,1)*clamp(1-Math.max(0,height-H*.009)/(H*.039),0,1);
   this.contacts.push({side,kind:c.kind,point:c.point.clone(),normal:c.normal.clone(),pressure,hand:palm});
  }
 }
}
