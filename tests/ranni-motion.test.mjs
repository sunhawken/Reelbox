import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as module from 'node:module';
const dir=new URL('../app/src/main/assets/www/three/',import.meta.url).href;
if(module.registerHooks)module.registerHooks({resolve(s,c,n){return n(s==='three'?dir+'three.module.js':s,c)}});
else module.register('data:text/javascript,'+encodeURIComponent(`export function resolve(s,c,n){return n(s==='three'?'${dir}three.module.js':s,c)}`),import.meta.url);
const {primaryPart,ranniPhysicsSettings,isRanniModel,isRanniBody,isRanniStocking}=await import('../app/src/main/assets/www/lib/ranni-rig.js');
const {MOTIONS,RANNI_MOTIONS}=await import('../app/src/main/assets/www/lib/motion.js');
test('all four authored arm chains and finger groups use their own segment',()=>{
  for(const s of ['L','R']){
    assert.equal(primaryPart('DEF-upper_arm.'+s),'upperArm_'+s);
    assert.equal(primaryPart('DEF-upper_arm.'+s+'.001'),'upperArm_'+s);
    assert.equal(primaryPart('DEF-upper_arm.'+s+'.002'),'upperArm2_'+s);
    assert.equal(primaryPart('DEF-upper_arm'+s+'003'),'upperArm2_'+s);
    assert.equal(primaryPart('DEF-forearm.'+s+'.003'),'forearm2_'+s);
    assert.equal(primaryPart('DEF-hand.'+s+'.001'),'hand2_'+s);
    assert.equal(primaryPart('DEF-f_middle.03.'+s+'.001'),'hand2_'+s);
  }
  assert.equal(primaryPart('DEF-spine.007'),'head');
});
test('Ranni body and fitted stockings selected, cape and Nano excluded',()=>{
  const body={name:'Ranni 8.1 Combine body'},part={name:'Primitive 1',parent:body};
  assert.ok(isRanniBody(part));
  assert.ok(!isRanniBody({name:'Ranni Mant Mesh'}));
  assert.ok(isRanniStocking({name:'Mesh',parent:{name:'Refined Stockings'}}));
  assert.equal(Boolean(isRanniModel({character:{name:'NANO'}})),false);
});
test('Ranni settings cannot overwrite shared Nano values',()=>{
  const soft={on:true,glute:1},phys={on:false,amount:1,groups:{glutes:true,hair:true}};
  const r=ranniPhysicsSettings({},soft,phys);r.soft.glute=.2;r.phys.groups.glutes=false;
  assert.equal(soft.glute,1);assert.equal(phys.groups.glutes,true);assert.equal(phys.on,false);
  assert.equal(ranniPhysicsSettings(r,soft,phys).soft.glute,.2);
});
test('seven named Ranni cycles produce explicit finite four-arm and leg directions, generic untouched',()=>{
  const rest={pelvis:[0,1,0],spine:[0,1,0],chest:[0,1,0],head:[0,1,0]};
  for(const s of ['L','R']){
    for(const a of ['upperArm_','forearm_','hand_','upperArm2_','forearm2_','hand2_'])rest[a+s]=[s==='L'?.6:-.6,-.8,0];
    rest['thigh_'+s]=[0,-1,0];rest['shin_'+s]=[0,-1,0];rest['foot_'+s]=[0,-.4,.9];
  }
  assert.deepEqual(Object.keys(RANNI_MOTIONS),Object.keys(MOTIONS));
  for(const [k,m] of Object.entries(RANNI_MOTIONS))for(let i=0;i<16;i++){
    const o=m.gen(rest,i/16);for(const s of ['L','R'])for(const limb of ['upperArm_','upperArm2_','forearm_','forearm2_','hand_','hand2_','thigh_','shin_','foot_'])assert.ok(o[limb+s]?.dir.every(Number.isFinite),k+limb+s);
    assert.ok(!MOTIONS[k].gen(rest,i/16).upperArm2_L);
  }
});
