import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const THREE=await import('three');
const {silhouetteFrame,silhouetteOffset,slimSilhouetteOffset,installSilhouettePreset,applySilhouettePreset}=await import('../app/src/main/assets/www/lib/ranni-body-preset.js');
const V=THREE.Vector3;
function fixture(){
 const J={hip_L:new V(.1,0,0),hip_R:new V(-.1,0,0),knee_L:new V(.1,-.5,0),knee_R:new V(-.1,-.5,0),chest:new V(0,.4,0)};
 const basis={left:new V(1,0,0),up:new V(0,1,0),fwd:new V(0,0,1)};
 return {J,basis,H:1.7,toModel:new THREE.Matrix4(),meshes:[]};
}
test('bounded symmetrical silhouette widens hips and upper legs, narrows waist, preserves knee and arms',()=>{
 const F=silhouetteFrame(fixture()),out=new V(),left={torso:1,L:0,R:0},legs={torso:0,L:1,R:0};
 assert.ok(silhouetteOffset(F,new V(.2,0,0),left,out).x>.01);
 assert.ok(silhouetteOffset(F,new V(.2,.184,0),left,out).x<-.01);
 const L=silhouetteOffset(F,new V(.2,-.2,.05),legs,out).clone();
 const R=silhouetteOffset(F,new V(-.2,-.2,.05),{torso:0,L:0,R:1},out).clone();
 assert.ok(L.x>.01);assert.ok(Math.abs(L.x+R.x)<1e-12);assert.equal(L.z,R.z);
 assert.equal(silhouetteOffset(F,new V(.2,-.5,0),legs,out).length(),0);
 assert.equal(silhouetteOffset(F,new V(.2,.1,0),{torso:0,L:0,R:0},out).length(),0);
});
test('new morph preserves the source geometry, existing shapes, rig and accessories; can reset',()=>{
 const P=fixture(),g=new THREE.BufferGeometry(),p=new Float32Array([.2,0,0,.2,.184,0,.2,-.2,.05,.6,.1,0]);
 g.setAttribute('position',new THREE.BufferAttribute(p.slice(),3));
 g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0,0,0,0,0,1,0,0,0,2,0,0,0],4));
 g.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
 g.morphTargetsRelative=true;const old=new THREE.Float32BufferAttribute(new Float32Array(12),3);old.name='Original shape';g.morphAttributes.position=[old];
 const body=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial());body.name='Ranni_8.1_Combine';const bones=['DEF-spine','DEF-thigh.L','DEF-upper_arm.L'].map(n=>{const b=new THREE.Bone();b.name=n;body.add(b);return b});
 body.updateMatrixWorld(true);body.bind(new THREE.Skeleton(bones));body.morphTargetInfluences[0]=.37;
 const hat=body.clone();hat.name='Hat';hat.geometry=g.clone();P.meshes=[body,hat];
 const targets=installSilhouettePreset(P);assert.equal(targets.length,1);assert.equal(body.morphTargetInfluences[0],.37);assert.equal(g.morphAttributes.position[0],old);
 const delta=g.morphAttributes.position[1];assert.ok(delta.getX(0)>0);assert.ok(delta.getX(1)<0);assert.ok(delta.getX(2)>0);assert.equal(delta.getX(3),0);assert.deepEqual(g.attributes.position.array,p);
 applySilhouettePreset(targets,'curvy');assert.equal(body.morphTargetInfluences[1],1);assert.equal(body.morphTargetInfluences[0],.37);
 applySilhouettePreset(targets,'slim');assert.equal(body.morphTargetInfluences[1],0);assert.equal(body.morphTargetInfluences[2],1);assert.equal(body.morphTargetInfluences[0],.37);
 applySilhouettePreset(targets,'original');assert.equal(body.morphTargetInfluences[1],0);assert.equal(body.morphTargetInfluences[2],0);assert.equal(body.morphTargetInfluences[0],.37);assert.deepEqual(body.skeleton.bones,bones);
});

test('slim option substantially reduces torso width and front depth and upper-leg radius without moving unrelated joints',()=>{
 const F=silhouetteFrame(fixture()),out=new V();
 const torso={torso:1,chest:0,L:0,R:0},chest={torso:0,chest:1,L:0,R:0},leg={torso:0,chest:0,L:1,R:0};
 assert.ok(slimSilhouetteOffset(F,new V(.20,0,0),torso,out).x<-.04);
 assert.ok(slimSilhouetteOffset(F,new V(.20,.18,0),torso,out).x<-.05);
 const p=new V(.18,.35,.20);
 const d=slimSilhouetteOffset(F,p,chest,out).clone();
 assert.ok(d.z<-.12);assert.ok(d.x<-.035);assert.ok(p.z+d.z>0);
 assert.ok(slimSilhouetteOffset(F,new V(.20,-.20,.05),leg,out).x<-.03);
 assert.equal(slimSilhouetteOffset(F,new V(.20,-.5,0),leg,out).length(),0);
 assert.equal(slimSilhouetteOffset(F,new V(.60,.35,.20),{torso:0,chest:0,L:0,R:0},out).length(),0);
});
