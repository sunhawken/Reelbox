import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('../app/src/main/assets/www/three/three.module.js',import.meta.url).href:s,c)}});
const T=await import('three'),{pillowResponse,pillowProfile,pillowContactOffset}=await import('../app/src/main/assets/www/lib/pillow-contact.js'),{RanniSoftMesh}=await import('../app/src/main/assets/www/lib/ranni-soft-mesh.js'),{ranniContemplativeSpec,isRanniContemplativeSpec}=await import('../app/src/main/assets/www/lib/ranni-startup.js');
test('elastic pressure builds and recovers at 10, 30 and 60 FPS',()=>{for(const fps of [10,30,60]){const s={value:0,velocity:0};for(let i=0;i<fps;i++)pillowResponse(s,1,1/fps,.55,.65);assert.ok(s.value>.95&&s.value<=1.1);for(let i=0;i<fps*2;i++)pillowResponse(s,0,1/fps,.55,.65);assert.ok(s.value<.002)}});
test('compact contact profile compresses center and raises rim without touching outside radius',()=>{assert.equal(pillowProfile(0).normal,-1);assert.ok(pillowProfile(.75).normal>0);assert.equal(pillowProfile(1).normal,0);const n=new T.Vector3(0,0,1),c={point:new T.Vector3(),normal:n,pressure:1},tmp=new T.Vector3(),v=new T.Vector3();pillowContactOffset(v,n,c,1,.1,.75,tmp);assert.equal(v.z,-.1);const rim=new T.Vector3(.75,0,0);pillowContactOffset(rim,n,c,1,.1,.75,tmp);assert.ok(rim.z>0&&rim.x>.75);const back=new T.Vector3();pillowContactOffset(back,n.clone().negate(),c,1,.1,.75,tmp);assert.ok(back.length()===0)});
test('CPU contact moves skinned mesh vertices and reversibly restores geometry',()=>{const g=new T.PlaneGeometry(2,2,20,20);const p=g.attributes.position,N=p.count;g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(N*4),4));const weights=new Float32Array(N*4);for(let i=0;i<N;i++)weights[4*i]=1;g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));const m=new T.SkinnedMesh(g,new T.MeshBasicMaterial()),b=new T.Bone();m.add(b);m.updateMatrixWorld(true);m.bind(new T.Skeleton([b]));const G=new Float32Array(N*2).fill(1),q=new Float32Array(N*2),cpu=new RanniSoftMesh([{m,G,T:q,R:q}],{capScale:.018,updateNormals:true}),original=p.array.slice(),originalNormals=g.attributes.normal.array.slice();const contact={point:new T.Vector3(),normal:new T.Vector3(0,0,1),pressure:1};cpu.capture();cpu.apply({deformSurfacePoint(m,i,v,n){return pillowContactOffset(v,n,contact,.8,.05,1,new T.Vector3())}});assert.ok(p.getZ(Math.floor(N/2))<-.01);assert.ok(Array.from(p.array).some((v,i)=>i%3===2&&v>.001));assert.notDeepEqual(g.attributes.normal.array,originalNormals);cpu.restore();assert.deepEqual(p.array,original);assert.deepEqual(g.attributes.normal.array,originalNormals)});
test('contemplative preset has independent directions for all four arm chains',()=>{const s=ranniContemplativeSpec();assert.ok(isRanniContemplativeSpec(s));for(const side of ['L','R']){assert.ok(s['forearm_'+side].dir[1]>0);assert.ok(s['forearm2_'+side].dir[1]<0);assert.ok(s['hand_'+side].palm)}})
test('cape capsule projects a point outside the surface and generates pinned garment shader',async()=>{
 const {RanniCloth,clothCapsuleOffset,clothSettings}=await import('../app/src/main/assets/www/lib/ranni-cloth.js');
 const a=new T.Vector3(),b=new T.Vector3(0,1,0),point=new T.Vector3(.2,.5,0);
 const push=clothCapsuleOffset(point,a,b,.5);assert.ok(Math.abs(push.x-.3)<1e-6);assert.equal(clothCapsuleOffset(new T.Vector3(1,.5,0),a,b,.5).length(),0);
 const model=new T.Group(),m=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshStandardMaterial());m.name='Ranni Hat';model.add(m);
 const bones=[],found={},J={head:new T.Vector3(0,.8,0)};for(const k of ['hips','chest','neck','head','shoulder_L','elbow_L','wrist_L','shoulder2_L','elbow2_L','wrist2_L','shoulder_R','elbow_R','wrist_R','shoulder2_R','elbow2_R','wrist2_R','hip_L','knee_L','hip_R','knee_R']){const bone=new T.Bone();bone.name=k;bone.position.set(k.endsWith('_L')?.2:k.endsWith('_R')?-.2:0,.5,0);model.add(bone);bones.push(bone);found[k]=k}
 model.updateMatrixWorld(true);const P={ok:true,ranni:true,model,H:1,found,bones,J,toModel:new T.Matrix4(),basis:{left:new T.Vector3(1,0,0),fwd:new T.Vector3(0,0,1)}};
 const c=new RanniCloth(P);assert.ok(c.ok);c.step(1/60,clothSettings());assert.ok(c.A.filter(a=>a.w>0).length===18);assert.ok(c.cfg.x===1);
 const shader={uniforms:{},vertexShader:'#include <project_vertex>'};m.material.onBeforeCompile(shader);assert.ok(shader.vertexShader.includes('rbClothPush'));assert.ok(shader.uniforms.rbClothTrailA);c.step(1/60,{on:false});assert.equal(c.cfg.x,0);
});

test('measured ellipsoid collision and cape spring are bounded and never stretch a bone',async()=>{
 const {clothEllipsoidOffset,clothSpring,RanniCloth}=await import('../app/src/main/assets/www/lib/ranni-cloth.js');
 const axes=[new T.Vector3(1,0,0),new T.Vector3(0,1,0),new T.Vector3(0,0,1)],c=new T.Vector3(),p=new T.Vector3(.1,.1,0),r=[.3,.5,.16];
 const d=clothEllipsoidOffset(p,c,axes,r,.01);p.add(d);assert.ok(Math.hypot(p.x/.31,p.y/.51,p.z/.17)>=.99999);
 const st={};for(let i=0;i<90;i++)clothSpring(st,new T.Vector3(.3,0,0),1/30,1,.65);assert.ok(st.tip.distanceTo(new T.Vector3(.3,0,0))<1e-5);
 const root=new T.Group(),b=new T.Bone(),child=new T.Bone();b.name='mant left 1a';child.name='mant left 1b';child.position.set(0,-.2,0);root.add(b);b.add(child);root.updateMatrixWorld(true);
 const cloth=Object.create(RanniCloth.prototype);Object.assign(cloth,{P:{model:root},chains:[{b,localTail:child.position.clone(),state:{}}],writes:[],up:axes[1],front:axes[2]});
 const before=b.quaternion.clone();cloth.solveChains([{a:new T.Vector3(-.04,-.2,0),b:new T.Vector3(-.04,-.2,0),r:.1}],[],1,{clearance:1,puff:.6,recovery:.65},1/60);
 assert.ok(b.quaternion.angleTo(before)>1e-3);assert.ok(Math.abs(child.getWorldPosition(new T.Vector3()).distanceTo(b.getWorldPosition(new T.Vector3()))-.2)<1e-6);cloth.restore();assert.ok(b.quaternion.angleTo(before)<1e-6);
});
test('cape outward sweep clears an arm that already crossed the cloth',async()=>{
 const {clothOutwardOffset}=await import('../app/src/main/assets/www/lib/ranni-cloth.js'),v=(x,y,z)=>new T.Vector3(x,y,z);
 const a=v(.3,0,0),b=v(.3,1,0),p=v(.12,.5,0),r=.08,dir=v(1,0,0);
 const d=clothOutwardOffset(p,a,b,r,dir,.3);assert.ok(d.x>.25);assert.ok(p.add(d).x>=.38-1e-8);assert.equal(clothOutwardOffset(v(.12,.5,.25),a,b,r,dir,.3).length(),0);
});
test('rig weighted arm dimensions are measured independently for both arm sets',async()=>{
 const {measureClothArms}=await import('../app/src/main/assets/www/lib/ranni-cloth.js'),v=(x,y,z)=>new T.Vector3(x,y,z),model=new T.Group(),g=new T.BufferGeometry(),p=[],si=[],sw=[],bones=[];
 for(const [j,n] of ['DEF-upper_arm.L','DEF-upper_arm.L.004'].entries()){const b=new T.Bone();b.name=n;bones.push(b);model.add(b);for(let i=0;i<20;i++){p.push(j*.3+.055+j*.012,.1+i*.01,0);si.push(j,0,0,0);sw.push(1,0,0,0)}}
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('skinIndex',new T.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(sw,4));const m=new T.SkinnedMesh(g,new T.MeshBasicMaterial());m.name='Ranni_8_1_Combine';model.add(m);model.updateMatrixWorld(true);m.bind(new T.Skeleton(bones));
 const J={shoulder_L:v(0,0,0),elbow_L:v(0,.4,0),shoulder2_L:v(.3,0,0),elbow2_L:v(.3,.4,0)};
 const r=measureClothArms({H:1,J,meshes:[m],toModel:new T.Matrix4()});assert.ok(r.upperArm_L>.05);assert.ok(r.upperArm2_L>r.upperArm_L);
});
