// Constraint-based cape cage with GPU interpolation and bounded garment clearance.
import * as THREE from 'three';
import {ranniName,isRanniBody} from './ranni-rig.js';
import {measureTorso,torsoObstacles} from './ranni-torso-clearance.js';
import {buildClothProxy,simulateClothProxy,resetClothProxy,CLOTH_ATLAS} from './cloth-proxy.js';
const V=THREE.Vector3,M=THREE.Matrix4,Q=THREE.Quaternion,MAX=18,BANDS=8,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const WORLD_UP=new V(0,1,0);
export const RANNI_CLOTH_DEFAULTS={on:true,clearance:1,puff:.65,recovery:.65,stiffness:.8,gravity:1};
export function clothSettings(v={}){const d=RANNI_CLOTH_DEFAULTS,f=(k,a,b)=>clamp(Number.isFinite(v?.[k])?v[k]:d[k],a,b);return {on:v?.on!==false,clearance:f('clearance',.5,1.6),puff:f('puff',0,1.5),recovery:f('recovery',0,1),stiffness:f('stiffness',.15,1),gravity:f('gravity',0,1.5)}}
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
// Recognize garment names after export renaming and by their own rig.
const named=(o,re)=>{for(let node=o;node;node=node.parent)if(re.test(ranniName(node)))return true;return false};
const isCape=o=>{
 if(isRanniBody(o))return false;
 if(named(o,/mant(?:le)?[ _.-]*mesh|ranni[ _.-]*mant(?:le)?$|cape|cloak/i))return true;
 const si=o.geometry?.attributes.skinIndex,sw=o.geometry?.attributes.skinWeight,bs=o.skeleton?.bones;
 if(!si||!sw||!bs)return false;
 const mask=bs.map(b=>/^mant[ _.-]/i.test(ranniName(b)));
 if(!mask.some(Boolean))return false;
 let hits=0,samples=0;for(let i=0;i<si.count;i+=Math.max(1,Math.floor(si.count/256))){let w=0;for(let k=0;k<4;k++)if(mask[si.getComponent(i,k)])w+=sw.getComponent(i,k);if(w>.35)hits++;samples++}
 return hits>samples*.22;
};
const isHat=o=>named(o,/ranni[ _.-]*hat/i);
const armKeys=()=>['L','R'].flatMap(side=>['','2'].flatMap(suffix=>['upperArm','forearm','hand'].map((part,i)=>({key:part+suffix+'_'+side,a:['shoulder','elbow','wrist'][i]+suffix+'_'+side,b:['elbow','wrist','handEnd'][i]+suffix+'_'+side,i}))));
const partForBone=b=>{
 const n=ranniName(b).toLowerCase().replace(/[^a-z0-9]/g,'');
 const m=n.match(/^def(upperarm|forearm|hand)([lr])(?:00([1-4]))?$/);
 if(m){const part=m[1]==='upperarm'?'upperArm':m[1],secondary=part==='hand'?m[3]==='1':Number(m[3])>=2;return part+(secondary?'2':'')+'_'+m[2].toUpperCase()}
 return null;
};
export function measureClothArms(P){
 const H=P.H,j=P.J||{},specs=armKeys(),samples=Object.fromEntries(specs.map(x=>[x.key,[]])),p=new V(),rel=new V(),axis=new V(),mm=new M();
 const byKey=Object.fromEntries(specs.flatMap(x=>j[x.a]&&j[x.b]?[[x.key,{a:j[x.a],b:j[x.b]}]]:[]));
 for(const m of (P.meshes||[]).filter(isRanniBody)){
  const {position,skinIndex:si,skinWeight:sw}=m.geometry.attributes;if(!si||!sw||!m.skeleton)continue;
  const names=m.skeleton.bones.map(b=>partForBone(b)||P.assign?.get(b)?.name);mm.multiplyMatrices(P.toModel,m.matrixWorld);
  for(let i=0;i<position.count;i++){
   const weights={};for(let k=0;k<4;k++){const n=names[si.getComponent(i,k)];if(byKey[n])weights[n]=(weights[n]||0)+sw.getComponent(i,k)}
   for(const [n,w] of Object.entries(weights)){if(w<.55)continue;const {a,b}=byKey[n];axis.copy(b).sub(a);p.fromBufferAttribute(position,i).applyMatrix4(mm);rel.copy(p).sub(a);
    const t=rel.dot(axis)/Math.max(1e-10,axis.lengthSq());if(t<-.15||t>1.15)continue;
    samples[n].push(rel.addScaledVector(axis,-Math.max(0,Math.min(1,t))).length()/H);
   }
  }
 }
 return Object.fromEntries(specs.map(x=>{const a=samples[x.key].sort((a,b)=>a-b),fallback=[.038,.032,.038][x.i],r=a.length>=8?a[Math.floor((a.length-1)*.985)]:fallback;
  return [x.key,clamp(Math.max(fallback,r*1.10),fallback,.075)]}));
}
// Treat cloth crossed by an arm as a directional sweep, not merely a
// point inside a capsule. This keeps the drape on the outside.
export function clothOutwardOffset(p,a,b,r,dir,maxDepth,out=new V()){
 const d=b.clone().sub(a),v=p.clone().sub(a),dp=d.clone().addScaledVector(dir,-d.dot(dir)),vp=v.clone().addScaledVector(dir,-v.dot(dir));
 const t=clamp(vp.dot(dp)/Math.max(dp.lengthSq(),1e-9),0,1),rel=v.addScaledVector(d,-t),depth=rel.dot(dir),radial=rel.addScaledVector(dir,-depth).length();
 if(radial>=r||depth>r||depth < -maxDepth)return out.set(0,0,0);
 const exit=Math.sqrt(Math.max(0,r*r-radial*radial))-depth,u=clamp((r-radial)/(r*.20),0,1);
 return out.copy(dir).multiplyScalar(Math.max(0,exit)*u*u*(3-2*u));
}
const make=()=>Array.from({length:MAX},()=>new THREE.Vector4());
const SHADER=`
attribute float rbClothWeight,rbClothKind;
attribute vec4 rbClothNode,rbClothBlend;
uniform sampler2D rbClothSimTex;
vec3 rbClothSample(float id){return texture2D(rbClothSimTex,vec2((id+.5)/${CLOTH_ATLAS.toFixed(1)},.5)).xyz;}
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
vec3 rbClothOutward(vec3 p,vec4 a,vec4 b,float pad,vec3 dir,float maxDepth){
 if(a.w<=0.||b.w<.5)return vec3(0.);
 float r=a.w+pad;vec3 d=b.xyz-a.xyz,v=p-a.xyz;
 vec3 dp=d-dir*dot(d,dir),vp=v-dir*dot(v,dir);
 float t=clamp(dot(vp,dp)/max(dot(dp,dp),1e-9),0.,1.);
 vec3 rel=v-d*t;float depth=dot(rel,dir),radial=length(rel-dir*depth);
 if(radial>=r||depth>r||depth < -maxDepth)return vec3(0.);
 return dir*max(0.,sqrt(max(0.,r*r-radial*radial))-depth)*smoothstep(0.,r*.20,r-radial);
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
  this.P=P;this.A=make();this.B=make();this.TA=make();this.TB=make();this.cfg=new THREE.Vector4();this.meshes=[];this.chains=[];this.writes=[];this.proxies=[];this.proxyCount=0;this.simData=new Float32Array(CLOTH_ATLAS*4);this.simTex=new THREE.DataTexture(this.simData,CLOTH_ATLAS,1,THREE.RGBAFormat,THREE.FloatType);this.simTex.needsUpdate=true;this.TC=Array.from({length:BANDS},()=>new THREE.Vector4());this.TR=Array.from({length:BANDS},()=>new THREE.Vector4());this.left=new V(1,0,0);this.up=new V(0,1,0);this.front=new V(0,0,1);this.patched=new WeakSet();this.initial=false;this.ok=false;
  if(!P?.ok||!P.ranni)return;
  this.bones=Object.fromEntries(Object.entries(P.found).map(([k,n])=>[k,P.bones.find(b=>b.name===n)]));
  this.p=new V();this.world=new M();
  this.bands=P.meshes&&P.assign?measureTorso(P):[];
  this.armRadii=measureClothArms(P);
  this.handTips={};for(const {a,b,i} of armKeys())if(i===2&&P.J?.[b]&&this.bones[a]&&P.rest?.get(this.bones[a]))this.handTips[a]=P.J[b].clone().applyMatrix4(P.rest.get(this.bones[a]).clone().invert());
  const chest=this.bones.chest,rest=P.rest?.get(chest);this.restChest=new Q();if(rest)rest.decompose(new V(),this.restChest,new V());
  const seenBones=new Set(),simulatedBones=new Set();
  P.model.traverse(o=>{
   if(!o.isMesh||!o.geometry?.attributes.position)return;
   const cape=isCape(o),hat=isHat(o);if(!cape&&!hat)return;
   if(cape&&o.skeleton)for(const b of o.skeleton.bones){
    if(seenBones.has(b)||!/^mant\b/i.test(ranniName(b)))continue;seenBones.add(b);
    const rest=P.rest?.get(b),tail=P.tailOf?.(b);let localTail;
    if(rest&&tail)localTail=tail.clone().applyMatrix4(rest.clone().invert());
    else {const child=b.children.find(x=>x.isBone);localTail=child?child.position.clone():new V(0,P.H*.10,0)}
    if(localTail.lengthSq()>1e-9)this.chains.push({b,localTail,state:{},depth:(()=>{let n=0;for(let x=b.parent;x;x=x.parent)n++;return n})()});
   }
   const g=o.geometry,p=g.attributes.position,w=new Float32Array(p.count),kind=new Float32Array(p.count),si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
   const local=new M().multiplyMatrices(P.toModel,o.matrixWorld),head=P.J.head;
   const keys=o.skeleton?.bones.map(b=>ranniName(b))||[];
   for(let i=0;i<p.count;i++){
    if(hat){const v=this.p.fromBufferAttribute(p,i).applyMatrix4(local).sub(head),r=Math.hypot(v.dot(P.basis.left),v.dot(P.basis.fwd));w[i]=clamp((r/P.H-.075)/.065,0,1)}
    else if(si&&sw){let pin=0;for(let j=0;j<4;j++){const name=keys[si.getComponent(i,j)]||'';if(/shoulder|mant .* [123]a$/i.test(name))pin+=sw.getComponent(i,j)}w[i]=clamp(1-pin,0,1)}
    else w[i]=1;
   }
   g.setAttribute('rbClothWeight',new THREE.BufferAttribute(w,1));
   const proxy=!hat&&cape?buildClothProxy(o,P,w,this.proxyCount,Math.min(512,CLOTH_ATLAS-this.proxyCount)):null;
   if(proxy){this.proxies.push(proxy);this.proxyCount+=proxy.nodes.length;for(const b of o.skeleton?.bones||[])simulatedBones.add(b)}
   else {g.setAttribute('rbClothNode',new THREE.Uint16BufferAttribute(new Uint16Array(p.count*4),4));g.setAttribute('rbClothBlend',new THREE.Uint8BufferAttribute(new Uint8Array(p.count*4),4,true))}
   kind.fill(hat?2:proxy?3:1);g.setAttribute('rbClothKind',new THREE.BufferAttribute(kind,1));
   for(const m of [o.material].flat())if(m&&!this.patched.has(m)){this.patched.add(m);this.patch(m)}this.meshes.push(o);
  });
  // A shared material may also render a non-cloth mesh. Give it a zero mask.
  P.model.traverse(o=>{if(o.isMesh&&[o.material].flat().some(m=>this.patched.has(m))&&!o.geometry.attributes.rbClothWeight){o.geometry.setAttribute('rbClothWeight',new THREE.BufferAttribute(new Float32Array(o.geometry.attributes.position.count),1));o.geometry.setAttribute('rbClothKind',new THREE.BufferAttribute(new Float32Array(o.geometry.attributes.position.count),1));o.geometry.setAttribute('rbClothNode',new THREE.Uint16BufferAttribute(new Uint16Array(o.geometry.attributes.position.count*4),4));o.geometry.setAttribute('rbClothBlend',new THREE.Uint8BufferAttribute(new Uint8Array(o.geometry.attributes.position.count*4),4,true))}});
  this.chains=this.chains.filter(c=>!simulatedBones.has(c.b));this.chains.sort((a,b)=>a.depth-b.depth);this.ok=this.meshes.length>0;
 }
 patch(mat){
  const old=mat.onBeforeCompile,key=mat.customProgramCacheKey(),self=this;
  mat.onBeforeCompile=function(s,r){
   old.call(this,s,r);
   for(const [name,value] of Object.entries({rbClothA:self.A,rbClothB:self.B,rbClothTrailA:self.TA,rbClothTrailB:self.TB,rbClothConfig:self.cfg,rbClothTorsoC:self.TC,rbClothTorsoR:self.TR,rbClothLeft:self.left,rbClothUp:self.up,rbClothFront:self.front,rbClothSimTex:self.simTex}))s.uniforms[name]={value};
   s.vertexShader=SHADER+s.vertexShader.replace('#include <project_vertex>',`
   if(rbClothConfig.x>0. && rbClothKind>.5 && abs(determinant(mat3(modelMatrix)))>1e-10){
    vec3 pos=(modelMatrix*vec4(transformed,1.)).xyz, start=pos;
    vec3 center=mix(rbClothA[0].xyz,rbClothB[0].xyz,.6);
    vec3 outward=pos-center;outward-=rbClothUp*dot(outward,rbClothUp);
    vec3 fallback=length(outward)>.0001?normalize(outward):-rbClothFront;
    float freeWeight=smoothstep(0.,.25,rbClothWeight);
    if(rbClothKind>2.5){
      vec4 w=rbClothBlend/max(dot(rbClothBlend,vec4(1.)),.0001);
      vec3 d=rbClothSample(rbClothNode.x)*w.x+rbClothSample(rbClothNode.y)*w.y+rbClothSample(rbClothNode.z)*w.z+rbClothSample(rbClothNode.w)*w.w;
      pos+=d*freeWeight;
      // Bounded fine clearance for the full-resolution render mesh.
      vec3 fine=pos;
      for(int i=0;i<${BANDS};i++)fine+=rbTorsoPush(fine,rbClothTorsoC[i],rbClothTorsoR[i],rbClothConfig.y*.5,fallback);
      for(int i=0;i<${MAX};i++)fine+=rbClothPush(fine,rbClothA[i],rbClothB[i],rbClothConfig.y*.5,fallback);
      vec3 correction=fine-pos;float limit=rbClothConfig.w*.12;
      pos+=correction*min(1.,limit/max(length(correction),1e-6))*freeWeight;
      transformed+=inverse(mat3(modelMatrix))*(pos-start);
    } else {
    // Older or unrecognized garments use a bounded clearance fallback.
    for(int i=0;i<${MAX};i++){
      pos+=rbClothPush(pos,rbClothTrailA[i],rbClothTrailB[i],rbClothConfig.y*rbClothConfig.z,fallback)*rbClothConfig.z*.45*freeWeight;
    }
    // Arm already crossed the cape? Sweep the cloth outward continuously.
    if(rbClothKind<1.5){
      for(int i=0;i<${MAX};i++)pos+=rbClothOutward(pos,rbClothA[i],rbClothB[i],rbClothConfig.y,fallback,rbClothConfig.w*.60);
    }
    for(int pass=0;pass<4;pass++){
      for(int i=0;i<${BANDS};i++)pos+=rbTorsoPush(pos,rbClothTorsoC[i],rbClothTorsoR[i],rbClothConfig.y,fallback);
      for(int i=0;i<${MAX};i++)pos+=rbClothPush(pos,rbClothA[i],rbClothB[i],rbClothConfig.y,fallback);
    }
    vec3 d=pos-start;float l=length(d);
    transformed+=inverse(mat3(modelMatrix))*d*min(1.,rbClothConfig.w/max(l,1e-6))*freeWeight;
    }
   }
   #include <project_vertex>`);
  };mat.customProgramCacheKey=()=>key+'-ranni-cloth-4';mat.needsUpdate=true;
 }
 dispose(){this.restore();this.cfg.x=0;this.simTex?.dispose();}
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
  if(!cfg.on){this.cfg.x=0;this.initial=false;for(const c of this.chains)c.state={};for(const p of this.proxies)resetClothProxy(p);return}
  if(!this.meshes.some(m=>m.visible)){this.cfg.x=0;this.initial=false;for(const c of this.chains)c.state={};for(const p of this.proxies)resetClothProxy(p);return}
  const P=this.P,H=P.H*P.model.matrixWorld.getMaxScaleOnAxis(),pos=k=>this.bones[k]?.getWorldPosition(new V());
  const hip=pos('hips'),chest=pos('chest'),neck=pos('neck'),head=pos('head');if(!hip||!chest||!neck||!head){this.cfg.x=0;return}
  const entries=[],put=(a,b,r,arm=false)=>{if(a&&b)entries.push({a,b,r:H*r,arm})};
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
    put(a,b,this.armRadii['upperArm'+suffix+'_'+s],true);put(b,c,this.armRadii['forearm'+suffix+'_'+s],true);
    if(b&&c){const wrist='wrist'+suffix+'_'+s,tip=this.handTips[wrist]?this.bones[wrist].localToWorld(this.handTips[wrist].clone()):c.clone().addScaledVector(c.clone().sub(b).normalize(),H*.07);put(c,tip,this.armRadii['hand'+suffix+'_'+s],true);}
   }
   put(pos('hip_'+s),pos('knee_'+s),.057);
  }
  put(head,head.clone().addScaledVector(this.up,H*.065),.059);
  this.solveChains(entries,torso,H,cfg,dt);
  P.model.updateMatrixWorld(true);
  const center=hip.clone().lerp(chest,.6),preferred=new V(),push=new V(),closest=new V(),d=new V();
  const pad=H*.014*cfg.clearance*(1+.25*cfg.puff),reach=H*.045,maxPush=H*.035;
  const collide=(point,anchor,free)=>{
    preferred.copy(anchor).sub(center);preferred.addScaledVector(this.up,-preferred.dot(this.up));
    if(preferred.lengthSq()<1e-8)preferred.copy(this.front).negate();else preferred.normalize();
    for(const e of entries){
      const r=e.r+pad,extra=e.arm?reach:0;
      if(point.x<Math.min(e.a.x,e.b.x)-r-extra||point.x>Math.max(e.a.x,e.b.x)+r+extra||
         point.y<Math.min(e.a.y,e.b.y)-r-extra||point.y>Math.max(e.a.y,e.b.y)+r+extra||
         point.z<Math.min(e.a.z,e.b.z)-r-extra||point.z>Math.max(e.a.z,e.b.z)+r+extra)continue;
      d.copy(e.b).sub(e.a);closest.copy(e.a).addScaledVector(d,clamp(push.copy(point).sub(e.a).dot(d)/Math.max(d.lengthSq(),1e-9),0,1));
      push.copy(point).sub(closest);const len=push.length();
      if(len<r){if(len>1e-7)push.multiplyScalar((r-len)/len);else push.copy(preferred).multiplyScalar(r);point.add(push.clampLength(0,maxPush))}
      else if(e.arm&&len<r+reach){clothOutwardOffset(point,e.a,e.b,r,preferred,reach,push);point.add(push.clampLength(0,maxPush))}
    }
    for(const e of torso){const max=Math.max(...e.radii)+pad;if(point.distanceToSquared(e.center)>max*max)continue;point.add(clothEllipsoidOffset(point,e.center,e.axes,e.radii,pad,preferred,push).clampLength(0,maxPush))}
  };
  for(const proxy of this.proxies){
    if(!proxy.mesh.visible){resetClothProxy(proxy);continue}
    simulateClothProxy(proxy,dt,H,H/P.H,WORLD_UP,cfg,collide);
    for(const n of proxy.nodes){const k=(proxy.atlasStart+n.id)*4;n.delta.toArray(this.simData,k);this.simData[k+3]=1}
  }
  if(this.proxies.length)this.simTex.needsUpdate=true;
  const alpha=1-Math.exp(-Math.min(.1,Math.max(0,dt))*(5+cfg.recovery*17));
  for(let i=0;i<MAX;i++){const e=entries[i];if(!e){this.A[i].set(0,0,0,0);this.B[i].set(0,0,0,0);this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);continue}
   this.A[i].set(e.a.x,e.a.y,e.a.z,e.r);this.B[i].set(e.b.x,e.b.y,e.b.z,e.arm?1:0);
   if(!this.initial||(this.TA[i].x-this.A[i].x)**2+(this.TA[i].y-this.A[i].y)**2+(this.TA[i].z-this.A[i].z)**2>H*H*.16){this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);}
   else{this.TA[i].lerp(this.A[i],alpha);this.TB[i].lerp(this.B[i],alpha)}
  }
  this.initial=true;this.cfg.set(1,H*.014*cfg.clearance,cfg.puff,H*.10);
 }
}
