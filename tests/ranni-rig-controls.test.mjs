import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const T=await import('three');
const {selectableMaskVisibility,registerPairedMask,modelHasPairedMask,setModelPairedMask}=await import('../app/src/main/assets/www/lib/source-geometry.js');
const {Jiggle,isNylChain}=await import('../app/src/main/assets/www/lib/jiggle.js');
test('one toggle isolates paired source masks while retaining an unrelated mask',()=>{
 const mesh={nv:9,nf:3,faceOff:[0,3,6,9],corner:[0,1,2,3,4,5,6,7,8]};
 const data={names:['Pussy Mask','Dick Mask','Clothing'],per:Array.from({length:9},(_,i)=>i<3?[0,1]:i<6?[1,1]:[2,1])};
 const masks=data.names.map(group=>({group,invert:true,threshold:.5,enabled:group!=='Dick Mask'}));
 const result=selectableMaskVisibility(mesh,data,masks);
 assert.equal(result.switchable,true);assert.deepEqual([...result.male.flags],[0,1,0]);assert.deepEqual([...result.female.flags],[1,0,0]);assert.deepEqual([...result.union.flags],[1,1,0]);assert.equal(result.defaultFemale,false);assert.deepEqual(result.saved.flags,result.male.flags);
});
test('paired mask index switch retains material slots, attributes, morphs, and restores exactly',()=>{
 const g=new T.BufferGeometry(),p=new T.Float32BufferAttribute(new Float32Array(18),3),n=new T.Float32BufferAttribute(new Float32Array(18),3),n2=n.clone();
 g.setAttribute('position',p);g.setAttribute('normal',n);g.morphAttributes.position=[p.clone()];
 const a=new T.Uint16BufferAttribute([0,1,2],1),b=new T.Uint16BufferAttribute([0,1,2,3,4,5],1);
 registerPairedMask(g,{index:a,groups:[{start:0,count:3,materialIndex:1}],normal:n},{index:b,groups:[{start:0,count:3,materialIndex:1},{start:3,count:3,materialIndex:2}],normal:n2});
 const group=new T.Group();group.add(new T.Mesh(g,[new T.MeshBasicMaterial(),new T.MeshBasicMaterial(),new T.MeshBasicMaterial()]));
 assert.ok(modelHasPairedMask(group));assert.equal(g.index,a);assert.equal(setModelPairedMask(group,true),true);assert.equal(g.index,b);assert.equal(g.groups[1].materialIndex,2);assert.equal(g.attributes.position,p);
 assert.equal(setModelPairedMask(group,false),true);assert.equal(g.index,a);assert.equal(g.attributes.normal,n);assert.equal(g.morphAttributes.position.length,1);
});
test('NYL name mapping accepts requested chains and rejects unrelated or controller bones',()=>{
 for(const name of ['Nylroot','NYL Base','nylshaft-1','nylshaft-5','NYLshaft.003','nyforeskin','nylrod','nylballs','nylballs 2','DEF-nylshaft.002'])assert.equal(isNylChain(name),true,name);
 for(const name of ['Nylshaft-6','Nylroot_ik','MCH-Nylroot','pelvis','tail'])assert.equal(isNylChain(name),false,name);
});
test('named deform chains respond to all six directional tests without stretching',()=>{
 const model=new T.Group();model.userData.reelboxProfile='ranni-2';
 const names=['pelvis','Nylroot','Nyl Base','Nylshaft-1','Nylshaft-5','Nyforeskin','Nylrod','Nylballs','Nylballs 2','unrelated'];
 const bones=names.map(name=>{const b=new T.Bone();b.name=name;return b});
 for(let i=1;i<bones.length;i++){(i<5?bones[i-1]:bones[1]).add(bones[i]);bones[i].position.set(.03,.06,.04)}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(names.flatMap((_,i)=>[i*.01,i*.2,0]),3));g.setAttribute('skinIndex',new T.Uint16BufferAttribute(names.flatMap((_,i)=>[i,0,0,0]),4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(names.flatMap(()=>[1,0,0,0]),4));
 const m=new T.SkinnedMesh(g,new T.MeshBasicMaterial());m.add(bones[0]);model.add(m);model.updateMatrixWorld(true);m.bind(new T.Skeleton(bones));
 const j=new Jiggle(model);assert.equal(j.counts.nyl,8);const cfg={soft:.7,bounce:.6,weight:0,amount:1,groups:{nyl:true},motionSide:1,motionUp:1,motionDepth:1};
 const positions=bones.map(b=>b.position.clone());
 for(const direction of ['left','right','up','down','forward','backward']){
  j.reset();j.capture();j.step(1/60,cfg);j.restore();j.kickDirectional(direction);j.capture();j.step(1/60,cfg);
  assert.ok(j.items.some(x=>x.nyl&&x.b.quaternion.angleTo(x.base)>1e-5),direction);
  for(let i=0;i<bones.length;i++)assert.ok(bones[i].position.equals(positions[i]));
 }
 j.reset();for(const b of bones)assert.ok(b.quaternion.angleTo(new T.Quaternion())<1e-7);
});
