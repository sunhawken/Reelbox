import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const T=await import('three'),{Jiggle}=await import('../app/src/main/assets/www/lib/jiggle.js');
test('Ranni weighted pectoral pair uses chest spring, not unweighted drivers or spine',()=>{
 const root=new T.Group();root.userData.reelboxProfile='ranni-2';
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([.2,1,0,-.2,1,0,0,0,0,0,2,0],3));g.setAttribute('skinIndex',new T.Uint16BufferAttribute([1,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0],4));g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
 const m=new T.SkinnedMesh(g,new T.MeshBasicMaterial()),names=['DEF-spine.003','pectoral.L','pectoral.R','lPectoral(drv)'],bones=names.map(name=>{const b=new T.Bone();b.name=name;return b});m.add(bones[0]);for(const b of bones.slice(1))bones[0].add(b);bones[1].position.set(.2,1,0);bones[2].position.set(-.2,1,0);root.add(m);root.updateMatrixWorld(true);m.bind(new T.Skeleton(bones));
 const j=new Jiggle(root),cfg={soft:.55,bounce:.55,weight:0,amount:1,groups:{chest:true}};
 assert.equal(j.counts.chest,2);assert.deepEqual(j.items.map(x=>x.b.name),['pectoral.L','pectoral.R']);
 j.capture();j.step(.1,cfg);
 let max=0;for(let f=0;f<20;f++){j.restore();root.position.x=f<7?.05*Math.sin(f):0;j.capture();j.step(.1,cfg);for(const it of j.items){assert.ok(Number.isFinite(it.dev));assert.ok(it.dev<=.18+1e-8);max=Math.max(max,it.dev)}}
 assert.ok(max>.001);j.restore();j.capture();j.step(.1,{...cfg,groups:{chest:false}});for(const b of bones.slice(1))assert.ok(b.quaternion.angleTo(new T.Quaternion())<1e-7);
});
