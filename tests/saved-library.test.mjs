import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DurableSessionStore,SessionStore,SESSION_KEY,modelFingerprint} from '../app/src/main/assets/www/lib/model-session.js';
import {savedAssetSize,originalAssets,selectSavedModel,backupTarget} from '../app/src/main/assets/www/lib/saved-library.js';
const key=i=>modelFingerprint(new Uint32Array([i]).buffer);
const state=(i,settings={})=>({version:2,name:'model '+i,savedAt:i+1,profile:'generic',settings,playback:{kind:'rest'}});
function fixture(initial={}){
 const storage=new Map([[SESSION_KEY,JSON.stringify(initial)]]),legacy=new SessionStore({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)});
 const db=new Map();let fail=false;
 const backend={load:async()=>[...db].map(([key,state])=>({key,state})),write:async rows=>{if(fail)throw Error('quota');for(const row of rows)db.set(row.key,structuredClone(row.state))}};
 return {legacy,db,storage,backend,fail:()=>{fail=true}};
}
test('migration and 45 independent checkpoints survive reopen without old count or aggregate-size eviction',async()=>{
 const f=fixture({[key(99)]:state(99,{pose:'old'})}),s=new DurableSessionStore(f.legacy,f.backend);
 await s.ready();
 for(let i=0;i<45;i++)assert.ok(await s.put(key(i),state(i,{pose:'x'.repeat(40000)+i})));
 const restarted=new DurableSessionStore(f.legacy,f.backend);await restarted.ready();
 assert.equal(Object.keys(restarted.all()).length,46);
 assert.equal(restarted.get(key(99)).settings.pose,'old');
 assert.equal(restarted.get(key(0)).settings.pose.at(-1),'0');
 assert.equal(restarted.get(key(44)).settings.pose.slice(-2),'44');
 assert.equal(JSON.parse(f.storage.get(SESSION_KEY))[key(99)].settings.pose,'old');
});
test('quota failure does not delete previous checkpoints or report a successful save',async()=>{
 const f=fixture(),s=new DurableSessionStore(f.legacy,f.backend);await s.ready();
 assert.ok(await s.put(key(1),state(1)));assert.ok(await s.put(key(2),state(2)));f.fail();
 assert.equal(await s.put(key(3),state(3)),false);assert.equal(await s.put(key(1),state(1,{different:true})),false);
 assert.equal(f.db.size,2);assert.deepEqual(s.get(key(1)),state(1));
});
test('reopen picks the saved model fingerprint rather than a bigger animation in the same library entry',async()=>{
 const a=new Uint8Array([1,2,3]),b=new Uint8Array(500),file=x=>({size:x.length,arrayBuffer:async()=>x.buffer});
 const model=file(a),anim=file(b),entry={sessionKey:modelFingerprint(a),modelSize:a.length};
 assert.equal(await selectSavedModel([anim,model],entry,modelFingerprint),model);
 assert.equal(await selectSavedModel([anim],entry,modelFingerprint),null);
});
test('reopening a ZIP keeps only original assets and backup cannot match unrelated model by name',()=>{
 const a={name:'a.zip',blob:{size:500*1048576}},b={name:'b.zip',blob:{size:500*1048576}};
 const pack=l=>l,combine=(a,b)=>[...new Map([...a,...b].map(x=>[x.name,x])).values()];
 const items=[{files:[a],anims:[]},{files:[b],anims:[]}];
 assert.equal(items.reduce((s,x)=>s+savedAssetSize(x),0),1000*1048576);
 assert.deepEqual(originalAssets(items[0],[a],pack,combine),[a]);
 assert.equal(backupTarget([{key:'same',sessionKey:key(1)}],{key:'same',sessionKey:key(2)}),null);
 const html=fs.readFileSync(new URL('../app/src/main/assets/www/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/LIB_BYTES|LIB_MAX|libTrim\(/);
 assert.match(html,/indexedDB.open\('reelbox',2\)/);
});
