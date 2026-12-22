import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import {registerHooks} from 'node:module';
import {PhysicsStages} from '../app/src/main/assets/www/lib/physics-stages.js';
import {MeshDisplacementGuard} from '../app/src/main/assets/www/lib/mesh-displacement-guard.js';
import {isRanniStartupSpec,ranniStartupSpec} from '../app/src/main/assets/www/lib/ranni-startup.js';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const THREE=await import('three'),{Jiggle}=await import('../app/src/main/assets/www/lib/jiggle.js');
function springFixture(){
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,.1,0,0,0,1,0],3));g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0,0,0,0,0,0,0,0,0],4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 const root=new THREE.Group();root.userData.reelboxProfile='ranni-2';const mesh=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial()),hair=new THREE.Bone(),tip=new THREE.Bone();hair.name='hair left test';tip.name='tip';tip.position.y=.2;hair.add(tip);mesh.add(hair);root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton([hair,tip]));return root;
}
test('the secondary-motion spring remains initialized and responsive at 10 FPS',()=>{
 const model=springFixture(),j=new Jiggle(model),cfg={soft:.55,bounce:.55,weight:0,amount:.7,groups:{hair:true}};
 assert.equal(j.count,1);j.capture();j.step(.1,cfg);j.kick(1);
 let max=0;for(let f=0;f<16;f++){j.restore();j.capture();j.step(.1,cfg);assert.ok(j.items[0].init);assert.ok(Number.isFinite(j.items[0].dev));max=Math.max(max,j.items[0].dev)}
 assert.ok(max>.001,`expected moving hair spring at 10 FPS, got ${max}`);j.reset();assert.equal(j.items[0].init,false);
});
test('displacement safety is independent of bind-space up axis',()=>{
 const y=new Float32Array([0,0,0,.1,0,0,0,2,0]);const z=new Float32Array([0,0,0,.1,0,0,0,0,2]);
 const a=new MeshDisplacementGuard(y,null,[0,1,2]),b=new MeshDisplacementGuard(z,null,[0,1,2]);assert.equal(a.cap,b.cap);assert.equal(a.cap,.016);
});
test('actual application frame stages run on the first held startup frame and isolate a failing layer',()=>{
 const html=fs.readFileSync(new URL('../app/src/main/assets/www/index.html',import.meta.url),'utf8');
 const start=html.indexOf('function physPre()'),end=html.indexOf('function effectiveSoft()',start);assert.ok(start>0&&end>start);
 const seen=[],warnings=[],stages=new PhysicsStages((n,e)=>warnings.push(n));let broken=false,context;
 class Torso{constructor(){this.ok=true}restore(){seen.push('torso restore')}step(){seen.push('torso')}}
 class Arms{constructor(){this.poseNames={L:'relaxed',R:'relaxed'}}restore(){seen.push('arms restore')}step(dt,cfg,ctx){seen.push('arms');assert.deepEqual({...ctx.authored},{L:0,R:0});if(broken)throw Error('test failure')}}
 const noop=()=>{},step=n=>()=>seen.push(n);const model={character:{apply:step('expressions'),restore:noop},updateMatrixWorld:noop};
 context=vm.createContext({pillow:{restoreRanniContact:noop,step:step('contact')},soft:{cpu:{restore:noop},step:step('surface'),ok:true},jiggle:null,activePhys:()=>({on:true,idle:false}),activeSoft:()=>({on:true}),auxArms:null,auxPhase:0,model,physicsStage:(n,fn)=>stages.run(true,n,fn),isRanniModel:()=>true,S:{ranniArms:{on:true},ranniTorso:{on:true},fx:{on:true}},torsoMotion:null,RanniTorso:Torso,RanniArms:Arms,getPoser:()=>({}),motion:null,posed:()=>true,poser:{spec:ranniStartupSpec()},isRanniStartupSpec,specArmCoverage:()=>({L:1,R:1}),action:null,live:{on:false},$:()=>null,getJiggle:()=>{context.jiggle={capture:noop,restore:noop,step:step('spring')}},effectiveSoft:()=>({on:true}),getSoft:()=>context.soft,glassTick:step('glass'),H:2,fx:{bypass:false},renderer:{xr:{isPresenting:false}},water:{step:step('water')},skinBeads:{step:step('droplets')}});
 vm.runInContext(html.slice(start,end)+'\nphysPre();physPost(.1);',context);
 for(const n of ['torso','arms','expressions','spring','surface','glass','contact','water','droplets'])assert.ok(seen.includes(n),n);
 seen.length=0;broken=true;vm.runInContext('physPre();physPost(.1);physPre();physPost(.1);',context);assert.deepEqual(warnings,['autonomous arms']);for(const n of ['torso','spring','surface','water','droplets'])assert.equal(seen.filter(x=>x===n).length,2,n);
});
