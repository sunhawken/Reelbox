// Lightweight accessory cloth envelope. GPU vertex clearance handles both
// authored and Auto Arms motion without a CPU collision pass over the mesh.
import * as THREE from 'three';
import {ranniName} from './ranni-rig.js';
import {measureTorso,torsoObstacles} from './ranni-torso-clearance.js';
const V=THREE.Vector3,M=THREE.Matrix4,Q=THREE.Quaternion,MAX=18,BANDS=8,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const RANNI_CLOTH_DEFAULTS={on:true,clearance:1,puff:.65,recovery:.65};
export function clothSettings(v={}){const d=RANNI_CLOTH_DEFAULTS,f=(k,a,b)=>clamp(Number.isFinite(v?.[k])?v[k]:d[k],a,b);return {on:v?.on!==false,clearance:f('clearance',.5,1.6),puff:f('puff',0,1.5),recovery:f('recovery',0,1)}}
export function closestCapsulePoint(p,a,b,out=new V()){const d=b.clone().sub(a),t=clamp(p.clone().sub(a).dot(d)/Math.max(d.lengthSq(),1e-9),0,1);return out.copy(a).addScaledVector(d,t)}
export function clothCapsuleOffset(p,a,b,r,preferred=new V(1,0,0),out=new V()){
 const c=closestCapsulePoint(p,a,b),d=out.copy(p).sub(c),l=d.length();if(l>=r)return out.set(0,0,0);if(l<1e-7)d.copy(preferred).normalize();else d.divideScalar(l);return d.multiplyScalar(r-l);
}
// Project against an oriented measured body envelope, not a single round tube.
export function clothEllipsoidOffset(p,center,axes,radii,pad=0,preferred=new V(1,0,0),out=new V()){
 const d=p.clone().sub(center),r=radii.map(n=>Math.max(.0001,n+pad)),q=axes.map((a,i)=>d.dot(a)/r[i]),k=Math.hypot(...q);
 if(k>=1)return out.set(0,0,0);
 if(k<1e-7){const dir=preferred.clone().normalize(),t=Math.hypot(...axes.map((a,i)=>dir.dot(a)/r[i]));return out.copy(dir).multiplyScalar(1/Math.max(t,1e-6))}
 return out.copy(d).multiplyScalar(1/k-1);
}
export function clothSpring(state,goal,dt,H,recovery=.65){
 const h=Math.min(.1,Math.max(0,dt)),w=10+recovery*14,n=Math.max(1,Math.ceil(h*120)),step=h/n;
 if(!state.tip||state.tip.distanceTo(goal)>H*.42){state.tip=goal.clone();state.v=new V()}
 for(let i=0;i<n;i++){state.v.addScaledVector(goal.clone().sub(state.tip),w*w*step).multiplyScalar(Math.exp(-1.6*w*step));state.tip.addScaledVector(state.v,step)}
 return state.tip;
}
const isCape=o=>/mant(?:le)? mesh|cape|cloak/i.test(ranniName(o));
const isHat=o=>/ranni hat/i.test(ranniName(o));
const make=()=>Array.from({length:MAX},()=>new THREE.Vector4());
const SHADER=`
attribute float rbClothWeight;
uniform vec4 rbClothA[${MAX}], rbClothB[${MAX}], rbClothTrailA[${MAX}], rbClothTrailB[${MAX}];
uniform vec4 rbClothConfig;
uniform vec4 rbClothTorsoC[${BANDS}],rbClothTorsoR[${BANDS}];
uniform vec3 rbClothLeft,rbClothUp,rbClothFront;
vec3 rbClothPush(vec3 p,vec4 a,vec4 b,float pad,vec3 fallback){
 vec3 ab=b.xyz-a.xyz;float t=clamp(dot(p-a.xyz,ab)/max(dot(ab,ab),1e-9),0.,1.);
 vec3 d=p-(a.xyz+t*ab);float len=length(d),radius=a.w+pad;
 if(a.w<=0.||len>=radius)return vec3(0.);
 return (len>1e-6?d/len:fallback)*(radius-len);
}
vec3 rbTorsoPush(vec3 p,vec4 c,vec4 r,float pad,vec3 fallback){
 if(c.w<=0.)return vec3(0.);
 vec3 d=p-c.xyz,rad=r.xyz+pad;
 if(dot(d,d)>pow(max(rad.x,max(rad.y,rad.z)),2.))return vec3(0.);
 vec3 local=vec3(dot(d,rbClothLeft),dot(d,rbClothUp),dot(d,rbClothFront))/rad;
 float l=length(local);if(l>=1.)return vec3(0.);
 if(l<1e-5){vec3 u=vec3(dot(fallback,rbClothLeft),dot(fallback,rbClothUp),dot(fallback,rbClothFront))/rad;return fallback/max(length(u),1e-5);}
 return d*(1./l-1.);
}
`;
export class RanniCloth{
 constructor(P){
  this.P=P;this.A=make();this.B=make();this.TA=make();this.TB=make();this.cfg=new THREE.Vector4();this.meshes=[];this.chains=[];this.writes=[];this.TC=Array.from({length:BANDS},()=>new THREE.Vector4());this.TR=Array.from({length:BANDS},()=>new THREE.Vector4());this.left=new V(1,0,0);this.up=new V(0,1,0);this.front=new V(0,0,1);this.patched=new WeakSet();this.initial=false;this.ok=false;
  if(!P?.ok||!P.ranni)return;
  this.bones=Object.fromEntries(Object.entries(P.found).map(([k,n])=>[k,P.bones.find(b=>b.name===n)]));
  this.p=new V();this.world=new M();
  this.bands=P.meshes&&P.assign?measureTorso(P):[];
  const chest=this.bones.chest,rest=P.rest?.get(chest);this.restChest=new Q();if(rest)rest.decompose(new V(),this.restChest,new V());
  const seenBones=new Set();
  P.model.traverse(o=>{
   if(!o.isMesh||!o.geometry?.attributes.position||(!isCape(o)&&!isHat(o)))return;
   if(isCape(o)&&o.skeleton)for(const b of o.skeleton.bones){
    if(seenBones.has(b)||!/^mant\b/i.test(ranniName(b)))continue;seenBones.add(b);
    const rest=P.rest?.get(b),tail=P.tailOf?.(b);let localTail;
    if(rest&&tail)localTail=tail.clone().applyMatrix4(rest.clone().invert());
    else {const child=b.children.find(x=>x.isBone);localTail=child?child.position.clone():new V(0,P.H*.10,0)}
    if(localTail.lengthSq()>1e-9)this.chains.push({b,localTail,state:{},depth:(()=>{let n=0;for(let x=b.parent;x;x=x.parent)n++;return n})()});
   }
   const g=o.geometry,p=g.attributes.position,w=new Float32Array(p.count),si=g.attributes.skinIndex,sw=g.attributes.skinWeight,hat=isHat(o);
   const local=new M().multiplyMatrices(P.toModel,o.matrixWorld),head=P.J.head;
   const keys=o.skeleton?.bones.map(b=>ranniName(b))||[];
   for(let i=0;i<p.count;i++){
    if(hat){const v=this.p.fromBufferAttribute(p,i).applyMatrix4(local).sub(head),r=Math.hypot(v.dot(P.basis.left),v.dot(P.basis.fwd));w[i]=clamp((r/P.H-.075)/.065,0,1)}
    else if(si&&sw){let pin=0;for(let j=0;j<4;j++){const name=keys[si.getComponent(i,j)]||'';if(/shoulder|mant .* [123]a$/i.test(name))pin+=sw.getComponent(i,j)}w[i]=clamp(1-pin,0,1)}
    else w[i]=1;
   }
   g.setAttribute('rbClothWeight',new THREE.BufferAttribute(w,1));
   for(const m of [o.material].flat())if(m&&!this.patched.has(m)){this.patched.add(m);this.patch(m)}this.meshes.push(o);
  });
  // A shared material may also render a non-cloth mesh. Give it a zero mask.
  P.model.traverse(o=>{if(o.isMesh&&[o.material].flat().some(m=>this.patched.has(m))&&!o.geometry.attributes.rbClothWeight)o.geometry.setAttribute('rbClothWeight',new THREE.BufferAttribute(new Float32Array(o.geometry.attributes.position.count),1))});
  this.chains.sort((a,b)=>a.depth-b.depth);this.ok=this.meshes.length>0;
 }
 patch(mat){
  const old=mat.onBeforeCompile,key=mat.customProgramCacheKey(),self=this;
  mat.onBeforeCompile=function(s,r){
   old.call(this,s,r);
   for(const [name,value] of Object.entries({rbClothA:self.A,rbClothB:self.B,rbClothTrailA:self.TA,rbClothTrailB:self.TB,rbClothConfig:self.cfg,rbClothTorsoC:self.TC,rbClothTorsoR:self.TR,rbClothLeft:self.left,rbClothUp:self.up,rbClothFront:self.front}))s.uniforms[name]={value};
   s.vertexShader=SHADER+s.vertexShader.replace('#include <project_vertex>',`
   if(rbClothConfig.x>0. && rbClothWeight>.001 && abs(determinant(mat3(modelMatrix)))>1e-10){
    vec3 pos=(modelMatrix*vec4(transformed,1.)).xyz, start=pos;
    vec3 fallback=normalize(vec3(pos.x-rbClothA[0].x,0.0001,pos.z-rbClothA[0].z));
    // The lagged envelope forms a soft bulge; current capsules remain a
    // separate hard clearance pass, so moving arms cannot simply drag it behind.
    for(int i=0;i<${MAX};i++){
      pos+=rbClothPush(pos,rbClothTrailA[i],rbClothTrailB[i],rbClothConfig.y*rbClothConfig.z,fallback)*rbClothConfig.z*.45;
    }
    // Reproject after each arm pass, as an arm can push a point toward the torso.
    for(int pass=0;pass<3;pass++){
      for(int i=0;i<${MAX};i++)pos+=rbClothPush(pos,rbClothA[i],rbClothB[i],rbClothConfig.y,fallback);
      for(int i=0;i<${BANDS};i++)pos+=rbTorsoPush(pos,rbClothTorsoC[i],rbClothTorsoR[i],rbClothConfig.y,fallback);
    }
    vec3 d=pos-start;float l=length(d);
    transformed+=inverse(mat3(modelMatrix))*d*smoothstep(0.,.12,rbClothWeight)*min(1.,rbClothConfig.w/max(l,1e-6));
   }
   #include <project_vertex>`);
  };mat.customProgramCacheKey=()=>key+'-ranni-cloth-2';mat.needsUpdate=true;
 }
 restore(){
  for(const x of this.writes)if(x.b.quaternion.equals(x.after)){x.b.quaternion.copy(x.before);x.b.updateMatrix()}
  if(this.writes.length)this.P.model.updateMatrixWorld(true);this.writes=[];
 }
 solveChains(entries,torso,H,cfg,dt){
  const P=this.P,center=entries[0]?.a||new V(),padding=H*.008*cfg.clearance;
  for(const item of this.chains){
   const {b,localTail,state}=item;base: {
    b.updateWorldMatrix(true,false);const origin=b.getWorldPosition(new V()),restTip=b.localToWorld(localTail.clone()),length=origin.distanceTo(restTip);if(length<1e-5)break base;
    const preferred=restTip.clone().sub(center).projectOnPlane(this.up);if(preferred.lengthSq()<1e-8)preferred.copy(this.front);preferred.normalize();
    const goal=restTip.clone(),push=new V();
    for(let pass=0;pass<2;pass++){for(const e of entries)goal.add(clothCapsuleOffset(goal,e.a,e.b,e.r+padding*(1+cfg.puff*.4),preferred,push));for(const e of torso)goal.add(clothEllipsoidOffset(goal,e.center,e.axes,e.radii,padding,preferred,push))}
    // Tip inertia is followed by a length constraint: no stretching, root drift or accumulated rotation.
    const tip=clothSpring(state,goal,dt,H,cfg.recovery).clone(),dir=tip.sub(origin).normalize(),from=restTip.clone().sub(origin).normalize();if(dir.lengthSq()<.1)break base;
    const delta=new Q().setFromUnitVectors(from,dir),limited=new Q().rotateTowards(delta,.78);
    if(limited.angleTo(new Q())<1e-6)break base;
    const q=b.getWorldQuaternion(new Q()).premultiply(limited),parent=b.parent?.getWorldQuaternion(new Q())||new Q(),before=b.quaternion.clone();b.quaternion.copy(parent.invert().multiply(q)).normalize();b.updateMatrix();b.updateMatrixWorld(true);this.writes.push({b,before,after:b.quaternion.clone()});
   }
  }
 }
 step(dt,value){
  if(!this.ok)return;this.restore();const cfg=clothSettings(value);
  if(!cfg.on){this.cfg.x=0;this.initial=false;for(const c of this.chains)c.state={};return}
  if(!this.meshes.some(m=>m.visible)){this.cfg.x=0;this.initial=false;for(const c of this.chains)c.state={};return}
  const P=this.P,H=P.H*P.model.matrixWorld.getMaxScaleOnAxis(),pos=k=>this.bones[k]?.getWorldPosition(new V());
  const hip=pos('hips'),chest=pos('chest'),neck=pos('neck'),head=pos('head');if(!hip||!chest||!neck||!head){this.cfg.x=0;return}
  const entries=[],put=(a,b,r)=>{if(a&&b)entries.push({a,b,r:H*r})};
  const rot=this.bones.chest.getWorldQuaternion(new Q()).multiply(this.restChest.clone().invert());
  this.left.copy(P.basis.left).applyQuaternion(rot).normalize();this.up.copy(P.basis.up||new V(0,1,0)).applyQuaternion(rot).normalize();this.front.crossVectors(this.left,this.up).normalize();
  // Model-space basis can be mirrored; preserve the authored forward direction.
  if(this.front.dot(P.basis.fwd.clone().applyQuaternion(rot))<0)this.front.negate();
  const torso=torsoObstacles(this.bands,hip,chest,this.up,this.left,this.front,P.model.matrixWorld.getMaxScaleOnAxis());
  for(let i=0;i<BANDS;i++){const e=torso[i];if(e){this.TC[i].set(e.center.x,e.center.y,e.center.z,1);this.TR[i].set(...e.radii,0)}else{this.TC[i].set(0,0,0,0);this.TR[i].set(0,0,0,0)}}
  put(hip,chest,this.bands.length?.067:.095);put(chest,neck,.077);put(neck,head,.055);
  for(const s of ['L','R']){
   for(const suffix of ['','2']){
    const a=pos('shoulder'+suffix+'_'+s),b=pos('elbow'+suffix+'_'+s),c=pos('wrist'+suffix+'_'+s);
    put(a,b,.032);put(b,c,.027);
    if(b&&c)put(c,c.clone().addScaledVector(c.clone().sub(b).normalize(),H*.054),.034);
   }
   put(pos('hip_'+s),pos('knee_'+s),.057);
  }
  put(head,head.clone().addScaledVector(this.up,H*.065),.059);
  this.solveChains(entries,torso,H,cfg,dt);
  const alpha=1-Math.exp(-Math.min(.1,Math.max(0,dt))*(5+cfg.recovery*17));
  for(let i=0;i<MAX;i++){const e=entries[i];if(!e){this.A[i].set(0,0,0,0);this.B[i].set(0,0,0,0);this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);continue}
   this.A[i].set(e.a.x,e.a.y,e.a.z,e.r);this.B[i].set(e.b.x,e.b.y,e.b.z,0);
   if(!this.initial||(this.TA[i].x-this.A[i].x)**2+(this.TA[i].y-this.A[i].y)**2+(this.TA[i].z-this.A[i].z)**2>H*H*.16){this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);}
   else{this.TA[i].lerp(this.A[i],alpha);this.TB[i].lerp(this.B[i],alpha)}
  }
  this.initial=true;this.cfg.set(1,H*.009*cfg.clearance,cfg.puff,H*.24);
 }
}
