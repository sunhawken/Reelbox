import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s.startsWith('three/addons/')?new URL('jsm/'+s.slice(13),base).href:s,c)}});
const THREE=await import('three');
const {solveArm,pointSegment,ranniArmSettings,RanniArms}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
const {ranniSurfaceFaces,areaFace,applyRanniSkin,ranniSkinMaterial}=await import('../app/src/main/assets/www/lib/ranni-effects.js');
const {configureRanniShader}=await import('../app/src/main/assets/www/lib/ranni-material.js');
const {FX_DEFAULTS}=await import('../app/src/main/assets/www/lib/fx.js');
const {BODY_VARIANTS,setRanniVariant}=await import('../app/src/main/assets/www/lib/ranni-profile.js');
const V=THREE.Vector3;
test('two-bone solution preserves both limb lengths for reachable and unreachable destinations',()=>{
 const a=new V(0,0,0),pole=new V(0,1,0);
 for(const target of [new V(0,0,0),new V(10,0,0),new V(.2,.1,.3),new V(0,1,0)]){
  const [s,e,w]=solveArm(a,target,.35,.28,pole);
  assert.ok(Math.abs(s.distanceTo(e)-.35)<1e-8);assert.ok(Math.abs(w.distanceTo(e)-.28)<1e-8);
 }
 assert.equal(pointSegment(new V(2,1,0),new V(0,0,0),new V(4,0,0)),1);
 assert.equal(new RanniArms({ok:true,ranni:false}).ok,false);
 assert.equal(ranniArmSettings({speed:999,clearance:-1}).speed,2);
});
test('Ranni skin composes existing atlas shader and preserves all maps and alpha flags',()=>{
 const body=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial({name:'Ranni Combine Material.001'}));
 body.name='Ranni 8.1 Both Combine';const mat=body.material;
 mat.map=new THREE.Texture();mat.normalMap=new THREE.Texture();
 configureRanniShader(mat,{atlas:true,mixed:true,alphaChannel:'luma'});
 const model=new THREE.Group();model.add(body);
 const map=mat.map,normal=mat.normalMap,origHook=mat.onBeforeCompile;
 applyRanniSkin(model,{...FX_DEFAULTS.skin,on:true});
 assert.equal(body.material,mat);assert.equal(mat.map,map);assert.equal(mat.normalMap,normal);assert.equal(mat.transparent,false);
 const sh={uniforms:{},fragmentShader:THREE.ShaderLib.standard.fragmentShader,vertexShader:THREE.ShaderLib.standard.vertexShader};
 mat.onBeforeCompile(sh);assert.match(sh.fragmentShader,/ranniColor/);assert.match(sh.fragmentShader,/rbSkinWet/);assert.equal(sh.uniforms.rbSkinWet.value.x,1);
 assert.notEqual(mat.onBeforeCompile,origHook);
 applyRanniSkin(model,{...FX_DEFAULTS.skin,on:false});assert.equal(sh.uniforms.rbSkinWet.value.x,0);
});
test('water samples only opaque Ranni body material faces and respects triangle area',()=>{
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0, 0,0,0,2,0,0,0,2,0, 0,0,0,3,0,0,0,3,0],3));g.addGroup(0,6,0);g.addGroup(6,3,1);
 const atlas=new THREE.MeshStandardMaterial({name:'Ranni Combine Material'}),eye=new THREE.MeshStandardMaterial({name:'Cornea-3',transparent:true});
 const mesh=new THREE.Mesh(g,[atlas,eye]);mesh.name='Ranni 8.1 Both Combine';
 const f=ranniSurfaceFaces(mesh);assert.equal(f.indices.length,6);assert.equal(f.area,2.5);
 assert.equal(areaFace(f.cdf,.15),0);assert.equal(areaFace(f.cdf,1.1),1);assert.equal(ranniSkinMaterial(mesh,eye),false);
 mesh.name='Nano';assert.equal(ranniSurfaceFaces(mesh),null);
});
test('same topology authored variants are exclusive and return to saved base',()=>{
 const mesh={morphTargetInfluences:[0,0]};
 const profile={morphs:new Map([[BODY_VARIANTS[0][0],[{mesh,index:0,base:0}]],[BODY_VARIANTS[1][0],[{mesh,index:1,base:0}]]])};
 setRanniVariant(profile,BODY_VARIANTS[0][0]);assert.deepEqual(mesh.morphTargetInfluences,[1,0]);
 setRanniVariant(profile,BODY_VARIANTS[1][0]);assert.deepEqual(mesh.morphTargetInfluences,[0,1]);
 setRanniVariant(profile,'');assert.deepEqual(mesh.morphTargetInfluences,[0,0]);
});
