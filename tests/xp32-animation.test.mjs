import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('../app/src/main/assets/www/three/three.module.js',import.meta.url).href:s,c)}});
const T=await import('three'),{retargetXP32Hkx}=await import('../app/src/main/assets/www/lib/xp32-animation.js'),{readHkxAnimation,splineValue}=await import('../app/src/main/assets/www/lib/skyrim-hkx.js'),{XP32_ANIMATION_REFERENCE:ref}=await import('../app/src/main/assets/www/lib/xp32-animation-reference.js'),{floppyArmDirection,ranniArmSettings}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
test('linear spline and malformed packfile',()=>{assert.deepEqual(splineValue({points:[[0],[8]],knots:[0,0,4,4],degree:1,n:2},1),[2]);assert.throws(()=>readHkxAnimation(new Uint8Array(512)),/Expected/);});
const map={'NPC Pelvis':'hips','NPC Spine':'spine','NPC Spine2':'chest','NPC Neck':'neck','NPC Head':'head'};
for(const s of ['L','R'])for(const [n,k] of [['UpperArm','shoulder'],['Forearm','elbow'],['Hand','wrist'],['Thigh','hip'],['Calf','knee'],['Foot','ankle'],['Toe0','toe']])map['NPC '+s+' '+n]=k+'_'+s;
function rig(){
 const model=new T.Group(),bones=[],found={},rest=new Map();
 for(const b of ref.bones){const x=new T.Bone();x.name=b.name;x.position.fromArray(b.position);x.quaternion.fromArray(b.rotation);x.scale.fromArray(b.scale);(bones[b.parent]||model).add(x);bones.push(x);const k=map[b.name.split(' [')[0]];if(k)found[k]=x.name}
 model.updateMatrixWorld(true);for(const b of bones)rest.set(b,b.matrixWorld.clone());
 const p=n=>new T.Vector3().setFromMatrixPosition(rest.get(bones.find(b=>b.name===found[n]))),left=p('shoulder_L').sub(p('shoulder_R')).normalize(),up=p('neck').sub(p('hips')).projectOnPlane(left).normalize(),fwd=new T.Vector3().crossVectors(left,up);
 return {ok:true,model,bones,found,rest,H:p('head').distanceTo(p('ankle_L'))/.88,basis:{left,up,fwd}};
}
test('reference clip preserves bind rotations and stays finite',()=>{const P=rig();const a={indices:ref.bones.map((_,i)=>i),frames:2,duration:1,blendHint:0,sample:()=>ref.bones};const c=retargetXP32Hkx(a,P,'reference');assert.ok(c.tracks.length>=20);for(const t of c.tracks){assert.ok(t.values.every(Number.isFinite));if(t.name.endsWith('.quaternion')){const b=P.bones.find(b=>t.name.startsWith(b.uuid)),q=new T.Quaternion().fromArray(t.values);assert.ok(q.angleTo(b.quaternion)<.002)}}});
test('auto arm spring is bounded and responsive on all axes',()=>{assert.equal(ranniArmSettings({floppiness:8}).floppiness,1);const d=new T.Vector3(1,0,0),v=new T.Vector3(),g=new T.Vector3(.5,.5,.5).normalize();for(let i=0;i<120;i++)floppyArmDirection(d,g,v,1/60,1);assert.ok(d.angleTo(g)<.2);assert.ok(Math.abs(d.length()-1)<1e-6);assert.ok(v.length()<=1.80001)});
test('optional user animation fixtures retarget', {skip:!process.env.HKX_TEST_DIR},()=>{const P=rig();let n=0;for(const name of fs.readdirSync(process.env.HKX_TEST_DIR)){if(!name.endsWith('.hkx'))continue;const a=readHkxAnimation(fs.readFileSync(path.join(process.env.HKX_TEST_DIR,name)));const c=retargetXP32Hkx(a,P,name);assert.ok(c.tracks.every(t=>t.values.every(Number.isFinite)));n++}assert.ok(n>0);console.log('Retargeted supplied clips:',n)});
test('coordination alternates lead and support and responds to combat',async()=>{
 const {coordinatedIntent,proceduralGesture,ARM_POSES}=await import('../app/src/main/assets/www/lib/ranni-arm-intents.js');
 const a=coordinatedIntent(0,'L',4,0,'idle'),b=coordinatedIntent(0,'R',4,0,'idle');
 assert.notEqual(a.name,b.name);assert.equal(a.lead,true);assert.equal(coordinatedIntent(4.1,'L',4,0,'idle').lead,false);
 const c=coordinatedIntent(0,'L',4,0,'BFCO_Attack1');assert.ok(c.combat);assert.equal(c.name,'guard');
 const intent={choice:'auto',start:0,name:'wave'};
 assert.deepEqual(proceduralGesture(ARM_POSES.wave,intent,1,'L',0,0).w,ARM_POSES.wave.w);
 assert.notDeepEqual(proceduralGesture(ARM_POSES.wave,intent,1,'L',0,1).w,ARM_POSES.wave.w);
});
const {applyXP32Pose}=await import('../app/src/main/assets/www/lib/xp32-animation.js');
const {Poser}=await import('../app/src/main/assets/www/lib/pose.js');
function rigidRig(){
 const P=rig();P.ranni=true;P.applyRot=Poser.prototype.applyRot;P.segs=new Map();P.assign=new Map();P.primary={bones:P.bones};
 const point=k=>new T.Vector3().setFromMatrixPosition(P.rest.get(P.bones.find(b=>b.name===P.found[k])));
 for(const [part,joint,parent] of [['pelvis','hips',null],['spine','spine','pelvis'],['chest','chest','spine'],['neck','neck','chest'],['head','head','neck'],...['L','R'].flatMap(s=>[['upperArm_'+s,'shoulder_'+s,'chest'],['forearm_'+s,'elbow_'+s,'upperArm_'+s],['hand_'+s,'wrist_'+s,'forearm_'+s],['thigh_'+s,'hip_'+s,'pelvis'],['shin_'+s,'knee_'+s,'thigh_'+s],['foot_'+s,'ankle_'+s,'shin_'+s]])]){
  const seg={name:part,a:point(joint),parent};P.segs.set(part,seg);P.assign.set(P.bones.find(b=>b.name===P.found[joint]),seg);
 }
 // Two weighted helpers intentionally parented outside the deform chain.
 const helpers=[new T.Bone(),new T.Bone()];helpers.forEach((b,i)=>{b.name='helper'+i;b.position.copy(point('elbow_L')).add(new T.Vector3(0,i+1,0));P.model.add(b);P.bones.push(b);P.assign.set(b,P.segs.get('forearm_L'))});
 P.model.updateMatrixWorld(true);for(const b of helpers)P.rest.set(b,b.matrixWorld.clone());return {P,helpers};
}
test('Ranni rigid channels carry independent weighted helpers together and preserve distance in motion',()=>{
 const {P,helpers}=rigidRig();
 const i=ref.bones.findIndex(b=>b.name.startsWith('NPC L Forearm'));
 const a={indices:ref.bones.map((_,j)=>j),frames:2,duration:1,blendHint:0,sample:f=>ref.bones.map((b,j)=>j===i?{...b,rotation:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),f*1.4).toArray()}:b)};
 const c=retargetXP32Hkx(a,P,'rigid');assert.ok(c.userData.xp32Rigid);assert.equal(c.tracks.length,0);
 const mixer=new T.AnimationMixer(P.model),act=mixer.clipAction(c).play();mixer.update(.5);assert.ok(act.time>.4);
 const p=new T.Vector3(),q=new T.Vector3();for(const t of [0,.2,.5,.8,1]){assert.ok(applyXP32Pose(P,c,t,true));helpers[0].getWorldPosition(p);helpers[1].getWorldPosition(q);assert.ok(Math.abs(p.distanceTo(q)-1)<1e-4);assert.ok(P.bones.every(b=>b.position.toArray().every(Number.isFinite)&&b.scale.toArray().every(Number.isFinite)))}
});
test('all supplied HKX clips drive finite rigid Ranni segment transforms', {skip:!process.env.HKX_TEST_DIR},()=>{
 const {P,helpers}=rigidRig();let n=0;const p=new T.Vector3(),q=new T.Vector3();
 for(const name of fs.readdirSync(process.env.HKX_TEST_DIR)){if(!name.endsWith('.hkx'))continue;const a=readHkxAnimation(fs.readFileSync(path.join(process.env.HKX_TEST_DIR,name)));const c=retargetXP32Hkx(a,P,name);assert.ok(c.userData.xp32Rigid);for(const t of [0,a.duration*.5,a.duration]){assert.ok(applyXP32Pose(P,c,t,true));helpers[0].getWorldPosition(p);helpers[1].getWorldPosition(q);assert.ok(Math.abs(p.distanceTo(q)-1)<1e-4)}n++}assert.ok(n>0);console.log('Rigid retarget clips:',n);
});
test('156-track XP32 extension allows only verified matching prefix, ignores unknown suffix',async()=>{
 const {compatibleXP32Binding}=await import('../app/src/main/assets/www/lib/xp32-animation.js');
 const poses=[...ref.bones,...Array.from({length:30},()=>ref.bones[0])];
 const a={name:ref.name,tracks:156,indices:poses.map((_,i)=>i),frames:2,duration:1,blendHint:0,sample:()=>poses};
 assert.ok(compatibleXP32Binding(a));assert.ok(retargetXP32Hkx(a,rig(),'extended').tracks.length);
 assert.equal(compatibleXP32Binding({...a,name:'other skeleton'}),false);
 assert.equal(compatibleXP32Binding({...a,sample:()=>poses.map((b,i)=>i===12?{...b,position:[0,0,0]}:b)}),false);
 assert.equal(compatibleXP32Binding({...a,indices:a.indices.map(i=>i===5?6:i===6?5:i)}),false);
});
