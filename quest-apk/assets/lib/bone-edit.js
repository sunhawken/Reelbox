import * as T from 'three';
import {ik2} from './vr.js';
const V=T.Vector3,M=T.Matrix4,Q=T.Quaternion;
const world=b=>new V().setFromMatrixPosition(b.matrixWorld);
const translation=p=>new M().makeTranslation(p.x,p.y,p.z);
function turn(origin,end,to,newOrigin=origin,limit=Math.PI){
 const u=end.clone().sub(origin),v=to.clone().sub(newOrigin);
 const q=new Q();
 if(u.lengthSq()>1e-8&&v.lengthSq()>1e-8)q.setFromUnitVectors(u.normalize(),v.normalize());
 const angle=q.angleTo(new Q());
 if(angle>limit)q.rotateTowards(new Q(),angle-limit);
 return translation(newOrigin).multiply(new M().makeRotationFromQuaternion(q)).multiply(translation(origin.clone().negate()));
}
export class BoneEdit{
 constructor(t){
  this.t=t;this.P=t.P;this.active=false;this.handles=[];this.markers=true;
  this.group=new T.Group();t.vr.scene.add(this.group);this.group.visible=false;
  this.geo=new T.SphereGeometry(.025,14,10);
  if(!this.P?.ok)return;
  const add=(bone,kind,limb)=>{
   if(!bone)return;
   const mat=new T.MeshBasicMaterial({color:0x57ffe4,transparent:true,opacity:.83,depthTest:false,depthWrite:false,toneMapped:false});
   const dot=new T.Mesh(this.geo,mat);dot.renderOrder=2000;this.group.add(dot);
   this.handles.push({bone,kind,limb,dot});
  };
  for(const limb of t.limbs){add(limb.bones[1],'bend',limb);add(limb.bones[2],'end',limb)}
  for(const k of ['hips','neck','head'])add(this.P.bones.find(b=>b.name===this.P.found[k]),k,null);
 }
 set(on){
  this.reset();this.active=!!(on&&this.handles.length);
  this.group.visible=this.active&&this.markers;
 }
 reset(){
  this.t.restore();this.t.model.updateMatrixWorld(true);
  for(const h of this.t.hands){h.hold=h.pull=h.lock=h.edit=null;h.offset.set(0,0,0);h.wait=!!h.pinched}
  for(const l of this.t.limbs){l.delta.set(0,0,0);l.vel.set(0,0,0)}
  for(const k of this.handles){k.target=null;k.dot.position.copy(world(k.bone))}
 }
 step(inp,dt){
  const t=this.t,model=t.model,inv=model.matrixWorld.clone().invert();
  this.group.visible=this.markers&&!t.ui;
  for(const h of t.hands){
   if(!inp.hands[h.side]||!h.pinched||t.ui){
    h.edit=null;h.wait=!!(inp.hands[h.side]&&h.pinched);continue;
   }
   if(!h.edit&&!h.wait){
    let best=.125;
    for(const k of this.handles){
     if(t.hands.some(other=>other!==h&&other.edit===k))continue;
     const distance=h.anchor.distanceTo(k.dot.position);
     if(distance<best){h.edit=k;best=distance}
    }
    if(h.edit){h.pick=h.edit.dot.position.clone().sub(h.anchor);t.pulse(h,.55)}
   }
   if(h.edit){
    const dest=h.anchor.clone().add(h.pick);
    const target=h.edit.dot.position.clone().lerp(dest,1-Math.exp(-55*dt));
    h.edit.target=target.applyMatrix4(inv);t.vr.gripping=true;
   }
  }
  const map=new Map(),body=new M(),upper=new M(),head=new M();
  const goal=k=>k?.target?.clone().applyMatrix4(model.matrixWorld);
  const find=kind=>this.handles.find(k=>k.kind===kind);
  const hips=find('hips'),neck=find('neck'),skull=find('head');
  if(hips?.target)body.copy(translation(goal(hips).sub(world(hips.bone)).clampLength(0,1.4)));
  if(hips&&neck?.target){
   const a=world(hips.bone).applyMatrix4(body),b=world(neck.bone).applyMatrix4(body);
   upper.copy(turn(a,b,goal(neck),a,1.05));
  }
  if(skull?.target&&neck){
   const a=world(neck.bone).applyMatrix4(body).applyMatrix4(upper),b=world(skull.bone).applyMatrix4(body).applyMatrix4(upper);
   head.copy(turn(a,b,goal(skull),a,1.15));
  }
  if(hips?.target||neck?.target||skull?.target)for(const name of this.P.segs.keys()){
   const matrix=body.clone();
   if(!/^(pelvis|thigh|shin|foot)/.test(name))matrix.premultiply(upper);
   if(/^(head|neck)/.test(name))matrix.premultiply(head);
   map.set(name,matrix);
  }
  for(const l of t.limbs){
   const [bend,end]=this.handles.filter(k=>k.limb===l);
   if(!bend.target&&!end.target)continue;
   const base=map.get(l.parts[0])||new M();
   const [a,b,c]=l.bones.map(x=>world(x).applyMatrix4(base));
   let high,low;
   if(end.target){
    const pole=(goal(bend)||b.clone()).sub(a);
    if(pole.lengthSq()<1e-8)pole.set(0,-1,0);
    const r=ik2(a,goal(end),a.distanceTo(b),b.distanceTo(c),pole.normalize());
    high=turn(a,b,r.mid);low=turn(b,c,r.end,r.mid);
   }else{high=turn(a,b,goal(bend));low=high.clone()}
   map.set(l.parts[0],high.multiply(base));map.set(l.parts[1],low.multiply(base));map.set(l.parts[2],low);
  }
  t.applyTransforms(map);
  for(const k of this.handles){
   k.dot.position.copy(world(k.bone));
   const held=t.hands.some(h=>h.edit===k),near=t.hands.some(h=>inp.hands[h.side]&&h.anchor.distanceTo(k.dot.position)<.125);
   k.dot.material.color.setHex(held?0xffb035:near?0xffffff:k.target?0xff80ab:0x57ffe4);
   k.dot.scale.setScalar(held?1.3:near?1.15:1);
  }
 }
 dispose(){this.reset();this.group.removeFromParent();this.geo.dispose();for(const k of this.handles)k.dot.material.dispose()}
}
