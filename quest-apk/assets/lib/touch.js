import {buildFaces,sweep} from './surface.js';
import {BoneEdit} from './bone-edit.js';
import * as T from 'three';
import {ik2,XR_FINGER,fingerTipWorld,significantScaleChange} from './vr.js';
const V=T.Vector3,Q=T.Quaternion,M=T.Matrix4;
const clamp=T.MathUtils.clamp,up=new V(0,1,0);
const defaults={wearBody:true,show:true,collide:true,grab:true,block:true,haptics:true,breast:65,glute:50,rebound:60,reach:0};
const key='quest-touch-7';
const profiles=new WeakMap();
const shaderHead=`
attribute vec4 qRegion;
attribute vec2 qArmMask;
uniform float qWear;
uniform vec4 qAt[2];
uniform vec4 qPad[10];
uniform vec3 qPillow;
uniform vec3 qPush[2];
uniform vec3 qSpring[4];`;
const shaderBody=`
{
 vec3 at=(modelMatrix*vec4(transformed,1.)).xyz;
 vec3 delta=qSpring[0]*qRegion.x+qSpring[1]*qRegion.y+qSpring[2]*qRegion.z+qSpring[3]*qRegion.w;
 for(int i=0;i<2;i++){
  if(qAt[i].w>0. && (qWear<.5 || qArmMask[i]<.5)){
   vec3 gap=at-qAt[i].xyz;
   float u=max(0.,1.-dot(gap,gap)/(qAt[i].w*qAt[i].w));
   float wt=u*u*u;
   delta+=qPush[i]*wt;
   if(qPillow.x>0. && u>0.){
    float power=length(qPush[i]);
    vec3 inward=qPush[i]/max(.00001,power);
    vec3 radial=gap-inward*dot(gap,inward);
    float ring=u*(1.-u)*4.;
    // Raised lip around the palm and individual depressions under each finger.
    delta+=(radial/max(.001,qAt[i].w)-inward*.44)*ring*power*qPillow.y*.42;
    float pad=0.;
    for(int j=0;j<5;j++){
     vec4 tip=qPad[i*5+j];
     vec3 diff=at-tip.xyz;
     float fall=max(0.,1.-dot(diff,diff)/max(.000001,qPillow.z*qPillow.z));
     pad=max(pad,fall*fall*tip.w);
    }
    delta+=inward*min(.012,power*.55)*pad;
   }
   vec3 n=qPush[i]/max(.00001,length(qPush[i]));
   delta+=(gap-n*dot(gap,n))*u*(1.-u)*min(.44,length(qPush[i])*10.);
  }
 }

 // A singular transform or corrupt sample must never launch a vertex.
 if(dot(delta,delta)>1e-12 && dot(delta,delta)<.09 && abs(determinant(mat3(modelMatrix)))>1e-14){
   transformed+=inverse(mat3(modelMatrix))*delta;
 }
}
`;
function install(mat,u){
 if(!mat)return;
 const record=profiles.get(mat);
 if(record){for(const name in u)record.u[name].value=u[name].value;return}
 const holder={u};profiles.set(mat,holder);
 const prior=mat.onBeforeCompile,cache=mat.customProgramCacheKey,base=cache.call(mat);
 mat.onBeforeCompile=function(sh,r){
  prior.call(this,sh,r);
  Object.assign(sh.uniforms,holder.u);
  sh.vertexShader=shaderHead+'\n'+sh.vertexShader.replace('#include <project_vertex>',shaderBody+'\n#include <project_vertex>');
 };
 mat.customProgramCacheKey=()=>base+'|contact8';mat.needsUpdate=true;
}
class Glove{
 constructor(scene,side){
  this.side=side;this.sign=side==='L'?1:-1;
  const mat=new T.MeshStandardMaterial({roughness:.52,metalness:.12});
  this.mesh=new T.InstancedMesh(new T.SphereGeometry(1,12,8),mat,60);
  this.mesh.frustumCulled=false;this.mesh.visible=false;scene.add(this.mesh);
  this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  this.accent=new T.Color(side==='L'?0x4af8cf:0xffb54d);
  this.dark=new T.Color(0x273950);this.light=new T.Color(0xc3d5e4);
  this.offset=new V();this.lastPulse=0;
 }
 pose(h,reach){
  const f=h.dir.clone().normalize(),n=h.palm.clone().normalize(),a=h.across?.clone()||new V().crossVectors(n,f).multiplyScalar(this.sign);
  a.addScaledVector(f,-a.dot(f)).normalize();
  const w=h.wrist.clone().addScaledVector(f,reach*.01),j=h.joints;
  const point=(x,z,y=0)=>w.clone().addScaledVector(a,x).addScaledVector(f,z).addScaledVector(n,y);
  const chains=[];
  for(const [i,[name,keys]] of Object.entries(XR_FINGER).entries()){
   const thumb=i===0,pts=[];
   if(j&&keys.every(k=>j[k]))for(const k of keys)pts.push(j[k].clone().addScaledVector(f,reach*.01));
   else{
    let p=point(thumb?.028:(2.5-i)*.019,thumb?.02:.025);pts.push(p);
    const lengths=thumb?[.032,.027,.022]:[.063,.041,.025,.02],curl=i===1?h.curl?.trigger:h.curl?.grip;
    lengths.forEach((l,k)=>{
     const ang=(curl||0)*(thumb?.5:k*.78);
     const dir=f.clone().multiplyScalar(Math.cos(ang)).addScaledVector(n,Math.sin(ang)).addScaledVector(a,thumb?.65-(curl||0)*.9:0).normalize();
     p=p.clone().addScaledVector(dir,l*(i===4?.84:1));pts.push(p);
    });
   }
   chains.push(pts);
  }
  this.chains=chains;this.w=w;this.axis=a;this.normal=n;this.f=f;
  this.center=point(0,.048,.007);
  const thumb=chains[0].at(-1),index=chains[1].at(-1);
  this.pinched=j?thumb.distanceTo(index)<(this.pinched?.038:.023):(h.curl?.grip||0)>.55;
  this.anchor=j?index.clone().lerp(thumb,.5):this.center.clone();
  this.probes=[[this.center,.036],[w,.023]];
  for(const chain of chains)for(let k=1;k<chain.length;k++)this.probes.push([chain[k],k===1?.014:.011]);
 }
 draw(){
  const mesh=this.mesh,mat=new M(),rot=new Q();let i=0;
  const put=(p,q,s,color)=>{mat.compose(p,q,s);mesh.setMatrixAt(i,mat);mesh.setColorAt(i++,color)};
  const segment=(a,b,r,c)=>{
   const d=b.clone().sub(a),l=d.length();if(l<.0001)return;
   put(a.clone().lerp(b,.5),rot.setFromUnitVectors(up,d.normalize()),new V(r,l*.5+r*.6,r),c);
  };
  const x=this.axis.clone().multiplyScalar(this.sign),z=this.f;
  rot.setFromRotationMatrix(new M().makeBasis(x,new V().crossVectors(z,x).normalize(),z));
  const led=this.hold?new T.Color(0xffda68):this.contact?new T.Color(0x65ff93):this.accent;
  put(this.w.clone().addScaledVector(z,.043),rot,new V(.044,.021,.058),this.dark);
  put(this.w.clone().addScaledVector(z,.05).addScaledVector(this.normal,-.014),rot,new V(.037,.011,.04),this.light);
  put(this.w,rot,new V(.036,.026,.021),this.dark);
  put(this.w.clone().addScaledVector(z,-.009),rot,new V(.036,.026,.007),led);
  for(const [i,chain] of this.chains.entries()){
   for(let k=i===0?0:1;k<chain.length-1;k++){
    const r=(i===0?.012:i===4?.008:.0098)*(1-.05*k);
    segment(chain[k],chain[k+1],r,this.light);
    put(chain[k],new Q(),new V(r,r,r),this.dark);
   }
   put(chain.at(-1),new Q(),new V(.008,.008,.008),led);
  }
  mesh.count=i;mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;
  mesh.position.copy(this.offset);mesh.visible=true;
 }
 dispose(){this.mesh.removeFromParent();this.mesh.dispose();this.mesh.geometry.dispose();this.mesh.material.dispose()}
}
const prepared=new WeakMap();
function uniforms(){
 const vec=n=>Array.from({length:n},()=>new V());
 return {qPillow:{value:new V()},qPad:{value:Array.from({length:10},()=>new T.Vector4(0,0,0,0))},qWear:{value:0},qAt:{value:[new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)]},qPush:{value:vec(2)},qSpring:{value:vec(4)}};
}
export class Touch{
 static warm(model,P){
  if(prepared.has(model))return;
  model.updateMatrixWorld(true);
  const tmp=Object.assign(Object.create(Touch.prototype),{model,P,rows:[]});
  tmp.prepare();
  const u=uniforms(),patched=new WeakSet();
  for(const {m} of tmp.rows)for(const mat of [m.material].flat()){
   if(mat&&!patched.has(mat)){install(mat,u);patched.add(mat)}
  }
  prepared.set(model,{rows:tmp.rows,surfaceScale:tmp.surfaceScale,ready:true,u,patched});
 }
 constructor(vr,model,P){
  this.vr=vr;this.model=model;this.P=P;
  this.cfg={...defaults};try{Object.assign(this.cfg,JSON.parse(localStorage.getItem(key)||'{}'))}catch{}
  this.hands=['L','R'].map(s=>new Glove(vr.scene,s));
  this.rows=[];this.limbs=[];this.changes=[];this.cloud=[];
  const vec=n=>Array.from({length:n},()=>new V());
  this.u=uniforms();Object.assign(this,prepared.get(model));
  this.vel=vec(4);this.force=vec(4);this.lastWorldScale=model.matrixWorld.getMaxScaleOnAxis();
  if(P?.ok)for(const sd of ['L','R'])for(const leg of [false,true]){
   const names=leg?['hip','knee','ankle']:['shoulder','elbow','wrist'];
   const bones=names.map(n=>P.bones.find(b=>b.name===P.found[n+'_'+sd]));
   if(bones.every(Boolean))this.limbs.push({sd,leg,bones,parts:(leg?['thigh','shin','foot']:['upperArm','forearm','hand']).map(k=>k+'_'+sd),delta:new V(),vel:new V()});
  }
  this.edit=new BoneEdit(this);
  vr.limitMove=(pos,dir)=>this.limit(pos,dir);
 }
 save(){try{localStorage.setItem(key,JSON.stringify(this.cfg))}catch{}}
 // Sweeps, anchored grabs and deformation impulses are in world metres.
 // Resizing invalidates these cached locations, not the rig or settings.
 syncScale(){
  const current=this.model.matrixWorld.getMaxScaleOnAxis(),changed=significantScaleChange(this.lastWorldScale,current);
  this.lastWorldScale=current;
  if(!changed)return false;
  this.edit.reset();this.vr.gripping=false;this.count=0;
  for(const h of this.hands){h.prev=h.lock=h.hold=h.pull=h.edit=h.cached=null;h.contact=h.pinched=false;h.offset.set(0,0,0);h.mesh.visible=false}
  for(const at of [...this.u.qAt.value,...this.u.qPad.value])at.set(0,0,0,0);
  for(const v of [...this.u.qSpring.value,...this.u.qPush.value,...this.force,...this.vel])v.set(0,0,0);
  return true;
 }
 prepare(){
  const P=this.P,obj=this.model,inv=obj.matrixWorld.clone().invert(),v=new V(),cells=new Set();
  const H=P?.H||1.8/obj.matrixWorld.getMaxScaleOnAxis(),B=P?.basis;
  const hip=P?.J?.hips,sh=P?.J?.shoulder_L;
  obj.traverseVisible(m=>{
   if(!m.isMesh||!m.geometry?.attributes.position)return;
   const g=m.geometry,attr=g.attributes,pos=attr.position,weights=new Float32Array(pos.count*4),toObj=new M().multiplyMatrices(inv,m.matrixWorld);
   const arms=new Uint8Array(pos.count),mask=new Float32Array(pos.count*2);
   const indices=[],regions=[],buckets=new Uint32Array(pos.count);
   const groups=new Map();
   const allow=!/hair|brow|lash|teeth|tongue/i.test(m.name);
   if(!allow)return;
   const labels=m.skeleton?.bones.map(b=>/breast|bust|boob|^bob[._]|top_pec/i.test(b.name)?1:/butt|glut|ass_squish/i.test(b.name)?2:0);
   for(let i=0;i<pos.count;i++){
    v.fromBufferAttribute(pos,i).applyMatrix4(toObj);
    const x=B?v.dot(B.left):v.x,z=B?v.dot(B.fwd):v.z,y=v.y;
    let region=-1,w=0;
    if(allow&&hip&&sh&&Math.abs(x)<H*.20){
     let breast=0,glute=0;
     if(labels&&attr.skinIndex)for(let j=0;j<4;j++){
      const kind=labels[attr.skinIndex.getComponent(i,j)];
      if(kind===1)breast+=attr.skinWeight.getComponent(i,j);
      if(kind===2)glute+=attr.skinWeight.getComponent(i,j);
     }
     const fall=(a,b)=>clamp((b-Math.abs(a))/Math.max(b*.45,.0001),0,1);
     const side=clamp(Math.abs(x)/(.022*H),0,1);
     const chestZ=z-sh.dot(B.fwd),hipZ=z-hip.dot(B.fwd);
     if(chestZ>.02*H)breast=Math.max(breast,fall(y-sh.y+.058*H,.105*H)*fall(Math.abs(x)-.057*H,.085*H)*clamp(chestZ/(.073*H),0,1));
     if(hipZ<-.02*H)glute=Math.max(glute,fall(y-hip.y+.063*H,.114*H)*fall(Math.abs(x)-.06*H,.088*H)*clamp(-hipZ/(.072*H),0,1));
     w=Math.max(breast,glute)*side;
     if(w>.005){region=(breast>=glute?0:2)+(x<0?1:0);weights[4*i+region]=w}
    }
 
    if(attr.skinIndex&&P?.assign){
     const bone=m.skeleton.bones[attr.skinIndex.getX(i)];
     // Exclude the driving limb from its own sweep and shader, not the other hand.
     const seg=P.assign.get(bone)?.name||'';
     if(/^(upperArm|forearm|hand)_[LR]$/.test(seg)){
      const side=seg.endsWith('_L')?0:1;
      mask[2*i+side]=1;arms[i]=1<<side;
     }
     if(/^(upperArm|forearm|hand|thigh|shin|foot|head)/.test(P.assign.get(bone)?.name||'')&&!/breast|bust|boob|^bob[._]|top_pec|glut|butt|ass_squish/i.test(bone?.name||'')){
      weights.fill(0,i*4,i*4+4);w=0;
     }
    }
    const k=Math.floor(v.x*72/H)+512*Math.floor(v.y*72/H)+262144*Math.floor(v.z*72/H);
    if(!groups.has(k)){groups.set(k,indices.length);indices.push(i);regions.push(w>.15?region:-1)}
    buckets[i]=groups.get(k);
   }
   g.setAttribute('qRegion',new T.BufferAttribute(weights,4));
   g.setAttribute('qArmMask',new T.BufferAttribute(mask,2));
   const row={m,indices,regions,arms};this.rows.push(row);
   this.surfaceScale=obj.matrixWorld.getMaxScaleOnAxis();
   buildFaces(row,buckets,H*this.surfaceScale/72);
  });
  this.ready=true;
 }
 sample(){
  let n=0;
  for(const row of this.rows){
   const {m,indices,regions}=row;row.base=n;
   if(!m.visible)continue;
   for(const mat of Array.isArray(m.material)?m.material:[m.material])if(!this.patched.has(mat)){install(mat,this.u);this.patched.add(mat)}
   for(let k=0;k<indices.length;k++){

    const p=this.cloud[n]||(this.cloud[n]=new V());m.getVertexPosition(indices[k],p);p.applyMatrix4(m.matrixWorld);
    if(!Number.isFinite(p.x+p.y+p.z))p.set(1e6,1e6,1e6);
    p.region=regions[k];n++;
   }
  }
  this.count=n;
 }
 limit(pos,dir){
  if(!this.cfg.block||!this.vr.opts.view||!this.count)return;
  const center=new V().setFromMatrixPosition(this.model.parent.matrixWorld);
  const outward=new V(pos.x-center.x,0,pos.z-center.z);
  if(outward.dot(dir)>=0)return;
  const length=dir.length();if(length<.00001)return;
  const radius=.218;
  let best=0,bx=0,bz=0;
  for(let i=0;i<this.count;i++){
   const p=this.cloud[i];if(p.y<.22||p.y>pos.y+.12)continue;
   const dx=pos.x-p.x,dz=pos.z-p.z,d2=dx*dx+dz*dz;
   if(d2>(radius+length)**2||d2<1e-8)continue;
   const d=Math.sqrt(d2),inward=-(dx*dir.x+dz*dir.z)/d;
   if(inward<=0||d-inward>radius)continue;
   if(inward>best){best=inward;bx=dx/d;bz=dz/d}
  }
  if(best>0){dir.x+=bx*best;dir.z+=bz*best}
 }
 restore(){
  for(const [b,m] of this.changes){b.matrix.copy(m);m.decompose(b.position,b.quaternion,b.scale);b.matrixWorldNeedsUpdate=true}
  this.changes.length=0;
 }
 solve(dt){
  const map=new Map(),P=this.P;
  for(const limb of this.limbs){
   const hand=this.hands.find(h=>h.hold===limb);
   const [a,b,c]=limb.bones.map(b=>new V().setFromMatrixPosition(b.matrixWorld));
   const goal=hand?hand.anchor.clone().add(hand.gripOffset).sub(c).clampLength(0,.85):new V();
   if(!hand&&limb.delta.lengthSq()+limb.vel.lengthSq()<1e-7)continue;
   if(!Number.isFinite(goal.lengthSq())){limb.delta.set(0,0,0);limb.vel.set(0,0,0);continue}
   const k=hand?29:15;
   for(let t=dt;t>0;t-=.008){
    const h=Math.min(t,.008);
    limb.vel.addScaledVector(goal.clone().sub(limb.delta),k*k*h).multiplyScalar(Math.exp(-1.65*k*h));
    limb.delta.addScaledVector(limb.vel,h);
   }
   const dest=c.clone().add(limb.delta);dest.y=Math.max(.03,dest.y);
   const axis=c.clone().sub(a).normalize(),pole=b.clone().sub(a);
   pole.addScaledVector(axis,-pole.dot(axis));
   if(pole.lengthSq()<.001)pole.set(0,limb.leg?0:-1,limb.leg?1:-.4).transformDirection(this.model.matrixWorld);
   const result=ik2(a,dest,a.distanceTo(b),b.distanceTo(c),pole.normalize());
   const turn=(o,d,from,to)=>new M().makeTranslation(...to.toArray()).multiply(new M().makeRotationFromQuaternion(new Q().setFromUnitVectors(o.normalize(),d))).multiply(new M().makeTranslation(-from.x,-from.y,-from.z));
   map.set(limb.parts[0],turn(b.clone().sub(a),result.d1,a,a));
   const lower=turn(c.clone().sub(b),result.d2,b,result.mid);map.set(limb.parts[1],lower);map.set(limb.parts[2],lower);
  }
  this.applyTransforms(map);
 }
 applyTransforms(map){
  const P=this.P;
  if(!map.size)return;
  const moved=new Set(),old=new M(),local=new M();
  for(const bone of P.bones){
   const trans=map.get(P.assign.get(bone)?.name);
   if(!trans&&!moved.has(bone.parent))continue;
   old.copy(bone.matrixWorld);this.changes.push([bone,bone.matrix.clone()]);
   if(trans)bone.matrixWorld.multiplyMatrices(trans,old);
   else bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld,bone.matrix);
   moved.add(bone);
   local.copy(bone.parent.matrixWorld).invert().multiply(bone.matrixWorld);
   if(!local.elements.every(Number.isFinite)||local.getMaxScaleOnAxis()>Math.max(1,bone.matrix.getMaxScaleOnAxis())*5){
    this.restore();this.model.updateMatrixWorld(true);return;
   }
   local.decompose(bone.position,bone.quaternion,bone.scale);bone.matrix.copy(local);bone.matrixWorldNeedsUpdate=false;
  }
  this.model.updateMatrixWorld(true);
 }
 pulse(h,strength){
  if(!this.cfg.haptics||performance.now()-h.lastPulse<105)return;
  const side=h.side==='L'?'left':'right';
  for(const src of this.vr.session.inputSources)if(src.handedness===side&&!src.hand){
   try{src.gamepad?.hapticActuators?.[0]?.pulse(strength,32)?.catch(()=>{})}catch{}
  }
  h.lastPulse=performance.now();
 }
 contact(h,i,dt){
  const at=this.u.qAt.value[i],push=this.u.qPush.value[i];
  this.u.qPillow.value.set(this.pillow?.on?1:0,this.pillow?.rim??0,.032*(this.pillow?.radius??1));
  if(h.hold||h.edit){h.prev=null;h.lock=null}
  else h.lock=sweep(this,h);
  if(this.worn&&h.lock&&h.trackedWrist){
   const outward=h.trackedWrist.clone().sub(h.lock.point);
   if(outward.length()>h.contactReach&&outward.dot(h.lock.normal)>0){
    h.lock=h.prev=null;

   }
  }
  if(!h.lock){
   h.contact=false;h.offset.set(0,0,0);push.multiplyScalar(Math.exp(-(this.pillow?.on?12:19)*dt));
   if(push.lengthSq()<1e-8)at.w=0;
   return;
  }
  const {point}=h.lock;
  let deepest=h.lock.depth;
  // Constrain the entire contact patch, including fingers crossing after first impact.
  const rel=new V();
  for(const [p,r] of h.probes){
   rel.subVectors(p,point);
   const gap=rel.dot(h.lock.normal);
   if(rel.lengthSq()-gap*gap<(.078+r)**2)deepest=Math.max(deepest,r+.003-gap);
  }
  const normal=h.lock.normal,region=point.region,soft=region<0?.16:(region<2?this.cfg.breast:this.cfg.glute)/100;
  const skin=this.pillow,active=!!skin?.on;
  const softness=active?Math.max(.43,soft):soft;
  const indent=Math.min(.052,(active?.058*skin.depth:.046)*softness*Math.tanh(Math.max(0,deepest)/.064));
  if(active){
   const tips=h.tips||h.chains?.map(c=>c.at(-1))||[];
   for(let j=0;j<5;j++){
    const pad=this.u.qPad.value[i*5+j],tip=tips[j];
    if(!tip){pad.w=0;continue}
    const gap=rel.subVectors(tip,point).dot(normal);
    const weight=clamp((.022-gap)/.023,0,1);
    rel.copy(tip).addScaledVector(normal,-gap);
    pad.set(rel.x,rel.y,rel.z,weight);
   }
  }
  const delta=normal.clone().multiplyScalar(-indent);
  if(!h.contact)this.pulse(h,clamp(deepest*20,.18,.75));
  h.contact=true;

  if(!at.w||new V(at.x,at.y,at.z).distanceTo(point)>.15)push.set(0,0,0);
  at.set(point.x,point.y,point.z,(region<0?.085:.125)*(active?skin.radius:1));
  if(region>=2&&h.pinched&&h.pull&&h.pull.distanceTo(h.anchor)<.17){
   const diff=h.anchor.clone().sub(h.pull).clampLength(0,.07);
   delta.addScaledVector(diff,soft).clampLength(0,.07);
  }
  if(this.worn||region===0||region===1){
   // Keep compression normal to the surface and unload immediately on retreat.
   const depth=Math.min(indent,Math.max(0,-push.dot(normal)));
   push.copy(normal).multiplyScalar(-depth);
  }
  push.lerp(delta,1-Math.exp(-44*dt));
  const sink=Math.min(indent,Math.max(0,-push.dot(normal))*.72);
  h.offset.copy(normal).multiplyScalar(Math.max(0,deepest-sink));
  if(region>=0)this.force[region].addScaledVector(delta,.54);
 }
 wear(inp,dt,solver){
  if(!inp||!solver?.ok||!this.cfg.wearBody){this.update(null,dt,false);return}
  if(!this.worn){this.update(null,dt,false);this.worn=true}
  this.u.qWear.value=1;
  this.model.updateMatrixWorld(true);this.syncScale();
  if(!this.ready){this.patched=new WeakSet();this.prepare()}
  if(inp.hands.L||inp.hands.R)this.sample();this.count=0;
  for(const f of this.force)f.set(0,0,0);
  const map=new Map();
  for(const [i,h] of this.hands.entries()){
   const arm=this.limbs.find(l=>!l.leg&&l.sd===h.side);
   h.mesh.visible=false;h.pinched=false;h.hold=h.pull=h.edit=null;
   if(!arm||!inp.hands[h.side]||this.busy?.has(h.side)){
    this.u.qAt.value[i].w=0;this.u.qPush.value[i].set(0,0,0);h.offset.set(0,0,0);h.lock=h.prev=null;h.contact=false;continue;
   }
   const [shoulder,elbow,wrist]=arm.bones.map(b=>new V().setFromMatrixPosition(b.matrixWorld));
   const scale=solver.ws(),s=clamp(scale*this.P.H/1.7,.45,2);
   const fingers=solver.fingers[h.side],knuckles=new V();let count=0;
   h.probes=[];h.tips=[];
   for(const [name,list] of Object.entries(fingers)){
    for(let j=0;j<list.length;j++){
     const it=list[j],p=new V().setFromMatrixPosition(it.b.matrixWorld);
     if(!j&&name!=='thumb'){knuckles.add(p);count++}
     h.probes.push([p,(j?.01:.013)*s]);
     if(j===list.length-1){
      const point=fingerTipWorld(it);h.probes.push([point,.009*s]);h.tips.push(point);
     }
    }
   }
   if(count)knuckles.divideScalar(count);
   else{
    const axis=solver.P.segs.get('hand_'+h.side)?.restDir?.clone();
    if(!axis)continue;
    axis.applyQuaternion(solver.P.cur.R.get('hand_'+h.side)).transformDirection(this.model.matrixWorld);
    knuckles.copy(wrist).addScaledVector(axis,.085*s);
   }
   h.probes.push([wrist.clone().lerp(knuckles,.58),.032*s],[knuckles,.024*s],[wrist,.024*s]);
   // Sweep the driven hand, which can differ from the hardware wrist at reach limits.
   h.trackedWrist=wrist;
   h.contactReach=.34*s;
   this.contact(h,i,dt);
   // Start the next sweep at the blocked virtual hand, never behind the skin.
   if(h.lock&&h.prev){
    const outside=h.offset.clone().addScaledVector(h.lock.normal,.004+this.u.qPush.value[i].length());
    for(const p of h.prev)p.add(outside);
   }
   if(h.offset.lengthSq()<1e-6)continue;
   const dest=wrist.clone().add(h.offset);
   const pole=elbow.clone().sub(shoulder).normalize();
   const result=ik2(shoulder,dest,elbow.distanceTo(shoulder),wrist.distanceTo(elbow),pole);
   const rotate=(a,b,from,to)=>new M().makeTranslation(...to.toArray()).multiply(new M().makeRotationFromQuaternion(new Q().setFromUnitVectors(a.normalize(),b))).multiply(new M().makeTranslation(-from.x,-from.y,-from.z));
   map.set(arm.parts[0],rotate(elbow.clone().sub(shoulder),result.d1,shoulder,shoulder));
   map.set(arm.parts[1],rotate(wrist.clone().sub(elbow),result.d2,elbow,result.mid));
   map.set(arm.parts[2],new M().makeTranslation(...result.end.clone().sub(wrist).toArray()));
  }
  this.applyTransforms(map);this.springs(dt);
 }
 update(inp,dt,enabled){
  if(this.worn){
   this.worn=false;this.u.qWear.value=0;
   for(const h of this.hands){h.prev=h.lock=null;h.offset.set(0,0,0);h.contact=false}
   for(const at of this.u.qAt.value)at.w=0;
   for(const s of [...this.u.qSpring.value,...this.u.qPush.value,...this.vel])s.set(0,0,0);
  }
  this.vr.gripping=false;
  const active=enabled&&inp&&(this.cfg.show||this.edit.active),collide=active&&this.cfg.collide&&!this.ui;
  if(active){
   const hands={...inp.hands};
   for(const h of this.hands){
    if(hands[h.side]){h.cached=hands[h.side];h.missing=0}
    else if(h.cached&&(h.missing+=dt)<.085)hands[h.side]=h.cached;
   }
   inp={...inp,hands};
  }
  this.edit.group.visible=false;
  for(const f of this.force)f.set(0,0,0);
  if(!active){
   for(const h of this.hands){h.mesh.visible=false;h.cached=h.prev=h.hold=h.lock=h.pull=null;h.contact=false;h.offset.set(0,0,0)}
   for(const at of this.u.qAt.value)at.w=0;
   for(const s of [...this.u.qSpring.value,...this.u.qPush.value,...this.vel])s.set(0,0,0);
   for(const l of this.limbs){l.delta.set(0,0,0);l.vel.set(0,0,0)}
   this.count=0;return;
  }
  this.model.updateMatrixWorld(true);this.syncScale();
  if(!this.ready){this.patched=new WeakSet();this.prepare()}
  for(const h of this.hands){
   const input=inp.hands[h.side];h.mesh.visible=false;
   if(!input){h.cached=h.prev=h.hold=h.lock=h.pull=null;h.contact=h.pinched=false;continue}
   h.pose(input,this.cfg.reach);
   if(inp.pads?.[h.side]?.grip>.55)h.pinched=true;
   h.busy=this.busy?.has(h.side)&&!h.hold&&!h.contact;
   if(!h.pinched||!this.cfg.grab||!collide||h.busy||this.edit.active){h.hold=null;h.pull=null}
   else if(!h.hold){
    if(!h.pull||!h.contact)h.pull=h.anchor.clone();let best=.145;
    for(const l of this.limbs){
     if(this.hands.some(o=>o.hold===l))continue;
     const end=new V().setFromMatrixPosition(l.bones[2].matrixWorld).add(l.delta);
     const dist=end.distanceTo(h.anchor);
     if(dist<best){h.hold=l;h.gripOffset=end.sub(h.anchor);best=dist}
    }
    if(h.hold)this.pulse(h,.58);
   }
  }
  this.vr.gripping=this.hands.some(h=>h.hold||(h.pinched&&h.contact&&h.lock?.point.region>=2));
  if(collide&&!this.edit.active){
   // Elastic push on free wrists and ankles before a deliberate grip.
   for(const l of this.limbs){
    if(this.hands.some(h=>h.hold===l))continue;
    const end=new V().setFromMatrixPosition(l.bones[2].matrixWorld).add(l.delta);
    for(const hand of this.hands){
     if(!inp.hands[hand.side]||hand.hold)continue;
     const diff=end.clone().sub(hand.center),dist=diff.length(),radius=l.leg?.104:.076;
     if(dist<radius&&dist>.001)l.vel.addScaledVector(diff,(radius-dist)*Math.min(20,dt*640)/dist);
    }
   }
  }
  if(this.edit.active)this.edit.step(inp,dt);else this.solve(dt);
  if((collide&&(inp.hands.L||inp.hands.R))||this.cfg.block)this.sample();
  else this.count=0;
  this.hands.forEach((h,i)=>{
   if(collide&&inp.hands[h.side]&&!h.busy&&!h.edit)this.contact(h,i,dt);
   else{this.u.qAt.value[i].w=0;h.prev=h.lock=null;h.contact=false;h.offset.set(0,0,0)}
   if(inp.hands[h.side]){
    if(collide){
     let bottom=Infinity;
     for(const [p,r] of h.probes)bottom=Math.min(bottom,p.y-r);
     h.offset.y=Math.max(h.offset.y,Math.min(.15,-bottom));
    }
    h.draw();
   }
  });
  this.springs(dt);
 }
 springs(dt){
  for(let i=0;i<4;i++){
   const p=this.u.qSpring.value[i],k=13+this.cfg.rebound*.14,vel=this.vel[i];
   for(let t=dt;t>0;t-=.008){
    const h=Math.min(.008,t);
    vel.addScaledVector(this.force[i].clone().sub(p),k*k*h).multiplyScalar(Math.exp(-k*h*(i<2?1.65:.95)));
    p.addScaledVector(vel,h).clampLength(0,.042);
   }
  }
 }
 dispose(){this.edit.dispose();this.restore();this.update(null,0,false);this.hands.forEach(h=>h.dispose());this.vr.limitMove=null}
}

