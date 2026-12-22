import fs from 'node:fs';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
// Run with a user-supplied Blender viewer subset or GLB: node tests/manual-ranni-runtime.mjs <path>
const file=process.argv[2];if(!file)throw Error('Supply a local Ranni .blend viewer subset or .glb file');
const glb=/\.glb$/i.test(file);
const dir=new URL('../app/src/main/assets/www/three/',import.meta.url).href;registerHooks({resolve(s,c,n){return n(s==='three'?dir+'three.module.js':s.startsWith('three/addons/')?dir+'jsm/'+s.slice(13):s,c)}});
globalThis.self=globalThis;globalThis.createImageBitmap=async()=>({width:64,height:64,close(){}});
const THREE=await import('three'),V=THREE.Vector3,base='../app/src/main/assets/www/lib/';
const {loadBlend}=await import(base+'blend-three.js'),{Poser}=await import(base+'pose.js'),{prepareRanni}=await import(base+'ranni-profile.js'),{ranniStartupSpec,isRanniStartupSpec}=await import(base+'ranni-startup.js'),{Jiggle}=await import(base+'jiggle.js'),{RanniArms,ranniArmSettings}=await import(base+'ranni-arms.js');
let model;
if(glb){const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');const b=fs.readFileSync(file);model=(await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene}
else model=await loadBlend(fs.readFileSync(file));
prepareRanni(model);const root=new THREE.Group(),scene=new THREE.Scene();root.add(model);model.updateMatrixWorld(true);
const box=new THREE.Box3().setFromObject(model),size=box.getSize(new V()),ctr=box.getCenter(new V());model.position.x-=ctr.x;model.position.y-=box.min.y;model.position.z-=ctr.z;root.scale.setScalar(2/Math.max(size.x,size.y,size.z));scene.add(root);root.updateMatrixWorld(true);
const P=new Poser(model);assert.ok(P.ok&&P.ranni);P.drive(ranniStartupSpec(P.describeRest()));assert.ok(P.active&&isRanniStartupSpec(P.spec));
const springs=new Jiggle(model),arms=new RanniArms(P),cfg={soft:.55,bounce:.55,weight:.1,amount:.7,groups:{hair:true,ears:true}},aCfg=ranniArmSettings({on:true,poseL:'relaxed',poseR:'relaxed'});
assert.ok(springs.count>0&&arms.ok);let maximum=0;
const start=performance.now();for(let frame=0;frame<35;frame++){
 arms.restore();springs.restore();root.updateMatrixWorld(true);
 arms.step(.1,aCfg,{authored:{L:0,R:0}});springs.capture();if(frame===2)springs.kick(.4);springs.step(.1,cfg);root.updateMatrixWorld(true);
 assert.ok(P.active&&isRanniStartupSpec(P.spec));assert.ok(springs.items.every(it=>it.init&&Number.isFinite(it.dev)&&it.b.quaternion.toArray().every(Number.isFinite)));
 for(const it of springs.items)maximum=Math.max(maximum,it.dev);
}
assert.ok(maximum>.001);assert.ok(arms.time>2);springs.reset();arms.restore();console.log(JSON.stringify({format:glb?'glb':'direct',startupPoseHeld:P.active,frames:35,simulatedFps:10,secondaryMotionBones:springs.count,maxSpringRadians:maximum,autonomousTime:arms.time,elapsedMs:Math.round(performance.now()-start),restored:true}));
