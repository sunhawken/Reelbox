import test from 'node:test';import assert from 'node:assert/strict';
import {packInfo,importedGroups,unloadedIds,unloadImported} from '../app/src/main/assets/www/lib/animation-packs.js';
import {matchClip} from '../app/src/main/assets/www/lib/model-session.js';
test('unload a clip or whole archive without removing model-native animation; exclusion round trips',()=>{
 const f=(name,pack)=>({name,assetPath:'moves/'+name,size:128,animationPack:{id:pack,label:pack+'.zip'}});
 const clip=f=>({name:f.name,duration:1,userData:{importedAnimation:packInfo(f)}});
 const native={name:'idle'},a=clip(f('a.hkx','A')),b=clip(f('b.hkx','A')),c=clip(f('a.hkx','B')),excluded=new Set();
 let clips=[native,a,b,c];assert.deepEqual(importedGroups(clips).map(g=>[g.id,g.count]),[['A',2],['B',1]]);
 assert.equal(matchClip(clips,{name:c.name,duration:1,importId:c.userData.importedAnimation.id}),3);
 let r=unloadImported(clips,excluded,'clip',a.userData.importedAnimation.id);assert.deepEqual(r.kept,[native,b,c]);
 r=unloadImported(r.kept,excluded,'pack','A');assert.deepEqual(r.kept,[native,c]);assert.ok(!excluded.has(c.userData.importedAnimation.id));assert.deepEqual(unloadedIds(JSON.parse(JSON.stringify({unloadedAnimations:[...excluded]}))),excluded);
});
test('OAR duplicate archive entries only collapse identical HKX bytes',async()=>{
 const {uniqueArchiveEntries}=await import('../app/src/main/assets/www/lib/animation-packs.js');
 const files=[];for(let i=0;i<326;i++)files.push(['OAR/'+i+'/walk.hkx',Uint8Array.of(i%29,255)]);
 files.push(['fomod/preview.jpg',Uint8Array.of(0,255)]);
 const distinct=uniqueArchiveEntries(files);assert.equal(distinct.length,30);
 assert.equal(distinct[0][0],'OAR/0/walk.hkx');assert.equal(distinct[29][0],'fomod/preview.jpg');
});
