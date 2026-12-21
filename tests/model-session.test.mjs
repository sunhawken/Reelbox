import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionStore,modelFingerprint,modelSettings,restoreSettings,matchClip,sessionTime,SESSION_KEY} from '../app/src/main/assets/www/lib/model-session.js';
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)}};
const key=i=>modelFingerprint(Uint8Array.of(i,3,2,1));
const state=(name,profile='generic',ts=Date.now())=>({version:1,name,profile,savedAt:ts,settings:{speed:1.5},physics:{soft:{glute:.3},phys:{on:true}},playback:{kind:'clip',name:'Walk',index:1,duration:3,time:1.5,paused:true}});
test('model identity uses contents and separates changed same-size files',()=>{
 const a=new Uint8Array(1000000);a[1234]=123;
 const b=a.slice();b[321234]=23;
 assert.equal(modelFingerprint(a),modelFingerprint(a.slice().buffer));
 assert.notEqual(modelFingerprint(a),modelFingerprint(b));
});
test('separate model checkpoints survive store recreation and updates',()=>{
 const mem=storage(),s=new SessionStore(mem);
 assert.ok(s.put(key(1),state('Ranni','ranni',100)));assert.ok(s.put(key(2),state('Nano','generic',200)));
 const after=new SessionStore(mem);assert.equal(after.get(key(1)).name,'Ranni');assert.equal(after.get(key(2)).name,'Nano');
 assert.ok(after.put(key(1),state('Ranni renamed','ranni',300)));assert.equal(after.get(key(2)).savedAt,200);
});
test('resume settings only update active physics profile and whitelisted scene values',()=>{
 const S={speed:1,fx:{on:true},soft:{glute:1},phys:{on:false},ranniPhysics:{soft:{glute:.65},phys:{on:true}},link:{token:'private'},claudeModel:'private'};
 const r=state('Ranni','ranni');r.settings={speed:1.5,link:{token:'bad'},claudeModel:'bad'};
 restoreSettings(S,r,'ranni',S.ranniPhysics.soft,S.ranniPhysics.phys);
 assert.equal(S.speed,1.5);assert.equal(S.ranniPhysics.soft.glute,.3);assert.equal(S.soft.glute,1);assert.equal(S.phys.on,false);assert.equal(S.link.token,'private');
 restoreSettings(S,r,'generic',S.soft,S.phys);assert.equal(S.soft.glute,1);assert.equal(S.phys.on,false);
 assert.ok(!('link' in modelSettings(S)));
});
test('backup restore only accepts valid states, keeps newer version and prunes bounded store',()=>{
 const mem=storage(),s=new SessionStore(mem);
 s.put(key(1),state('new','ranni',100));s.merge({[key(1)]:state('old','ranni',10),[key(2)]:state('other','generic',20),'wrong':state('wrong')});
 assert.equal(s.get(key(1)).name,'new');assert.equal(s.get(key(2)).name,'other');
 for(let i=3;i<45;i++)assert.ok(s.put(key(i),state('model '+i,'generic',i+1000)));
 assert.equal(Object.keys(s.all()).length,32);assert.equal(s.get(key(44)).name,'model 44');
 mem.setItem(SESSION_KEY,'not-json');assert.deepEqual(s.all(),{});
});
test('animation clip resolution handles reordering and does not choose mismatched clips',()=>{
 const a=[{name:'A',duration:1},{name:'Walk',duration:3}],p=state('A').playback;
 assert.equal(matchClip(a,p),1);assert.equal(matchClip(a.slice().reverse(),p),0);assert.equal(matchClip([{name:'Walk',duration:2}],p),-1);
 assert.equal(sessionTime(5,3),2);assert.equal(sessionTime(7,3,false),3);assert.equal(sessionTime(NaN,3),0);
});
test('storage failures are reported without destroying previously saved checkpoints',()=>{
 const mem=storage(),s=new SessionStore(mem);s.put(key(1),state('A'));const prior=mem.getItem(SESSION_KEY);
 mem.setItem=()=>{throw Error('quota')};assert.equal(s.put(key(2),state('B')),false);assert.equal(mem.getItem(SESSION_KEY),prior);
});
