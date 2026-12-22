import test from 'node:test';
import assert from 'node:assert/strict';
import {ranniStartupEnabled,shouldStartRanni,ranniStartupSpec,isRanniStartupSpec} from '../app/src/main/assets/www/lib/ranni-startup.js';
test('startup is Ranni-only, defaults on, honors opt-out and resumed sessions',()=>{
 assert.equal(ranniStartupEnabled(undefined),true);
 assert.equal(shouldStartRanni('ranni',undefined,false),true);
 assert.equal(shouldStartRanni('ranni',false,false),false);
 assert.equal(shouldStartRanni('ranni',true,true),false);
 assert.equal(shouldStartRanni('generic',true,false),false);
});
test('startup spec has independently raised first pair, relaxed second pair and original foot pitch',()=>{
 const rest={foot_L:[.09,-.2,.65],foot_R:[-.09,-.2,.65]};
 const p=ranniStartupSpec(rest);
 assert.ok(isRanniStartupSpec(p));assert.equal(p.ground,true);
 for(const side of ['L','R']){
  assert.ok(p['upperArm_'+side].dir[1]<-.9);
  assert.ok(p['forearm_'+side].dir[1]>.8);
  assert.ok(p['forearm2_'+side].dir[1]<-.8);
  assert.deepEqual(p['foot_'+side].dir,rest['foot_'+side]);
 }
 assert.equal(isRanniStartupSpec({title:'Walk'}),false);
 assert.notDeepEqual(p.thigh_L.dir.map(Math.abs),p.thigh_R.dir.map(Math.abs));
});
