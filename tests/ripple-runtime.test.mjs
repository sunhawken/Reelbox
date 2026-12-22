import test from 'node:test';import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const THREE=await import('three');
const {Soft,surfaceWave,footfallSample}=await import('../app/src/main/assets/www/lib/soft.js');
const {RanniSoftMesh}=await import('../app/src/main/assets/www/lib/ranni-soft-mesh.js');
test('surface wave propagates, respects reach and strength, and remains visible at 10 FPS',()=>{
 for(const dt of [.1,1/30,1/60]){
  const peaks=[.02,.06,.10].map(d=>{let peak=0,t0=null;for(let t=dt;t<2;t+=dt){const v=surfaceWave(d,1,t,1,.65,.2);if(Math.abs(v)>peak){peak=Math.abs(v);t0=t}}assert.ok(peak>.001);return t0});
  assert.ok(peaks[2]>peaks[0]);
 }
 assert.equal(surfaceWave(.3,1,.8,1,.65,.2),0);
 assert.equal(surfaceWave(.04,1,.8,0,.65,.2),0);
});
test('footfall triggers on descent to planted position, not a stationary foot or timeline jump',()=>{
 const f={last:null,velocity:0};let hits=0;
 for(const y of [.16,.1,.05,.01,.01,.01,.01,.01,.01,.01])if(footfallSample(f,y,.1,1,0,1)>0)hits++;
 assert.equal(hits,1);assert.equal(footfallSample(f,1,.1,1,0,1),0);assert.equal(footfallSample(f,0,.1,1,0,1),0);
});
test('manual pulse drives actual skin mesh on selected side, shading changes and restores',()=>{
 const g=new THREE.PlaneGeometry(1,1,30,30),p=g.attributes.position,n=g.attributes.normal,len=p.count;
 const b=new THREE.Bone(),m=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial());
 g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(len*4),4));
 const w=new Float32Array(len*4);for(let i=0;i<len;i++)w[i*4]=1;g.setAttribute('skinWeight',new THREE.BufferAttribute(w,4));
 m.add(b);m.updateMatrixWorld(true);m.bind(new THREE.Skeleton([b]));
 const G=new Float32Array(len*2),T=new Float32Array(len*2),R=new Float32Array(len*2),side=new Float32Array(len);
 for(let i=0;i<len;i++){side[i]=p.getX(i)<0?1:0;R[i*2]=Math.abs(p.getY(i))*.3;R[i*2+1]=1;}
 for(const [k,a] of [['aSoftG',G],['aSoftT',T],['aSoftR',R]])g.setAttribute(k,new THREE.BufferAttribute(a,2));
 g.setAttribute('aSoftSide',new THREE.BufferAttribute(side,1));
 const soft=Object.create(Soft.prototype);soft.ok=soft.ranni=true;soft.rip={L:{},R:{}};soft.ripple('L',1);
 assert.equal(soft.rip.L.amp,1);assert.equal(soft.rip.R.amp,undefined);assert.ok(soft.rip.L.cool>0);
 const V=THREE.Vector3,Q=THREE.Vector4;
 soft.U={uH:{value:1},uSoftP:{value:new Q(.044,.33*.65,1.6,0)},uSoftQ:{value:new Q(.2,0,0,0)},uRipL:{value:new Q(.47,1,0,0)},uRipR:{value:new Q(0,0,0,0)},uSoftOff:{value:[new V(),new V(),new V(),new V()]},uFloor:{value:new V()}};
 const rest=p.array.slice(),normal=n.array.slice(),cpu=new RanniSoftMesh([{m,G,T,R,side}],{updateNormals:true});
 cpu.apply(soft,{normalGain:1});let max=0,other=0,shade=0;
 for(let i=0;i<len;i++){const z=Math.abs(p.getZ(i));if(side[i])max=Math.max(max,z);else if(p.getX(i)>.08)other=Math.max(other,z);shade=Math.max(shade,Math.abs(n.getY(i)-normal[i*3+1]));}
 assert.ok(max>.0008);assert.equal(other,0);assert.ok(shade>.001);cpu.restore();assert.deepEqual(p.array,rest);assert.deepEqual(n.array,normal);
 cpu.apply(soft,{normalGain:0});assert.deepEqual(n.array,normal);cpu.restore();assert.deepEqual(p.array,rest);
});
const {rippleRadius}=await import('../app/src/main/assets/www/lib/ranni-soft.js');
test('radial wave phase is rotation invariant and increases smoothly with radius',()=>{
 const origin=new THREE.Vector3(.13,-.08,.02),p=new THREE.Vector3(),axis=new THREE.Vector3(1,2,3).normalize();
 for(const radius of [.01,.04,.09,.16]){
  const expect=rippleRadius(p.set(radius,0,0).add(origin),origin,1);
  for(let i=0;i<64;i++){
   p.set(radius,0,0).applyAxisAngle(axis,i*Math.PI/32).add(origin);
   const d=rippleRadius(p,origin,1);
   assert.ok(Math.abs(d-expect)<1e-12);
   assert.ok(Math.abs(surfaceWave(d,1,1,1,.65,.25)-surfaceWave(expect,1,1,1,.65,.25))<1e-12);
  }
 }
 assert.ok(rippleRadius(p.set(.15,0,0).add(origin),origin,1)>rippleRadius(p.set(.1,0,0).add(origin),origin,1));
});
test('unindexed UV corners share the same ripple normal and restore exactly',()=>{
 const g=new THREE.PlaneGeometry(1,1,12,12).toNonIndexed(),p=g.attributes.position,n=g.attributes.normal,len=p.count;
 const m=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial()),b=new THREE.Bone();
 g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(len*4),4));
 const w=new Float32Array(len*4);for(let i=0;i<len;i++)w[i*4]=1;g.setAttribute('skinWeight',new THREE.BufferAttribute(w,4));
 m.add(b);m.updateMatrixWorld(true);m.bind(new THREE.Skeleton([b]));
 const G=new Float32Array(len*2),T=new Float32Array(len*2),R=new Float32Array(len*2),side=new Float32Array(len);
 for(let i=0;i<len;i++)R[2*i+1]=1;
 const rest=p.array.slice(),normals=n.array.slice();
 const cpu=new RanniSoftMesh([{m,G,T,R,side}],{updateNormals:true});
 cpu.apply({deformSurfacePoint(m,i,q,normal){q.addScaledVector(normal,.005*Math.sin(27*Math.hypot(q.x,q.y))) }},{normalGain:1});
 const seen=new Map();let matches=0,change=0;
 for(let i=0;i<len;i++){
  const key=rest.slice(3*i,3*i+3).join(','),v=new THREE.Vector3().fromBufferAttribute(n,i);
  if(seen.has(key)){assert.ok(v.distanceTo(seen.get(key))<1e-7);matches++}else seen.set(key,v);
  change=Math.max(change,Math.abs(v.x),Math.abs(v.y));
 }
 assert.ok(matches>100);assert.ok(change>.001);
 cpu.restore();assert.deepEqual(p.array,rest);assert.deepEqual(n.array,normals);
});
