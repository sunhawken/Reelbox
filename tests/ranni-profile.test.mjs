import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareRanni,ranniPart,makeRanniExpressions} from '../app/src/main/assets/www/lib/ranni-profile.js';

const fixture=()=>{
  const root={name:'root',userData:{}};
  const rig={name:'Ranni_81',userData:{reelboxProfile:'ranni-2'},parent:root};
  const mat={name:'Cornea-1',transparent:false,opacity:1,depthWrite:true,metalness:1};
  const hair={name:'Hair',userData:{reelboxPart:'Hair'},parent:root};
  const mesh={name:'split_primitive',isMesh:true,parent:hair,material:mat,userData:{},
    morphTargetDictionary:{'Ranni Blink Left':0,'Ranni Blink Right':1,'Ranni Smile Left':2,'Unrelated':3},morphTargetInfluences:[0,0,.1,.4]};
  root.traverse=fn=>[root,rig,hair,mesh].forEach(fn);
  return {root,mesh,mat};
};
test('profile uses explicit metadata, handles split primitives and transparent eye shells',()=>{
  const {root,mesh,mat}=fixture();
  assert.equal(prepareRanni(root).name,'RANNI');
  assert.equal(ranniPart(mesh),'Hair');
  assert.equal(mat.transparent,true);
  assert.equal(mat.depthWrite,false);
  assert.equal(mat.opacity,.1);
  assert.equal(prepareRanni(root),root.character);
});
test('independent eyelids, bounded facial delta and reset preserve other morphs',()=>{
  const {root,mesh}=fixture();
  const c=makeRanniExpressions(prepareRanni(root));
  c.set('blinkL',2);c.set('smile',.5);
  assert.deepEqual(mesh.morphTargetInfluences,[1,0,.55,.4]);
  c.set('blinkR',.3);
  assert.equal(mesh.morphTargetInfluences[1],.3);
  c.reset();
  assert.deepEqual(mesh.morphTargetInfluences,[0,0,.1,.4]);
  c.setAuto(true);
  for(let i=0;i<43;i++)c.apply(.1);
  assert.ok(mesh.morphTargetInfluences[0]>.9);
  c.setAuto(false);
  assert.deepEqual(mesh.morphTargetInfluences,[0,0,.1,.4]);
});
test('unrelated model is untouched',()=>{
  const obj={name:'Other',userData:{},traverse(fn){fn(this)}};
  assert.equal(prepareRanni(obj),null);
  assert.equal(obj.character,undefined);
});
