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

test('Ranni Skin uses Nano flat droplet texture while preserving the actual material and mesh',async()=>{
 const {dropNormalTexture}=await import('../app/src/main/assets/www/lib/water-optics.js');
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([0,1,0,1,1,0,0,2,0],3));
 const mat=new THREE.MeshStandardMaterial({name:'Ranni Combine Material'}),mesh=new THREE.Mesh(g,mat);mesh.name='Ranni 8.1 Both Combine';
 const model=new THREE.Group();model.userData.reelboxProfile='ranni-2';model.add(mesh);
 const cfg={...FX_DEFAULTS.skin,on:true,wet:1,droplets:.8,dropSize:1};
 applyRanniSkin(model,cfg);const sh={uniforms:{},fragmentShader:THREE.ShaderLib.standard.fragmentShader,vertexShader:THREE.ShaderLib.standard.vertexShader};mat.onBeforeCompile(sh);
 assert.equal(sh.uniforms.rbDropNormalMap.value,dropNormalTexture());assert.equal(sh.uniforms.rbSkinWet.value.z,.8);
 assert.equal(model.children.length,1);assert.equal(mesh.material,mat);assert.match(sh.fragmentShader,/rbDropFrame/);
 applyRanniSkin(model,{...cfg,dropSize:2,droplets:.2});assert.equal(sh.uniforms.rbSkinOther.value.y,3);assert.equal(sh.uniforms.rbSkinWet.value.z,.2);
 applyRanniSkin(model,{...cfg,on:false});assert.equal(sh.uniforms.rbSkinWet.value.x,0);
});
test('direction damping bounds sudden opposite arm goals and preserves unit length',async()=>{
 const {dampArmDirection}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
 const d=new V(1,0,0),t=d.clone(),goal=new V(-1,0,0);let delta=0;
 for(let f=0;f<240;f++){const prev=d.clone();dampArmDirection(d,goal,t,1/60,.55);delta=Math.max(delta,d.angleTo(prev));assert.ok(Math.abs(d.length()-1)<1e-9)}
 assert.ok(delta<=.023);assert.ok(d.angleTo(goal)<.02);
});
test('Ranni CPU deformation changes the actual skinned point and restores original geometry',async()=>{
 const {RanniSoftMesh}=await import('../app/src/main/assets/www/lib/ranni-soft-mesh.js');
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,0,1,0],3));g.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1],3));
 g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0,0,0,0,0],4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0],4));
 const bone=new THREE.Bone(),m=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial());m.add(bone);m.updateMatrixWorld(true);m.bind(new THREE.Skeleton([bone]));
 bone.rotation.z=Math.PI/2;m.updateMatrixWorld(true);
 const cpu=new RanniSoftMesh([{m,G:new Float32Array([1,0,0,0]),T:new Float32Array(4),R:new Float32Array(4)}]);
 cpu.apply({deformSurfacePoint(m,i,p){p.y+=.03}});
 const dy=m.getVertexPosition(0,new V()).y;assert.ok(dy>0&&dy<=.008001);
 assert.ok(Math.abs(g.attributes.position.getX(0)-dy)<1e-6);
 assert.equal(g.attributes.position.getY(1),1);cpu.restore();assert.equal(g.attributes.position.getX(0),0);
});

test('Ranni arm pose scheduler creates independent held and eased gestures',async()=>{
 const {ARM_POSES,nextIntent,sampleIntent,clipArmCoverage,specArmCoverage}=await import('../app/src/main/assets/www/lib/ranni-arm-intents.js');
 let L=null,R=null;const left=new Set(),right=new Set();
 for(let i=0;i<360;i++){
  let t=i/10;L=nextIntent(L,t,'L','auto',4,0,'idle');R=nextIntent(R,t,'R','auto',4,0,'idle');left.add(L.name);right.add(R.name);
 }
 assert.ok(left.size>=5);assert.ok(right.size>=5);
 const chosen=nextIntent(L,36,'L','guard',4,0),before=sampleIntent(L,36),first=sampleIntent(chosen,36);
 assert.deepEqual(first.w,before.w);assert.deepEqual(sampleIntent(chosen,40).w,ARM_POSES.guard.w);
 assert.deepEqual(clipArmCoverage({tracks:[{name:'DEF-upper_arm.L.002.quaternion'},{name:'DEF-upper_arm.R.quaternion'}]}),{L:1,R:0});
 assert.deepEqual(clipArmCoverage({tracks:[{name:'fakeuuid.quaternion'}]},new Map([['fakeuuid','R']])),{L:0,R:1});
 assert.deepEqual(clipArmCoverage({tracks:[{name:'DEF-upper_arm.L.002.quaternion'}],userData:{ranniArmCoverage:{L:0,R:0}}}),{L:0,R:0});
 assert.deepEqual(specArmCoverage({forearm2_R:{dir:[0,1,0]}}),{L:0,R:1});
 assert.equal(ranniArmSettings({poseL:'bogus'}).poseL,'auto');
});
test('eyelid bone closure is additive and fully reversible',async()=>{
 const {RanniBlinkRig}=await import('../app/src/main/assets/www/lib/ranni-blink.js');
 const model=new THREE.Group();
 function bone(name,x){const b=new THREE.Bone();b.name=name;b.position.x=x;model.add(b);return b}
 bone('eye.L',.04);bone('eye.R',-.04);
 const u=bone('eyelidUpper.L',.04),l=bone('eyelidLower.L',.04),r=bone('eyelidUpper.R',-.04);
 const rig=new RanniBlinkRig(model);const neutral=u.quaternion.clone();
 rig.apply(1,0);assert.ok(u.quaternion.angleTo(neutral)>.4);assert.ok(l.quaternion.x<0&&u.quaternion.x>0);assert.ok(r.quaternion.equals(neutral));
 const closed=u.quaternion.clone();rig.apply(1,0);assert.ok(u.quaternion.equals(closed));rig.restore();assert.ok(u.quaternion.equals(neutral));
});

test('torso collision envelope detects interior and exterior points with hand clearance',async()=>{
 const {torsoObstacles,ellipsoidGap}=await import('../app/src/main/assets/www/lib/ranni-torso-clearance.js');
 const [o]=torsoObstacles([{t:.5,x:0,z:0,rx:.25,ry:.2,rz:.16}],new V(0,0,0),new V(0,1,0),new V(0,1,0),new V(1,0,0),new V(0,0,1),1);
 assert.ok(ellipsoidGap(new V(0,.5,0),o,.02)<0);assert.ok(ellipsoidGap(new V(0,.5,.4),o,.02)>0);assert.ok(ellipsoidGap(new V(0,.5,.17),o,.02)<0);
});
