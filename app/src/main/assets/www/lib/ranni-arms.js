// Independent secondary-arm layer for Ranni's actual lower deformation chains.
// Operates on the current pose, preserves limb lengths and never runs on Nano.
import * as THREE from 'three';
const V=THREE.Vector3,Q=THREE.Quaternion,M=THREE.Matrix4;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const RANNI_ARM_DEFAULTS={on:true,amount:.85,speed:.55,reactivity:.42,clearance:1};
export function ranniArmSettings(v){const d=RANNI_ARM_DEFAULTS;return {on:typeof v?.on==='boolean'?v.on:d.on,amount:clamp(Number.isFinite(v?.amount)?v.amount:d.amount,0,1),speed:clamp(Number.isFinite(v?.speed)?v.speed:d.speed,.15,2),reactivity:clamp(Number.isFinite(v?.reactivity)?v.reactivity:d.reactivity,0,1),clearance:clamp(Number.isFinite(v?.clearance)?v.clearance:d.clearance,.6,2)}}
export function pointSegment(p,a,b){
 const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,dx=p.x-a.x,dy=p.y-a.y,dz=p.z-a.z;
 const t=clamp((dx*x+dy*y+dz*z)/Math.max(x*x+y*y+z*z,1e-12),0,1);return Math.hypot(dx-x*t,dy-y*t,dz-z*t);
}
// Exact two-bone reach with a pole vector; never stretches the limb.
export function solveArm(a,target,l1,l2,pole){
 const axis=target.clone().sub(a);
 if(axis.lengthSq()<1e-12)axis.copy(pole);
 const d=clamp(axis.length(),Math.abs(l1-l2)+1e-5,(l1+l2)*.985);axis.normalize();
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
function collision(chain,obstacles,H,clearance){
 let penalty=0,closest=Infinity;
 for(let j=0;j<2;j++)for(let i=0;i<=5;i++){
  // Both lower shoulders are attached to the torso; don't count the joint itself.
  const t=j===0?.27+.73*i/5:i/5,p=chain[j].clone().lerp(chain[j+1],t);
  for(const o of obstacles){
   if(o.body&&j===0&&i<2)continue;
   const gap=pointSegment(p,o.a,o.b)-(o.r+H*.021*clearance);
   closest=Math.min(closest,gap);if(gap<0)penalty+=gap*gap/(H*H);
  }
 }
 return {penalty,closest};
}
const pos=b=>b.getWorldPosition(new V());
function rotateAt(oldPivot,newPivot,from,to){
 const q=new Q().setFromUnitVectors(from.normalize(),to.normalize());
 return new M().makeTranslation(newPivot.x,newPivot.y,newPivot.z).multiply(new M().makeRotationFromQuaternion(q)).multiply(new M().makeTranslation(-oldPivot.x,-oldPivot.y,-oldPivot.z));
}
export class RanniArms{
 constructor(P){
  this.P=P;this.model=P?.model;this.ok=false;this.stored=[];this.time=0;this.lastHip=null;this.velocity=new V();this.previous={};this.clearance={L:0,R:0};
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
 reset(){this.restore();this.previous={};this.lastHip=null;this.velocity.set(0,0,0)}
 step(dt,config){
  if(!this.ok)return;
  this.restore();
  const cfg=ranniArmSettings(config);
  if(!cfg.on||cfg.amount<=.001)return;
  const P=this.P,H=P.H*this.model.matrixWorld.getMaxScaleOnAxis(),d=clamp(dt||0,0,.1);
  this.time+=d*cfg.speed;
  this.model.updateMatrixWorld(true);
  const hip=pos(this.hip),chest=pos(this.chest),head=pos(this.head);
  if(this.lastHip&&d>0){
   const v=hip.clone().sub(this.lastHip).divideScalar(d);if(v.length()>.9*H)v.setLength(.9*H);
   this.velocity.lerp(v,1-Math.exp(-d*8));
  }
  this.lastHip=hip.clone();
  const rot=this.chest.getWorldQuaternion(new Q()).multiply(this.restChest),inv=rot.clone().invert();
  const up=P.basis.up.clone().applyQuaternion(rot).normalize(),left=P.basis.left.clone().applyQuaternion(rot).normalize(),front=P.basis.fwd.clone().applyQuaternion(rot).normalize();
  const body=[{a:hip,b:chest,r:H*.085,body:true},{a:chest,b:head,r:H*.063,body:true}];
  const current={},primary={};
  for(const side of ['L','R']){current[side]=this.chains[side].lower.map(pos);primary[side]=this.chains[side].upper.map(pos)}
  const final={},transforms=new Map();
  for(const side of ['L','R']){
   const sign=side==='L'?1:-1,out=left.clone().multiplyScalar(sign),a=current[side][0],old=current[side],main=primary[side],
     l1=a.distanceTo(old[1]),l2=old[1].distanceTo(old[2]);
   if(l1<H*.015||l2<H*.015){final[side]=old;continue}
   const obstacles=body.slice();
   for(const s of ['L','R']){
    const u=primary[s];
    obstacles.push({a:u[0],b:u[1],r:H*.029},{a:u[1],b:u[2],r:H*.026},
      {a:u[2],b:u[2].clone().addScaledVector(u[2].clone().sub(u[1]).normalize(),H*.055),r:H*.032});
    if(s!==side){
     const q=final[s]||current[s];obstacles.push({a:q[0],b:q[1],r:H*.025},{a:q[1],b:q[2],r:H*.025});
    }
   }
   const t=this.time+(side==='L'?0:2.17),gesture=main[2].clone().sub(main[0]),speed=this.velocity.dot(front)/H;
   // Independent idle micro-motions plus a lagged counterbalance to primary
   // arm reach, torso motion and heading. No animation clip is required.
   const aim=a.clone().addScaledVector(out,H*(.12+.035*Math.sin(t*1.13)))
     .addScaledVector(up,H*(-.15+.022*Math.sin(t*.68+1.7)-cfg.reactivity*.045*clamp(gesture.dot(up)/H,-1,1)))
     .addScaledVector(front,H*(.065+.035*Math.sin(t*.91+1.1)-cfg.reactivity*.095*clamp(gesture.dot(front)/H+speed,-1,1)));
   const desired=old[2].clone().lerp(aim,cfg.amount);
   let best=null,bestScore=Infinity,bestId=0,id=-1;
   const prev=this.previous[side];
   for(const [x,y,z] of [[0,0,0],[.05,0,0],[.09,-.025,.04],[.07,-.06,-.04],[.12,.035,-.03],[.03,-.07,.08],[.10,-.08,.06],[.13,-.015,-.09],[.04,-.10,-.10],[.15,-.10,.03],[.07,.03,.12]]){
    id++;const goal=desired.clone().addScaledVector(out,H*x).addScaledVector(up,H*y).addScaledVector(front,H*z);
    const pole=out.clone().addScaledVector(front,.45).addScaledVector(up,-.25);
    const chain=solveArm(a,goal,l1,l2,pole),c=collision(chain,obstacles,H,cfg.clearance);
    const travel=prev?chain[2].clone().sub(a).applyQuaternion(inv).distanceToSquared(prev.u.clone().multiplyScalar(l1).addScaledVector(prev.f,l2))/(H*H):0;
    // Look ahead through a short eased transition, penalizing routes that
    // cross a primary arm even when the final target itself is clear.
    let path=0;
    if(prev){
     const u=chain[1].clone().sub(a).normalize(),f=chain[2].clone().sub(chain[1]).normalize(),pu=prev.u.clone().applyQuaternion(rot),pf=prev.f.clone().applyQuaternion(rot);
     for(const mix of [.3,.65]){
      const e=a.clone().addScaledVector(pu.clone().lerp(u,mix).normalize(),l1);
      const w=e.clone().addScaledVector(pf.clone().lerp(f,mix).normalize(),l2);
      path+=collision([a,e,w],obstacles,H,cfg.clearance).penalty;
     }
    }
    const score=c.penalty*650+path*230+chain[2].distanceToSquared(desired)/(H*H)+travel*.28+(prev&&id!==prev.id?.006:0);
    if(score<bestScore){best=chain;bestScore=score;bestId=id}
   }
   if(!best){final[side]=old;continue}
   const gu=best[1].clone().sub(best[0]).applyQuaternion(inv).normalize();
   const gf=best[2].clone().sub(best[1]).applyQuaternion(inv).normalize();
   let state=prev;
   if(!state){
    const safe=collision(old,obstacles,H,cfg.clearance).penalty>collision(best,obstacles,H,cfg.clearance).penalty+1e-5;
    const u=safe?gu.clone():old[1].clone().sub(old[0]).applyQuaternion(inv).normalize();
    const f=safe?gf.clone():old[2].clone().sub(old[1]).applyQuaternion(inv).normalize();
    state={u,f,tu:u.clone(),tf:f.clone(),id:bestId};
   }
   state.id=bestId;
   dampArmDirection(state.u,gu,state.tu,d,cfg.speed);
   dampArmDirection(state.f,gf,state.tf,d,cfg.speed);
   const elbow=a.clone().addScaledVector(state.u.clone().applyQuaternion(rot),l1);
   best=[a.clone(),elbow,elbow.clone().addScaledVector(state.f.clone().applyQuaternion(rot),l2)];
   this.previous[side]=state;
   this.clearance[side]=collision(best,obstacles,H,cfg.clearance).closest;
   final[side]=best;
   const t1=rotateAt(old[0],best[0],old[1].clone().sub(old[0]),best[1].clone().sub(best[0]));
   const t2=rotateAt(old[1],best[1],old[2].clone().sub(old[1]),best[2].clone().sub(best[1]));
   const t3=new M().makeTranslation(best[2].x,best[2].y,best[2].z).multiply(new M().extractRotation(t2)).multiply(new M().makeTranslation(-old[2].x,-old[2].y,-old[2].z));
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
  this.stored=targets;this.model.updateMatrixWorld(true);
 }
}
