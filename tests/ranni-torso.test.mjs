import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const THREE=await import('three'),{RanniTorso,ranniTorsoSettings}=await import('../app/src/main/assets/www/lib/ranni-torso.js'),V=THREE.Vector3;
function fixture(ranni=true){
 const model=new THREE.Group(),bones=[],found={},assign=new Map();
 function add(name,part,parent,x,y,z){const b=new THREE.Bone();b.name=name;b.position.set(x,y,z);parent.add(b);bones.push(b);found[name]=b.name;assign.set(b,{name:part});return b}
 const hip=add('hips','pelvis',model,0,1,0),spine=add('spine','spine',hip,0,.2,0),chest=add('chest','chest',spine,0,.3,0),head=add('head','head',chest,0,.3,0),left=add('shoulder_L','upperArm_L',chest,.2,.05,0),right=add('shoulder_R','upperArm_R',chest,-.2,.05,0),foot=add('foot_L','foot_L',hip,.15,-1,0),hand=add('wrist_L','hand_L',left,.4,0,0);
 model.updateMatrixWorld(true);return {P:{ok:true,ranni,H:2,model,bones,found,assign},hip,chest,head,left,right,foot,hand};
}
const pos=b=>b.getWorldPosition(new V());
test('settings are bounded and profile isolated',()=>{assert.deepEqual(ranniTorsoSettings({on:false,rate:99,breath:-1,sway:2,stiffness:NaN}),{on:false,rate:30,breath:0,sway:1,stiffness:.65,damping:.75});assert.equal(new RanniTorso(fixture(false).P).ok,false)});
test('neutral breathing moves the upper skeleton without scaling or changing feet or limb lengths',()=>{
 const f=fixture(),t=new RanniTorso(f.P),before=f.P.bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()})),foot=pos(f.foot),head=pos(f.head),span=pos(f.left).distanceTo(pos(f.right)),limb=pos(f.left).distanceTo(pos(f.hand));
 assert.ok(t.ok);let max=0;
 for(let i=0;i<60;i++){t.step(.1,{on:true,rate:12,breath:1,sway:0});max=Math.max(max,pos(f.head).distanceTo(head));assert.ok(pos(f.foot).distanceTo(foot)<1e-9);assert.ok(Math.abs(pos(f.left).distanceTo(pos(f.right))-span)<1e-9);assert.ok(Math.abs(pos(f.left).distanceTo(pos(f.hand))-limb)<1e-9);for(const b of f.P.bones)assert.ok(b.scale.distanceTo(new V(1,1,1))<1e-9)}
 assert.ok(max>.001&&max<.02);t.restore();for(const [i,b] of f.P.bones.entries()){assert.ok(b.position.equals(before[i].p));assert.ok(b.quaternion.equals(before[i].q));assert.ok(b.scale.equals(before[i].s))}
});
test('postural spring responds to acceleration, damps and stays bounded at slow frame rates',()=>{
 const f=fixture(),t=new RanniTorso(f.P);let max=0;
 for(let i=0;i<70;i++){t.restore();f.P.model.position.x=i<15?.06*Math.sin(i*.5):0;f.P.model.updateMatrixWorld(true);t.step(.1,{on:true,breath:0,sway:1,stiffness:.7,damping:.8});max=Math.max(max,t.offset.length());assert.ok(t.offset.length()<.06)}
 assert.ok(max>.001);assert.ok(t.offset.length()<.0001);for(let i=0;i<25;i++)t.step(.1,{on:false,breath:1,sway:1});assert.ok(t.gain<.001);t.reset();assert.equal(t.applied,false);
});
