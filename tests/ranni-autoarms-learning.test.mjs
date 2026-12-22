import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const base=new URL('../app/src/main/assets/www/three/',import.meta.url);
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('three.module.js',base).href:s,c)}});
const {Vector3:V,Quaternion:Q,Group,Bone}=await import('three');
const {segmentDistance,armCollision,armCapsules,predictChain,ArmLearner,routeIsSafer}=await import('../app/src/main/assets/www/lib/ranni-arm-learning.js');
const {nextIntent,sampleIntent,proceduralGesture}=await import('../app/src/main/assets/www/lib/ranni-arm-intents.js');
const {RanniArms,ARM_JOINT_LIMITS,limitWristRotation}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
const v=(x,y,z=0)=>new V(x,y,z);
test('analytic capsules detect unsampled crossing and degenerate segments',()=>{
 assert.equal(segmentDistance(v(0,0),v(1,0),v(.137,-1),v(.137,1)),0);
 assert.equal(segmentDistance(v(0,0),v(1,0),v(.5,1),v(.5,1)),1);
 assert.equal(segmentDistance(v(0,0),v(1,0),v(.8,1),v(.2,1)),1);
 const primary=[v(.13,-.2),v(.13,.2),v(.13,.35)];
 const lower=[v(0,0),v(.2,0),v(.4,0)];
 assert.ok(armCollision(lower,armCapsules(primary,1),1).penalty>0);
});
test('hand and forearm guard rejects endpoint-clear crossing during transition',()=>{
 const obstacle=[{a:v(.2,-.2),b:v(.2,.2),r:.025}];
 const before=[v(0,0,.2),v(.2,0,.2),v(.4,0,.2)];
 const after=before.map(p=>p.clone().setZ(-.2));
 assert.equal(armCollision(before,obstacle,1).penalty,0);
 assert.equal(armCollision(after,obstacle,1).penalty,0);
 assert.equal(routeIsSafer(before,after,obstacle,1),false);
 assert.equal(routeIsSafer(before,before,obstacle,1),true);
});
test('predict moving animation capsules and limit clip jumps',()=>{
 const chain=[v(0,0),v(.1,0),v(.2,0)];
 const previous=chain.map(p=>p.clone().add(v(0,-.01)));
 assert.ok(predictChain(chain,previous,.02,.12,1)[1].y>.05);
 assert.equal(predictChain(chain,chain.map(p=>p.clone().add(v(0,1))),.02,.12,1)[1].y,0);
});
test('online learner avoids repeated unsafe gestures, ages and bounds memory',()=>{
 const learner=new ArmLearner(2);
 for(let i=0;i<25;i++)learner.learn('idle','pose:relaxed',1);
 const choice=nextIntent(null,0,'L','auto',4,0,'idle',n=>learner.cost('idle','pose:'+n));
 assert.notEqual(choice.name,'relaxed');
 for(let i=0;i<30;i++)learner.learn('idle','pose:relaxed',0);
 assert.ok(learner.cost('idle','pose:relaxed')<.01);
 learner.learn('walk','x',.3);learner.learn('run','x',.4);
 assert.equal(learner.memory.size,2);
});
test('procedural phrases vary both arms while preserving manual pose semantics',()=>{
 const intent=nextIntent(null,0,'L','open',4);
 const p=sampleIntent(intent,3);
 assert.equal(proceduralGesture(p,intent,3,'L'),p);
 const auto={...intent,choice:'auto'};
 assert.notDeepEqual(proceduralGesture(p,auto,3,'L').w,proceduralGesture(p,auto,4,'L').w);
 assert.notDeepEqual(proceduralGesture(p,auto,3,'L').w,proceduralGesture(p,auto,3,'R').w);
});
test('actual four-arm procedural layer runs during animation, keeps lengths and upper arms authored',()=>{
 const model=new Group(),bones=[],found={},assign=new Map(),J={},rest=new Map();
 function bone(key,p,kind){let b=new Bone();b.name=key;b.position.copy(p);model.add(b);bones.push(b);found[key]=key;J[key]=p.clone();if(kind)assign.set(b,{name:kind});return b}
 bone('hips',v(0,0));bone('chest',v(0,.25));bone('head',v(0,.48));
 for(const side of ['L','R']){
  const s=side==='L'?1:-1;
  bone('shoulder_'+side,v(s*.16,.27));bone('elbow_'+side,v(s*.27,.18));bone('wrist_'+side,v(s*.37,.12));
  bone('shoulder2_'+side,v(s*.14,.12,-.03),'upperArm2_'+side);bone('elbow2_'+side,v(s*.24,-.01,-.03),'forearm2_'+side);bone('wrist2_'+side,v(s*.32,-.12,-.03),'hand2_'+side);
 }
 model.updateMatrixWorld(true);for(const b of bones)rest.set(b,b.matrixWorld.clone());
 const rig=new RanniArms({ranni:true,ok:true,model,bones,found,J,assign,rest,meshes:[],H:1,basis:{up:v(0,1),left:v(1,0),fwd:v(0,0,1)}});
 assert.ok(rig.ok);
 const lengths=rig.chains.L.lower.map(b=>b.position.clone());
 let moved=false,wristMoved=false;const initial=rig.chains.L.lower[2].quaternion.clone();
 for(let i=0;i<180;i++){
  rig.restore();
  const primary=rig.chains.L.upper[2];primary.position.z=.07*Math.sin(i*.08);
  model.updateMatrixWorld(true);const authored=primary.position.clone();
  rig.step(1/30,{on:true,mode:'independent'},{name:'dance',authored:{L:1,R:1},activity:.4});
  assert.ok(primary.position.equals(authored));
  const points=rig.chains.L.lower.map(b=>b.getWorldPosition(new V()));
  assert.ok(Math.abs(points[0].distanceTo(points[1])-lengths[0].distanceTo(lengths[1]))<1e-7);
  assert.ok(Math.abs(points[1].distanceTo(points[2])-lengths[1].distanceTo(lengths[2]))<1e-7);
  moved ||= points[2].distanceTo(lengths[2])>.01;
  const upper=points[1].clone().sub(points[0]).normalize(),fore=points[2].clone().sub(points[1]).normalize();
  const wrist=rig.chains.L.lower[2].getWorldQuaternion(new Q()),angle=upper.angleTo(fore);
  assert.ok(angle>=ARM_JOINT_LIMITS.elbowMin-1e-6&&angle<=ARM_JOINT_LIMITS.elbowMax+1e-6);
  assert.ok(rig.handDirs.L.clone().applyQuaternion(wrist).angleTo(fore)<=ARM_JOINT_LIMITS.wristFlex+1e-6);
  wristMoved ||= wrist.angleTo(initial)>.1;
 }
 assert.ok(moved);assert.ok(wristMoved);assert.ok(rig.learner.L.memory.size>0);
 rig.reset();assert.equal(rig.learner.L.memory.size,0);
});

test('elbow angle stays anatomical at full extension, full fold, and during pole inversion',async()=>{
 const {solveArm,limitElbowDirection,ARM_JOINT_LIMITS:L}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
 for(const target of [v(0,0),v(100,0),v(.3,.2)]){
  const [a,b,c]=solveArm(v(0,0),target,.25,.24,v(0,1));
  const angle=b.clone().sub(a).angleTo(c.clone().sub(b));
  assert.ok(angle>=L.elbowMin-1e-8&&angle<=L.elbowMax+1e-8);
 }
 const u=v(1,0),prior=v(.5,.9).normalize(),next=limitElbowDirection(u,v(.5,-.9).normalize(),u,prior,.05);
 assert.ok(next.y>0);assert.ok(next.angleTo(prior)<.06);
});
test('wrist clamps compound swing and axial twist around the calibrated anatomical frame',async()=>{
 const {Quaternion:Q}=await import('three');
 const {limitWristRotation,ARM_JOINT_LIMITS:L}=await import('../app/src/main/assets/www/lib/ranni-arms.js');
 const forward=v(1,0),across=v(0,1),normal=v(0,0,1),axes={forward,across,normal};
 const neutral=new Q().setFromAxisAngle(v(0,1),.8);
 for(const [axis,limit] of [[across,L.wristFlex],[normal,L.wristDeviation],[forward,L.wristTwist]]){
  for(const sign of [-1,1]){
   const q=limitWristRotation(neutral.clone().multiply(new Q().setFromAxisAngle(axis,sign*2.5)),neutral,axes);
   assert.ok(Math.abs(neutral.angleTo(q)-limit)<1e-7);
  }
 }
 const combined=neutral.clone().multiply(new Q().setFromAxisAngle(across,1.4)).multiply(new Q().setFromAxisAngle(normal,.9)).multiply(new Q().setFromAxisAngle(forward,1.1));
 const q=limitWristRotation(combined,neutral,axes);
 assert.ok(forward.clone().applyQuaternion(q).angleTo(forward.clone().applyQuaternion(neutral))<=L.wristFlex+1e-8);
 assert.ok(q.angleTo(limitWristRotation(q,neutral,axes))<1e-6);
});
test('collision capsules follow the real articulated hand endpoint',()=>{
 const chain=[v(0,0),v(.2,0),v(.4,0),v(.4,.15)];
 const caps=armCapsules(chain,1);
 assert.ok(caps[2].b.equals(chain[3]));
 const obstacle=[{a:v(.4,.12),b:v(.4,.2),r:.01}];
 assert.ok(armCollision(chain,obstacle,1).penalty>0);
 assert.equal(armCollision(chain.slice(0,3),obstacle,1).penalty,0);
});
