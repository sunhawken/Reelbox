import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const T=await import('three'),{MotionFrame,newMotionState,spring3D,resetMotion}=await import('../app/src/main/assets/www/lib/motion-3d.js'),{Jiggle}=await import('../app/src/main/assets/www/lib/jiggle.js');
const V=T.Vector3,root=new T.Group(),frame=new MotionFrame(root),opts={frequency:2.6,damping:.3,response:.5,cap:.023,amount:1},dt=1/60;
const dirs=['left','right','up','down','forward','backward'];
test('continuous model motion drives opposite inertia along all six directions, including a diagonal',()=>{for(const dir of [...dirs,'diagonal']){
 const d=dir==='diagonal'?new V(1,1,1).normalize():frame.direction(dir,new V()),s=newMotionState(),out=new V();let min=0;
 for(let i=0;i<20;i++){const t=i*dt;spring3D(s,d.clone().multiplyScalar(.5*t*t),dt,2,frame,{},opts,out);min=Math.min(min,out.dot(d));assert.ok(out.length()<.05);assert.ok(out.clone().cross(d).length()<1e-8)}
 assert.ok(min<-.0005,dir+' movement failed:'+min);
}});
test('body-relative axis gains, settling and teleport protection',()=>{root.rotation.y=Math.PI/2;root.updateMatrixWorld(true);frame.update();const d=frame.direction('forward',new V()),s=newMotionState(),o=new V(),pos=new V();
 assert.ok(Math.abs(d.x)>0.99);for(let i=0;i<20;i++)spring3D(s,pos.copy(d).multiplyScalar(.0003*i*i),dt,2,frame,{motionDepth:0},opts,o);assert.ok(o.length()<1e-8);
 resetMotion(s);for(let i=0;i<20;i++)spring3D(s,pos.copy(d).multiplyScalar(.0003*i*i),dt,2,frame,{},opts,o);assert.ok(o.length()>.0001);
 for(let i=0;i<240;i++)spring3D(s,pos,dt,2,frame,{},opts,o);assert.ok(o.length()<.0001);
 spring3D(s,new V(50,20,1),dt,2,frame,{},opts,o);assert.equal(o.length(),0);
 root.rotation.y=0;root.updateMatrixWorld(true);frame.update();
});
test('both weighted pectoral bones translate in six directions and restore exactly',()=>{
 const obj=new T.Group(); obj.userData.reelboxProfile='ranni-2';const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([.2,1,0,-.2,1,0,0,0,0,0,2,0],3));g.setAttribute('skinIndex',new T.Uint16BufferAttribute([1,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0],4));g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));const m=new T.SkinnedMesh(g,new T.MeshBasicMaterial()),b=['DEF-spine.003','pectoral.L','pectoral.R'].map(name=>{const x=new T.Bone();x.name=name;return x});m.add(b[0]);b[0].add(b[1],b[2]);b[1].position.set(.2,1,0);b[2].position.set(-.2,1,0);obj.add(m);obj.updateMatrixWorld(true);m.bind(new T.Skeleton(b));
 const j=new Jiggle(obj),cfg={soft:.55,bounce:.55,weight:0,amount:1,groups:{chest:true}};const rest=b.map(x=>x.position.clone());
 for(const dir of dirs){j.reset();j.capture();j.step(dt,cfg);j.restore();j.kickDirectional(dir);const d=j.motionFrame.direction(dir,new V());let peak=0;for(let f=0;f<8;f++){j.restore();j.capture();j.step(dt,cfg);for(const it of j.items){const disp=it.b.position.clone().sub(it.basePosition);peak=Math.max(peak,disp.dot(d));assert.ok(disp.length()<=j.H*.006+1e-8)}}assert.ok(peak>.0001,dir);j.restore();assert.ok(b.every((x,i)=>x.position.equals(rest[i])))}
 j.reset();j.capture();j.step(dt,{...cfg,groups:{chest:false}});assert.ok(b.every((x,i)=>x.position.equals(rest[i])));
});
