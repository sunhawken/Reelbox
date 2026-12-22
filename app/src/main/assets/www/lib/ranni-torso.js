// Neutral breathing and whole-torso postural response, applied to the
// skeletal chain over a held pose or animation. No region-specific tissue
// simulation, mesh scaling, or alteration of other character profiles.
import * as THREE from 'three';
const V=THREE.Vector3,Q=THREE.Quaternion,M=THREE.Matrix4;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export const RANNI_TORSO_DEFAULTS=Object.freeze({on:true,rate:12,breath:.65,sway:.35,stiffness:.65,damping:.75});
export function ranniTorsoSettings(value){
 const d=RANNI_TORSO_DEFAULTS,number=(k,min,max)=>clamp(Number.isFinite(value?.[k])?value[k]:d[k],min,max);
 return {on:typeof value?.on==='boolean'?value.on:d.on,rate:number('rate',6,30),breath:number('breath',0,1),sway:number('sway',0,1),stiffness:number('stiffness',0,1),damping:number('damping',0,1)};
}
export const TORSO_CONTROLS=[['rate','Breathing rate',6,30,1],['breath','Breathing movement',0,1,.05],['sway','Postural sway',0,1,.05],['stiffness','Posture stiffness',0,1,.05],['damping','Posture damping',0,1,.05]];
export function torsoLabel(k,v){return k==='rate'?`${Math.round(v)}/min`:`${Math.round(v*100)}%`}
const depth=b=>{let n=0;for(let p=b.parent;p;p=p.parent)n++;return n};
const upper=name=>/^(?:spine|chest|neck|head|(?:upperArm|forearm|hand)2?_[LR])$/.test(name||'');
function around(p,q){return new M().makeTranslation(p.x,p.y,p.z).multiply(new M().makeRotationFromQuaternion(q)).multiply(new M().makeTranslation(-p.x,-p.y,-p.z))}
export class RanniTorso{
 constructor(P){
  this.P=P;this.model=P?.model;this.ok=false;this.phase=0;this.offset=new V();this.velocity=new V();this.previous=null;this.previousVelocity=new V();this.gain=0;this.breathGain=0;this.swayGain=0;this.rate=RANNI_TORSO_DEFAULTS.rate;this.applied=false;this.rows=[];
  if(!P?.ok||!P.ranni)return;
  const find=k=>P.bones.find(b=>b.name===P.found[k]);
  this.hip=find('hips');this.spine=find('spine');this.chest=find('chest');this.left=find('shoulder_L');this.right=find('shoulder_R');
  if(![this.hip,this.spine,this.chest,this.left,this.right].every(Boolean))return;
  const bones=P.bones.filter(b=>b.parent&&upper(P.assign.get(b)?.name)).sort((a,b)=>depth(a)-depth(b));
  this.rows=bones.map(b=>({b,p:new V(),q:new Q(),s:new V(),afterP:new V(),afterQ:new Q(),afterS:new V(),world:new M()}));this.ok=this.rows.length>0;
 }
 restore(){
  if(!this.applied)return;
  for(const t of this.rows){const b=t.b;if(b.position.equals(t.afterP)&&b.quaternion.equals(t.afterQ)&&b.scale.equals(t.afterS)){b.position.copy(t.p);b.quaternion.copy(t.q);b.scale.copy(t.s);b.updateMatrix()}}
  this.applied=false;this.model.updateMatrixWorld(true);
 }
 reset(){this.restore();this.offset.set(0,0,0);this.velocity.set(0,0,0);this.previous=null;this.previousVelocity.set(0,0,0);this.gain=0;this.breathGain=0;this.swayGain=0;this.phase=0;}
 step(dt,value){
  if(!this.ok)return;this.restore();const cfg=ranniTorsoSettings(value),elapsed=Number.isFinite(dt)?Math.max(0,dt):0,d=Math.min(elapsed,.1);if(d<=0)return;
  if(elapsed>.35)this.reset();
  this.model.updateWorldMatrix(true,true);
  const hip=this.hip.getWorldPosition(new V()),pivot=this.spine.getWorldPosition(new V()),chest=this.chest.getWorldPosition(new V());
  const up=chest.clone().sub(hip).normalize(),left=this.left.getWorldPosition(new V()).sub(this.right.getWorldPosition(new V())).projectOnPlane(up).normalize(),front=left.clone().cross(up).normalize();
  if(up.lengthSq()<.5||left.lengthSq()<.5||front.lengthSq()<.5)return;
  const H=Math.max(.01,this.P.H*this.model.matrixWorld.getMaxScaleOnAxis()),accel=new V();
  if(this.previous&&hip.distanceTo(this.previous)<H*.12){
   const vel=hip.clone().sub(this.previous).divideScalar(d);accel.copy(vel).sub(this.previousVelocity).divideScalar(d*H);this.previousVelocity.copy(vel);
  }else{this.previousVelocity.set(0,0,0);this.offset.set(0,0,0);this.velocity.set(0,0,0)}
  this.previous=hip.clone();
  const ease=1-Math.exp(-d*5);this.gain+=(Number(cfg.on)-this.gain)*ease;this.breathGain+=(cfg.breath-this.breathGain)*ease;this.swayGain+=(cfg.sway-this.swayGain)*ease;this.rate+=(cfg.rate-this.rate)*ease;
  this.phase=(this.phase+d*this.rate*Math.PI/30)%(2*Math.PI);
  // Inertial postural counterbalance in anatomical coordinates; stable at
  // low frame rates through fixed-size integration substeps.
  const target=new V(clamp(-accel.dot(front)*.0025,-.035,.035),0,clamp(accel.dot(left)*.0025,-.035,.035));
  const w=5+cfg.stiffness*8,z=.65+cfg.damping*.65,n=Math.max(1,Math.ceil(d*120)),h=d/n;
  for(let i=0;i<n;i++){this.velocity.addScaledVector(target.clone().sub(this.offset).multiplyScalar(w*w).addScaledVector(this.velocity,-2*z*w),h);this.offset.addScaledVector(this.velocity,h)}
  this.offset.clampScalar(-.04,.04);
  if(this.gain<1e-4)return;
  // Modest thoracic extension on inhale. Tilt is a rigid-body skeletal
  // transform about the spine, with no localized scaling or volume change.
  const upright=clamp(up.dot(new V(0,1,0)),0,1),inhale=(1-Math.cos(this.phase))*.5;
  const pitch=this.gain*(.012*this.breathGain*inhale*(.35+.65*upright)+this.offset.x*this.swayGain);
  const roll=this.gain*this.offset.z*this.swayGain;
  const q=new Q().setFromAxisAngle(left,pitch).multiply(new Q().setFromAxisAngle(front,roll));
  const transform=around(pivot,q),inv=new M();
  // Save original local transforms; derive all world targets before writing
  // any bone so disconnected accessory skeletons follow the same motion.
  for(const t of this.rows){const b=t.b;t.p.copy(b.position);t.q.copy(b.quaternion);t.s.copy(b.scale);t.world.multiplyMatrices(transform,b.matrixWorld)}
  for(const t of this.rows){const b=t.b;b.parent.updateWorldMatrix(true,false);b.matrix.multiplyMatrices(inv.copy(b.parent.matrixWorld).invert(),t.world);b.matrix.decompose(b.position,b.quaternion,b.scale);b.updateMatrix();t.afterP.copy(b.position);t.afterQ.copy(b.quaternion);t.afterS.copy(b.scale)}
  this.applied=true;this.model.updateMatrixWorld(true);
 }
}
