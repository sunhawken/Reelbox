import test from 'node:test';import assert from 'node:assert/strict';
import {SessionStore,SESSION_VERSION,SESSION_KEY,modelFingerprint,modelSettings,restoreSettings,snapshotRanniFeatures,ranniSessionFeatures,savedView,validSession} from '../app/src/main/assets/www/lib/model-session.js';
const key=modelFingerprint(new Uint8Array([4,6,8]));
const settings={preset:'studio',previewQuality:'performance',texMax:'2048',recSize:'1080x1920',live:{mode:'upper',calTime:10,head:true,smooth:.6},vr:{mirror:false},fx:{water:{on:true}}};
const ranni={celestial:{sky:true,cameraLock:false,stars:true},ranniCloth:{on:true,clearance:1.2,puff:.8,recovery:.3},ranniTorso:{on:true},ranniStartupPose:false,ranniMoonlitStartup:true,celestialStartupPlayback:{kind:'pose',spec:{title:'Custom'}}};
const sample=(version=SESSION_VERSION)=>({version,savedAt:100,profile:'ranni',name:'Rig',settings:modelSettings(settings),playback:{kind:'proc',key:'walk',time:3},camera:{position:[1,2,3],target:[0,1,0],fov:42},character:{values:{'ranni-silhouette-preset':'slim','ranni-cloth-on':true}},physics:{soft:{ripple:.4,shade:1.2},phys:{on:true}},arms:{phase:2},ranni:snapshotRanniFeatures(ranni,{active:true,manual:true,time:9,xp32Show:true,xp32Reference:'custom.nif|123'})});
test('existing version 1 checkpoints read normally and upgrade on save using same key',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)},store=new SessionStore(storage);
 const old=sample(1);delete old.ranni;map.set(SESSION_KEY,JSON.stringify({[key]:old}));
 assert.equal(store.get(key).version,1);assert.equal(ranniSessionFeatures(store.get(key)),null);
 assert.ok(store.put(key,sample()));assert.equal(store.get(key).version,2);
 assert.equal(store.get(key).character.values['ranni-silhouette-preset'],'slim');
 assert.ok(store.merge({[key]:{...old,savedAt:50}}));assert.equal(store.get(key).version,2);
});
test('scene, startup choice, garment, torso, and preview/live configuration survive JSON checkpoint roundtrip',()=>{
 const state=JSON.parse(JSON.stringify(sample())),r=ranniSessionFeatures(state);
 assert.deepEqual(r.scene,{active:true,manual:true,time:9});assert.equal(r.startupPlayback.spec.title,'Custom');assert.equal(r.cloth.clearance,1.2);assert.equal(r.xp32Show,true);assert.equal(r.xp32Reference,'custom.nif|123');
 assert.equal(state.settings.texMax,2048);
 const S={...settings,previewQuality:'quality',live:{...settings.live,mode:'face',calTime:3},fx:{water:{on:false}}},soft={ripple:0,shade:0},phys={on:false};
 restoreSettings(S,state,'ranni',soft,phys);
 assert.equal(S.previewQuality,'performance');assert.equal(S.live.mode,'upper');assert.equal(S.live.calTime,10);assert.equal(S.fx.water.on,true);assert.equal(soft.ripple,.4);assert.equal(phys.on,true);
 assert.equal(ranniSessionFeatures({...state,profile:'generic'}),null);
 const unrelated={ripple:0};restoreSettings(S,state,'generic',unrelated,{on:false});assert.equal(unrelated.ripple,0);
 assert.equal(validSession({...state,version:99}),false);
});
test('live tracking settings can be saved without replacing last ordinary pose/camera',()=>{
 const state=sample(),current={camera:{position:[9,9,9]},playback:{kind:'rest'}};
 const saved=savedView(state,current,true);assert.deepEqual(saved.camera,state.camera);assert.deepEqual(saved.playback,state.playback);assert.notEqual(saved.camera,state.camera);
 assert.equal(savedView(state,current,false),current);
 assert.equal(savedView(null,current,true),current);
});
