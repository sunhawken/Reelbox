// Lightweight accessory cloth envelope. GPU vertex clearance handles both
// authored and Auto Arms motion without a CPU collision pass over the mesh.
import * as THREE from 'three';
import {ranniName} from './ranni-rig.js';
const V=THREE.Vector3,M=THREE.Matrix4,MAX=18,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const RANNI_CLOTH_DEFAULTS={on:true,clearance:1,puff:.65,recovery:.65};
export function clothSettings(v={}){const d=RANNI_CLOTH_DEFAULTS,f=(k,a,b)=>clamp(Number.isFinite(v?.[k])?v[k]:d[k],a,b);return {on:v?.on!==false,clearance:f('clearance',.5,1.6),puff:f('puff',0,1.5),recovery:f('recovery',0,1)}}
export function closestCapsulePoint(p,a,b,out=new V()){const d=b.clone().sub(a),t=clamp(p.clone().sub(a).dot(d)/Math.max(d.lengthSq(),1e-9),0,1);return out.copy(a).addScaledVector(d,t)}
export function clothCapsuleOffset(p,a,b,r,preferred=new V(1,0,0),out=new V()){
 const c=closestCapsulePoint(p,a,b),d=out.copy(p).sub(c),l=d.length();if(l>=r)return out.set(0,0,0);if(l<1e-7)d.copy(preferred).normalize();else d.divideScalar(l);return d.multiplyScalar(r-l);
}
const isCape=o=>/mant(?:le)? mesh|cape|cloak/i.test(ranniName(o));
const isHat=o=>/ranni hat/i.test(ranniName(o));
const make=()=>Array.from({length:MAX},()=>new THREE.Vector4());
const SHADER=`
attribute float rbClothWeight;
uniform vec4 rbClothA[${MAX}], rbClothB[${MAX}], rbClothTrailA[${MAX}], rbClothTrailB[${MAX}];
uniform vec4 rbClothConfig;
vec3 rbClothPush(vec3 p,vec4 a,vec4 b,float pad,vec3 fallback){
 vec3 ab=b.xyz-a.xyz;float t=clamp(dot(p-a.xyz,ab)/max(dot(ab,ab),1e-9),0.,1.);
 vec3 d=p-(a.xyz+t*ab);float len=length(d),radius=a.w+pad;
 if(a.w<=0.||len>=radius)return vec3(0.);
 return (len>1e-6?d/len:fallback)*(radius-len);
}
`;
export class RanniCloth{
 constructor(P){
  this.P=P;this.A=make();this.B=make();this.TA=make();this.TB=make();this.cfg=new THREE.Vector4();this.meshes=[];this.patched=new WeakSet();this.initial=false;this.ok=false;
  if(!P?.ok||!P.ranni)return;
  this.bones=Object.fromEntries(Object.entries(P.found).map(([k,n])=>[k,P.bones.find(b=>b.name===n)]));
  this.p=new V();this.world=new M();
  P.model.traverse(o=>{
   if(!o.isMesh||!o.geometry?.attributes.position||(!isCape(o)&&!isHat(o)))return;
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
  this.ok=this.meshes.length>0;
 }
 patch(mat){
  const old=mat.onBeforeCompile,key=mat.customProgramCacheKey(),self=this;
  mat.onBeforeCompile=function(s,r){
   old.call(this,s,r);
   for(const [name,value] of Object.entries({rbClothA:self.A,rbClothB:self.B,rbClothTrailA:self.TA,rbClothTrailB:self.TB,rbClothConfig:self.cfg}))s.uniforms[name]={value};
   s.vertexShader=SHADER+s.vertexShader.replace('#include <project_vertex>',`
   if(rbClothConfig.x>0. && rbClothWeight>.001 && abs(determinant(mat3(modelMatrix)))>1e-10){
    vec3 pos=(modelMatrix*vec4(transformed,1.)).xyz, start=pos;
    vec3 fallback=normalize(vec3(pos.x-rbClothA[0].x,0.0001,pos.z-rbClothA[0].z));
    // The lagged envelope forms a soft bulge; current capsules remain a
    // separate hard clearance pass, so moving arms cannot simply drag it behind.
    for(int i=0;i<${MAX};i++){
      pos+=rbClothPush(pos,rbClothTrailA[i],rbClothTrailB[i],rbClothConfig.y*rbClothConfig.z,fallback)*rbClothConfig.z*.45;
    }
    for(int pass=0;pass<2;pass++)for(int i=0;i<${MAX};i++)pos+=rbClothPush(pos,rbClothA[i],rbClothB[i],rbClothConfig.y,fallback);
    vec3 d=pos-start;float l=length(d);
    transformed+=inverse(mat3(modelMatrix))*d*rbClothWeight*min(1.,rbClothConfig.w/max(l,1e-6));
   }
   #include <project_vertex>`);
  };mat.customProgramCacheKey=()=>key+'-ranni-cloth-1';mat.needsUpdate=true;
 }
 step(dt,value){
  if(!this.ok)return;const cfg=clothSettings(value);
  if(!cfg.on){this.cfg.x=0;this.initial=false;return}
  if(!this.meshes.some(m=>m.visible)){this.cfg.x=0;this.initial=false;return}
  const P=this.P,H=P.H*P.model.matrixWorld.getMaxScaleOnAxis(),pos=k=>this.bones[k]?.getWorldPosition(new V());
  const hip=pos('hips'),chest=pos('chest'),neck=pos('neck'),head=pos('head');if(!hip||!chest||!neck||!head){this.cfg.x=0;return}
  const entries=[],put=(a,b,r)=>{if(a&&b)entries.push({a,b,r:H*r})};
  put(hip,chest,.095);put(chest,neck,.077);put(neck,head,.055);
  for(const s of ['L','R']){
   for(const suffix of ['','2']){
    const a=pos('shoulder'+suffix+'_'+s),b=pos('elbow'+suffix+'_'+s),c=pos('wrist'+suffix+'_'+s);
    put(a,b,.032);put(b,c,.027);
    if(b&&c)put(c,c.clone().addScaledVector(c.clone().sub(b).normalize(),H*.054),.034);
   }
   put(pos('hip_'+s),pos('knee_'+s),.057);
  }
  const alpha=1-Math.exp(-Math.min(.1,Math.max(0,dt))*(5+cfg.recovery*17));
  for(let i=0;i<MAX;i++){const e=entries[i];if(!e){this.A[i].set(0,0,0,0);this.B[i].set(0,0,0,0);this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);continue}
   this.A[i].set(e.a.x,e.a.y,e.a.z,e.r);this.B[i].set(e.b.x,e.b.y,e.b.z,0);
   if(!this.initial||(this.TA[i].x-this.A[i].x)**2+(this.TA[i].y-this.A[i].y)**2+(this.TA[i].z-this.A[i].z)**2>H*H*.16){this.TA[i].copy(this.A[i]);this.TB[i].copy(this.B[i]);}
   else{this.TA[i].lerp(this.A[i],alpha);this.TB[i].lerp(this.B[i],alpha)}
  }
  this.initial=true;this.cfg.set(1,H*.009*cfg.clearance,cfg.puff,H*.13);
 }
}
