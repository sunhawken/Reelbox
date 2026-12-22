// Three-axis inertial secondary motion, using the animated joint's world
// position, not camera motion. Positive and negative movement share one solver.
import * as THREE from 'three';
const V=THREE.Vector3,M=THREE.Matrix4;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export const motionGain=(v)=>Number.isFinite(v)?clamp(v,0,2):1;
export class MotionFrame{
 constructor(model,poser,joint='hips'){
  this.node=model;
  const B=poser?.basis;
  this.local=[B?.left?.clone()||new V(1,0,0),B?.up?.clone()||new V(0,1,0),B?.fwd?.clone()||new V(0,0,1)];
  const bone=poser?.bones?.find(b=>b.name===poser.found?.[joint]),rest=bone&&poser?.rest?.get(bone);
  if(rest){this.node=bone;const inv=new M().copy(rest).invert();for(const axis of this.local)axis.transformDirection(inv)}
  this.axes=this.local.map(v=>v.clone());this.cross=new V();this.update();
 }
 update(){for(let i=0;i<3;i++)this.axes[i].copy(this.local[i]).transformDirection(this.node.matrixWorld);const [l,u,f]=this.axes;u.projectOnPlane(l).normalize();const sign=f.dot(this.cross.crossVectors(l,u))<0?-1:1;f.crossVectors(l,u).multiplyScalar(sign).normalize();return this}
 direction(dir,out){const i={left:0,right:0,up:1,down:1,forward:2,backward:2}[dir]??1;return out.copy(this.axes[i]).multiplyScalar(['right','down','backward'].includes(dir)?-1:1)}
 weight(v,cfg,out){const a=this.axes;return out.set(0,0,0).addScaledVector(a[0],v.dot(a[0])*motionGain(cfg.motionSide)).addScaledVector(a[1],v.dot(a[1])*motionGain(cfg.motionUp)).addScaledVector(a[2],v.dot(a[2])*motionGain(cfg.motionDepth))}
}
export function newMotionState(){return {x:new V(),v:new V(),p1:null,v1:null,acc:new V(),w:new V(),sampleV:new V(),sampleA:new V(),force:new V()}}
export function resetMotion(state){state.x.set(0,0,0);state.v.set(0,0,0);state.acc.set(0,0,0);state.w.set(0,0,0);state.p1=null;state.v1=null;}
export function spring3D(state,point,dt,height,frame,cfg,opts,out){
 if(!(dt>0)||!(height>0)||!Number.isFinite(point.x+point.y+point.z)){out.set(0,0,0);return out}
 if(dt>.35||(state.p1&&point.distanceTo(state.p1)>.28*height))resetMotion(state);
 dt=clamp(dt,1/240,.1);
 if(!state.p1){state.p1=point.clone();state.v1=new V()}
 else{
  const vel=state.sampleV.copy(point).sub(state.p1).divideScalar(dt);
  const accel=state.sampleA.copy(vel).sub(state.v1).divideScalar(dt).clampLength(0,60*height);
  state.p1.copy(point);state.v1.copy(vel);
  state.acc.lerp(accel,1-Math.exp(-42*dt));
 }
 frame.weight(state.acc,cfg,state.force);
 const omega=2*Math.PI*opts.frequency,z=opts.damping,cap=opts.cap*height,n=Math.max(1,Math.ceil(dt*240)),h=dt/n;
 for(let k=0;k<n;k++){
  state.w.copy(state.x).multiplyScalar(-omega*omega).addScaledVector(state.v,-2*z*omega).addScaledVector(state.force,-opts.response);
  state.v.addScaledVector(state.w,h);state.x.addScaledVector(state.v,h);
  if(state.x.lengthSq()>4*cap*cap){state.x.setLength(2*cap);state.v.multiplyScalar(.5)}
 }
 const len=state.x.length(),amount=clamp(opts.amount??1,0,4);
 out.copy(state.x);if(len>1e-12)out.setLength(Math.min(cap*(opts.maxGain??1.75),cap*Math.tanh(len/cap)*amount));
 return out;
}
